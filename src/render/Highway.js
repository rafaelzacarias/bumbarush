import * as THREE from 'three';
import { BEND_CHUNK, EMBLEM_CHUNK } from './shaders.js';
import { HUE, INK, VEIL, glsl, rgb } from './toon.js';
import {
  FAR_Z, NEAR_Z, HIGHWAY_LEN, LANE_W, highwayWidth, JUDGE_Z, BATERIA_JUDGE_Z,
  DRUM_R, DRUM_R_MAX, DRUM_ASPECT, BIG_DRUM_R, BIG_DRUM_HEAD, BIG_DRUM_RIM,
  noteKeyScale,
} from './layout.js';

/**
 * HIGHWAY — a street of Parintins at night: patched asphalt, worn paint, kerbs in the
 * boi's colours, and the drums.
 *
 * The meshes never move: scroll is a uniform. The road is four flat lanes and two
 * kerbs with a real face and top, on strips whose vertices are not shared, so each
 * strip can carry its own flat values. The street's own marks repeat every WRAP units.
 */

const SEGMENTS = 48;
const WRAP = 500;
/** Kerb height, how far its face leans back, and how many blocks are painted per beat. */
const KERB_H = 0.30, KERB_LEAN = 0.13, BLOCKS = 4;
/** Repairs and street lamps along one wrap. */
const REPAIRS = 28, LAMPS = 12;

/** Display colours. Two streets, not one in two tints: warm clay-stained asphalt, and cool. */
const PAINT = {
  garantido: {
    cold: 0,
    road: 0x50413a, repair: 0x3d322c, tar: 0x261e1b, lamp: 0x715b48,
    line: 0xc9b48c, block: HUE.red, blockLow: HUE.redDeep, strike: 0xa8261c,
    skin: 0xe2cda6, skinLow: 0xbb9c70, paint: 0xcf1c24, paintLow: 0x86101a, rope: 0xf0dfbd, ropeLow: 0xb79a72,
    trim: 0xf0b01c, trimLow: 0xb06f14, flash: 0xeed284, hot: 0xe08410,
  },
  caprichoso: {
    cold: 1,
    road: 0x3a4150, repair: 0x2d3341, tar: 0x1a1e29, lamp: 0x536077,
    line: 0xbcc0b8, block: HUE.blue, blockLow: HUE.blueDeep, strike: 0x1a56b4,
    skin: 0xddd2b8, skinLow: 0xa79c8c, paint: 0x165fcd, paintLow: 0x0b2f80, rope: 0xe9e4d4, ropeLow: 0x9aa0ac,
    trim: 0xf0b01c, trimLow: 0xa5701f, flash: 0xeed48a, hot: 0x3cc0d8,
  },
};
const PAINT_KEYS = Object.keys(PAINT.garantido).filter((k) => k !== 'cold');
const DRUM_KEYS = ['skin', 'skinLow', 'paint', 'paintLow', 'rope', 'ropeLow', 'trim', 'trimLow', 'flash', 'hot'];
/** Three numbers for each repair, the same again after every wrap. */
const CELLS = Array.from({ length: REPAIRS }, (_, i) => new THREE.Vector3(...[12.99, 78.23, 37.72].map((k) => {
  const v = Math.sin(i * k + 1.3) * 437.585;
  return v - Math.floor(v);
})));
/** How long a drum stays fully lit after a good stroke, and how long it takes to go out. */
const LIT_HOLD = 0.16, LIT_FADE = 0.28;
function litAt(age) {
  const left = 1 - Math.max(0, age - LIT_HOLD) / LIT_FADE;
  return left > 0 ? left * left : 0;
}
/** The combo that lights the lines of the road all the way to the stage. */
const FULL_COMBO = 50;
/** The run of light up the kerbs when a streak is announced: units per second, seconds. */
const WAVE_SPEED = 80, WAVE_LIFE = 1.2;
const uName = (k) => `u${k[0].toUpperCase()}${k.slice(1)}`;
const vec3s = (keys) => `uniform vec3 ${keys.map(uName).join(', ')};`;

const COV_CHUNK = /* glsl */ `
  const vec3 INK = ${glsl(INK)};
  // coverage of a signed distance, d < 0 inside, over a footprint of a
  #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)
`;

/** Per-key strike state. The vertex stage is highp, which song time needs. */
const STRIKE_CHUNK = /* glsl */ `
  uniform vec4 uLaneHit, uLaneHitAmp, uLaneHitT;
  // how far the drum is squashed, and how lit its skin is
  vec2 bmStrike(float t, float amp, float glow){
    float age = clamp(uSongTime - t, 0.0, 8.0);
    float squash = exp(-age * 9.0) * (cos(age * 24.0) * 0.75 + 0.25) * amp;
    return vec2(squash, smoothstep(0.34, 0.40, glow));
  }
`;

