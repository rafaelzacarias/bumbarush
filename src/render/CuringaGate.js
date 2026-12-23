import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import { buildBakedPlaneGeo } from './geometry.js';
import { JUDGE_Z, BATERIA_JUDGE_Z, FAR_Z, NEAR_Z, highwayWidth } from './layout.js';

/**
 * CURINGA GATE — the wildcard cue, drawn on the road.
 *
 * The pads sit in peripheral vision, so the cue also comes down the highway as
 * a golden arch carrying the glyph of the pad it wants. Its bar and medallion
 * are centred on the cue: they cross the judgment line as the window opens.
 * Position comes from (cueTime − songTime) × speed on the GPU, like the notes.
 */

/** Depth of the quad, and how far its centre sits up-track of the cue. */
const GATE_L = 5.7;
const GATE_UP = 0.95;

/** Undoes the camera's foreshortening, so the medallion and glyph look round. */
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
        // highp in both stages, or the program does not link
        uniform highp float uWidth, uLen;
        varying highp vec2 vG;         // world units from the cue, +y up-track
        varying float vFx, vRel, vWin, vFade, vPop;
        void main(){
          vFx = aFx; vWin = aWin;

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
          if (alive < 0.5) {
            vPop = 0.0; vFade = 0.0; vG = vec2(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
          vPop = pop;

          vec3 p = position;
          vG = vec2(p.x * uWidth, -p.z * uLen + ${GATE_UP.toFixed(2)});
          p.x = vG.x;
          p.z = z - vG.y * (1.0 + pop * 0.5);
          p.y += 0.045;                      // on the road, under the notes

          // The warning is the point: full strength from the horizon in...
          float dist = clamp(-z / 82.0, 0.0, 1.0);
          vFade = (1.0 - pop) * smoothstep(0.0, 0.05, 1.0 - dist);
          // ...and gone before it fills the lens. It holds through the scoring
          // window and has to reach zero by uNearZ, where the quad is culled.
          vFade *= 1.0 - smoothstep(2.2, 6.0, p.z - uJudgeZ);

          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform highp float uWidth;
        varying highp vec2 vG;
        varying float vFx, vRel, vWin, vFade, vPop;

        #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)

        const vec3 CREAM = vec3(1.00, 0.95, 0.80);
        const vec3 GOLD  = vec3(0.90, 0.60, 0.17);
        const vec3 BRASS = vec3(0.50, 0.25, 0.06);
        const vec3 INK   = vec3(0.10, 0.03, 0.03);

        void main(){
          vec2 m = vec2(vG.x, vG.y / ${GLYPH_STRETCH.toFixed(2)});
          vec2 px = max(fwidth(m), 0.002);
          float mr = length(m);
          vec2 md = m / max(mr, 1e-3);
          float ma = dot(abs(md), px);

          float near = 1.0 - clamp(max(vRel, 0.0) / 3.2, 0.0, 1.0);
          float hot = max(1.0 - smoothstep(vWin * 0.55, vWin, abs(vRel)), vPop);

          vec3 col = vec3(0.0);
          float a = 0.0;

          /* The arch: a half ellipse springing from the rails, feathers of light
             fanned under it. cos(16θ) by angle doubling cuts the feathers. */
          float foot = uWidth * 0.5 - 0.30;
          float e = length(vec2(m.x / foot, m.y / 2.25));
          float ea = max(fwidth(e), 0.004);
          float up = COV(-m.y, px.y);
          float c = md.x * md.x - md.y * md.y;
          c = 2.0 * c * c - 1.0; c = 2.0 * c * c - 1.0; c = 2.0 * c * c - 1.0;
          float inside = up * COV(e - 0.80, ea);
          float feather = smoothstep(-0.95, 0.1, c) * inside;
          float quill = smoothstep(0.90, 1.0, c) * inside;
          col = mix(BRASS, GOLD, e * 0.75) * (0.55 + 0.45 * hot);
          a = inside * 0.30 + feather * (0.18 + 0.30 * e) + quill * 0.12;

          float arch = up * COV(abs(e - 0.93) - 0.050, ea);
          vec3 metal = mix(GOLD * 0.85, CREAM, clamp((e - 0.93) * 9.0 - m.x * 0.08, 0.0, 0.7));
          // festoon lamps strung along it
          float bulb = fract(m.x * 1.5) - 0.5;
          metal = mix(metal, CREAM, smoothstep(0.20, 0.08, abs(bulb)));
          float line = up * COV(abs(e - 0.93) - 0.075, ea);
          col = mix(col, INK, line); a = max(a, line * 0.9);
          col = mix(col, metal, arch);

          /* The bar: the cue itself, a woven band between two bright rules. */
          float by = abs(vG.y);
          float ba = px.y * ${GLYPH_STRETCH.toFixed(2)};
          float bar = COV(by - 0.62, ba);
          float weave = abs(fract(m.x * 1.25 + 0.5) - 0.5) * 2.0;
          vec3 band = mix(INK, GOLD, COV((by / 0.40 + weave - 0.92) * 0.36, max(px.x, ba)));
          float rule = COV(abs(by - 0.52) - 0.085, ba);
          band = mix(band, mix(GOLD, CREAM, step(0.0, vG.y) * 0.75 + hot * 0.25), rule);
          col = mix(col, band, bar);
          a = max(a, bar);

          // contact shadow, on the player's side of the bar
          float under = (1.0 - bar) * step(vG.y, 0.0) * smoothstep(1.25, 0.60, by) * 0.55;
          col *= 1.0 - step(a, under) * step(0.001, under);
          a = max(a, under);

          /* The medallion. While the window is live it flips to solid gold. */
          vec3 disc = mix(INK, mix(GOLD, CREAM, 0.35 + 0.25 * md.y), hot);
          float dApito = max(length(m + vec2(0.25, 0.0)) - 0.64, -m.x - 0.25);
          float dGalera = (abs(m.x) + abs(m.y) - 0.68) * 0.7071;
          float d = mix(dApito, dGalera, step(0.5, vFx));
          float ga = max(px.x, px.y) * 0.8;
          vec3 mark = mix(mix(GOLD, CREAM, clamp(0.70 + m.y * 0.6 - m.x * 0.3, 0.0, 1.0)), INK, hot);
          disc = mix(disc, mark, COV(d, ga));
          disc = mix(disc, mix(BRASS, GOLD, 0.6), COV(abs(mr - 0.90) - 0.022, ma) * (1.0 - hot));
          float lamp = 0.5 + 0.5 * dot(md, vec2(-0.628, 0.778));
          disc = mix(disc, mix(GOLD * 0.75, CREAM, lamp), COV(abs(mr - 1.06) - 0.075, ma));
          float medal = COV(mr - 1.19, ma);
          col = mix(col, mix(INK, disc, COV(mr - 1.135, ma)), medal);
          // live, the disc turns to light so the drums under it still show
          a = max(a, medal * (1.0 - hot * 0.35 * COV(mr - 0.98, ma) * (1.0 - COV(d, ga))));

          // the lamps at the feet of the arch
          float fd = length(vec2(abs(m.x) - foot, m.y));
          float flare = smoothstep(0.34, 0.10, fd);
          col = mix(col, CREAM, flare); a = max(a, flare);

          col *= 0.80 + near * 0.12 + hot * 0.16;
          // spending the cue throws a ring off the medallion
          float shock = smoothstep(0.16, 0.0, abs(mr - 1.1 - vPop * 2.0)) * step(0.001, vPop) * smoothstep(-1.2, -0.3, m.y);
          col = mix(col, CREAM, max(shock, vPop * 0.5));
          a = max(a, shock) * vFade;
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.geo = new THREE.BufferGeometry();
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;               // over the road, under the notes
  }

  setChart(chart) {
    const cues = chart.curinga || [];
    const n = cues.length;
    this.count = n;
    const vTotal = n * 4;

    const aTime = new Float32Array(vTotal);
    const aFx = new Float32Array(vTotal);
    const aWin = new Float32Array(vTotal);
    this._state = new Float32Array(vTotal * 2);

    const FX_ID = { apito: 0, galera: 1 };
    for (let i = 0; i < n; i++) {
      const v0 = i * 4;
      const time = cues[i].time;
      const fx = FX_ID[cues[i].fx] ?? 0;
      const win = cues[i].window;
      for (let c = 0; c < 4; c++) {
        const v = v0 + c;
        aTime[v] = time;
        aFx[v] = fx;
        aWin[v] = win;
      }
    }

    const old = this.geo;
    const { geo } = buildBakedPlaneGeo({
      rotateX: true,
      count: n,
      attributes: {
        aTime: { array: aTime, size: 1 },
        aFx: { array: aFx, size: 1 },
        aWin: { array: aWin, size: 1 },
        aState: { array: this._state, size: 2, dynamic: true },
      },
    });
    this.geo = geo;
    this.mesh.geometry = this.geo;
    // the geometry owns its own copy of the array, and that copy is what uploads
    this._state = geo.attributes.aState.array;
    this._dirty = false;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    old.dispose();
  }

  setStyle(style) {
    this.uniforms.uJudgeZ.value = style === 'bateria' ? BATERIA_JUDGE_Z : JUDGE_Z;
  }

  /** Blow the gate open — the cue has been spent. */
  consume(index, songTime) {
    if (!this._state || index < 0 || index >= this.count) return;
    const v0 = index * 4 * 2;
    for (let c = 0; c < 4; c++) {
      this._state[v0 + c * 2] = 1;
      this._state[v0 + c * 2 + 1] = songTime;
    }
    if (index < this._dirtyLo) this._dirtyLo = index;
    if (index > this._dirtyHi) this._dirtyHi = index;
    this._dirty = true;
  }

  update(songTime, speed, curveAmp, curveTwist) {
    const u = this.uniforms;
    u.uSongTime.value = songTime;
    u.uSpeed.value = speed;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      const attr = this.geo.attributes.aState;
      if (attr.addUpdateRange && this._dirtyHi >= this._dirtyLo) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(this._dirtyLo * 8, (this._dirtyHi - this._dirtyLo + 1) * 8);
      }
      attr.needsUpdate = true;
      this._dirty = false;
      this._dirtyLo = Infinity;
      this._dirtyHi = -1;
    }
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
  }
}
