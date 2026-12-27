import * as THREE from 'three';
import { iconSVG, loadSVG } from '../ui/BoiArt.js';
import { BEND_CHUNK } from './shaders.js';
import { HUE, INK, VEIL, glsl } from './toon.js';
import { buildBakedPlaneGeo } from './geometry.js';
import { JUDGE_Z, BATERIA_JUDGE_Z, FAR_Z, NEAR_Z, DRUM_ASPECT, highwayWidth } from './layout.js';

/**
 * CURINGA GATE — the wildcard cue, a street sign laid on the road.
 *
 * The pads sit in peripheral vision, so the cue also comes down the highway: the
 * pad itself, laid on a line across the road, with the same icon and the same two
 * states. A green plate with a gold glyph while it approaches, solid gold while a
 * tap would score. Both are centred on the cue, so they cross the judgment line
 * as the window opens. Position comes from (cueTime − songTime) × speed on the
 * GPU, like the notes.
 */

/** Half the plate, half the quad, in plate units: one across the road, more along it. */
const PLATE = 1.02, REACH = 1.45;
/** BATERIA notes all come down the middle, so there the plate stands on both sides of them. */
const BATERIA_X = 2.5;
const GLYPH_PX = 256;

export class CuringaGate {
  constructor(_theme, lanes = 4) {
    this.count = 0;
    this._dirty = false;
    this.width = highwayWidth(lanes);

    this.glyphs = this._paintGlyphs();

    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uSpeed: { value: 27 },
      uJudgeZ: { value: JUDGE_Z },
      uFarZ: { value: FAR_Z - 6 },
      uNearZ: { value: NEAR_Z },
      uWidth: { value: this.width },
      uAside: { value: 0 },
      tGlyph: { value: this.glyphs },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      ...VEIL,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aFx;
        attribute float aWin;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ;
        // highp in both stages, or the program does not link
        uniform highp float uWidth;
        varying highp vec2 vG;         // plate units from the cue, +y up-track
        varying float vFx, vFade, vPop, vHot;
        void main(){
          vFx = aFx;
          float rel = aTime - uSongTime;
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
            vPop = 0.0; vFade = 0.0; vHot = 0.0; vG = vec2(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
          vPop = pop;
          vHot = max(step(abs(rel), aWin), step(0.001, pop));

          // The flatter the road lies to the eye, the longer the plate: it stays square on screen.
          float dist = clamp(-z / 82.0, 0.0, 1.0);
          float along = ${DRUM_ASPECT.toFixed(2)} + 2.4 * dist;
          vG = vec2(position.x * uWidth, -position.z * ${(REACH * 2).toFixed(2)});
          vec3 p = vec3(vG.x, 0.045, z - vG.y * along * (1.0 + pop * 0.35));   // on the road, under the notes

          // The warning is the point: full strength from the horizon in...
          vFade = (1.0 - pop) * smoothstep(0.0, 0.05, 1.0 - dist);
          // ...and gone before it fills the lens. It holds through the scoring
          // window and has to reach zero by uNearZ, where the quad is culled.
          vFade *= 1.0 - smoothstep(2.2, 6.0, p.z - uJudgeZ);

          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tGlyph;
        uniform highp float uWidth;
        uniform float uAside;
        varying highp vec2 vG;
        varying float vFx, vFade, vPop, vHot;

        #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)

        const vec3 INK = ${glsl(INK)};
        const vec3 CREAM = ${glsl(HUE.cream)};
        const vec3 GOLD = ${glsl(HUE.gold)};
        const vec3 GOLD_LOW = vec3(0.66, 0.37, 0.04);
        const vec3 GREEN = ${glsl(HUE.green)};
        const float THICK = 0.17;

        float bmPlate(vec2 m){
          m = abs(m);
          return max(max(m.x, m.y) - ${PLATE.toFixed(2)}, (m.x + m.y - ${(PLATE * 2 - 0.36).toFixed(2)}) * 0.7071);
        }

        void main(){
          vec2 px = max(fwidth(vG), 0.002);
          highp vec2 m = vec2(vG.x - uAside * (vG.x < 0.0 ? -1.0 : 1.0), vG.y);
          m /= 1.0 + vPop * 0.30;            // stays inside the quad

          // the line: when to hit it. A gold beam across the street, with its own thickness.
          float ends = abs(vG.x) - uWidth * 0.5 + 0.60;
          float y = vG.y, tall = max(0.085, px.y * 0.7), rim = max(0.055, px.y * 1.1);
          float beam = COV(abs(y) - tall, px.y) * COV(ends, px.x);
          float edge = COV(max(y - tall, -y - tall - 0.07) - rim, px.y) * COV(ends - 0.06, px.x);
          vec3 col = mix(INK, mix(GOLD, CREAM, vHot), beam);

          // the plate: what to hit. The pad's own outline, corners cut, standing off the road.
          float aa = max(px.x, px.y) * 0.9, ink = max(0.085, aa);
          float d = bmPlate(m);
          float low = bmPlate(vec2(m.x, min(m.y + THICK, max(m.y, -0.5))));
          float hull = COV(min(d, low) - ink, aa);
          vec3 sign_ = mix(INK, GOLD_LOW, COV(low, aa));
          sign_ = mix(sign_, INK, COV(d - 0.03, aa));
          sign_ = mix(sign_, mix(GOLD, CREAM, vHot), COV(d + 0.03, aa));
          sign_ = mix(sign_, INK, COV(d + 0.13, aa));
          vec3 face = mix(GREEN, GOLD, vHot);
          vec2 t = texture2D(tGlyph, m / 1.62 + 0.5).rg;
          float glyph = smoothstep(0.35, 0.65, mix(t.r, t.g, step(0.5, vFx)));
          glyph *= step(max(abs(m.x), abs(m.y)), 0.80);
          face = mix(face, mix(GOLD, INK, vHot), glyph);
          sign_ = mix(sign_, face, COV(d + 0.18, aa));

          float a = max(edge, hull);
          col = mix(col, sign_, hull);
          float shade = COV(bmPlate(m - vec2(0.12, -0.22)), aa) * 0.42;
          col = mix(INK * shade, col, a);
          a = a + shade * (1.0 - a);
          if (a * vFade < 0.004) discard;
          gl_FragColor = vec4(col, a) * vFade;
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

  /** The pads' own icons, whistle in red and crowd in green, once the browser has decoded them. */
  _paintGlyphs() {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = GLYPH_PX;
    const c = canvas.getContext('2d', { alpha: false });
    const tex = new THREE.CanvasTexture(canvas);
    tex.colorSpace = THREE.NoColorSpace;
    tex.anisotropy = 8;
    c.globalCompositeOperation = 'lighter';
    for (const [name, ink] of [['whistle', '#f00'], ['crowd', '#0f0']]) {
      loadSVG(iconSVG(name).replaceAll('currentColor', ink), GLYPH_PX, GLYPH_PX).then((image) => {
        if (!image) return;
        c.drawImage(image, 0, 0, GLYPH_PX, GLYPH_PX);
        tex.needsUpdate = true;
      });
    }
    return tex;
  }

  /** The sign is the same on both sides. */
  setTheme() {}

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
    const bateria = style === 'bateria';
    this.uniforms.uJudgeZ.value = bateria ? BATERIA_JUDGE_Z : JUDGE_Z;
    this.uniforms.uAside.value = bateria ? BATERIA_X : 0;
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
    this.glyphs.dispose();
  }
}
