import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import {
  FAR_Z, NEAR_Z, HIGHWAY_LEN, LANE_W, highwayWidth, JUDGE_Z, BATERIA_JUDGE_Z,
  DRUM_R, DRUM_R_MAX, DRUM_ASPECT, BIG_DRUM_R, BIG_DRUM_HEAD, BIG_DRUM_RIM,
  noteKeyScale,
} from './layout.js';

/**
 * HIGHWAY — the lacquered road, its inlaid shoulders and the drums.
 *
 * The meshes never move: scroll is a uniform. Everything that only changes along
 * the road is worked out per vertex, on six strips (four lanes, two shoulders)
 * whose vertices are not shared, so each strip can also carry its own flat values.
 */

const SEGMENTS = 48;

/**
 * Two materials, not one material in two hues: red-black lacquer inlaid with gold
 * and ember, and night glass etched in silver and ice. These are the values the
 * shader WRITES (what the composite then grades), so they are not THREE.Colors.
 */
const PAINT = {
  garantido: {
    cold: 0,
    deck: [0.150, 0.030, 0.046],
    far: [0.115, 0.022, 0.034],
    sheen: [0.95, 0.30, 0.16],
    line: [1.00, 0.46, 0.20],
    strike: [0.95, 0.34, 0.09],
    ground: [0.120, 0.018, 0.030],
    inlayA: [0.92, 0.64, 0.25],
    inlayB: [0.80, 0.17, 0.07],
    rail: [0.52, 0.055, 0.075],
    bead: [1.00, 0.88, 0.62],
    skin: [0.400, 0.235, 0.185],
    paint: [0.560, 0.060, 0.080],
    trim: [0.86, 0.62, 0.27],
    hoop: [0.72, 0.090, 0.085],
    staveA: [0.60, 0.065, 0.080],
    staveB: [0.34, 0.030, 0.055],
    rope: [0.92, 0.80, 0.58],
    flash: [0.96, 0.42, 0.10],
  },
  caprichoso: {
    cold: 1,
    deck: [0.026, 0.074, 0.182],
    far: [0.020, 0.056, 0.145],
    sheen: [0.22, 0.52, 0.95],
    line: [0.42, 0.78, 1.00],
    strike: [0.28, 0.72, 1.00],
    ground: [0.014, 0.036, 0.110],
    inlayA: [0.74, 0.84, 0.94],
    inlayB: [0.16, 0.50, 0.84],
    rail: [0.080, 0.230, 0.560],
    bead: [0.88, 0.98, 1.00],
    skin: [0.175, 0.260, 0.430],
    paint: [0.070, 0.270, 0.680],
    trim: [0.68, 0.79, 0.90],
    hoop: [0.130, 0.400, 0.800],
    staveA: [0.080, 0.230, 0.600],
    staveB: [0.040, 0.095, 0.300],
    rope: [0.82, 0.90, 0.96],
    flash: [0.34, 0.80, 1.00],
  },
};
const PAINT_KEYS = Object.keys(PAINT.garantido).filter((k) => k !== 'cold');
const uName = (k) => `u${k[0].toUpperCase()}${k.slice(1)}`;

/** Per-key strike state. The vertex stage is highp, which song time needs. */
const STRIKE_CHUNK = /* glsl */ `
  uniform vec4 uLaneHit, uLaneHitAmp, uLaneHitT;
  // ripple radius, ripple strength, and how far the head has swollen
  vec3 bmStrike(float t, float amp){
    float age = clamp(uSongTime - t, 0.0, 8.0);
    float k = min(age / 0.34, 1.0);
    return vec3(k * 1.15, (1.0 - k) * amp, exp(-age * 7.0) * (cos(age * 20.0) * 0.65 + 0.35) * amp);
  }
`;

/**
 * One drum, shared by the row painted on the road and the big BATERIA drum. Head
 * space: x across, +y toward the player, 1.0 is the drum radius.
 */
