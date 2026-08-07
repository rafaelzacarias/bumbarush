import * as THREE from 'three';
import { BEND_CHUNK, SDF_CHUNK } from './shaders.js';
import { JUDGE_Z, FAR_Z, NEAR_Z, highwayWidth } from './layout.js';

/**
 * ============================================================================
 *  CURINGA GATE — the wildcard cue, painted on the road
 * ============================================================================
 *
 *  The pads live on the right rail, in peripheral vision, and they only start
 *  glowing 1.25 s before the cue. That is enough to react to and not enough to
 *  prepare for, which is why the wildcards were easy to miss entirely: nothing
 *  about them was ever in the place the player is actually looking.
 *
 *  So the cue is also a gate across the highway. It scrolls in from the horizon
 *  like everything else, carries the glyph of the pad it wants, and crosses the
 *  judgment line at the exact instant the window opens. By then the player has
 *  had the whole length of the road to see it coming.
 *
 *  Position is derived on the GPU from (cueTime − songTime) × speed, the same
 *  expression Notes uses and reading the same uSongTime, so the gate cannot
 *  drift out of step with either the notes or the judge.
 */

/** Depth of the band along the track. Wide enough to carry a readable glyph. */
const GATE_L = 5.0;

/**
 * The road is seen from about 28° above, so anything painted flat on it arrives
 * squashed along the track. The glyph is stretched to compensate, for the same
 * reason and by roughly the same amount as the drum heads at the judgment line.
 */
const GLYPH_STRETCH = 1.5;