/**
 * One drum, shared by the row painted on the road and the big BATERIA drum. Head
 * space: x across, +y toward the player, 1.0 is the drum radius.
 */
const drumChunk = (skinR, rimR) => /* glsl */ `
  ${vec3s(DRUM_KEYS)}
  uniform float uCold, uHeat;
  ${EMBLEM_CHUNK}

  // hit: how struck the skin and the hoop are; on: how lit a well timed stroke left them
  vec3 bmDrumHead(vec2 p, vec2 px, float r, vec2 hit, vec2 on){
    vec2 rd = p / max(r, 1e-3);
    float aa = max(dot(abs(rd), px), 0.004);
    float line = max(${(rimR * 0.026).toFixed(4)}, aa * 0.5);

    // the lamp stands up and to the left: one crescent of shade on the far side
    float lit = COV(length(p + vec2(0.10, 0.13) * ${skinR.toFixed(2)}) - ${(skinR * 0.93).toFixed(3)}, aa);
    vec3 skin = mix(mix(uSkinLow, uSkin, lit), uFlash, hit.x);
    // hottest in the middle, one hard edge
    vec3 blaze = mix(uHot, vec3(0.90, 0.85, 0.66), 0.62 * COV(r - ${(skinR * 0.66).toFixed(3)}, aa));
    skin = mix(skin, blaze, on.x);

    vec2 m = vec2(p.x, -p.y * 1.06) / ${(skinR * 0.46).toFixed(3)};
    float e = (uCold > 0.5 ? bmStar(m) : bmHeart(m)) * ${(skinR * 0.46).toFixed(3)};
    skin = mix(skin, INK, COV(e - line * 1.9, px.x));
    skin = mix(skin, mix(uPaintLow, uPaint, max(max(lit, hit.x), on.x)), COV(e, px.x));

    // the hoop: gold, one hard shade, and the hooks of the eight ropes
    float c8 = rd.x * rd.x - rd.y * rd.y;
    c8 = 2.0 * c8 * c8 - 1.0;
    c8 = 2.0 * c8 * c8 - 1.0;
    float turn = aa * 6.0 / max(r, 0.2);
    float key = dot(rd, vec2(-0.628, -0.778));
    vec3 hoop = mix(uTrimLow, uTrim, COV(-0.05 - key, aa * 1.4));
    hoop = mix(hoop, vec3(0.95, 0.90, 0.72), uHeat * 0.7);
    hoop = mix(hoop, uRope, hit.y);
    hoop = mix(hoop, vec3(0.95, 0.93, 0.84), on.y);
    hoop = mix(hoop, INK, COV(0.955 - c8, turn));
    vec3 col = mix(skin, INK, COV(${skinR.toFixed(3)} - r - line, aa));
    col = mix(col, hoop, COV(${skinR.toFixed(3)} - r + line, aa));
    return mix(col, INK, COV(${rimR.toFixed(3)} - r, aa));
  }

  // a: angle round the shell (0 faces the player), v: 0 under the hoop, 1 on the deck
  vec3 bmDrumWall(float a, float v, float n, float pa, float pv, float on){
    float lit = max(COV(n - 0.34, max(pa, 0.01) * 1.5), on);
    vec3 col = mix(uPaintLow, uPaint, lit);
    // rope laced between the hoops
    float zig = abs(abs(fract(a * 2.5) - 0.5) * 2.0 - (v - 0.14) / 0.60) * 0.42;
    float za = max(pa * 2.1, pv * 0.7);
    col = mix(col, INK, COV(zig - max(0.105, za * 0.9), za));
    col = mix(col, mix(uRopeLow, uRope, lit), COV(zig - 0.058, za));
    vec3 foot = mix(mix(mix(uTrimLow, uTrim, lit), vec3(0.95, 0.90, 0.72), uHeat * 0.7), uHot, smoothstep(0.4, 0.6, on));
    col = mix(col, INK, COV(0.755 - v, pv));
    col = mix(col, foot, COV(0.80 - v, pv));
    return mix(col, INK, COV(v - 0.10, pv));
  }
`;

const SKIN_R = 0.89;
const RIM_R = 1.05;
const INK_R = 1.115;                      // the outline of the painted drums
const BIG_RIM = BIG_DRUM_RIM / BIG_DRUM_HEAD;