const drumChunk = (skinR, rimR) => /* glsl */ `
  uniform vec3 uSkin, uPaint, uTrim, uHoop, uStaveA, uStaveB, uRope, uFlash;
  uniform float uCold;

  float bmEmblem(vec2 p){
    p.x = abs(p.x);
    if (uCold < 0.5) return length(vec2(p.x, p.y + 0.16 - 0.72 * sqrt(p.x))) - 1.0;
    const vec2 k1 = vec2(0.809017, -0.587785);
    p -= 2.0 * max(dot(k1, p), 0.0) * k1;
    p -= 2.0 * max(dot(vec2(-k1.x, k1.y), p), 0.0) * vec2(-k1.x, k1.y);
    p.x = abs(p.x);
    p.y -= 1.16;
    const vec2 ba = vec2(0.587785, 0.809017) * 0.52 - vec2(0.0, 1.0);
    float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, 1.16);
    return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
  }

  vec3 bmDrumHead(vec2 p, vec2 px, float r, float hitSkin, float hitRim, vec2 wave){
    vec2 rd = p / max(r, 1e-3);
    float aa = max(dot(abs(rd), px), 0.004);
    float key = dot(rd, vec2(-0.628, -0.778));   // +1 faces the shared lamp
    // cos 8θ and cos 16θ by angle doubling: lugs and petals without an atan
    float c8 = rd.x * rd.x - rd.y * rd.y;
    c8 = 2.0 * c8 * c8 - 1.0;
    c8 = 2.0 * c8 * c8 - 1.0;
    float c16 = 2.0 * c8 * c8 - 1.0;
    float lo = min(hitSkin, 1.0);

    // one clean wavelet leaving the middle: it bends both the light and the paint
    float w = (r - wave.x) * 3.0;
    float rip = w * max(1.0 - w * w, 0.0) * 2.6 * wave.y;

    vec2 l = p - vec2(-0.25, -0.32) * ${skinR.toFixed(2)};
    float lamp = max(1.0 - ${(1.3 / skinR / skinR).toFixed(3)} * dot(l, l), 0.0);
    float lit = 0.62 + 0.72 * lamp * lamp + rip * key * 0.6;
    lit *= 1.0 - 0.60 * smoothstep(${(skinR * 0.72).toFixed(3)}, ${skinR.toFixed(3)}, r) * clamp(0.35 + key, 0.0, 1.0);
    vec3 skin = uSkin * lit + uFlash * hitSkin * (0.17 - 0.09 * r * r);

    // painted petals round the edge, then the emblem
    float petal = ${(skinR * 0.80).toFixed(3)} - r + c16 * ${(skinR * 0.055).toFixed(3)};
    vec3 trim = uTrim * (0.42 + 0.36 * lamp) + uFlash * hitSkin * 0.30;
    skin = mix(skin, trim, COV(petal - 0.026, aa));
    skin = mix(skin, uPaint * (0.16 + 0.34 * lit) + uFlash * hitSkin * 0.15, COV(petal, aa));
    float e = bmEmblem(vec2(p.x, -p.y * 1.06) * (1.0 + rip * 0.11) / ${(skinR * 0.45).toFixed(3)}) * ${(skinR * 0.45).toFixed(3)};
    vec3 mark = mix(uPaint * (0.42 + 0.60 * lit), mix(uFlash, uRope * 1.08, clamp(-e * 6.0, 0.0, 1.0)), lo);
    skin = mix(skin, trim, COV(e - 0.040, px.x));
    skin = mix(skin, mark, COV(e, px.x));

    // the hoop: a round lacquered bar with lugs over it
    float h = (r - ${((skinR + rimR) / 2).toFixed(4)}) / ${((rimR - skinR) / 2).toFixed(4)};
    float ha = aa / ${((rimR - skinR) / 2).toFixed(4)};
    vec3 hoop = mix(uHoop, uFlash * 1.1, 0.55 * min(hitRim, 1.0)) * (0.62 + 0.55 * h * key + 0.25 * hitRim);
    hoop *= 1.0 - 0.6 * smoothstep(0.55, 0.80, c8);
    hoop = mix(hoop, uTrim * (0.55 + 0.40 * key * h) + uFlash * hitRim * 0.25, smoothstep(0.80, 0.90, c8));
    hoop = mix(hoop, uTrim * (0.62 + 0.30 * key) + (uFlash + 0.2) * hitRim * 0.55, COV(0.74 - h, ha));
    hoop = mix(hoop, uTrim + 0.12, COV(abs(h - 0.22) - 0.17, ha) * smoothstep(0.62, 0.92, key));
    hoop *= 1.0 - 0.75 * COV(h + 0.86, ha);
    return mix(skin, hoop, COV(${skinR.toFixed(3)} - r, aa));
  }

  // a: angle round the shell (0 faces the player), v: 0 under the hoop, 1 on the deck
  vec3 bmDrumWall(float a, float v, float n, float pa, float pv, float hit){
    vec3 col = mix(uStaveA, uStaveB, COV(0.25 - abs(fract(a * 1.75 + 0.25) - 0.5), pa * 1.75));
    float shade = 0.34 + 0.78 * max(sqrt(max(1.0 - n * n, 0.0)) * 0.72 - n * 0.62, 0.0);
    col *= shade;
    col += uTrim * smoothstep(0.10, 0.0, abs(n + 0.46)) * 0.16;
    // ropes laced between the hoops, each with its shadow
    float zig = abs(abs(fract(a * 3.5) - 0.5) * 2.0 - v * 1.10 + 0.04) * 0.6;
    float za = max(pa * 4.2, pv);
    float front = smoothstep(0.99, 0.88, abs(n));
    col *= 1.0 - 0.45 * COV(zig - 0.115, za + 0.05) * front;
    col = mix(col, uRope * shade * 0.85, COV(zig - 0.050, za) * front);
    col *= 0.35 + 0.65 * smoothstep(0.02, 0.24, v);
    vec3 foot = mix(uHoop * (1.35 - v), uTrim, COV(abs(v - 0.83) - 0.025, pv)) * shade;
    col = mix(col, foot, COV(0.80 - v, pv));
    return col + uFlash * hit * 0.16 * (1.0 - v);
  }
`;

