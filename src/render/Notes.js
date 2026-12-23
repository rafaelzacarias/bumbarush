import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import { buildBakedPlaneGeo } from './geometry.js';
import {
  LANE_W, JUDGE_Z, BATERIA_JUDGE_Z, FAR_Z, NEAR_Z, laneX,
  BATERIA_NOTE_SCALE_X, BATERIA_NOTE_SCALE_Z, BATERIA_ZONE_SCALE, noteKeyScale,
} from './layout.js';

/**
 * NOTES — lacquered drum tokens, two draw calls for the whole chart.
 *
 * Every position is derived on the GPU from (noteTime − songTime) × speed, off
 * the same clock the judge reads. JS touches the buffers only when a note
 * changes state.
 */

const NOTE_W = LANE_W * 0.78;
/** Stretched along the track to undo most of the camera's foreshortening. */
const NOTE_L = NOTE_W * 1.36;
/** A token wider than this touches the lane divider and the lanes stop reading. */
const NOTE_W_MAX = LANE_W * 0.9;

/**
 * Token radius as a fraction of its nominal width. layout.js sizes the BATERIA
 * drum from the same two numbers (0.455 × 1.08), so they move together or not
 * at all.
 */
const TOKEN_R = 0.455 * 1.08;

/** The hold quad is wider than the cord, so its glow has road to die out over. */
const HOLD_PAD = 1.3;

/* state ids shared with the gameplay layer */
export const NS = { PENDING: 0, HIT: 1, MISS: 2, HOLDING: 3, DROPPED: 4 };

/**
 * Two materials, not one material in two hues: ruby lacquer under gold leaf, and
 * sapphire enamel under polished silver. These are the values the shader WRITES
 * (what the composite then grades), so they are deliberately not THREE.Colors.
 * hot / body are indexed by face: 0 tap, 1 hold, 2 swipe, 3 hoop (aro).
 */
const LACQUER = {
  garantido: {
    cold: 0,
    hot: [[0.80, 0.23, 0.11], [0.98, 0.66, 0.20], [0.96, 0.47, 0.12], [0.94, 0.47, 0.13]],
    body: [[0.58, 0.07, 0.12], [0.70, 0.31, 0.05], [0.72, 0.20, 0.06], [0.68, 0.19, 0.06]],
    rimHi: [1.0, 0.97, 0.88],
    rimLo: [0.80, 0.50, 0.20],
    ink: [0.09, 0.012, 0.03],
  },
  caprichoso: {
    cold: 1,
    hot: [[0.17, 0.54, 0.84], [0.62, 0.92, 0.98], [0.24, 0.80, 0.94], [0.24, 0.82, 0.94]],
    body: [[0.06, 0.24, 0.68], [0.20, 0.52, 0.76], [0.05, 0.40, 0.74], [0.05, 0.42, 0.74]],
    rimHi: [0.94, 0.99, 1.0],
    rimLo: [0.42, 0.58, 0.78],
    ink: [0.012, 0.03, 0.09],
  },
};
const vec = (a) => new THREE.Vector3(...a);

export class Notes {
  constructor(theme) {
    this.theme = theme;
    this.count = 0;
    this.holdCount = 0;
    this._dirty = false;
    this._holdDirty = false;
    this.style = 'classic';
    this._keyScale = 1;

    const common = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uSpeed: { value: 27 },
      uJudgeZ: { value: JUDGE_Z },
      uFarZ: { value: FAR_Z - 6 },
      uNearZ: { value: NEAR_Z },
      uPulse: { value: 0 },
      uCold: { value: 0 },
      uHot: { value: LACQUER.garantido.hot.map(vec) },
      uBody: { value: LACQUER.garantido.body.map(vec) },
      uRimHi: { value: vec(LACQUER.garantido.rimHi) },
      uRimLo: { value: vec(LACQUER.garantido.rimLo) },
      uInk: { value: vec(LACQUER.garantido.ink) },
    };
    this.uniforms = common;

    /* ---- tokens ----------------------------------------------------- */
    this.tileGeo = new THREE.BufferGeometry();
    this._tileVerts = 4;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this._holdDirtyLo = Infinity;
    this._holdDirtyHi = -1;