export class CuringaGate {
  constructor(theme, lanes = 4) {
    this.count = 0;
    this._dirty = false;
    this.width = highwayWidth(lanes);

    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uSpeed: { value: 27 },
      uJudgeZ: { value: JUDGE_Z },
      uFarZ: { value: FAR_Z - 6 },
      uNearZ: { value: NEAR_Z },
      uWidth: { value: this.width },
      uLen: { value: GATE_L },
      uGold: { value: new THREE.Color(0xffce4d) },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aFx;
        attribute float aWin;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ;
        // highp in both stages: the fragment declares "precision mediump float",
        // and GLSL refuses to link a program whose uniform precisions disagree.
        // Same trap BEND_CHUNK documents for uSongTime.
        uniform highp float uWidth, uLen;
        varying vec2 vUv;
        varying float vFx, vRel, vWin, vFade, vPop;
        void main(){
          vUv = uv; vFx = aFx; vWin = aWin;

          float rel = aTime - uSongTime;
          vRel = rel;
          float z = uJudgeZ - rel * uSpeed;

          // Spending the cue consumes the gate: it blows open at the judgment
          // line rather than sliding on past, which would read as a cue still
          // waiting to be played.
          float pop = 0.0;
          float alive = 1.0;
          if (aState.x > 0.5) {
            pop = clamp((uSongTime - aState.y) / 0.3, 0.0, 1.0);
            alive = 1.0 - step(0.999, pop);
            z = uJudgeZ;
          }
          alive *= step(uFarZ, z) * step(z, uNearZ);
          vPop = pop;

          vec3 p = position;
          p.x *= uWidth * alive;
          p.z *= uLen * (1.0 + pop * 0.7) * alive;
          p.z += z;
          p.y += 0.045;                      // on the road, under the notes

          float dist = clamp(-z / 82.0, 0.0, 1.0);
          // Reaches full strength almost immediately after spawning. The whole
          // point of the gate is the warning, so the far end of the road is
          // where it has to be legible, not where it is allowed to be faint.
          vFade = (1.0 - pop) * smoothstep(0.0, 0.05, 1.0 - dist);

          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        uniform vec3 uGold;
        uniform highp float uWidth, uLen;
        varying vec2 vUv;
        varying float vFx, vRel, vWin, vFade, vPop;

        void main(){
          float ax = vUv.x - 0.5;            // across the road
          float az = vUv.y - 0.5;            // along it; +uv.y is away from the player

          /* Glyph space: isotropic in world units, then stretched along the
             track to undo the camera's foreshortening. The shapes are the ones
             printed on the pads, so the gate names the pad it wants without a
             word of text. */
          vec2 g = vec2(ax * (uWidth / uLen), az / ${GLYPH_STRETCH.toFixed(2)});

          float r = 0.30;
          float dApito = max(length(g) - r, -g.x - 0.02);          // half disc  = ◗
          float dGalera = abs(g.x) + abs(g.y) - r * 1.12;          // diamond    = ◆
          float dRiff = min(min(                                   // zigzag     = ⌁
            bmSeg(g, vec2(-0.30, 0.15), vec2(-0.02, -0.11)),
            bmSeg(g, vec2(-0.02, -0.11), vec2(0.02, 0.11))),
            bmSeg(g, vec2(0.02, 0.11), vec2(0.30, -0.15))) - 0.052;
          float d = mix(mix(dApito, dGalera, step(0.5, vFx)), dRiff, step(1.5, vFx));
          float glyph = smoothstep(0.024, -0.008, d);

          // the band itself, its leading/trailing rules, and the gate posts
          float wash = 1.0 - smoothstep(0.24, 0.5, abs(az));
          float rule = smoothstep(0.39, 0.5, abs(az));
          float post = smoothstep(0.38, 0.5, abs(ax)) * (1.0 - smoothstep(0.46, 0.5, abs(az)));

          /* Two separate signals. The first is the anticipation, and it is only
             a modest boost: the gate is already bold at the horizon, because a
             warning that fades in as it arrives is not a warning. The second is
             the window itself, a hard edge rather than a ramp because it marks
             400 ms the player has to hit. */
          float near = 1.0 - clamp(max(vRel, 0.0) / 3.2, 0.0, 1.0);
          float hot = 1.0 - smoothstep(vWin * 0.55, vWin, abs(vRel));

          vec3 col = mix(uGold, vec3(1.0, 0.97, 0.86), max(hot, vPop) * 0.85);

          float a = wash * 0.22
                  + rule * (0.70 + near * 0.30)
                  + post * (0.62 + near * 0.38)
                  + glyph * (0.88 + near * 0.12);
          a *= (0.85 + hot * 0.45) * vFade;
          a += glyph * hot * 0.30;
          if (a < 0.004) discard;

          gl_FragColor = vec4(col * (1.05 + near * 0.25 + hot * 0.45), min(a, 1.0));
        }
      `,
    });

    this.geo = this._makeGeo();
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;               // over the road, under the notes
  }

  /**
   * Fresh geometry per chart, base attributes and all — three.js caches an
   * InstancedBufferGeometry's instance ceiling on first draw and never raises
   * it, so a reused geometry silently clamps every later song to the first
   * one's cue count.
   */
  _makeGeo() {
    const base = new THREE.PlaneGeometry(1, 1, 1, 1);
    base.rotateX(-Math.PI / 2);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    geo.instanceCount = 0;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    return geo;
  }

  setChart(chart) {
    const cues = chart.curinga || [];
    const n = cues.length;
    this.count = n;

    const aTime = new Float32Array(n);
    const aFx = new Float32Array(n);
    const aWin = new Float32Array(n);
    this._state = new Float32Array(n * 2);

    const FX_ID = { apito: 0, galera: 1, riff: 2 };
    for (let i = 0; i < n; i++) {
      aTime[i] = cues[i].time;
      aFx[i] = FX_ID[cues[i].fx] ?? 0;
      aWin[i] = cues[i].window;
    }

    const old = this.geo;
    this.geo = this._makeGeo();
    this.geo.setAttribute('aTime', new THREE.InstancedBufferAttribute(aTime, 1));
    this.geo.setAttribute('aFx', new THREE.InstancedBufferAttribute(aFx, 1));
    this.geo.setAttribute('aWin', new THREE.InstancedBufferAttribute(aWin, 1));
    this.geo.setAttribute('aState', new THREE.InstancedBufferAttribute(this._state, 2));
    this.geo.instanceCount = n;
    this.mesh.geometry = this.geo;
    old.dispose();
  }

  /** Blow the gate open — the cue has been spent. */
  consume(index, songTime) {
    if (!this._state || index < 0 || index >= this.count) return;
    this._state[index * 2] = 1;
    this._state[index * 2 + 1] = songTime;
    this._dirty = true;
  }

  update(songTime, speed, curveAmp, curveTwist) {
    const u = this.uniforms;
    u.uSongTime.value = songTime;
    u.uSpeed.value = speed;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      this.geo.attributes.aState.needsUpdate = true;
      this._dirty = false;
    }
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
  }
}
