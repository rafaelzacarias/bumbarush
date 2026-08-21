import * as THREE from 'three';
import { PostFX } from './PostFX.js';
import { clamp, damp } from '../core/MathUtils.js';

/**
 * STAGE — renderer, camera, screen shake and the resize/quality plumbing.
 *
 * Camera rules for a thumb-held phone:
 *  • FOV widens in portrait so the highway still reads without pushing the
 *    judgment line off the bottom of a tall screen.
 *  • The judgment line sits at ~72% screen height — high enough that the
 *    player's own thumbs never cover the notes they are about to hit.
 *  • The camera is never perfectly still. A locked-off rig reads as a
 *    diagram; a rig that drifts a few centimetres reads as a photograph.
 */
export class Stage {
  constructor(canvas) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,          // bloom + the note SDFs give us edge softness
      alpha: false,
      // The scene is drawn into post.sceneRT, which carries its own depth
      // buffer; the only thing that ever reaches the default framebuffer is the
      // composite's full-screen triangle. A depth attachment for the canvas is
      // therefore a full-resolution surface that is allocated, cleared every
      // frame and never read — real bandwidth on a phone, for nothing.
      depth: false,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
      failIfMajorPerformanceCaveat: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    // Tone mapping stays off HERE and is done by hand in the composite. Two
    // reasons: three only injects its tonemapping chunk into materials that
    // include it, and almost everything on this stage is a raw ShaderMaterial
    // that does not — so this switch would silently grade about a tenth of the
    // frame. More importantly it would run per-object, i.e. BEFORE the bloom is
    // summed, and the whole point of a filmic curve here is that the bloom is
    // what gets rolled off rather than what clips.
    this.renderer.toneMapping = THREE.NoToneMapping;
    this.renderer.setClearColor(0x030206, 1);
    this.renderer.autoClear = true;
    // We issue 1 scene pass + 3 post blits per frame. With autoReset on, the
    // stats would only ever report the last blit.
    this.renderer.info.autoReset = false;

    this.scene = new THREE.Scene();
    this.camera = new THREE.PerspectiveCamera(64, 1, 0.35, 260);

    // Judgment line lands at ~72% of screen height: high enough that resting
    // thumbs never cover the notes being read, low enough to stay in the
    // natural strike zone.
    this.baseEye = new THREE.Vector3(0, 6.4, 12.2);
    this.baseTarget = new THREE.Vector3(0, 0.9, -22);
    this._eye = this.baseEye.clone();
    this._target = this.baseTarget.clone();

    this.post = new PostFX(this.renderer);

    this.pixelRatio = 1;
    this.pixelRatioCap = 2;
    this.width = 1; this.height = 1;

    /* screen shake state */
    this.shake = 0;
    this.shakeDecay = 6.5;
    this.shakeEnabled = true;
    this._shakeSeed = Math.random() * 100;
    this._rollTarget = 0;
    this._roll = 0;
    this._dolly = 0;

    /* lens state: base focal length and the last one we pushed to the GPU */
    this.baseFov = 64;
    this._fov = 64;