    this.tileMat = new THREE.ShaderMaterial({
      defines: { BM_BATERIA: 0 },
      uniforms: { ...common, uNoteW: { value: NOTE_W }, uNoteL: { value: NOTE_L } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aX;
        attribute float aType;
        attribute float aBig;
        attribute float aDir;
        attribute float aZone;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW, uNoteL;
        uniform vec3 uHot[4], uBody[4];
        varying highp vec2 vQ;
        varying vec4 vKind;      // type, big, dir, zone
        varying vec4 vFx;        // hit progress, drained, token scale, fade
        varying vec3 vHot, vBody;
        void main(){
          vKind = vec4(aType, aBig, aDir, aZone);
          float z = uJudgeZ - (aTime - uSongTime) * uSpeed;

          float st = aState.x;
          float age = clamp((uSongTime - aState.y) / 0.17, 0.0, 1.0);
          float pop = 0.0, sink = 0.0, alive = 1.0;
          // past the last scoring window the token is already dead: say so
          float drain = smoothstep(0.0, 0.035, uSongTime - aTime - 0.138 - step(1.5, aType) * 0.03);
          if (st > 2.5) alive = 0.0;                     // the cord carries it now
          else if (st > 1.5) { sink = age; drain = 1.0; alive = 1.0 - step(0.999, age); }
          else if (st > 0.5) {
            pop = max(age, 0.001);
            drain = 0.0;
            alive = 1.0 - step(0.999, age);
            z = uJudgeZ;
          }
          alive *= step(uFarZ, z) * step(z, uNearZ);
          if (alive < 0.5) {
            vQ = vec2(0.0); vFx = vec4(0.0); vHot = vec3(0.0); vBody = vec3(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }

          float punch = 1.0 - pow(1.0 - pop, 4.0);
          float hit = step(0.0005, pop);
          float scale = 1.0 + 0.10 * punch - 0.22 * sink;

          int face = int(aType + 0.5);
      #if BM_BATERIA
          if (aZone > 0.5) face = 3;
      #endif
          vHot = uHot[face];
          vBody = uBody[face];

          /* Token space: 1.0 is the token's edge and +y faces the player. The
             quad hugs the art — side wall and shadow both fall toward the
             player, so it is offset that way — and opens only for a strike. */
          vec2 corner = position.xz * 2.0;
          vec2 q = corner * vec2(1.20, 1.21) + vec2(0.0, 0.11);
          q = mix(q, corner * (1.32 + punch * 0.46), hit);
          vQ = q;

          vec2 size = vec2(uNoteW, uNoteL) * ${TOKEN_R.toFixed(4)};
      #if BM_BATERIA
          // every note must fit the one target it asks for: no outline changes here
          size *= vec2(${BATERIA_NOTE_SCALE_X.toFixed(3)}, ${BATERIA_NOTE_SCALE_Z.toFixed(3)})
                * (1.0 + aZone * ${(BATERIA_ZONE_SCALE - 1).toFixed(2)});
      #else
          size *= 1.0 + aBig * vec2(0.12, 0.20);
      #endif

          float dist = clamp(-z / 82.0, 0.0, 1.0);
      #if !BM_BATERIA
          // the far road is almost edge-on: hold the token a few pixels tall there
          size.y *= 1.0 + 0.45 * dist * dist;
      #endif
          vec3 p = vec3(aX + q.x * size.x, 0.075, z + q.y * size.y);
      #if !BM_BATERIA
          p.y += aBig * 0.025;
      #endif

          vFx = vec4(pop, drain, scale, smoothstep(0.0, 0.05, 1.0 - dist) * (1.0 - sink * sink));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uRimHi, uRimLo, uInk;
        uniform float uPulse, uCold;
        varying highp vec2 vQ;
        varying vec4 vKind;
        varying vec4 vFx;
        varying vec3 vHot, vBody;

        // coverage of a signed distance, d < 0 inside, over a footprint of a
        #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)

        float heart(vec2 p){
          p.x = abs(p.x);
          return length(vec2(p.x, p.y + 0.16 - 0.72 * sqrt(p.x))) - 1.0;
        }
        float star(vec2 p){
          const vec2 k1 = vec2(0.809017, -0.587785);
          const vec2 k2 = vec2(-0.809017, -0.587785);
          p.x = abs(p.x);
          p -= 2.0 * max(dot(k1, p), 0.0) * k1;
          p -= 2.0 * max(dot(k2, p), 0.0) * k2;
          p.x = abs(p.x);
          p.y -= 1.16;
          const vec2 ba = vec2(0.587785, 0.809017) * 0.52 - vec2(0.0, 1.0);
          float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, 1.16);
          return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
        }

        void main(){
          /* One pixel in token units, per axis. Far notes are a few pixels tall,
             so every edge and every minimum line width is measured in it. */
          vec2 px = fwidth(vQ) / vFx.z;
          vec2 q = vQ / vFx.z;
          float r = length(q);
          vec2 rd = q / max(r, 1e-3);
          float aa = max(dot(abs(rd), px), 0.004);
          float det = 1.0 - smoothstep(0.07, 0.20, px.y);
          float big = vKind.y;
          float key = dot(rd, vec2(-0.628, -0.778));   // +1 faces the shared lamp

          bool arrow = vKind.x > 1.5;
          bool hoop = false;
      #if BM_BATERIA
          hoop = vKind.w > 0.5;
      #endif

          // cos(16θ) by angle doubling: feather cells without an atan
          float c16 = 1.0;
          if (big > 0.5 || hoop || vFx.x > 0.0) {
            c16 = rd.x * rd.x - rd.y * rd.y;
            c16 = 2.0 * c16 * c16 - 1.0;
            c16 = 2.0 * c16 * c16 - 1.0;
            c16 = 2.0 * c16 * c16 - 1.0;
          }

          vec3 col = uInk;
          float a;

          float body = 0.0;
          if (!arrow || hoop) {
            float d = r - 1.0;
            float wall = length(q - vec2(0.0, 0.15)) - 1.0;
            float rimW = max(0.13 + big * 0.02, aa * 0.9);

            // side wall, then the dark keyline that separates stacked tokens
            col = mix(col, vBody * 0.62, COV(wall + 0.03, aa) * det);
            col = mix(col, uRimLo, COV(abs(wall + 0.045) - 0.016, aa) * det * 0.75);
            body = COV(min(d, wall) - 0.055, aa);

            if (hoop) {
              float band = abs(r - 0.80);
              float inner = COV(0.55 - r, aa);
              vec3 ring = mix(vHot, vBody, smoothstep(0.05, 0.19, band));
              // rope lacing over the outer shoulder
              ring *= 1.0 - 0.42 * smoothstep(-0.35, -0.75, c16) * smoothstep(0.84, 0.88, r) * det;
              ring *= 1.0 + 0.30 * key * smoothstep(0.02, 0.12, band);
              if (big > 0.5) {
                float plume = smoothstep(-0.92, -0.55, c16);
                ring = mix(uRimLo * 0.5, uRimHi, mix(1.0, plume, det) * (0.60 + 0.40 * smoothstep(0.66, 0.84, r)));
                ring = mix(ring, vHot, smoothstep(0.085, 0.05, abs(r - 0.80)) * smoothstep(-0.1, 0.5, c16) * det);
                ring = mix(ring, vHot, COV(r - 0.655, aa));
              } else {
                ring = mix(ring, uRimHi, COV(band - max(0.040, aa * 0.45), aa));
              }
              col = mix(col, ring, COV(band - 0.175, aa));
              // open centre: just enough veil to keep the road out of the ring
              body *= mix(0.42, 1.0, inner);
            } else {
              float f = r / (1.0 - rimW);
              vec3 face = mix(vHot, vBody, smoothstep(0.05, 0.80, f));
              face *= 1.0 - 0.50 * smoothstep(0.55, 1.0, f);
              // light pools on the side away from the lamp, as it does in a jewel
              face = mix(face, vHot, smoothstep(0.50, 0.86, f) * smoothstep(0.1, 1.0, -key) * 0.9);

              if (big > 0.5) {
                // a crown of feathers between two rims
                float plume = smoothstep(-0.92, -0.55, c16);
                vec3 crown = mix(uRimLo * 0.55, uRimHi, plume * (0.55 + 0.45 * smoothstep(0.58, 0.80, r)));
                crown = mix(crown, vHot, smoothstep(0.075, 0.04, abs(r - 0.70)) * smoothstep(0.0, 0.5, c16) * det);
                face = mix(face, crown, COV(0.56 - r, aa));
                face = mix(face, uInk, COV(abs(r - 0.545) - 0.022, aa) * det);
              }

              if (vKind.x > 0.5) {
                // hold: a pearl in a groove, the knot the cord is tied to
                face = mix(face, uInk, COV(abs(r - 0.50) - 0.055, aa) * det * 0.9);
                face = mix(face, uRimHi, COV(r - 0.30, aa));
              } else {
                float s = 0.36 - big * 0.06;
                vec2 m = vec2(q.x, -q.y * 0.86) / s;
                float md = (uCold > 0.5 ? star(m) : heart(m)) * s;
                float mark = mix(smoothstep(0.62, 0.20, r), COV(md, px.x), det);
                face = mix(face, uInk, COV(md - 0.05, px.x) * det * 0.55);
                face = mix(face, uRimHi, mark);
              }

              // the one crisp reflection, up-key, inside the rim
              float glint = COV(abs(r - 0.70) - 0.032, aa) * smoothstep(0.74, 0.93, key);
              face = mix(face, vec3(1.0), glint * det * (1.0 - big) * 0.85);

              // bevelled metal: the outer slope takes the lamp, the inner one opposes it
              float t = -d / rimW;
              float slope = t < 0.5 ? key : -key;
              vec3 metal = mix(uRimLo, uRimHi, clamp(0.62 + 0.62 * slope + (1.0 - det) * 0.5, 0.0, 1.0));
              col = mix(col, face, COV(d + rimW + 0.03, aa));
              col = mix(col, metal, COV(d, aa) * COV(-d - rimW, aa));
            }
          }

          if (arrow) {
            vec2 g = abs(vKind.z) > 0.5 ? vec2(q.x * vKind.z, q.y) : vec2(-q.y, q.x);
            float fit = hoop ? 1.9 : 1.0;
            g *= fit;
            float ga = max((px.x + px.y * 0.62) * 0.85 * fit, 0.004);
            float s = g.x + 0.62 * abs(g.y);
            float side = abs(g.y) - 0.92;
            float d = max(max(s - 1.0, -0.44 - s) * 0.85, side);
            float s2 = g.x + 0.62 * abs(g.y - 0.13);
            float wall = max(max(s2 - 1.0, -0.44 - s2) * 0.85, abs(g.y - 0.13) - 0.92);
            float hull = COV(min(d, wall) - 0.06, ga);

            // a white blade leading, a coloured one chasing it
            float gap = max(0.05, ga * 0.4);
            float facet = COV(-q.y, px.y);          // folded metal: the near half is in shade
            vec3 blade = mix(vBody * 0.8, vHot, smoothstep(-0.44, 0.05, s)) * (1.12 - 0.34 * facet);
            blade = mix(blade, uInk, COV(abs(s - 0.16) - gap, ga));
            blade = mix(blade, mix(uRimHi, uRimLo, facet * 0.30 * det), COV(0.16 + gap - s, ga));
            vec3 arrowCol = mix(uInk, vBody * 0.42, COV(wall + 0.035, ga) * det);
            arrowCol = mix(arrowCol, blade, COV(d, ga));
            col = mix(col, arrowCol, hull);
            body = max(body, hull);
          }

          col *= 0.95 + uPulse * 0.10;

          // contact shadow, thrown away from the lamp
          float sh = length(vQ - vec2(0.05, 0.16));
          float shade = smoothstep(1.16, 0.80, sh) * 0.62;
          a = body + shade * (1.0 - body);
          col = mix(vec3(0.0), col, body / max(a, 1e-3));

          col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))) * 0.42, vFx.y);

          if (vFx.x > 0.0) {
            // struck: flash white, let go of the rim, gone in 170 ms
            float pop = vFx.x;
            float b = 1.0 - pop; b = 1.0 - b * b * b * b;
            float flash = 1.0 - smoothstep(0.0, 0.55, pop);
            col = mix(col, vec3(1.0), flash * mix(0.85, 0.45, smoothstep(0.2, 0.9, r)));
            a = body * (1.0 - smoothstep(0.05, 0.38, pop));
            float rr = length(vQ);
            float R = 1.0 + b * 0.56;
            // the ring opens into plumes: long and soft outside, crisp inside
            float plume = 0.5 + 0.5 * c16;
            float out1 = mix(0.16, 0.05 + 0.15 * plume, b);
            float ring = smoothstep(-0.05, 0.0, rr - R) * smoothstep(out1, 0.0, rr - R);
            ring *= mix(1.0, 0.45 + 0.55 * plume, b);
            float fx = clamp(ring * 1.3 * (1.0 - pop * pop) + smoothstep(1.1, 0.0, rr) * flash * 0.7, 0.0, 1.0);
            float o = fx + a * (1.0 - fx);
            col = mix(col, mix(vHot, vec3(1.0), clamp(1.15 - pop, 0.0, 1.0)), fx / max(o, 1e-3));
            a = o;
          }

          a *= vFx.w;
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.tileMesh = new THREE.Mesh(this.tileGeo, this.tileMat);
    this.tileMesh.frustumCulled = false;
    this.tileMesh.renderOrder = 4;

    /* ---- hold cords --------------------------------------------------- */
    // uv.y 0..1 maps to z 0..1 along the tail
    this.holdGeo = new THREE.BufferGeometry();
    this._holdVerts = 30;

    this.holdMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uNoteW: { value: NOTE_W * 0.62 } },
      transparent: true,
      depthWrite: false,
      premultipliedAlpha: true,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aDur;
        attribute float aX;
        attribute float aBig;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW;
        uniform vec3 uHot[4], uBody[4];
        varying highp float vU;
        varying highp vec2 vAlong;   // world units from the head, and from the tail
        varying vec4 vFx;        // fade, held, dead, distance to the drum
        varying vec3 vHot, vBody;
        void main(){
          float st = aState.x;
          float age = uSongTime - aState.y;
          float held = step(2.5, st) * step(st, 3.5);
          float over = step(0.5, st) * (1.0 - held);     // finished, missed or dropped
          float dead = step(1.5, st) * over;
          float life = 1.0 - over * smoothstep(0.0, mix(0.22, 0.42, dead), age);

          // the drum eats the cord: only what is still ahead of the line is drawn
          float along = mix(clamp((uSongTime - aTime) / aDur, 0.0, 1.0), 1.0, uv.y);
          float ahead = (aTime + along * aDur - uSongTime) * uSpeed;
          float z = uJudgeZ - ahead;
          vHot = uHot[1];
          vBody = uBody[0];
          if (life <= 0.0 || z < uFarZ || uSongTime > aTime + aDur + 0.45) {
            vU = 0.0; vAlong = vec2(0.0); vFx = vec4(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }

          vU = position.x * ${(HOLD_PAD * 2).toFixed(2)};
          vAlong = vec2(along, 1.0 - along) * aDur * uSpeed;
          float w = uNoteW * (1.0 + aBig * 0.25) * (1.0 + held * 0.30) * mix(1.0, life, dead);
          vec3 p = vec3(aX + position.x * w * ${HOLD_PAD.toFixed(2)}, 0.05, z);

          float dist = clamp(-z / 82.0, 0.0, 1.0);
          vFx = vec4(smoothstep(0.0, 0.05, 1.0 - dist) * life, held, dead, ahead);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uRimHi, uInk;
        uniform highp float uSongTime;
        uniform float uPulse;
        varying highp float vU;
        varying highp vec2 vAlong;
        varying vec4 vFx;
        varying vec3 vHot, vBody;
        void main(){
          // the far end is spliced to a point rather than sawn off
          float au = abs(vU) + max(0.0, 1.0 - vAlong.y * 0.55);
          float melt = smoothstep(0.0, 0.7, vFx.w);
          float held = vFx.y;
          float det = 1.0 - smoothstep(0.10, 0.34, fwidth(vU));

          // two strands, crossing twice a turn; whichever is on top hides the other
          highp float ph = vAlong.x * 1.9;
          float sw = sin(ph), over = cos(ph);
          float s = over > 0.0 ? sw : -sw;
          float topD = abs(vU - s * 0.50) / 0.40;
          float lowD = abs(vU + s * 0.50) / 0.40;
          float top = smoothstep(1.0, 0.82, topD), low = smoothstep(1.0, 0.82, lowD);
          float topL = sqrt(max(0.0, 1.0 - topD * topD)), lowL = sqrt(max(0.0, 1.0 - lowD * lowD));
          vec3 A = over > 0.0 ? vHot : vBody * 1.15;
          vec3 B = over > 0.0 ? vBody * 1.15 : vHot;
          vec3 braid = B * B * low * (0.35 + 0.35 * lowL) * smoothstep(0.95, 1.5, topD);
          braid = mix(braid, mix(A * A * 0.55, A, topL * topL), top);
          vec3 plain = mix(vBody, vHot, smoothstep(0.75, 0.0, au)) * smoothstep(1.0, 0.7, au);
          vec3 col = mix(plain, braid, det);
          float rope = mix(1.0, max(top, low), det) * smoothstep(1.0, 0.86, au);
          col *= smoothstep(1.0, 0.86, au);

          // light running down the cord into the drum
          highp float flow = fract(vAlong.x * 0.13 + uSongTime * (1.6 + held * 2.6));
          float bead = smoothstep(0.0, 0.10, flow) * smoothstep(0.75, 0.10, flow);
          col *= 1.0 + bead * (0.55 + held * 0.55);
          col += uRimHi * bead * top * topL * topL * step(0.0, over) * (0.12 + held * 0.22);

          float bed = smoothstep(1.04, 0.92, au);
          float glow = smoothstep(1.30, 0.55, au);
          float edge = smoothstep(0.13, 0.0, abs(au - 1.02));
          col += vHot * vHot * edge * (0.40 + held * 0.6);
          col += vHot * vHot * glow * glow * (0.05 + held * 0.30);
          // while held, the last stretch burns white into the head
          float feed = held * exp(-max(vFx.w, 0.0) * 0.8);
          col += uRimHi * smoothstep(0.85, 0.0, au) * feed * 0.75;
          col *= 0.92 + uPulse * 0.14;

          float a = max(bed * 0.78, max(rope, edge * 0.8));
          float ash = dot(col, vec3(0.3, 0.59, 0.11)) * 0.38;
          col = mix(col, vec3(ash), vFx.z);
          gl_FragColor = vec4(max(col, uInk * bed), a) * (vFx.x * melt);
        }
      `,
    });

    this.holdMesh = new THREE.Mesh(this.holdGeo, this.holdMat);
    this.holdMesh.frustumCulled = false;
    this.holdMesh.renderOrder = 3;

    this.setTheme(theme);
    this.group = new THREE.Group();
    this.group.add(this.holdMesh, this.tileMesh);
  }

  /**
   * Grow the gems with the player's key-size setting.
   *
    * BATERIA uses the same curve as its target so their silhouettes still meet
    * at every setting. Classic remains capped at 0.9 lanes: a gem that reaches
    * the lane divider makes four lanes look like one strip.
   */
  setKeyScale(scale) {
    this._keyScale = scale || 1;
    const s = noteKeyScale(this._keyScale);
    const w = this.style === 'bateria'
      ? NOTE_W * s
      : Math.min(NOTE_W_MAX, NOTE_W * s);
    this.tileMat.uniforms.uNoteW.value = w;
    this.tileMat.uniforms.uNoteL.value = NOTE_L * s;
    this.holdMat.uniforms.uNoteW.value = w * 0.62;
  }

  setStyle(style) {
    this.style = style === 'bateria' ? 'bateria' : 'classic';
    const value = this.style === 'bateria' ? 1 : 0;
    this.uniforms.uJudgeZ.value = value === 1 ? BATERIA_JUDGE_Z : JUDGE_Z;
    if (this.tileMat.defines.BM_BATERIA !== value) {
      this.tileMat.defines.BM_BATERIA = value;
      this.tileMat.needsUpdate = true;
    }
    this.setKeyScale(this._keyScale);
  }

  /** Build instance buffers for a chart. Called once per song load. */
  setChart(chart) {
    const notes = chart.notes;
    const n = notes.length;
    this.count = n;
    const tv = 4;
    this._tileVerts = tv;

    const aTime = new Float32Array(n * tv);
    const aX = new Float32Array(n * tv);
    const aType = new Float32Array(n * tv);
    const aBig = new Float32Array(n * tv);
    const aDir = new Float32Array(n * tv);
    const aZone = new Float32Array(n * tv);
    const aState = new Float32Array(n * tv * 2);

    const bateria = this.style === 'bateria';
    const bateriaSwipes = bateria && chart.difficulty === 'hard';
    const holds = [];
    for (let i = 0; i < n; i++) {
      const x = notes[i];
      if (bateria ? x.rollDur > 0 : x.type === 'hold') holds.push(x);
    }
    const hn = holds.length;
    this.holdCount = hn;
    const hv = 30;
    this._holdVerts = hv;
    const hTime = new Float32Array(hn * hv);
    const hDur = new Float32Array(hn * hv);
    const hX = new Float32Array(hn * hv);
    const hBig = new Float32Array(hn * hv);
    const hState = new Float32Array(hn * hv * 2);
    this._holdIndexById = new Map();

    for (let i = 0; i < n; i++) {
      const note = notes[i];
      const time = note.time;
      const nx = bateria ? 0 : laneX(note.lane, chart.lanes);
      const type = bateria
        ? (bateriaSwipes && note.type === 'swipe' ? 2 : note.rollDur > 0 ? 1 : 0)
        : note.type === 'hold' ? 1 : note.type === 'swipe' ? 2 : 0;
      const big = note.big ? 1 : 0;
      const dir = note.dir === 'L' ? -1 : note.dir === 'R' ? 1 : 0;
      const zone = note.zone;
      const v0 = i * tv;
      for (let c = 0; c < tv; c++) {
        const v = v0 + c;
        aTime[v] = time;
        aX[v] = nx;
        aType[v] = type;
        aBig[v] = big;
        aDir[v] = dir;
        aZone[v] = zone;
        aState[v * 2] = 0;
        aState[v * 2 + 1] = -99;
      }
    }
    for (let i = 0; i < hn; i++) {
      const note = holds[i];
      const time = note.time;
      const dur = bateria ? note.rollDur : note.dur;
      const nx = bateria ? 0 : laneX(note.lane, chart.lanes);
      const big = note.big ? 1 : 0;
      const v0 = i * hv;
      for (let c = 0; c < hv; c++) {
        const v = v0 + c;
        hTime[v] = time;
        hDur[v] = dur;
        hX[v] = nx;
        hBig[v] = big;
        hState[v * 2] = 0;
        hState[v * 2 + 1] = -99;
      }
      this._holdIndexById.set(note.id, i);
    }

    const { geo: tileGeo } = buildBakedPlaneGeo({
      rotateX: true,
      count: n,
      attributes: {
        aTime: { array: aTime, size: 1 },
        aX: { array: aX, size: 1 },
        aType: { array: aType, size: 1 },
        aBig: { array: aBig, size: 1 },
        aDir: { array: aDir, size: 1 },
        aZone: { array: aZone, size: 1 },
        aState: { array: aState, size: 2, dynamic: true },
      },
    });
    // farthest first, so the next note to play always lies on top of the stream
    const idx = tileGeo.index.array;
    for (let i = 0, j = idx.length - 6; i < j; i += 6, j -= 6) {
      for (let k = 0; k < 6; k++) { const v = idx[i + k]; idx[i + k] = idx[j + k]; idx[j + k] = v; }
    }
    this.tileGeo.dispose();
    this.tileGeo = tileGeo;
    this.tileMesh.geometry = tileGeo;
    // the geometry owns its own copy of the array, and that copy is what uploads
    this._tileState = tileGeo.attributes.aState.array;
    this._dirty = false;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;

    const { geo: holdGeo } = buildBakedPlaneGeo({
      segL: 14,
      rotateX: true,
      translateZ: 0.5,
      count: hn,
      attributes: {
        aTime: { array: hTime, size: 1 },
        aDur: { array: hDur, size: 1 },
        aX: { array: hX, size: 1 },
        aBig: { array: hBig, size: 1 },
        aState: { array: hState, size: 2, dynamic: true },
      },
    });
    this.holdGeo.dispose();
    this.holdGeo = holdGeo;
    this.holdMesh.geometry = holdGeo;
    this._holdState = holdGeo.attributes.aState.array;
    this._holdDirty = false;
    this._holdDirtyLo = Infinity;
    this._holdDirtyHi = -1;
  }

  /** Reset all instance state (retry) without rebuilding buffers. */
  resetStates() {
    if (!this._tileState) return;
    const tv = this.count * this._tileVerts;
    for (let i = 0; i < tv; i++) {
      this._tileState[i * 2] = 0;
      this._tileState[i * 2 + 1] = -99;
    }
    const hv = this.holdCount * this._holdVerts;
    for (let i = 0; i < hv; i++) {
      this._holdState[i * 2] = 0;
      this._holdState[i * 2 + 1] = -99;
    }
    this._dirtyLo = 0;
    this._dirtyHi = Math.max(0, this.count - 1);
    this._holdDirtyLo = 0;
    this._holdDirtyHi = Math.max(0, this.holdCount - 1);
    this._dirty = this.count > 0;
    this._holdDirty = this.holdCount > 0;
  }

  setNoteState(index, state, songTime) {
    if (!this._tileState || index < 0 || index >= this.count) return;
    const tv = this._tileVerts;
    const v0 = index * tv * 2;
    for (let c = 0; c < tv; c++) {
      this._tileState[v0 + c * 2] = state;
      this._tileState[v0 + c * 2 + 1] = songTime;
    }
    if (index < this._dirtyLo) this._dirtyLo = index;
    if (index > this._dirtyHi) this._dirtyHi = index;
    this._dirty = true;
  }

  setHoldState(noteId, state, songTime) {
    const i = this._holdIndexById?.get(noteId);
    if (i == null) return;
    const hv = this._holdVerts;
    const v0 = i * hv * 2;
    for (let c = 0; c < hv; c++) {
      this._holdState[v0 + c * 2] = state;
      this._holdState[v0 + c * 2 + 1] = songTime;
    }
    if (i < this._holdDirtyLo) this._holdDirtyLo = i;
    if (i > this._holdDirtyHi) this._holdDirtyHi = i;
    this._holdDirty = true;
  }

  setTheme(theme) {
    this.theme = theme;
    const m = LACQUER[theme.key] || LACQUER.garantido;
    const u = this.uniforms;
    u.uCold.value = m.cold;
    m.hot.forEach((c, i) => u.uHot.value[i].fromArray(c));
    m.body.forEach((c, i) => u.uBody.value[i].fromArray(c));
    u.uRimHi.value.fromArray(m.rimHi);
    u.uRimLo.value.fromArray(m.rimLo);
    u.uInk.value.fromArray(m.ink);
  }

  update(songTime, speed, pulse, curveAmp, curveTwist) {
    const tu = this.tileMat.uniforms;
    tu.uSongTime.value = songTime;
    tu.uSpeed.value = speed;
    tu.uPulse.value = pulse;
    tu.uCurveAmp.value = curveAmp;
    tu.uCurveTwist.value = curveTwist;
    const hu = this.holdMat.uniforms;
    hu.uSongTime.value = songTime;
    hu.uSpeed.value = speed;
    hu.uPulse.value = pulse;
    hu.uCurveAmp.value = curveAmp;
    hu.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      const attr = this.tileGeo.attributes.aState;
      if (attr.addUpdateRange && this._dirtyHi >= this._dirtyLo) {
        const lo = this._dirtyLo * this._tileVerts * 2;
        const count = (this._dirtyHi - this._dirtyLo + 1) * this._tileVerts * 2;
        attr.clearUpdateRanges();
        attr.addUpdateRange(lo, count);
      }
      attr.needsUpdate = true;
      this._dirty = false;
      this._dirtyLo = Infinity;
      this._dirtyHi = -1;
    }
    if (this._holdDirty) {
      const attr = this.holdGeo.attributes.aState;
      if (attr.addUpdateRange && this._holdDirtyHi >= this._holdDirtyLo) {
        const lo = this._holdDirtyLo * this._holdVerts * 2;
        const count = (this._holdDirtyHi - this._holdDirtyLo + 1) * this._holdVerts * 2;
        attr.clearUpdateRanges();
        attr.addUpdateRange(lo, count);
      }
      attr.needsUpdate = true;
      this._holdDirty = false;
      this._holdDirtyLo = Infinity;
      this._holdDirtyHi = -1;
    }
  }

  dispose() {
    this.tileGeo.dispose();
    this.holdGeo.dispose();
    this.tileMat.dispose();
    this.holdMat.dispose();
  }
}
