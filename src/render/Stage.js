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
 */
export class Stage {
  constructor(canvas) {
    this.canvas = canvas;

    this.renderer = new THREE.WebGLRenderer({
      canvas,
      antialias: false,          // bloom + the note SDFs give us edge softness
      alpha: false,
      depth: true,
      stencil: false,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: false,
      failIfMajorPerformanceCaveat: false,
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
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

    this._v = new THREE.Vector3();
    this.resize();
  }

  setQuality(preset) {
    this.pixelRatioCap = preset.pixelRatioCap;
    this.post.enabled = preset.bloom;
    this.resize(true);
  }

  setBloomEnabled(on) {
    this.post.enabled = on;
    this.resize(true);
  }

  resize(force = false) {
    const w = window.innerWidth;
    const h = window.innerHeight;
    const dpr = Math.min(window.devicePixelRatio || 1, this.pixelRatioCap);
    if (!force && w === this.width && h === this.height && dpr === this.pixelRatio) return;

    this.width = w; this.height = h; this.pixelRatio = dpr;
    const portrait = h >= w;
    this.camera.aspect = w / h;
    this.camera.fov = portrait ? clamp(58 + (h / w - 1.6) * 16, 58, 82) : 52;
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

    this._roll = damp(this._roll, this._rollTarget, 9, dt);
    this._rollTarget = damp(this._rollTarget, 0, 4.5, dt);
    this._dolly = damp(this._dolly, 0, 5, dt);

    const eye = this._eye.copy(this.baseEye);
    eye.x += sx + sway * 0.55;
    eye.y += sy;
    eye.z += sz - this._dolly;

    const tgt = this._target.copy(this.baseTarget);
    tgt.x += sx * 0.35 + sway * 1.1;
    tgt.y += sy * 0.5;

    this.camera.position.copy(eye);
    this.camera.lookAt(tgt);
    this.camera.rotation.z += this._roll + sx * 0.012;
  }

  /** World → CSS pixels, for HUD popups anchored to 3D positions. */
  projectToScreen(x, y, z, out) {
    this._v.set(x, y, z).project(this.camera);
    out.x = (this._v.x * 0.5 + 0.5) * this.width;
    out.y = (-this._v.y * 0.5 + 0.5) * this.height;
    out.visible = this._v.z < 1;
    return out;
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