const COV_CHUNK = /* glsl */ `
  // coverage of a signed distance, d < 0 inside, over a footprint of a
  #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)
`;

const SKIN_R = 0.90;
const RIM_R = 1.04;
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
      uPulse: { value: 0 },
      uBassPulse: { value: 0 },
      uEnergy: { value: 0.5 },
      uGalera: { value: 0.6 },
      uJudgeZ: { value: JUDGE_Z },
      uCold: { value: 0 },
      uDrumR: { value: DRUM_R },                            // head radius, lane widths
      uBigR: { value: BIG_DRUM_R },                         // BATERIA drum radius, world units
      uLaneHit: { value: new THREE.Vector4(0, 0, 0, 0) },   // per-lane afterglow
      // Strike time and strength are kept apart from the afterglow, which decays.
      uLaneHitT: { value: new THREE.Vector4(-999, -999, -999, -999) },
      uLaneHitAmp: { value: new THREE.Vector4(0, 0, 0, 0) },
    };
    for (const k of PAINT_KEYS) this.uniforms[uName(k)] = { value: new THREE.Vector3() };

    this.material = new THREE.ShaderMaterial({
      defines: { BM_BATERIA: 0 },
      uniforms: this.uniforms,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        ${STRIKE_CHUNK}
        attribute vec2 aStrip;       // lane, position across it (-0.5..0.5; shoulders 1..2)
        uniform float uScroll, uBeatUnits, uJudgeZ, uDrumR;
        uniform float uPulse, uBassPulse, uEnergy, uGalera;
        uniform vec3 uDeck, uFar, uSheen;
        varying highp vec4 vQ;       // across, beat, drum head x, y
        varying vec4 vDeck;          // deck colour, strength of the painted light
        varying vec4 vHit;           // struck glow, ripple radius, ripple strength, shell lean
        varying float vGrain;

        void main(){
          float z = position.z, ahead = uJudgeZ - z;
          float dist = clamp(-z / 82.0, 0.0, 1.0);
          float lane = aStrip.x;
          vec3 p = bmBend(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);

          // beat 0 crosses the judgment line on the beat; wrapped so it stays small
          vQ = vec4(aStrip.y, mod(uScroll / uBeatUnits, 4.0) + ahead / uBeatUnits, lane < 0.0 ? 9.0 : -9.0, 9.0);

          float along = mod(uScroll, 500.0) + ahead;    // both waves close over 500 units
          vGrain = lane * 0.37 + 0.35 * sin(along * 0.3769911) + 0.12 * sin(along * 1.1309734);

          float hit, age, amp;
          vec3 strike = vec3(0.0);
        #if BM_BATERIA
          // the middle two strips are one wide lane
          float inner = 1.0 - step(1.0, abs(lane - ${((lanes - 1) / 2).toFixed(1)}));
          if (inner > 0.5) vQ.x = position.x / ${(LANE_W * 2).toFixed(2)};
          hit = max(uLaneHit.x, uLaneHit.y) * inner;
          age = uSongTime - max(uLaneHitT.x, uLaneHitT.y);
          amp = uLaneHitT.x > uLaneHitT.y ? uLaneHitAmp.x : uLaneHitAmp.y;
        #else
          vec4 sel = vec4(equal(vec4(0.0, 1.0, 2.0, 3.0), vec4(lane)));
          hit = dot(uLaneHit, sel);
          float struckAt = dot(uLaneHitT, sel);
          age = uSongTime - struckAt;
          amp = dot(uLaneHitAmp, sel);
          if (lane > -0.5 && lane < ${(lanes - 0.5).toFixed(1)}) {
            strike = bmStrike(struckAt, amp);
            // capped: two neighbours struck together must not merge
            float rEff = min(uDrumR * (1.0 + strike.z * 0.22), 0.425);
            vQ.zw = vec2(aStrip.y, -ahead / ${(LANE_W * DRUM_ASPECT).toFixed(4)}) / rEff;
          }
        #endif
          // the light runs up the lane from the drum and thins out as it goes
          float tail = clamp(1.0 - abs(ahead) / (ahead < 0.0 ? 7.0 : 38.0), 0.0, 1.0);
          // a held note re-strikes softly ten times a second: its column stays up
          float rise = amp < 0.4 ? 1.0 : smoothstep(-8.0, 0.0, clamp(age, 0.0, 1.0) * 130.0 - ahead);
          float glow = hit * tail * tail * rise;
          vHit = vec4(glow, strike.xy, (${((lanes - 1) / 2).toFixed(1)} - lane) * 0.125);

          // lacquer: near-black from above, a mirror along its length
          vec3 eye = normalize(cameraPosition - p);
          float graze = 1.0 - clamp(eye.y, 0.0, 1.0);
          graze *= graze; graze *= graze;
          float stage = smoothstep(0.55, 1.0, dist);
          float pool = smoothstep(8.0, 0.0, abs(ahead));
          vec3 col = mix(uDeck, uFar, dist);
          col += uSheen * (graze * (0.018 + 0.030 * uEnergy + 0.05 * uPulse)
                         + stage * stage * (0.09 + 0.09 * uEnergy + 0.10 * uPulse)
                         + pool * (0.012 + 0.10 * uPulse));
        #if BM_BATERIA
          float near = 1.0 - smoothstep(4.9, 8.8, -ahead) * 0.93;
        #else
          float near = 1.0 - smoothstep(0.9, 4.6, -ahead) * 0.93;
        #endif
          vDeck = vec4(col * near, near * mix(1.0, 0.42, smoothstep(0.25, 0.95, dist))
                                 * (0.80 + 0.20 * uGalera + 0.9 * uPulse + 0.25 * uBassPulse));
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${COV_CHUNK}
        ${drumChunk(SKIN_R, RIM_R)}
        uniform vec3 uLine, uStrike, uGround, uInlayA, uInlayB, uRail, uBead;
        varying highp vec4 vQ;
        varying vec4 vDeck;
        varying vec4 vHit;
        varying float vGrain;

        void main(){
          highp vec4 fw = fwidth(vQ);
          vec3 col = vDeck.rgb;
          // distance to the nearest beat, in beats. Every painted width below has a
          // floor of about a pixel, so nothing crawls or shimmers up the road.
          float beat = abs(fract(vQ.y + 0.5) - 0.5);
          float down = step(abs(fract(vQ.y * 0.25 + 0.5) - 0.5), 0.125);

          if (vQ.x < 0.75) {
            float t = abs(vQ.x) * 2.0;             // 0 mid-lane, 1 on the divider
            float t2 = t * t, t4 = t2 * t2;
            float px = fw.x * 2.0;
            // lacquer over wood grain, or a pane of glass per beat with a slanted glare
            float close = 1.0 - smoothstep(0.03, 0.11, px);
            float grain = abs(fract(vQ.x * 5.0 + vGrain) - 0.5) * abs(fract(vQ.x * 8.3 - vGrain * 0.7) - 0.5);
            float glare = fract(vQ.y + vQ.x * 0.16);
            glare = COV(abs(glare - 0.66) - 0.15, fw.y + 0.004) + COV(abs(glare - 0.88) - 0.02, fw.y + 0.004);
            col *= 0.82 + 0.40 * t2 + mix(grain * 1.5 * close, glare * 0.34, uCold);
            float line = COV(1.0 - t - max(0.017, px * 0.55), px);
            col += uLine * (line * 0.44 + t4 * t4 * 0.060) * vDeck.w;
            float bar = COV(beat - max(0.0035, fw.y * 0.55), fw.y);
            col += uLine * bar * (0.15 + 0.20 * down) * (0.45 + 0.55 * t2) * vDeck.w;
            col += uStrike * vHit.x * (0.11 + 0.36 * t4);

        #if !BM_BATERIA
            if (abs(vQ.w - 0.4) < 2.0) {
              vec2 p = vQ.zw;
              float r = length(p);
              vec2 s = vec2(vHit.w * 0.62, 0.62);

              // light spilling from under a struck head, then the contact shadow
              col += uStrike * vHit.x * smoothstep(1.75, 1.0, r) * 0.30;
              col *= 1.0 - 0.88 * smoothstep(1.50, 0.82, length(p - s * 0.9 - vec2(0.09, 0.07)));

              /* The shell: a disc swept from the head down to the deck and narrowing
                 on the way. v is where this pixel first meets the sweep. */
              const float R0 = ${(RIM_R - 0.03).toFixed(3)}, DR = 0.15;
              float qa = dot(s, s) - DR * DR;
              float qb = dot(p, s) - R0 * DR;
              float qd = qb * qb - qa * (r * r - R0 * R0);
              float v = (qb - sqrt(max(qd, 0.0))) / qa;
              float n = clamp((p.x - s.x * v) / (R0 - DR * v), -1.0, 1.0);
              float edge = max(fw.w, 0.01) * 1.7;
              float n4 = n * n * n * n;
              float a = n * (0.64 + 0.36 * n4);      // about asin(n), 1 at the side
              // its slope by hand: derivatives are undefined inside a branch
              vec3 wall = bmDrumWall(a, v, n, fw.z * (0.70 + 1.95 * n4), edge, vHit.x);
              col = mix(col, wall, COV(v - 1.0, edge) * step(0.0, v) * clamp(qd / 0.03, 0.0, 1.0));

              float disc = COV(r - ${RIM_R.toFixed(3)}, max(dot(abs(p), fw.zw) / max(r, 0.1), 0.004));
              if (disc > 0.0) col = mix(col, bmDrumHead(p, fw.zw, r, vHit.x, vHit.x, vHit.yz), disc);
            }
        #endif
          } else {
            /* Shoulder: hairline, inlaid band, hairline, rail with its beads. */
            float u = vQ.x - 1.0;                  // 0 at the lanes, 1 at the edge
            float a = abs(u - 0.355) / 0.215;      // 0 mid-band, 1 at its border
            float ap = fw.x / 0.215;
            highp float cell = vQ.y * 16.0;
            float d = abs(fract(cell) - 0.5) * 2.0;
            // a + d draws a diamond; the product term pinches every other one into a star
            float star = uCold * step(0.5, fract(cell * 0.5));
            float s = a + d + a * d * star * 5.0;
            float sp = ap + fw.y * 32.0;
            vec3 inlay = mix(uGround, uInlayB, COV(1.22 - s, sp) * (0.75 - 0.50 * uCold));
            inlay = mix(inlay, uInlayA, COV(abs(s - 0.74) - 0.13, sp));
            inlay = mix(inlay, mix(uInlayB, uInlayA, star), COV(s - 0.36 - star * 0.4, sp));
            inlay = mix(inlay, uInlayA * 0.30 + uInlayB * 0.22, smoothstep(0.7, 1.9, sp));
            col = mix(uGround, inlay, COV(a - 1.0, ap)) * (0.42 + 0.30 * (1.0 - 2.0 * beat)) * vDeck.w;
            col += uInlayA * COV(abs(a - 1.24) - max(0.05, ap * 0.5), ap) * 0.50 * vDeck.w;
            col += uLine * COV(u - max(0.022, fw.x * 0.55), fw.x) * 0.44 * vDeck.w;   // the last divider's other half

            float c = (u - 0.80) / 0.18;           // across the rail
            float cp = fw.x / 0.18;
            float side = vQ.z > 0.0 ? 1.0 : -1.0;  // the lamp is on the left of both rails
            vec3 rail = uRail * (0.95 - 0.70 * c * c + 0.25 * c * side) + uBead * COV(abs(c - 0.46 * side) - max(0.07, cp * 0.4), cp) * 0.42;
            // eight beads a beat; the big one reaches the judgment line on the beat
            float q = abs(fract(vQ.y * 8.0 + 0.5) - 0.5) * 0.125;
            float on = 1.0 - smoothstep(0.05, 0.07, beat);
            float lamp = length(vec2(c, q / max(0.009 + 0.006 * on, fw.y * 1.2)));
            float halo = max(1.0 - lamp * 0.42, 0.0);
            rail = mix(rail, uBead * (0.55 + 0.50 * on), COV(lamp - 0.50 - 0.25 * on, max(cp, fw.y * 60.0)));
            rail += uLine * halo * halo * (0.10 + 0.55 * on);
            col = mix(col, rail * vDeck.w, COV(abs(c) - 1.0, cp));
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
    for (const k of ['uSongTime', 'uCold', 'uLaneHit', 'uLaneHitT', 'uLaneHitAmp',
      'uSkin', 'uPaint', 'uTrim', 'uHoop', 'uStaveA', 'uStaveB', 'uRope', 'uFlash']) {
      this.shellUniforms[k] = this.uniforms[k];
    }
    this.shellMaterial = new THREE.ShaderMaterial({
      uniforms: this.shellUniforms,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      vertexShader: /* glsl */ `
        uniform highp float uSongTime;
        ${STRIKE_CHUNK}
        attribute vec3 aPart;        // 0 shadow, 1 shell, 2 head; then the part's own axes
        varying highp vec4 vPart;    // and how far the wall is from turning away
        varying vec4 vHit;           // skin, rim, ripple radius, ripple strength
        void main(){
          vec3 skin = bmStrike(uLaneHitT.x, uLaneHitAmp.x);
          vec3 rim = bmStrike(uLaneHitT.y, uLaneHitAmp.y);
          vHit = vec4(uLaneHit.xy, skin.xy);
          vec3 p = position;
          p.xz *= 1.0 + max(skin.z, rim.z * 0.6) * 0.055;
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
          vec3 col = vec3(0.0);
          float alpha;
          if (vPart.x < 0.5) {
            alpha = vPart.y * vPart.y * 0.9;
          } else if (vPart.x < 1.5) {
            float a = vPart.y, v = vPart.z;
            float n = sin(a * 1.5708);
            col = bmDrumWall(a, v, n, fw.y, fw.z, max(vHit.x, vHit.y));
            // the medallion on the front
            vec2 m = vec2(a * 1.62, (v - 0.50 - 1.15 * a * a) * 1.25);   // round on screen, not on the wall
            float d = length(m) - 0.30;
            float e = bmEmblem(vec2(m.x, -m.y) / 0.17) * 0.17;
            float shade = 0.75 - 0.25 * n;
            col *= 1.0 - 0.6 * smoothstep(0.12, 0.0, d);
            col = mix(col, uTrim * shade, COV(d, fw.z * 1.3));
            col = mix(col, uStaveB * 0.7, COV(d + 0.045, fw.z * 1.3));
            col = mix(col, uRope * shade + uFlash * 0.3 * max(vHit.x, vHit.y), COV(e, fw.z * 1.3));
            alpha = COV(v - 1.0 + fw.z, fw.z) * clamp(vPart.w / fw.w, 0.0, 1.0);
          } else {
            vec2 p = vPart.yz;
            float r = length(p);
            alpha = COV(r - ${BIG_RIM.toFixed(3)}, max(dot(abs(p), fw.yz) / max(r, 0.1), 0.004));
            col = bmDrumHead(p, fw.yz, r, vHit.x, vHit.y, vHit.zw);
          }
          gl_FragColor = vec4(col, alpha);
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
    this._songTime = 0;
  }

  setTheme(theme) {
    const paint = PAINT[theme.key] || PAINT.garantido;
    this.uniforms.uCold.value = paint.cold;
    for (const k of PAINT_KEYS) this.uniforms[uName(k)].value.fromArray(paint[k]);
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

  /** Strike a drum. The last song time drawn is at most one frame stale. */
  /** A new run starts before the last one's strikes: forget them, or the drums stay mid-swell. */
  clear() {
    this._laneHit.set(0, 0, 0, 0);
    this._laneHitT.set(-999, -999, -999, -999);
    this._laneHitAmp.set(0, 0, 0, 0);
  }

  flashLane(lane, amount = 1) {
    const k = lane === 0 ? 'x' : lane === 1 ? 'y' : lane === 2 ? 'z' : 'w';
    this._laneHit[k] = Math.min(1.4, this._laneHit[k] + amount);
    this._laneHitT[k] = this._songTime;
    this._laneHitAmp[k] = Math.min(1, amount);
  }

  update(dt, songTime, scroll, beatUnits, pulse, bassPulse, energy, galera, curveAmp, curveTwist) {
    const u = this.uniforms;
    this._songTime = songTime;
    u.uSongTime.value = songTime;
    u.uScroll.value = scroll;
    u.uBeatUnits.value = beatUnits;
    u.uPulse.value = pulse;
    u.uBassPulse.value = bassPulse;
    u.uEnergy.value = energy;
    u.uGalera.value = galera;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    this._laneHit.multiplyScalar(Math.exp(-dt * 7.5));
    u.uLaneHit.value.copy(this._laneHit);
    u.uLaneHitT.value.copy(this._laneHitT);
    u.uLaneHitAmp.value.copy(this._laneHitAmp);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.shell.geometry.dispose();
    this.shellMaterial.dispose();
  }
}

/** One strip per lane plus two shoulders, over the same rectangle as ever. */
function roadGeometry(width, lanes) {
  const strips = lanes + 2, stride = (SEGMENTS + 1) * 2;
  const pos = new Float32Array(strips * stride * 3);
  const strip = new Float32Array(strips * stride * 2);
  const idx = new Uint16Array(strips * SEGMENTS * 6);
  const half = (lanes * LANE_W) / 2, mid = (FAR_Z + NEAR_Z) / 2;
  const edges = [-width / 2, ...Array.from({ length: lanes + 1 }, (_, i) => i * LANE_W - half), width / 2];
  let v = 0, k = 0;
  for (let s = 0; s < strips; s++) {
    const across = s === 0 ? [2, 1] : s === strips - 1 ? [1, 2] : [-0.5, 0.5];
    const base = s * stride;
    for (let i = 0; i <= SEGMENTS; i++) {
      for (let j = 0; j < 2; j++, v++) {
        pos.set([edges[s + j], 0, mid + (i / SEGMENTS - 0.5) * HIGHWAY_LEN], v * 3);
        strip.set([s - 1, across[j]], v * 2);
      }
      if (i === SEGMENTS) continue;
      const a = base + i * 2;
      idx.set([a, a + 2, a + 1, a + 1, a + 2, a + 3], k);
      k += 6;
    }
  }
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
  const FAN = 20, COLS = 24, TOP = BIG_RIM - 0.03, FOOT = 0.98;

  const hub = push(0, -1, 0.1, 0, 1, 0);
  for (let i = 0; i <= FAN; i++) {
    const a = (i / FAN) * Math.PI * 2;
    push(Math.cos(a) * 1.55, -1, Math.sin(a) * 1.55 + 0.1, 0, 0, 0);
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
  const R = BIG_RIM + 0.05, head = pos.length / 3;
  for (const [x, z] of [[-R, -R], [-R, R], [R, -R], [R, R]]) push(x, 0, z, 2, x, z);
  idx.push(head, head + 1, head + 2, head + 2, head + 1, head + 3);

  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('aPart', new THREE.Float32BufferAttribute(part, 3));
  geo.setIndex(idx);
  return geo;
}
