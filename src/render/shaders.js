import { BEND_RANGE, HORIZON_LIFT } from './layout.js';

/**
 * Shared GLSL. The bend function lives here and *only* here — the highway, the
 * notes, the hold tails, the sparks and the shock rings all call the identical
 * function, so nothing can ever slide off the track.
 */
export const BEND_CHUNK = /* glsl */ `
// uSongTime is explicitly highp: it is shared with fragment stages that declare
// "precision mediump float", and GLSL requires a uniform's precision to match
// across stages or the program fails to link. It also genuinely needs the
// range — a 3-minute song in mediump would quantise into visible steps.
uniform highp float uSongTime;
uniform float uCurveAmp;
uniform float uCurveTwist;

vec3 bmBend(vec3 p){
  float d = clamp(-p.z / ${BEND_RANGE.toFixed(1)}, 0.0, 1.0);
  float k = d * d;
  p.x += sin(d * 2.6 + uCurveTwist) * uCurveAmp * k;
  p.y += k * ${HORIZON_LIFT.toFixed(1)} + sin(d * 7.0 - uSongTime * 1.2) * 0.45 * k;
  return p;
}
`;

/** Cheap hash/noise pair — 4 ALU, no texture fetch. */
export const NOISE_CHUNK = /* glsl */ `
float bmHash2(vec2 p){ return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123); }
float bmNoise(vec2 p){
  vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bmHash2(i), bmHash2(i + vec2(1,0)), f.x),
             mix(bmHash2(i + vec2(0,1)), bmHash2(i + vec2(1,1)), f.x), f.y);
}
`;

/** Signed distance to a rounded rectangle — used for every note tile. */
export const SDF_CHUNK = /* glsl */ `
float bmRoundRect(vec2 p, vec2 b, float r){
  vec2 q = abs(p) - b + r;
  return length(max(q, 0.0)) + min(max(q.x, q.y), 0.0) - r;
}
float bmSeg(vec2 p, vec2 a, vec2 b){
  vec2 pa = p - a, ba = b - a;
  float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
  return length(pa - ba * h);
}
`;

/** The two bois' emblems as signed distances, about one unit across, +y up. */
export const EMBLEM_CHUNK = /* glsl */ `
float bmHeart(vec2 p){
  p.x = abs(p.x);
  return length(vec2(p.x, p.y + 0.16 - 0.72 * sqrt(p.x))) - 1.0;
}
float bmStar(vec2 p){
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
`;
