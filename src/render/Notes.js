import * as THREE from 'three';
import { BEND_CHUNK, EMBLEM_CHUNK } from './shaders.js';
import { HUE, INK, VEIL, glsl, rgb } from './toon.js';
import { buildBakedPlaneGeo } from './geometry.js';
import {
  LANE_W, JUDGE_Z, BATERIA_JUDGE_Z, FAR_Z, NEAR_Z, laneX,
  BATERIA_NOTE_SCALE_X, BATERIA_NOTE_SCALE_Z, BATERIA_ZONE_SCALE, noteKeyScale,
} from './layout.js';

/**
 * NOTES — thick painted wooden discs, two draw calls for the whole chart.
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

/** Token thickness, in radii: how much of the side the player sees. */
const THICK = 0.26;
/** The hold quad is wider than the ribbon: its outline and shadow are drawn outside it. */
const HOLD_PAD = 1.35;

/* state ids shared with the gameplay layer */
export const NS = { PENDING: 0, HIT: 1, MISS: 2, HOLDING: 3, DROPPED: 4 };

/** Paint, as displayed. top / side are indexed by face: 0 tap, 1 hold, 2 swipe, 3 hoop (aro). */
const PAINT = {
  garantido: {
    cold: 0,
    top: [0xee2a2c, HUE.gold, 0xf8681c, 0xf08414],
    side: [0x8f0c14, 0xb86a08, 0xa8300c, 0xa8440a],
  },
  caprichoso: {
    cold: 1,
    top: [0x1f74ee, HUE.gold, 0x27b9ea, 0x35b4f2],
    side: [0x0a2c78, 0xb86a08, 0x0b5a90, 0x0e4f92],
  },
};
const four = () => [0, 1, 2, 3].map(() => new THREE.Vector3());