    this._v = new THREE.Vector3();
    this._raycaster = new THREE.Raycaster();
    this._roadPlane = new THREE.Plane(new THREE.Vector3(0, 1, 0), 0);
    this._roadHit = new THREE.Vector3();
    this.resize();
  }

  /**
   * Neither of these forces a resize any more.
   *
   * `resize()` recomputes the backing-store scale from the new cap and does the
   * work only if it actually moved, because reassigning canvas.width — even to
   * the value it already holds — reallocates the drawing buffer, and
   * post.setSize would rebuild the scene target and all four bloom octaves with
   * it. That is a multi-frame stall, and it was being paid on every tier shift
   * and every settings apply, including the ones where nothing changed: on a
   * dpr-1 display all three tier caps resolve to the same 1.0.
   */
  setQuality(preset) {
    this.pixelRatioCap = preset.pixelRatioCap;
    this.post.enabled = preset.bloom;
    this.resize();
  }

  setBloomEnabled(on) {
    this.post.enabled = on;
  }

  resize(force = false) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.pixelRatioCap);
    if (!force && w === this.width && h === this.height && dpr === this.pixelRatio) return;

    this.width = w; this.height = h; this.pixelRatio = dpr;
    const portrait = h >= w;
    this.camera.aspect = w / h;
    this.baseFov = portrait ? clamp(58 + (h / w - 1.6) * 16, 58, 82) : 52;
    this.camera.fov = this.baseFov;
    this._fov = this.baseFov;
    this.camera.updateProjectionMatrix();

    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(w, h, false);
    this.post.setSize(w, h, dpr);
  }

  /** @param {number} amount 0..1 impact force */
  addShake(amount) {
    if (!this.shakeEnabled) return;
    this.shake = Math.min(1.35, this.shake + amount);
  }

  addRoll(amount) { this._rollTarget += amount; }
  addDolly(amount) { this._dolly += amount; }

  updateCamera(dt, songTime, sway) {
    const s = this.shake;
    this.shake = Math.max(0, s - s * this.shakeDecay * dt - dt * 0.05);

    const t = songTime * 47 + this._shakeSeed;
    const k = this.shake * this.shake; // quadratic falloff punches harder, ends cleaner
    const sx = (Math.sin(t * 1.7) + Math.sin(t * 4.3) * 0.5) * k * 0.42;
    const sy = (Math.sin(t * 2.9 + 1.3) + Math.sin(t * 6.1) * 0.45) * k * 0.34;
    const sz = Math.sin(t * 3.7 + 0.7) * k * 0.30;

    // Handheld drift. Four sines on frequencies with no common multiple, so the
    // path never visibly repeats over a five-minute toada; a single sine per
    // axis reads as a pendulum within about ten seconds. Amplitude is a couple
    // of centimetres at stage scale, well under the width of a note, so nothing
    // about the read of the highway changes — it only stops the frame from
    // being pinned to the pixel grid. Tied to the same setting as shake: a
    // player who turned motion off wants the rig locked, full stop.
    const hs = this.shakeEnabled ? 1 : 0;
    const hb = songTime + this._shakeSeed;
    const hx = (Math.sin(hb * 0.37) * 0.55 + Math.sin(hb * 0.83 + 2.1) * 0.26) * hs;
    const hy = (Math.sin(hb * 0.29 + 1.7) * 0.45 + Math.sin(hb * 0.71 + 0.4) * 0.21) * hs;

    this._roll = damp(this._roll, this._rollTarget, 9, dt);
    this._rollTarget = damp(this._rollTarget, 0, 4.5, dt);
    this._dolly = damp(this._dolly, 0, 5, dt);

    const eye = this._eye.copy(this.baseEye);
    eye.x += sx + sway * 0.55 + hx * 0.10;
    eye.y += sy + hy * 0.07;
    eye.z += sz - this._dolly;

    const tgt = this._target.copy(this.baseTarget);
    tgt.x += sx * 0.35 + sway * 1.1 + hx * 0.22;
    tgt.y += sy * 0.5 + hy * 0.16;

    this.camera.position.copy(eye);
    this.camera.lookAt(tgt);
    this.camera.rotation.z += this._roll + sx * 0.012 + hy * 0.0032;

    // Focal-length breathing. A dolly on its own just translates the camera,
    // which on a highway heading into the distance is nearly invisible; opening
    // the lens by a degree at the same moment stretches the perspective and is
    // what actually sells the hit. Real glass breathes when it racks, so this
    // is lens character rather than an invented effect. It peaks a little over
    // two degrees on the hardest possible hit, about 3% of the base focal
    // length: enough to feel, far too little to change how fast the notes
    // appear to approach, which would be a fairness problem rather than a
    // stylistic one.
    const fov = this.baseFov + this._dolly * 0.95 + this.shake * this.shake * 0.55;
    if (Math.abs(fov - this._fov) > 0.004) {
      this._fov = fov;
      this.camera.fov = fov;
      this.camera.updateProjectionMatrix();
    }
  }

  /** World → CSS pixels, for HUD popups anchored to 3D positions. */
  projectToScreen(x, y, z, out) {
    this._v.set(x, y, z).project(this.camera);
    out.x = (this._v.x * 0.5 + 0.5) * this.width;
    out.y = (-this._v.y * 0.5 + 0.5) * this.height;
    out.visible = this._v.z < 1;
    return out;
  }

  /** CSS pixels → the flat judgment plane in world space. */
  screenToRoad(clientX, clientY, out) {
    this._v.set(
      (clientX / Math.max(1, this.width)) * 2 - 1,
      1 - (clientY / Math.max(1, this.height)) * 2,
      0,
    );
    this._raycaster.setFromCamera(this._v, this.camera);
    const hit = this._raycaster.ray.intersectPlane(this._roadPlane, this._roadHit);
    if (!hit) return false;
    out.x = hit.x;
    out.y = hit.y;
    out.z = hit.z;
    return true;
  }

  render(time) {
    this.renderer.info.reset();
    this.post.render(this.scene, this.camera, time);
  }

  /**
   * On-device frame-cost measurement, in milliseconds.
   *
   *  Renders `frames` complete frames and brackets them with a 1-pixel
   *  readPixels. readPixels must flush the pipeline and stall until the result
   *  exists, so unlike gl.finish() (a no-op on several drivers) it genuinely
   *  waits for the GPU. Serialising CPU and GPU this way slightly OVER-states
   *  the cost versus normal pipelined rendering, which is the direction we want
   *  to be wrong in when choosing a quality tier.
   */
  benchmark(frames = 20) {
    const gl = this.renderer.getContext();
    const px = new Uint8Array(4);
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px);
    try {
      for (let i = 0; i < 6; i++) this.render(i * 0.016);   // warm
      sync();
      const t0 = performance.now();
      for (let i = 0; i < frames; i++) this.render(i * 0.016);
      sync();
      return (performance.now() - t0) / frames;
    } catch {
      return 0; // measurement unavailable — fall back to the heuristic
    }
  }

  dispose() {
    this.post.dispose();
    this.renderer.dispose();
  }
}