export class Highway {
  constructor(theme, lanes) {
    const w = highwayWidth(lanes);

    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uScroll: { value: 0 },
      uBeatUnits: { value: 12 },
      uBeat: { value: 0 },
      uPulse: { value: 0 },
      uJudgeZ: { value: JUDGE_Z },
      uCold: { value: 0 },
      uCells: { value: CELLS },
      uDrumR: { value: DRUM_R },                            // head radius, lane widths
      uBigR: { value: BIG_DRUM_R },                         // BATERIA drum radius, world units
      uLaneHit: { value: new THREE.Vector4(0, 0, 0, 0) },   // per-lane afterglow
      // Strike time and strength are kept apart from the afterglow, which decays.
      uLaneHitT: { value: new THREE.Vector4(-999, -999, -999, -999) },
      uLaneHitAmp: { value: new THREE.Vector4(0, 0, 0, 0) },
      uLaneOn: { value: new THREE.Vector4(0, 0, 0, 0) },    // per-lane light of a well timed stroke
      uHeat: { value: 0 },                                  // how hot the combo has made the hoops
      uReach: { value: -9 },                                // how far up the road its light has climbed
      uWave: { value: -99 },                                // where the run of light is on the kerbs
    };
    for (const k of PAINT_KEYS) this.uniforms[uName(k)] = { value: new THREE.Vector3() };