const PAINT_CHUNK = /* glsl */ `
  const vec3 INK = ${glsl(INK)};
  const vec3 CREAM = ${glsl(0xf9ecd2)};
  const vec3 CREAM_LOW = vec3(0.800, 0.690, 0.530);
  const vec3 GOLD = ${glsl(0xf7bc1e)};
  const vec3 GOLD_LOW = vec3(0.780, 0.460, 0.060);
  // coverage of a signed distance, d < 0 inside, over a footprint of a
  #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)
`;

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
      uCold: { value: 0 },
      uTop: { value: four() },
      uSide: { value: four() },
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
      uniforms: { ...common, uBateria: { value: 0 }, uNoteW: { value: NOTE_W }, uNoteL: { value: NOTE_L } },
      ...VEIL,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aX;
        attribute float aType;
        attribute float aBig;
        attribute float aDir;
        attribute float aZone;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW, uNoteL, uBateria;
        uniform vec3 uTop[4], uSide[4];
        varying highp vec2 vQ;
        varying vec4 vKind;      // type, big, dir, zone
        varying vec4 vFx;        // hit progress, drained, token scale, fade
        varying vec3 vTop, vSide;
        void main(){
          float zone = aZone * uBateria;
          vKind = vec4(aType, aBig, aDir, zone);
          float z = uJudgeZ - (aTime - uSongTime) * uSpeed;

          float st = aState.x;
          float age = clamp((uSongTime - aState.y) / 0.17, 0.0, 1.0);
          float pop = 0.0, sink = 0.0, alive = 1.0;
          // past the last scoring window the token is already dead: say so
          float drain = smoothstep(0.0, 0.035, uSongTime - aTime - 0.138 - step(1.5, aType) * 0.03);
          if (st > 2.5) alive = 0.0;                     // the ribbon carries it now
          else if (st > 1.5) { sink = age; drain = 1.0; alive = 1.0 - step(0.999, age); }
          else if (st > 0.5) {
            pop = max(age, 0.001);
            drain = 0.0;
            alive = 1.0 - step(0.999, age);
            z = uJudgeZ;
          }
          alive *= step(uFarZ, z) * step(z, uNearZ);
          if (alive < 0.5) {
            vQ = vec2(0.0); vFx = vec4(0.0); vTop = vec3(0.0); vSide = vec3(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }

          float punch = 1.0 - pow(1.0 - pop, 4.0);
          float hit = step(0.0005, pop);
          float scale = 1.0 + 0.12 * punch - 0.22 * sink;

          int face = int(aType + 0.5);
          if (zone > 0.5) face = 3;
          vTop = uTop[face];
          vSide = uSide[face];

          /* Token space: 1.0 is the token's edge and +y faces the player. The
             quad hugs the art — side and shadow both fall toward the player, so
             it is offset that way — and opens only for a strike. */
          vec2 corner = position.xz * 2.0;
          vec2 q = corner * vec2(1.24, 1.31) + vec2(0.05, 0.19);
          q = mix(q, corner * (1.36 + punch * 0.46), hit);
          vQ = q;

          vec2 size = vec2(uNoteW, uNoteL) * ${TOKEN_R.toFixed(4)};
          // BATERIA: every note must fit the one target it asks for, so nothing else changes its outline
          size *= mix(1.0 + aBig * vec2(0.12, 0.20),
            vec2(${BATERIA_NOTE_SCALE_X.toFixed(3)}, ${BATERIA_NOTE_SCALE_Z.toFixed(3)}) * (1.0 + zone * ${(BATERIA_ZONE_SCALE - 1).toFixed(2)}), uBateria);

          float dist = clamp(-z / 82.0, 0.0, 1.0);
          // the far road is almost edge-on: hold the token a few pixels tall there
          size *= 1.0 + vec2(0.16, 0.80) * dist * dist * (1.0 - uBateria);
          vec3 p = vec3(aX + q.x * size.x, 0.075, z + q.y * size.y);
          p.y += aBig * 0.025 * (1.0 - uBateria);

          vFx = vec4(pop, drain, scale, smoothstep(0.0, 0.05, 1.0 - dist) * (1.0 - sink * sink));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform float uCold;
        varying highp vec2 vQ;
        varying vec4 vKind;
        varying vec4 vFx;
        varying vec3 vTop, vSide;
        ${PAINT_CHUNK}
        ${EMBLEM_CHUNK}

        // the outline of a disc and of the thickness hanging under it
        float bmPuck(vec2 q, float r){
          q.y -= clamp(q.y, 0.0, ${THICK.toFixed(2)});
          return length(q) - r;
        }

        void main(){
          /* One pixel in token units, per axis. Far notes are a few pixels tall,
             so every edge and every minimum line width is measured in it. */
          vec2 px = fwidth(vQ) / vFx.z;
          vec2 q = vQ / vFx.z;
          float r = length(q);
          vec2 rd = q / max(r, 1e-3);
          float aa = max(dot(abs(rd), px), 0.004);
          float det = 1.0 - smoothstep(0.09, 0.22, px.y);
          // far away the ink inside the token gives way to a broad cream ring
          float line = clamp(aa * 0.7, 0.035, 0.10) * det;   // half an ink line inside it
          float edge = clamp(aa * 0.9, 0.095, 0.16);         // the outline round it
          float big = vKind.y;

          bool arrow = vKind.x > 1.5;
          bool hoop = vKind.w > 0.5;

          // cos 8θ and cos 16θ by angle doubling: blocks and petals without an atan
          float c8 = rd.x * rd.x - rd.y * rd.y;
          c8 = 2.0 * c8 * c8 - 1.0;
          c8 = 2.0 * c8 * c8 - 1.0;
          float c16 = 2.0 * c8 * c8 - 1.0;

          // the lamp is up and to the left: one crescent of shade on the far side
          float lit = COV(length(q + vec2(0.13, 0.17)) - 0.80, aa);
          vec3 col = INK;
          float body = 0.0;

          if (!arrow || hoop) {
            float puck = bmPuck(q, 1.0);
            body = COV(puck - edge, aa);
            vec3 side = mix(vSide, mix(vSide, vTop, 0.45), COV(q.x + 0.25, px.x));
            col = mix(INK, side, COV(puck, aa));

            if (hoop) {
              // a ring of painted blocks; a big one is all gold and cream, cut finer
              float cut = big > 0.5 ? COV(-c16, aa * 13.0) : COV(-c8, aa * 7.0);
              vec3 ring = mix(big > 0.5 ? GOLD : vTop, CREAM, mix(0.4, cut, det));
              ring = mix(ring, big > 0.5 ? GOLD_LOW : vSide, COV(abs(r - 0.655) - 0.050, aa) * det);
              col = mix(col, INK, COV(r - 1.0 - line, aa));
              col = mix(col, ring, COV(r - 1.0 + line, aa));
              col = mix(col, INK, COV(r - 0.60 - line, aa));
              // open centre, with the far wall of the hole showing
              float hole = r - 0.60 + line;
              float floor_ = length(q - vec2(0.0, ${THICK.toFixed(2)})) - 0.60;
              col = mix(col, vSide, COV(hole, aa));
              col = mix(col, INK, COV(max(hole, floor_ - line * 1.4), aa));
              body *= 1.0 - COV(max(hole, floor_ + line * 0.6), aa);
            } else {
              float rim = mix(0.62, 0.79 - big * 0.19, det);
              vec3 face = mix(vSide, vTop, mix(1.0, lit, 0.62));
              face = mix(face, vTop, lit);
              vec3 band = CREAM;
              if (big > 0.5) {
                // a crown of gold petals over cream
                float petal = r - 0.865 - c16 * 0.085;
                band = mix(GOLD, INK, COV(petal - line * 0.8, aa * 1.5) * det);
                band = mix(band, CREAM, COV(petal + line * 0.8, aa * 1.5) * det);
              }
              col = mix(col, INK, COV(r - 1.0 - line, aa));
              col = mix(col, band, COV(r - 1.0 + line, aa));
              col = mix(col, INK, COV(r - rim - line, aa));
              col = mix(col, face, COV(r - rim + line, aa));

              if (vKind.x > 0.5) {
                // hold: a cream peg, where the ribbon is pinned
                col = mix(col, INK, COV(r - 0.40, aa));
                col = mix(col, CREAM, COV(r - 0.32, aa));
              } else {
                float s = 0.40 - big * 0.07;
                vec2 m = vec2(q.x, -q.y * 0.86) / s;
                float md = (uCold > 0.5 ? bmStar(m) : bmHeart(m)) * s;
                col = mix(col, INK, COV(md - 0.065, px.x) * det);
                col = mix(col, CREAM, COV(md, px.x) * det);
              }
            }
          }

          if (arrow) {
            vec2 g = abs(vKind.z) > 0.5 ? vec2(q.x * vKind.z, q.y) : vec2(-q.y, q.x);
            float fit = hoop ? 1.9 : 1.0;
            g *= fit;
            float ga = max((px.x + px.y * 0.62) * 0.85 * fit, 0.004);
            float s = g.x + 0.62 * abs(g.y);
            float d = max(max(s - 1.0, -0.44 - s) * 0.85, abs(g.y) - 0.92);
            // the same plate again, dropped by its thickness
            vec2 low = g - (abs(vKind.z) > 0.5 ? vec2(0.0, ${THICK.toFixed(2)}) : vec2(-${THICK.toFixed(2)}, 0.0));
            float s2 = low.x + 0.62 * abs(low.y);
            float wall = max(max(s2 - 1.0, -0.44 - s2) * 0.85, abs(low.y) - 0.92);
            float ink = clamp(ga * 0.8, 0.085, 0.16);
            float hull = COV(min(d, wall) - ink, ga);

            // a cream blade leading, a coloured one chasing it, each with its near half in shade
            float shade = COV(-q.y, px.y);
            vec3 arrowCol = mix(INK, vSide, COV(wall, ga));
            arrowCol = mix(arrowCol, INK, COV(d - ink * 0.6, ga));
            vec3 blade = mix(vTop, mix(vTop, vSide, 0.55), shade);
            blade = mix(blade, INK, COV(0.16 - ink * 0.6 - s, ga));
            blade = mix(blade, mix(CREAM, CREAM_LOW, shade), COV(0.16 + ink * 0.6 - s, ga));
            arrowCol = mix(arrowCol, blade, COV(d, ga));
            col = mix(col, arrowCol, hull);
            body = max(body, hull);
          }

          // contact shadow: flat, and thrown away from the lamp
          float shade = COV(bmPuck(q - vec2(0.13, 0.14), 1.0), aa) * 0.42;
          if (hoop) shade *= COV(0.56 - length(q - vec2(0.10, 0.36)), aa);
          col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))) * 0.55, vFx.y);

          if (vFx.x > 0.0) {
            // struck: it opens into a cut gold star, all tips, and is gone in 170 ms
            float pop = vFx.x;
            float open = 1.0 - pow(1.0 - pop, 3.0);
            float star = length(vQ) - (0.92 + 0.72 * open + c16 * mix(0.03, 0.13, open));
            float sa = aa * 2.2;
            float hole = length(vQ) - mix(0.10, 1.64, open);
            float out_ = max(star, -hole);
            col = mix(INK, GOLD, COV(out_ + 0.055, sa));
            body = COV(out_, sa);
            shade = 0.0;
          }

          float a = (body + shade * (1.0 - body)) * vFx.w;
          if (a < 0.004) discard;
          gl_FragColor = vec4(mix(INK * shade, col, body) * vFx.w, a);
        }
      `,
    });

    this.tileMesh = new THREE.Mesh(this.tileGeo, this.tileMat);
    this.tileMesh.frustumCulled = false;
    this.tileMesh.renderOrder = 4;

    /* ---- hold ribbons ------------------------------------------------- */
    // uv.y 0..1 maps to z 0..1 along the tail
    this.holdGeo = new THREE.BufferGeometry();
    this._holdVerts = 30;

    this.holdMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uNoteW: { value: NOTE_W * 0.62 } },
      ...VEIL,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aDur;
        attribute float aX;
        attribute float aBig;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW;
        varying highp float vU;
        varying highp float vLeft;   // world units to the tail
        varying vec4 vFx;        // fade, held, dead, distance to the drum
        void main(){
          float st = aState.x;
          float age = uSongTime - aState.y;
          float held = step(2.5, st) * step(st, 3.5);
          float over = step(0.5, st) * (1.0 - held);     // finished, missed or dropped
          float dead = step(1.5, st) * over;
          float life = 1.0 - over * smoothstep(0.0, mix(0.22, 0.42, dead), age);

          // the drum takes the ribbon in: only what is still ahead of the line is drawn
          float along = mix(clamp((uSongTime - aTime) / aDur, 0.0, 1.0), 1.0, uv.y);
          float ahead = (aTime + along * aDur - uSongTime) * uSpeed;
          float z = uJudgeZ - ahead;
          if (life <= 0.0 || z < uFarZ || uSongTime > aTime + aDur + 0.45) {
            vU = 0.0; vLeft = 0.0; vFx = vec4(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }

          vU = position.x * ${(HOLD_PAD * 2).toFixed(2)};
          vLeft = (1.0 - along) * aDur * uSpeed;
          float w = uNoteW * (1.0 + aBig * 0.25) * (1.0 + held * 0.24) * mix(1.0, life, dead);
          vec3 p = vec3(aX + position.x * w * ${HOLD_PAD.toFixed(2)}, 0.05, z);

          float dist = clamp(-z / 82.0, 0.0, 1.0);
          vFx = vec4(smoothstep(0.0, 0.05, 1.0 - dist) * life, held, dead, ahead);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform highp float uSongTime;
        uniform vec3 uTop[4], uSide[4];
        varying highp float vU;
        varying highp float vLeft;
        varying vec4 vFx;
        ${PAINT_CHUNK}
        void main(){
          // one flat ribbon with a rounded end: ink, a cream hem, gold, and its shaded side
          float end = max(0.0, 1.0 - vLeft * 1.5);
          float au = length(vec2(vU, end));
          float aa = max(fwidth(vU), 0.02);
          float held = vFx.y;
          float body = COV(au - 1.0, aa);

          vec3 col = mix(uTop[1], uSide[1], COV(0.34 - vU, aa) * 0.55);
          // held, bands of light run down it into the drum
          float run = abs(fract(vFx.w * 0.16 + fract(uSongTime * 1.6) + abs(vU) * 0.16) - 0.5);
          col = mix(col, CREAM, held * COV(run - 0.14, 0.05));
          float ink = max(0.13, aa * 0.9);
          col = mix(col, INK, COV(0.70 - ink * 0.35 - au, aa) * step(aa, 0.4));
          col = mix(col, CREAM, COV(0.70 + ink * 0.15 - au, aa));
          col = mix(col, INK, COV(1.0 - ink - au, aa));
          col = mix(col, vec3(dot(col, vec3(0.3, 0.59, 0.11))) * 0.5, vFx.z);

          float shade = COV(length(vec2(vU - 0.20, end)) - 1.0, aa) * 0.42;
          float melt = smoothstep(0.0, 0.7, vFx.w) * vFx.x;
          gl_FragColor = vec4(mix(INK * shade, col, body), body + shade * (1.0 - body)) * melt;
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
    this.tileMat.uniforms.uBateria.value = value;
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
    const paint = PAINT[theme.key] || PAINT.garantido;
    this.uniforms.uCold.value = paint.cold;
    paint.top.forEach((hex, i) => this.uniforms.uTop.value[i].copy(rgb(hex)));
    paint.side.forEach((hex, i) => this.uniforms.uSide.value[i].copy(rgb(hex)));
  }

  update(songTime, speed, _pulse, curveAmp, curveTwist) {
    const tu = this.tileMat.uniforms;
    tu.uSongTime.value = songTime;
    tu.uSpeed.value = speed;
    tu.uCurveAmp.value = curveAmp;
    tu.uCurveTwist.value = curveTwist;
    const hu = this.holdMat.uniforms;
    hu.uSongTime.value = songTime;
    hu.uSpeed.value = speed;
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