    this.material = new THREE.ShaderMaterial({
      defines: { BM_BATERIA: 0 },
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        ${STRIKE_CHUNK}
        attribute vec2 aStrip;       // lane, position across it (-0.5..0.5; kerb face 1..2, top 3..4)
        uniform highp float uBeatUnits;
        uniform float uScroll, uBeat, uJudgeZ, uDrumR, uPulse;
        uniform vec4 uLaneOn;
        varying highp vec4 vQ;       // across, beat, drum head x, y
        varying highp vec3 vRoad;    // across the street, along it, ahead of the line
        varying vec4 vHit;           // struck glow, squash, lit skin, shell lean
        varying vec3 vTone;          // how much light the street gets, how strong the stage's pool is, lit drum

        void main(){
          float z = position.z, ahead = uJudgeZ - z;
          float dist = clamp(-z / 82.0, 0.0, 1.0);
          float lane = aStrip.x;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(position), 1.0);

          // uBeat is the one crossing the judgment line, already wrapped so it stays small
          vQ = vec4(aStrip.y, uBeat + ahead / uBeatUnits, lane < 0.0 ? 9.0 : -9.0, 9.0);
          vRoad = vec3(position.x, mod(uScroll, ${WRAP.toFixed(1)}) + ahead, ahead);

          float hit, age, amp, on;
          vec2 strike = vec2(0.0);
        #if BM_BATERIA
          // the middle two strips are one wide lane
          float inner = 1.0 - step(1.0, abs(lane - ${((lanes - 1) / 2).toFixed(1)}));
          if (inner > 0.5) vQ.x = position.x / ${(LANE_W * 2).toFixed(2)};
          hit = max(uLaneHit.x, uLaneHit.y) * inner;
          on = max(uLaneOn.x, uLaneOn.y) * inner;
          age = uSongTime - max(uLaneHitT.x, uLaneHitT.y);
          amp = uLaneHitT.x > uLaneHitT.y ? uLaneHitAmp.x : uLaneHitAmp.y;
        #else
          vec4 sel = vec4(equal(vec4(0.0, 1.0, 2.0, 3.0), vec4(lane)));
          hit = dot(uLaneHit, sel);
          on = dot(uLaneOn, sel);
          float struckAt = dot(uLaneHitT, sel);
          age = uSongTime - struckAt;
          amp = dot(uLaneHitAmp, sel);
          if (lane > -0.5 && lane < ${(lanes - 0.5).toFixed(1)}) {
            strike = bmStrike(struckAt, amp, hit);
            // capped: two neighbours struck together must not merge
            float rEff = min(uDrumR * (1.0 + strike.x * 0.16 + on * 0.07), 0.440);
            vQ.zw = vec2(aStrip.y, -ahead / ${(LANE_W * DRUM_ASPECT).toFixed(4)}) / rEff;
          }
        #endif
          // a held note re-strikes softly ten times a second: its column stays up
          float rise = amp < 0.4 ? 1.0 : smoothstep(-6.0, 0.0, clamp(age, 0.0, 1.0) * 130.0 - ahead);
          vHit = vec4(min(hit, 1.0) * rise, strike, (${((lanes - 1) / 2).toFixed(1)} - lane) * 0.125);

        #if BM_BATERIA
          float near = smoothstep(5.5, 10.0, -ahead);
        #else
          float near = smoothstep(2.6, 7.0, -ahead);
        #endif
          vTone = vec3((1.0 - 0.58 * near) * mix(1.0, 0.80, smoothstep(0.45, 1.0, dist)), 0.62 + 0.38 * min(uPulse, 1.0), on);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${COV_CHUNK}
        ${drumChunk(SKIN_R, RIM_R)}
        ${vec3s(PAINT_KEYS.filter((k) => !DRUM_KEYS.includes(k)))}
        uniform highp float uBeatUnits;
        uniform highp float uReach, uWave;
        uniform vec3 uCells[${REPAIRS}];
        varying highp vec4 vQ;
        varying highp vec3 vRoad;
        varying vec4 vHit;
        varying vec3 vTone;

        float bmWear(highp vec2 p){
          highp vec2 i = floor(p), f = p - i;
          highp vec4 h = fract(sin(i.x * 127.1 + i.y * 31.7 + vec4(0.0, 127.1, 31.7, 158.8)) * 437.585);
          return mix(mix(h.x, h.y, f.x), mix(h.z, h.w, f.x), f.y);
        }
        // Distance to the shape a disc leaves when it is swept along s, narrowing as it goes.
        float bmSwept(vec2 p, vec2 s, float r1, float r2){
          float h = dot(s, s);
          vec2 q = vec2(abs(p.x * s.y - p.y * s.x), dot(p, s)) / h;
          float b = r1 - r2;
          vec2 c = vec2(sqrt(h - b * b), b);
          float k = c.x * q.y - c.y * q.x;
          if (k < 0.0) return sqrt(h) * length(q) - r1;
          if (k > c.x) return sqrt(h) * length(q - vec2(0.0, 1.0)) - r2;
          return dot(c, q) - r1;
        }

        void main(){
          highp vec4 fw = max(fwidth(vQ), 1e-5);
          highp vec2 wp = max(fwidth(vRoad.xy), 1e-4);
          // distance to the nearest beat. Every painted width below has a floor of
          // about a pixel, so nothing crawls or shimmers up the road.
          float beat = abs(fract(vQ.y + 0.5) - 0.5);
          float down = step(abs(fract(vQ.y * 0.25 + 0.5) - 0.5), 0.125);
          vec3 col;

          if (vQ.x < 0.75) {
            /* ---- asphalt: a repair in every stretch, sealed with tar, and a crack across ---- */
            const float RUN = ${(WRAP / REPAIRS).toFixed(5)};
            highp float cell = floor(vRoad.y / RUN);
            float t = vRoad.y - cell * RUN;
            vec3 h = uCells[int(mod(cell, ${REPAIRS.toFixed(1)}) + 0.5)];
            vec2 skew = (h.zx - 0.5) * vec2(0.30, 0.9);
            vec2 q = vec2(vRoad.x - (h.x - 0.5) * 5.0, t - RUN * 0.5 - (h.y - 0.5) * 4.0);
            vec2 a = abs(q + q.yx * skew) - vec2(1.1 + 1.5 * h.z, 2.4 + 2.6 * h.y);
            vec2 ap = wp + wp.yx * abs(skew);
            float sealed = COV(max((a.x - 0.05) / ap.x, (a.y - 0.10) / ap.y), 1.0);
            col = mix(uRoad, uTar, sealed);
            col = mix(col, uRepair, COV(max(a.x / ap.x, a.y / ap.y), 1.0));
            float crack = abs(t - 1.1 - abs(fract(vRoad.x * 0.27 + h.y) - 0.5) * 2.4 * h.x);
            col = mix(col, uTar, COV(crack - 0.055, wp.y + wp.x * 0.65) * (1.0 - sealed));

            /* ---- paint, chipped where tyres have been ---- */
            float lineAt = abs(fract(vRoad.x / ${LANE_W.toFixed(2)} + 0.5) - 0.5) * ${LANE_W.toFixed(2)};
        #if BM_BATERIA
            if (abs(vRoad.x) < ${(LANE_W / 2).toFixed(2)}) lineAt = 9.0;
        #endif
            if (abs(vRoad.x) > ${((lanes / 2) * LANE_W - 0.4).toFixed(2)}) lineAt = 9.0;
            float beatAt = beat * uBeatUnits;
            if (min(lineAt, beatAt - 0.8) < 0.5) {
              float near = 1.0 - smoothstep(0.03, 0.09, wp.y);
              float wear = 0.5;
              if (near > 0.0) wear = mix(0.5, bmWear(vec2(vRoad.x * 7.0, mod(vRoad.y, 100.0) * 2.3)), near);
              float chip = COV(0.80 - wear, 0.12);
              float stripe = COV(lineAt - max(0.060 + (wear - 0.5) * 0.045, wp.x * 0.6), wp.x) * (1.0 - chip);
              // a zebra on the downbeat, a stop line on the others, both dim enough to read notes over
              float bars = COV(abs(fract(vRoad.x / ${(LANE_W / 3).toFixed(3)}) - 0.5) * ${(LANE_W / 3).toFixed(3)} - 0.150 - (wear - 0.5) * 0.03, wp.x);
              bars = mix(bars, 0.55, smoothstep(0.10, 0.25, wp.x)) * COV(beatAt - 0.90 - (wear - 0.5) * 0.12, wp.y);
              float stop = COV(beatAt - max(0.085, wp.y * 0.55), wp.y);
              float across = mix(stop * 0.42, bars * 0.52, down) * (1.0 - chip * 0.8);
              col = mix(col, uLine, max(stripe * 0.92, across));
              // the combo lights the lines, from the drums towards the boi
              col = mix(col, uHot, stripe * COV(vRoad.z - uReach, wp.y * 2.0));
            }

            /* ---- light: lamps along the kerb and the stage's own, each a flat pool ---- */
            const float POST = ${(WRAP / LAMPS).toFixed(5)};
            highp float post = floor(vRoad.y / POST);
            vec2 pool = vec2((vRoad.x - (mod(post, 2.0) - 0.5) * 6.4) / 5.0, (vRoad.y - (post + 0.5) * POST) / 13.0);
            vec2 spot = vec2(vRoad.x / 5.6, (vRoad.z - 1.0) / 7.5);
            float pd = length(pool) - 1.0, sd = length(spot) - 1.0;
            float light = max(COV(pd, wp.x * 0.2 + wp.y * 0.077) * 0.55, COV(sd, wp.x * 0.18 + wp.y * 0.133) * vTone.y);
            col *= mix(vec3(1.0), uLamp / uRoad, light);

            // struck: a beam of flat colour runs up the lane from the drum
            if (vHit.x > 0.002) {
              float lead = vRoad.z / 34.0;
              float beam = COV(abs(vQ.x) - 0.40 * (1.0 - lead), fw.x) * step(-0.02, lead);
              col = mix(col, uStrike, beam * vHit.x * max(1.0 - lead, 0.0) * 0.62);
            }
            // struck on time: the drum throws its own light, mostly towards the player: ahead are the notes
            if (vTone.z > 0.002) {
              float lead = vRoad.z > 0.0 ? vRoad.z / 3.0 : -vRoad.z / 6.5;
              col = mix(col, uHot, COV(abs(vQ.x) - 0.47 + 0.20 * lead, fw.x) * vTone.z * max(1.0 - lead, 0.0) * 0.85);
            }
            col *= vTone.x;

            // the gutter, where the kerb meets the street
            float gutter = ${(lanes * LANE_W / 2).toFixed(2)} - abs(vRoad.x);
            col *= 1.0 - 0.42 * COV(gutter - 0.20, wp.x);
            col = mix(col, INK, COV(gutter - max(0.035, wp.x * 0.6), wp.x));

        #if !BM_BATERIA
            if (abs(vQ.w - 0.6) < 2.2) {
              // squashed, the head drops and the shell shortens under it: the foot never moves
              float drop = vHit.y * 0.24;
              vec2 p = vQ.zw - vec2(0.0, drop);
              vec2 s = vec2(vHit.w * 0.72, 0.74 - drop);
              const float R0 = ${(RIM_R - 0.03).toFixed(3)}, R1 = 0.90, DR = R0 - R1;
              float r = length(p);
              float edge = max(fw.w, 0.01) * 1.4;
              // a circle round the drum, its outline and its shadow: outside it there is only street
              if (length(p - s * 0.5 - vec2(0.10, 0.065)) < 1.66 + edge) {
              col *= 1.0 - 0.52 * COV(bmSwept(p - vec2(0.20, 0.13), s, R0, R1), edge);
              float shell = bmSwept(p, s, R0, R1);
              col = mix(col, INK, COV(shell - ${(INK_R - RIM_R + 0.03).toFixed(3)}, edge));

              // v is where this pixel first meets the disc sweeping down to the deck
              float qa = dot(s, s) - DR * DR;
              float qb = dot(p, s) - R0 * DR;
              float qd = qb * qb - qa * (r * r - R0 * R0);
              float v = (qb - sqrt(max(qd, 0.0))) / qa;
              float n = clamp((p.x - s.x * v) / (R0 - DR * v), -1.0, 1.0);
              float n4 = n * n * n * n;
              // its slope by hand: derivatives are undefined inside a branch
              col = mix(col, bmDrumWall(n * (0.64 + 0.36 * n4), v, n, fw.z * (0.70 + 1.95 * n4), edge, vTone.z), COV(shell, edge));

              float disc = COV(r - ${INK_R.toFixed(3)}, max(dot(abs(p), fw.zw) / max(r, 0.1), 0.004));
              if (disc > 0.0) col = mix(col, bmDrumHead(p, fw.zw, r, vHit.zz, vTone.zz), disc);
              }
            }
        #endif
          } else {
            /* Kerb: blocks in the boi's colour and cream, darker on the face, gold along the back. */
            float top = step(2.5, vQ.x);
            float u = vQ.x - 1.0 - top * 2.0;
            highp float b = vQ.y * ${(BLOCKS / 2).toFixed(1)};
            float bp = fw.y * ${(BLOCKS / 2).toFixed(1)};
            float half_ = abs(fract(b) - 0.5);                         // 0.25 where two blocks meet
            float cream = mix(COV(half_ - 0.25, bp), 0.5, smoothstep(0.25, 0.8, bp));
            vec3 lit = mix(uBlock, uRope, cream), low = mix(uBlockLow, uRopeLow, cream);
            float wave = COV(abs(vRoad.z - uWave) - (4.0 + 0.12 * max(vRoad.z, 0.0)), 1.5);
            lit = mix(lit, uHot, wave); low = mix(low, uHot, wave * 0.8);
            col = mix(low, lit, top);
            // the gold rail, with a stud that reaches the judgment line on the beat
            col = mix(col, INK, COV(0.62 - u, fw.x) * top);
            float stud = COV(beat - 0.030, fw.y);
            col = mix(col, mix(uTrim, uRope, stud), COV(0.68 - u, fw.x) * top);
            float joint = abs(half_ - 0.25) / bp;
            float seam = COV(joint - max(0.5, 0.012 / bp), 1.0) * (1.0 - smoothstep(0.10, 0.30, bp));
            col = mix(col, INK, seam * step(u, 0.62 + (1.0 - top)));
            float rim = min(u, 1.0 - u);
            col = mix(col, INK, COV(rim - max(mix(0.10, 0.045, top), fw.x * 0.6), fw.x) * (1.0 - step(0.5, u) * (1.0 - top)));
            col *= vTone.x * mix(0.82, 1.0, vTone.y);
          }
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(roadGeometry(w, lanes), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;

    /* The BATERIA drum: contact shadow, shell and head in one mesh. Its unit circle
       is the edge of the COURO zone, and the hoop outside it is the ARO zone. */
    this.shellUniforms = {};
    for (const k of ['uSongTime', 'uCold', 'uLaneHit', 'uLaneHitT', 'uLaneHitAmp', 'uLaneOn', 'uHeat', ...DRUM_KEYS.map(uName)]) {
      this.shellUniforms[k] = this.uniforms[k];
    }
    this.shellMaterial = new THREE.ShaderMaterial({
      uniforms: this.shellUniforms,
      ...VEIL,
      depthTest: false,
      vertexShader: /* glsl */ `
        uniform highp float uSongTime;
        ${STRIKE_CHUNK}
        attribute vec3 aPart;        // 0 shadow, 1 shell, 2 head; then the part's own axes
        varying highp vec4 vPart;    // and how far the wall is from turning away
        varying vec4 vHit;           // struck skin, struck hoop, lit skin, lit hoop
        uniform vec4 uLaneOn;
        void main(){
          vec2 skin = bmStrike(uLaneHitT.x, uLaneHitAmp.x, uLaneHit.x);
          vec2 rim = bmStrike(uLaneHitT.y, uLaneHitAmp.y, uLaneHit.y);
          vHit = vec4(skin.y, rim.y, uLaneOn.xy);
          float squash = max(skin.x, rim.x * 0.6);
          vec3 p = position;
          p.xz *= 1.0 + squash * 0.05;
          p.y -= squash * 0.20 * step(0.5, aPart.x) * (1.0 + p.y);
          vec4 world = modelMatrix * vec4(p, 1.0);
          vec3 outward = vec3(p.x, -0.13, p.z / ${DRUM_ASPECT.toFixed(2)});
          vPart = vec4(aPart, dot(outward, cameraPosition - world.xyz));
          gl_Position = projectionMatrix * viewMatrix * world;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${COV_CHUNK}
        ${drumChunk(1.0, BIG_RIM)}
        varying highp vec4 vPart;
        varying vec4 vHit;
        void main(){
          highp vec4 fw = fwidth(vPart);
          vec3 col = INK;
          float alpha;
          if (vPart.x < 0.5) {
            alpha = COV(-vPart.y, fw.y) * 0.5;
          } else if (vPart.x < 1.5) {
            float a = vPart.y, v = vPart.z;
            float n = sin(a * 1.5708);
            col = bmDrumWall(a, v, n, fw.y, fw.z, max(vHit.z, vHit.w));
            // the medallion on the front
            vec2 m = vec2(a * 1.62, (v - 0.46 - 1.15 * a * a) * 1.25);   // round on screen, not on the wall
            float d = length(m) - 0.31, mp = fw.z * 1.3;
            vec2 em = vec2(m.x, -m.y) / 0.17;
            float e = (uCold > 0.5 ? bmStar(em) : bmHeart(em)) * 0.17;
            col = mix(col, INK, COV(d - 0.045, mp));
            col = mix(col, uTrim, COV(d, mp));
            col = mix(col, INK, COV(d + 0.050, mp));
            col = mix(col, uRope, COV(d + 0.080, mp));
            col = mix(col, uPaint, COV(e, mp));
            col = mix(col, INK, COV(0.95 - v, fw.z));
            col = mix(col, INK, clamp(1.6 - vPart.w / fw.w * 0.4, 0.0, 1.0));
            alpha = COV(v - 1.0 + fw.z, fw.z) * clamp(vPart.w / fw.w, 0.0, 1.0);
          } else {
            vec2 p = vPart.yz;
            float r = length(p);
            alpha = COV(r - ${(BIG_RIM + 0.045).toFixed(3)}, max(dot(abs(p), fw.yz) / max(r, 0.1), 0.004));
            col = bmDrumHead(p, fw.yz, r, vHit.xy, vec2(vHit.z, max(vHit.z * 0.6, vHit.w)));
          }
          gl_FragColor = vec4(col * alpha, alpha);
        }
      `,
    });
    this.shell = new THREE.Mesh(drumGeometry(), this.shellMaterial);
    this.shell.frustumCulled = false;
    this.shell.renderOrder = 0.6;
    this.shell.visible = false;
    this.mesh.add(this.shell);
    this.setTheme(theme);
    this.setKeyScale(1);

    this._laneHit = new THREE.Vector4(0, 0, 0, 0);
    this._laneHitT = new THREE.Vector4(-999, -999, -999, -999);
    this._laneHitAmp = new THREE.Vector4(0, 0, 0, 0);
    this._laneOn = new THREE.Vector4(0, 0, 0, 0);
    this._laneOnT = new THREE.Vector4(-999, -999, -999, -999);
    this._lit = false;
    this._combo = 0;
    this._reach = 0;
    this._waveT = -999;
    this._songTime = 0;
  }

  setTheme(theme) {
    const paint = PAINT[theme.key] || PAINT.garantido;
    this.uniforms.uCold.value = paint.cold;
    for (const k of PAINT_KEYS) this.uniforms[uName(k)].value.copy(rgb(paint[k]));
  }

  /**
   * Grow the drum heads with the player's key-size setting. Capped at DRUM_R_MAX:
   * two heads meet at 0.5 lane widths, and drums that touch read as one long bar.
   */
  setKeyScale(scale) {
    const s = Math.min(1.5, Math.max(1, scale || 1));
    this.uniforms.uDrumR.value = Math.min(DRUM_R_MAX, DRUM_R * s);
    const radius = BIG_DRUM_R * noteKeyScale(scale);
    this.uniforms.uBigR.value = radius;
    this.shell.scale.set(radius, radius * 1.3, radius * DRUM_ASPECT);
    this.shell.position.set(0, 0, BATERIA_JUDGE_Z);
  }

  setStyle(style) {
    const value = style === 'bateria' ? 1 : 0;
    this.shell.visible = value === 1;
    this.uniforms.uJudgeZ.value = value === 1 ? BATERIA_JUDGE_Z : JUDGE_Z;
    if (this.material.defines.BM_BATERIA === value) return;
    this.material.defines.BM_BATERIA = value;
    this.material.needsUpdate = true;
  }

  /** A new run starts before the last one's strikes: forget them, or the drums stay mid-swell. */
  clear() {
    this._laneHit.set(0, 0, 0, 0);
    this._laneHitT.set(-999, -999, -999, -999);
    this._laneHitAmp.set(0, 0, 0, 0);
    this._laneOn.set(0, 0, 0, 0);
    this._lit = true;
    this._combo = this._reach = 0;
    this._waveT = -999;
  }

  /** The combo keeps the road alight; losing it puts the light out. */
  setCombo(combo) { this._combo = combo; }

  /** A run of light up both kerbs, for a streak. */
  wave() { this._waveT = this._songTime; }

  /**
   * Strike a drum. The last song time drawn is at most one frame stale.
   * @param {number} on how well timed it was: 1 lights the drum up, 0 leaves it dark
   * @param {number} dent how far the head gives
   */
  flashLane(lane, amount = 1, on = 0, dent = amount) {
    const k = lane === 0 ? 'x' : lane === 1 ? 'y' : lane === 2 ? 'z' : 'w';
    this._laneHit[k] = Math.min(1.4, this._laneHit[k] + amount);
    this._laneHitT[k] = this._songTime;
    this._laneHitAmp[k] = Math.min(1, dent);
    if (on > 0) {
      this._laneOn[k] = on;
      this._laneOnT[k] = this._songTime;
      this._lit = true;
    }
  }

  /** @param {number} beat the beat of the recording now on the judgment line, counted from a bar */
  update(dt, songTime, scroll, beatUnits, beat, pulse, _bassPulse, _energy, _galera, curveAmp, curveTwist) {
    const u = this.uniforms;
    this._songTime = songTime;
    u.uSongTime.value = songTime;
    u.uScroll.value = scroll;
    u.uBeatUnits.value = beatUnits;
    u.uBeat.value = ((beat % 4) + 4) % 4;
    u.uPulse.value = pulse;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    this._laneHit.multiplyScalar(Math.exp(-dt * 7.5));
    u.uLaneHit.value.copy(this._laneHit);
    u.uLaneHitT.value.copy(this._laneHitT);
    u.uLaneHitAmp.value.copy(this._laneHitAmp);

    if (this._lit) {
      const v = u.uLaneOn.value, on = this._laneOn, at = this._laneOnT;
      v.set(on.x * litAt(songTime - at.x), on.y * litAt(songTime - at.y), on.z * litAt(songTime - at.z), on.w * litAt(songTime - at.w));
      this._lit = v.x + v.y + v.z + v.w > 0;
    }
    // climbs with every note, goes out at once
    const full = Math.min(1, this._combo / FULL_COMBO);
    this._reach += (full - this._reach) * (1 - Math.exp(-dt * (full < this._reach ? 14 : 5)));
    u.uReach.value = this._reach < 0.004 ? -9 : 2 + this._reach ** 2.2 * 90;   // even steps on the screen, not on the ground
    u.uHeat.value = this._reach * (0.35 + 0.65 * Math.min(1, pulse));
    const wave = songTime - this._waveT;
    u.uWave.value = wave >= 0 && wave < WAVE_LIFE ? wave * WAVE_SPEED - 8 : -99;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.shell.geometry.dispose();
    this.shellMaterial.dispose();
  }
}

/** One strip per lane, and a kerb on each side: a face leaning back from the gutter, then its top. */
function roadGeometry(width, lanes) {
  const half = (lanes * LANE_W) / 2, back = half + KERB_LEAN;
  // lane, x and height at each side, position across
  const strips = Array.from({ length: lanes }, (_, i) => [i, [i * LANE_W - half, 0], [(i + 1) * LANE_W - half, 0], -0.5, 0.5]);
  strips.push(
    [-1, [-back, KERB_H], [-half, 0], 2, 1], [-1, [-width / 2, KERB_H], [-back, KERB_H], 4, 3],
    [lanes, [half, 0], [back, KERB_H], 1, 2], [lanes, [back, KERB_H], [width / 2, KERB_H], 3, 4],
  );
  const stride = (SEGMENTS + 1) * 2;
  const pos = new Float32Array(strips.length * stride * 3);
  const strip = new Float32Array(strips.length * stride * 2);
  const idx = new Uint16Array(strips.length * SEGMENTS * 6);
  const mid = (FAR_Z + NEAR_Z) / 2;
  let v = 0, k = 0;
  strips.forEach(([lane, left, right, from, to], s) => {
    const base = s * stride;
    for (let i = 0; i <= SEGMENTS; i++) {
      const z = mid + (i / SEGMENTS - 0.5) * HIGHWAY_LEN;
      for (const [edge, across] of [[left, from], [right, to]]) {
        pos.set([...edge, z], v * 3);
        strip.set([lane, across], v * 2);
        v++;
      }
      if (i === SEGMENTS) continue;
      const a = base + i * 2;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], k);
      k += 6;
    }
  });
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  geo.setAttribute('aStrip', new THREE.BufferAttribute(strip, 2));
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  return geo;
}

/** Shadow fan, front half of the shell, head quad: drawn in that order. */
function drumGeometry() {
  const pos = [], part = [], idx = [];
  const push = (x, y, z, ...p) => { pos.push(x, y, z); part.push(...p); return pos.length / 3 - 1; };
  const FAN = 28, COLS = 24, TOP = BIG_RIM - 0.01, FOOT = 1.02;

  const hub = push(0.16, -1, 0.06, 0, 1, 0);
  for (let i = 0; i <= FAN; i++) {
    const a = (i / FAN) * Math.PI * 2;
    push(Math.cos(a) * 1.24 + 0.16, -1, Math.sin(a) * 1.24 + 0.06, 0, 0, 0);
    if (i) idx.push(hub, hub + i + 1, hub + i);
  }
  const shell = pos.length / 3;
  for (let i = 0; i <= COLS; i++) {
    const a = (i / COLS) * 2 - 1, th = a * Math.PI / 2;
    push(Math.sin(th) * TOP, 0, Math.cos(th) * TOP, 1, a, 0);
    push(Math.sin(th) * FOOT, -1, Math.cos(th) * FOOT, 1, a, 1);
    if (i < COLS) {
      const k = shell + i * 2;
      idx.push(k, k + 1, k + 2, k + 2, k + 1, k + 3);
    }
  }
  const R = BIG_RIM + 0.08, head = pos.length / 3;
  for (const [x, z] of [[-R, -R], [-R, R], [R, -R], [R, R]]) push(x, 0, z, 2, x, z);
  idx.push(head, head + 1, head + 2, head + 2, head + 1, head + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 3));
  geo.setIndex(idx);
  return geo;
}
