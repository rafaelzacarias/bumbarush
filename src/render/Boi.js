import * as THREE from 'three';
import { HORIZON_LIFT } from './layout.js';

/**
 * The festival ox. One opaque mesh standing on a small stage at the end of the
 * road: every part is a lofted surface with analytic smooth normals, baked
 * occlusion and rig weights, painted and danced entirely in the shader.
 *
 * Model space is world units with +z toward the player. Head parts are modelled
 * around HEAD and swing about NECK.
 */
const ROOT_Z = -90;
const HEAD = [0, 10.9, 7.9];
const NECK = [0, 10.2, 5.0];
const TURN_Z = 2.2;
const FOLDS = 16;
/** Body plan, shared by the barrel's lower edge and the top of the skirt. */
const PLAN = { a: 4.5, b: 6.9, z: -1.0, belt: 5.7, e: 2.5 };

const PART = { COAT: 0, HEAD: 1, HORN: 2, EAR: 3, EYE: 4, MUZZLE: 5, SKIRT: 6, RUFF: 7, STAGE: 8, TUFT: 9 };

const { PI, sin, cos, abs, pow, sqrt, max, min } = Math;
const TAU = PI * 2;
const mix = (a, b, t) => a + (b - a) * t;
const spow = (x, e) => Math.sign(x) * pow(abs(x), e);

/** Monotone-ish smooth curve through [x, y] keys (Catmull-Rom on y). */
function curve(keys) {
  return (x) => {
    let i = 0;
    while (i < keys.length - 2 && x > keys[i + 1][0]) i++;
    const a = keys[max(0, i - 1)], b = keys[i], c = keys[i + 1], d = keys[min(keys.length - 1, i + 2)];
    const h = c[0] - b[0], t = min(1, max(0, (x - b[0]) / h));
    const mb = ((c[1] - a[1]) / (c[0] - a[0] || 1)) * h, mc = ((d[1] - b[1]) / (d[0] - b[0] || 1)) * h;
    const t2 = t * t, t3 = t2 * t;
    return (2 * t3 - 3 * t2 + 1) * b[1] + (t3 - 2 * t2 + t) * mb + (3 * t2 - 2 * t3) * c[1] + (t3 - t2) * mc;
  };
}

function bezier(p, t) {
  const s = 1 - t, a = s * s * s, b = 3 * s * s * t, c = 3 * s * t * t, d = t * t * t;
  return [0, 1, 2].map((k) => a * p[0][k] + b * p[1][k] + c * p[2][k] + d * p[3][k]);
}

/** Spheres standing in for the big masses when occlusion is baked. */
const OCCLUDERS = [
  [0, 9.0, 1.6, 4.5], [0, 8.8, -3.6, 4.4],
  [HEAD[0], HEAD[1] + 1.2, HEAD[2] - 0.2, 2.9], [HEAD[0], HEAD[1] - 2.3, HEAD[2] + 1.8, 2.3],
];

class Sculptor {
  constructor() {
    this.pos = []; this.nor = []; this.surf = []; this.rig = []; this.idx = [];
  }

  /**
   * Loft fn(u, v) → [x, y, z] over rows × cols. Rows run along the part, columns
   * around it. `rig(u, v, p)` → [head, cloth, side, flap].
   */
  loft(part, rows, cols, fn, { rig = () => [0, 0, 0, 0], uv = (u, v) => [u, v], ao = 1, open = false } = {}) {
    const E = 1e-3, base = this.pos.length / 3, P = [], N = [], stride = cols + 1;
    const wrap = (v) => (open ? min(1, max(0, v)) : v);
    let facing = 0;
    for (let i = 0; i <= rows; i++) {
      const u = i / rows, us = min(1 - 2 * E, max(2 * E, u)), c = [0, 0, 0], row = [];
      for (let j = 0; j <= cols; j++) {
        const v = j / cols;
        const a = fn(us + E, v), b = fn(us - E, v), d = fn(us, wrap(v + E)), e = fn(us, wrap(v - E));
        const du = a.map((x, k) => x - b[k]), dv = d.map((x, k) => x - e[k]);
        const n = [du[1] * dv[2] - du[2] * dv[1], du[2] * dv[0] - du[0] * dv[2], du[0] * dv[1] - du[1] * dv[0]];
        const l = Math.hypot(...n) || 1;
        const p = fn(u, v), q = fn(us, v);
        row.push([n.map((x) => x / l), q]);
        for (let k = 0; k < 3; k++) c[k] += q[k] / stride;
        P.push(p);
      }
      for (const [n, q] of row) {
        N.push(n);
        facing += n[0] * (q[0] - c[0]) + n[1] * (q[1] - c[1]) + n[2] * (q[2] - c[2]);
      }
    }
    const s = facing < 0 ? -1 : 1;
    for (let i = 0; i <= rows; i++) {
      for (let j = 0; j <= cols; j++) {
        const k = i * stride + j, p = P[k], n = N[k].map((x) => x * s), u = i / rows, v = j / cols;
        this.pos.push(...p); this.nor.push(...n);
        this.surf.push(part, ...uv(u, v, p), (typeof ao === 'function' ? ao(u, v, p) : ao) * occlusion(p, n));
        this.rig.push(...rig(u, v, p));
      }
    }
    const same = (a, b) => Math.hypot(P[a][0] - P[b][0], P[a][1] - P[b][1], P[a][2] - P[b][2]) < 1e-4;
    const tri = (a, b, c) => {
      if (same(a, b) || same(b, c) || same(a, c)) return;
      if (s > 0) this.idx.push(base + a, base + b, base + c); else this.idx.push(base + a, base + c, base + b);
    };
    for (let i = 0; i < rows; i++) {
      for (let j = 0; j < cols; j++) {
        const a = i * stride + j, b = a + stride;
        tri(a, b, b + 1); tri(a, b + 1, a + 1);
      }
    }
  }

  build() {
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(this.nor, 3));
    g.setAttribute('aSurf', new THREE.Float32BufferAttribute(this.surf, 4));
    g.setAttribute('aRig', new THREE.Float32BufferAttribute(this.rig, 4));
    g.setIndex(this.idx);
    g.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    return g;
  }
}

function occlusion(p, n) {
  let light = 1;
  for (const [x, y, z, r] of OCCLUDERS) {
    const dx = x - p[0], dy = y - p[1], dz = z - p[2], d2 = dx * dx + dy * dy + dz * dz, d = sqrt(d2);
    if (d < r * 1.02) continue;
    light *= 1 - 0.85 * max(0, (dx * n[0] + dy * n[1] + dz * n[2]) / d + 0.15) * min(1, (r * r) / d2);
  }
  return max(0.12, light);
}

function sculpt() {
  const S = new Sculptor();
  const inHead = (p) => [p[0] + HEAD[0], p[1] + HEAD[1], p[2] + HEAD[2]];
  const headRig = () => [1, 0, 0, 0];

  /* body: a barrel with a shoulder hump, open underneath where the skirt starts */
  const { a: BA, b: BB, z: BZ, belt, e: BE } = PLAN;
  const ridge = curve([[-1, 6.6], [-0.6, 7.0], [-0.1, 6.5], [0.42, 7.9], [0.75, 6.9], [1, 5.6]]);
  S.loft(PART.COAT, 12, 14, (u, v) => {
    const t = cos(u * PI), k = pow(max(0, 1 - pow(abs(t), BE)), 1 / BE), a = v * PI;
    return [BA * k * spow(cos(a), 0.84), belt + ridge(t) * pow(k, 0.9) * pow(max(0, sin(a)), 0.84), BZ + BB * t];
  }, { open: true, uv: (u, v, p) => [u, p[1] - belt] });

  /* skirt */
  S.loft(PART.SKIRT, 4, FOLDS * 4, (u, v) => {
    const a = v * TAU, w = pow(u, 0.8), f = cos(a * FOLDS), k = 1 + 0.06 * u * f;
    return [
      mix(BA * 0.95, BA * 1.36, w) * k * spow(cos(a), 2 / BE),
      (belt + 0.25) * (1 - u) + u * (0.1 * f - 0.3),
      BZ + mix(BB * 0.96, BB * 1.17, w) * k * spow(sin(a), 2 / BE),
    ];
  }, { rig: (u) => [0, u, 0, 0], uv: (u, v) => [v * FOLDS, u] });

  /* garland around the neck, hanging deeper under the chin */
  S.loft(PART.RUFF, 2, 40, (u, v) => {
    const a = v * TAU, low = 0.5 - 0.5 * sin(a), r = mix(1.5, mix(3.7, 4.5, low), pow(u, 0.7)) * (1 + 0.06 * u * abs(cos(a * 10)));
    return [r * 1.06 * cos(a), NECK[1] - 0.3 + r * sin(a), NECK[2] + 1.6 + 0.4 * low * (1 - u) + 0.6 * sin(u * PI)];
  }, { rig: () => [0.5, 0, 0, 0], uv: (u, v) => [v * 20, u] });

  /* head: horizontal slices, broad at the brow, waisted at the bridge */
  const hw = curve([[-3.9, 0], [-3.5, 1.7], [-2.4, 2.25], [-1.0, 2.2], [0.4, 2.65], [1.6, 3.05], [2.8, 2.85], [3.7, 1.9], [4.2, 0]]);
  const hf = curve([[-3.9, 1.6], [-2.4, 3.2], [-1.0, 3.15], [0.4, 2.8], [1.6, 2.55], [2.8, 2.05], [3.7, 1.1], [4.2, -0.3]]);
  const hb = curve([[-3.9, 0.6], [-2.4, -0.6], [0.4, -2.3], [1.6, -2.6], [2.8, -2.4], [3.7, -1.6], [4.2, -0.3]]);
  S.loft(PART.HEAD, 12, 18, (u, v) => {
    const y = 0.15 - 4.05 * cos(u * PI), a = v * TAU, f = hf(y), b = hb(y);
    return inHead([hw(y) * spow(cos(a), 0.86), y, (f + b) / 2 + ((f - b) / 2) * spow(sin(a), 0.86)]);
  }, { rig: headRig, uv: (u, v, p) => [p[0], p[1] - HEAD[1]] });

  /* muzzle */
  S.loft(PART.MUZZLE, 6, 18, (u, v) => {
    const r = u * 2.0, a = v * TAU, s = sin(r);
    return inHead([2.75 * s * spow(cos(a), 0.88), -2.35 + 1.75 * s * spow(sin(a), 0.92), 2.9 + 1.95 * cos(r)]);
  }, { rig: headRig, uv: (u, v, p) => [p[0], p[1] - HEAD[1] + 2.35] });

  for (const side of [-1, 1]) {
    /* horn: thick at the root, out, up and back in */
    const H = [[1.35, 3.0, -0.7], [4.4, 2.8, -1.0], [6.6, 4.7, -0.4], [4.9, 8.1, 0.5]];
    S.loft(PART.HORN, 9, 7, (u, v) => {
      const c = bezier(H, u), q = bezier(H, min(1, u + 0.01)), o = bezier(H, max(0, u - 0.01));
      const tx = q[0] - o[0], ty = q[1] - o[1], l = Math.hypot(tx, ty), a = v * TAU;
      const r = 1.0 * pow(1 - u, 0.62) + 0.03;
      return inHead([side * (c[0] - (ty / l) * r * cos(a)), c[1] + (tx / l) * r * cos(a), c[2] + r * sin(a)]);
    }, { rig: headRig });

    /* ear: a cupped leaf */
    S.loft(PART.EAR, 6, 8, (u, v) => {
      const a = v * TAU, w = 1.35 * pow(sin(PI * pow(u, 0.72)), 0.8) + 0.2 * (1 - u), t = 0.34 * (1 - u * 0.6);
      const y = w * cos(a), cup = 0.32 * (y * y) / 1.6;
      return inHead([side * (2.4 + 4.3 * u), 2.0 - 1.1 * u * u + y, -0.5 + 0.5 * u + t * sin(a) * sin(PI * min(1, u * 1.02 + 0.02)) + cup]);
    }, { rig: (u) => [1, 0, side, u], uv: (u, v) => [u, sin(v * TAU)] });

    /* eye: uv is the disc the pupil is drawn on */
    S.loft(PART.EYE, 4, 12, (u, v) => {
      const r = u * PI * 0.5, a = v * TAU, x = 0.98 * sin(r) * cos(a), z = 0.62 * cos(r), k = 0.42 * side;
      return inHead([side * 1.98 + x * cos(k) + z * sin(k), 0.75 + 1.2 * sin(r) * sin(a), 2.05 + z * cos(k) - x * sin(k)]);
    }, { rig: headRig, uv: (u, v) => [side * sin(u * PI * 0.5) * cos(v * TAU), sin(u * PI * 0.5) * sin(v * TAU)] });
  }

  /* tail */
  const T = [[0, 11.0, -6.8], [0, 15.0, -9.8], [0, 13.0, -13.0], [0, 9.6, -12.4]];
  S.loft(PART.COAT, 5, 5, (u, v) => {
    const c = bezier(T, u), a = v * TAU, r = mix(0.8, 0.42, u);
    return [c[0] + r * cos(a), c[1] + r * sin(a) * 0.4, c[2] + r * sin(a)];
  }, { rig: (u) => [0, u * 0.8, 0, 0], uv: () => [0, 9] });
  S.loft(PART.TUFT, 4, 7, (u, v) => {
    const a = v * TAU, r = 0.95 * pow(sin(PI * pow(u, 0.7)), 0.8);
    return [r * cos(a), 10.0 - 3.8 * u, -12.4 + r * sin(a)];
  }, { rig: (u) => [0, 0.8 + 0.3 * u, 0, 0] });

  /* stage: only its rim is ever visible, the camera sits below its top */
  const drop = (u) => 2.7 * pow(u, 1.3), sr = curve([[0, 9.7], [0.3, 9.9], [0.65, 9.6], [1, 7.4]]);
  S.loft(PART.STAGE, 3, 24, (u, v) => {
    const a = v * PI, r = sr(u);
    return [r * cos(a), -drop(u), 2.6 + r * 0.42 * sin(a)];
  }, { open: true, uv: (u, v) => [v * 24, drop(u)], rig: () => [0, 0, 0, -1] });

  return S.build();
}

const LOOKS = {
  garantido: {
    uStar: 0,
    uCoat: [0.90, 0.885, 0.86], uShade: [0.36, 0.27, 0.28], uSkin: [0.76, 0.56, 0.50],
    uHorn: [0.80, 0.70, 0.50], uTip: [0.42, 0.17, 0.05],
    uTrim: [0.70, 0.03, 0.05], uMetal: [0.86, 0.50, 0.10], uCloth: [0.82, 0.76, 0.66],
    uKey: [1.0, 0.965, 0.91], uRim: [1.0, 0.42, 0.20], uGlow: [0.34, 0.07, 0.05], uIris: [0.35, 0.13, 0.03],
    uSatin: 0.10,
  },
  caprichoso: {
    uStar: 1,
    uCoat: [0.052, 0.058, 0.080], uShade: [0.012, 0.018, 0.040], uSkin: [0.20, 0.23, 0.30],
    uHorn: [0.66, 0.72, 0.80], uTip: [0.06, 0.30, 0.66],
    uTrim: [0.025, 0.25, 0.80], uMetal: [0.66, 0.78, 0.92], uCloth: [0.74, 0.80, 0.88],
    uKey: [0.90, 0.96, 1.0], uRim: [0.36, 0.72, 1.0], uGlow: [0.03, 0.16, 0.42], uIris: [0.02, 0.22, 0.62],
    uSatin: 0.55,
  },
};

const VERT = /* glsl */ `
attribute vec4 aSurf;
attribute vec4 aRig;
uniform highp vec3 uRoot;
uniform highp float uBeat;
uniform highp float uHype;
uniform highp float uUnison;
varying vec4 vSurf;
varying vec3 vN;

const float PI = 3.14159265, TURN_Z = ${TURN_Z.toFixed(1)};

void rot(inout vec2 a, float t){ float c = cos(t), s = sin(t); a = vec2(a.x * c - a.y * s, a.x * s + a.y * c); }
/* -1..1 over two beats, landing on each beat rather than gliding through it */
float step2(float b){ float s = cos(PI * b); return s * (1.5 - 0.5 * s * s); }
/* the boi shows one flank, then the other, every eight beats */
float turnAt(float b){ float s = sin(PI * (b - 1.0) / 8.0); return 0.70 * s * (1.9 - 0.9 * s * s); }

void main(){
  vec3 p = position, n = normal;
  float head = aRig.x, cloth = aRig.y, flap = aRig.w;
  if (flap >= 0.0) {
    float amp = 0.5 + 0.5 * uHype + 0.3 * uUnison;
    float up = 0.5 - 0.5 * cos(2.0 * PI * uBeat);
    float air = up * uUnison;
    float lean = step2(uBeat), late = step2(uBeat - 0.2);

    if (flap > 0.0) {
      float f = fract(uBeat * 0.5 + 0.25 * aRig.z) * 2.0;
      float flick = (0.30 * late * aRig.z + 0.5 * exp(-5.0 * f) * sin(f * 14.0)) * amp - 0.5 * air;
      vec2 q = p.xy - vec2(aRig.z * 2.3, ${(HEAD[1] + 2).toFixed(2)});
      float t = -0.6 * flick * aRig.z * smoothstep(0.0, 0.4, flap);
      rot(q, t); rot(n.xy, t);
      p.xy = q + vec2(aRig.z * 2.3, ${(HEAD[1] + 2).toFixed(2)});
    }

    float turn = turnAt(uBeat - 0.45 * cloth) * (1.0 - 0.6 * uUnison);

    if (head > 0.0) {
      float bar = fract(uBeat * 0.25) * 4.0;
      float toss = smoothstep(2.5, 3.1, bar) * (1.0 - smoothstep(3.35, 4.0, bar));
      float bow = 0.05 + 0.13 * (1.0 - up) - 0.26 * toss + uUnison * mix(0.2, -0.26, up);
      vec3 q = p - vec3(${NECK.map((x) => x.toFixed(2)).join(', ')});
      float pitch = bow * amp * head, roll = -0.17 * late * amp * head, yaw = -0.72 * turn * head;
      rot(q.zy, -pitch); rot(n.zy, -pitch);
      rot(q.xy, roll); rot(n.xy, roll);
      rot(q.zx, yaw); rot(n.zx, yaw);
      p = q + vec3(${NECK.map((x) => x.toFixed(2)).join(', ')});
    }

    if (cloth > 0.0) {
      float w = cloth * cloth;
      p.x += (late - lean) * 0.7 * amp * w;
      p.xz *= 1.0 + w * (0.05 * (1.0 - up) * amp + 0.13 * air);
      p.y += w * 0.28 * amp * (0.5 + 0.5 * sin(aSurf.y * 0.5 * PI + PI * uBeat));
    }

    p.y *= 1.0 + amp * (0.045 * up - 0.03) ;
    p.z -= TURN_Z;
    rot(p.zx, turn); rot(n.zx, turn);
    p.z += TURN_Z;
    p.x += lean * amp * (0.25 + 0.062 * p.y);
    p.y += air * 2.1 * (1.0 - 0.45 * cloth);
  }
  // A landscape phone has little sky between the score bar and the road.
  p *= mix(1.0, 0.72, smoothstep(1.85, 2.1, projectionMatrix[1][1] / projectionMatrix[0][0]));
  vSurf = aSurf;
  vN = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + uRoot, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uCoat, uShade, uSkin, uHorn, uTip, uTrim, uMetal, uCloth, uKey, uRim, uGlow, uIris;
uniform float uStar, uSatin;
uniform highp float uBeat;
uniform float uPulse;
uniform highp float uHype;
varying vec4 vSurf;
varying vec3 vN;

float fill(float d){ return clamp(0.5 - d / max(fwidth(d), 1e-4), 0.0, 1.0); }
float dot2(vec2 v){ return dot(v, v); }
float heart(vec2 p){
  p.x = abs(p.x);
  if (p.x + p.y > 1.0) return length(p - vec2(0.25, 0.75)) - 0.353553;
  return sqrt(min(dot2(p - vec2(0.0, 1.0)), dot2(p - 0.5 * max(p.x + p.y, 0.0)))) * sign(p.x - p.y);
}
float star(vec2 p){
  const vec2 k1 = vec2(0.809016994, -0.587785252), k2 = vec2(-k1.x, k1.y);
  p.x = abs(p.x);
  p -= 2.0 * max(dot(k1, p), 0.0) * k1;
  p -= 2.0 * max(dot(k2, p), 0.0) * k2;
  p.x = abs(p.x);
  p.y -= 0.72;
  vec2 ba = 0.46 * vec2(-k1.y, k1.x) - vec2(0.0, 1.0);
  float h = clamp(dot(p, ba) / dot(ba, ba), 0.0, 0.72);
  return length(p - ba * h) * sign(p.y * ba.x - p.x * ba.y);
}
/* p in emblem units, roughly -0.6..0.6 */
float emblem(vec2 p){ return uStar > 0.5 ? star(p) : heart(p + vec2(0.0, 0.58)); }

void main(){
  vec3 n = normalize(vN);
  float part = vSurf.x, ao = vSurf.w;
  vec2 uv = vSurf.yz;
  vec3 col = uCoat, glow = vec3(0.0);
  float gloss = 0.12 + uSatin, satin = 0.0, badge = 0.0;
  vec3 badgeCol = uTrim;

  /* the heart or star: big on the forehead, small on every other skirt panel */
  vec2 at = vec2(uv.x, uv.y - 2.2) / 2.35;
  float size = 2.35;
  if (part > 5.5) {
    at = vec2((fract(uv.x * 0.5) - 0.5) * 2.7, (0.31 - uv.y) * 4.3);
    size = 1.0;
    badgeCol = uMetal;
  }
  float d = emblem(at) * size;
  if (part < 1.5 || part > 5.5) badge = fill(d);

  if (part < 0.5) {                       /* coat, with a scalloped valance over the belt */
    float v = uv.y - 0.95 - 0.55 * abs(sin(uv.x * 28.0));
    satin = smoothstep(0.2, 0.3, v);
    gloss = mix(0.15, gloss, satin);
    col = mix(col, uMetal, fill(v - 0.2));
    col = mix(col, uTrim, fill(v));
    col = mix(col, uMetal, fill(uv.y - 0.38));
  } else if (part < 1.5) {                /* head */
    col = mix(col, uMetal, fill(d - 0.22));
    col = mix(col, uTrim * (0.86 + 0.24 * uPulse), badge);
    glow = (uTrim * 0.25 + 0.05) * badge * smoothstep(0.0, 0.55, at.y - at.x * 0.6);
    satin = 1.0 - fill(d - 0.22);
    gloss *= satin;
  } else if (part < 2.5) {                /* horn */
    col = mix(uHorn, uTip, smoothstep(0.62, 0.95, uv.x));
    col = mix(col, uMetal, fill(abs(uv.x - 0.2) - 0.035));
    gloss = 0.5;
  } else if (part < 3.5) {                /* ear */
    col = mix(col, uSkin, smoothstep(0.1, 0.7, uv.y) * (1.0 - smoothstep(0.6, 0.95, uv.x)));
  } else if (part < 4.5) {                /* eye */
    float r = length(uv);
    vec2 g = uv - vec2(-0.16, -0.04);
    float iris = length(g);
    col = vec3(0.86);
    col = mix(col, uIris, fill(iris - 0.60));
    col = mix(col, vec3(0.008), fill(iris - 0.43));
    col = mix(col, vec3(1.0), fill(length(g - vec2(-0.2, 0.26)) - 0.19));
    float beats = abs(fract((uBeat + 1.5) * 0.125) - 0.5) * 8.0;
    float lid = uv.y - mix(-0.75, 0.70, smoothstep(0.05, 0.2, beats)) + 0.22 * uv.x * uv.x;
    col = mix(col, mix(uCoat, uSkin, 0.5), fill(-lid));
    col = mix(col, vec3(0.012), fill(abs(lid) - 0.09) + fill(0.92 - r));
    glow = col * 0.2;
    gloss = 0.0;
  } else if (part < 5.5) {                /* muzzle */
    col = uSkin;
    vec2 q = vec2(abs(uv.x), uv.y);
    vec2 a = q - vec2(1.15, 0.5);
    a = vec2(a.x * 0.8 + a.y * 0.6, a.y * 0.8 - a.x * 0.6);
    col = mix(col, uShade * 0.25, fill(length(a * vec2(1.0, 1.7)) - 0.55));
    float m = abs(q.y + 0.62 - 0.16 * q.x * q.x) - 0.1;
    col = mix(col, uShade * 0.35, fill(m) * step(q.x, 1.9));
  } else if (part < 6.5) {                /* skirt */
    float v = uv.y;
    float panel = fract(uv.x);
    col = mix(uTrim, uTrim * 0.55, step(0.25, abs(fract(uv.x * 0.5) - 0.5)));
    col = mix(col, badgeCol, badge);
    float zig = abs(panel - 0.5) * 2.0;
    col = mix(col, uCloth, fill(abs(v - 0.70 + 0.10 * (zig - 0.5)) - 0.045));
    col = mix(col, uMetal, fill(abs(v - 0.54) - 0.022) + fill(abs(v - 0.86) - 0.022) + fill(v - 0.09));
    float fr = step(0.88, v);
    col = mix(col, uCloth * (0.72 + 0.28 * step(0.35, fract(uv.x * 5.0))), fr);
    float s = cos(uv.x * 6.2831853);
    gloss = 0.3;
    ao *= 0.62 + 0.38 * smoothstep(-1.0, 0.6, s);
    ao = max(ao, 0.42);
  } else if (part < 7.5) {                /* ruff */
    float petal = abs(fract(uv.x * 0.5) - 0.5) * 2.0;
    float tip = uv.y - 0.60 - 0.12 * petal;
    col = mix(uTrim, uCloth, fill(-tip));
    col = mix(col, uMetal, fill(abs(tip) - 0.045) + fill(uv.y - 0.14));
    col = mix(col, uMetal, fill(length(vec2(petal * 0.5, (uv.y - 0.42) * 1.5)) - 0.15));
    ao = max(ao * (0.8 + 0.2 * cos(petal * 3.14159265)), 0.5);
  } else if (part < 8.5) {                /* stage */
    col = mix(uTrim * 0.30, uMetal * 0.75, fill(uv.y - 0.22) + fill(abs(uv.y - 1.42) - 0.09));
    col *= 1.0 - smoothstep(1.5, 2.3, uv.y);
    float on = step(0.5, fract((floor(uv.x) + floor(uBeat)) * 0.5));
    glow = uMetal * fill(length(vec2((fract(uv.x) - 0.5) * 1.25, uv.y - 0.82)) - 0.18) * mix(0.14, 0.48, on);
  } else {                                /* tuft */
    col = uTrim;
  }

  float up = n.y * 0.5 + 0.5;
  float key = clamp(dot(n, vec3(-0.50, 0.56, 0.66)) * 0.62 + 0.38, 0.0, 1.0);
  key *= key;
  float edge = 1.0 - clamp(n.z, 0.0, 1.0);
  // There is no MSAA here: a darker last pixel hides the stair-steps.
  float ink = smoothstep(0.0, 0.32, n.z);
  float rim = edge * edge * mix(edge, 1.0, uSatin) * (0.35 + 0.65 * smoothstep(-0.5, 0.6, n.y + abs(n.x) * 0.5));
  float spec = pow(clamp(dot(n, vec3(-0.274, 0.307, 0.911)), 0.0, 1.0), 14.0);

  vec3 lit = col * (uKey * key + mix(uShade, uKey * 0.22, up) * 0.55) * (0.25 + 0.75 * ao);
  lit += uGlow * (1.0 - up) * (0.35 + col) * 0.55 * ao;
  // The composite bleaches saturated colour above ~0.65, so hold it there and
  // let white highlights do the shining.
  float peak = max(max(lit.r, lit.g), max(lit.b, 1e-3));
  float chroma = 1.0 - min(min(lit.r, lit.g), lit.b) / peak;
  lit *= mix(1.0, min(1.0, 0.58 / peak), smoothstep(0.35, 0.8, chroma));
  lit += uKey * (spec * gloss * 0.42 + satin * uSatin * 0.12 * smoothstep(0.3, 1.0, key)) * ao;
  lit += uRim * rim * (0.66 + 0.26 * uHype + 0.2 * uPulse) * (0.4 + 0.6 * ao);
  lit *= 0.42 + 0.58 * ink;
  gl_FragColor = vec4(min(lit + glow, 1.0), 1.0);
}
`;

export class Boi {
  constructor(theme) {
    this.uniforms = {
      uRoot: { value: new THREE.Vector3(0, HORIZON_LIFT, ROOT_Z) },
      uBeat: { value: 0 },
      uHype: { value: 0.5 },
      uUnison: { value: 0 },
      uPulse: { value: 0 },
      uStar: { value: 0 },
      uSatin: { value: 0 },
    };
    for (const [k, v] of Object.entries(LOOKS.garantido)) {
      if (Array.isArray(v)) this.uniforms[k] = { value: new THREE.Vector3() };
    }
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
    });
    this.mesh = new THREE.Mesh(sculpt(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // First of all, so the depth test spares the costly backdrop pixels behind it.
    this.mesh.renderOrder = -11;
    this.setTheme(theme);
  }

  setTheme(theme) {
    const look = LOOKS[theme.key] || LOOKS.garantido;
    for (const [k, v] of Object.entries(look)) {
      if (Array.isArray(v)) this.uniforms[k].value.fromArray(v);
      else this.uniforms[k].value = v;
    }
  }

  update(songTime, hype, beatPulse, beat, unison, curveAmp, curveTwist) {
    const u = this.uniforms;
    // Same bend as BEND_CHUNK at d = 1: everything past BEND_RANGE moves as one.
    u.uRoot.value.set(
      sin(2.6 + curveTwist) * curveAmp,
      HORIZON_LIFT + sin(7 - songTime * 1.2) * 0.45,
      ROOT_Z,
    );
    // The whole dance repeats every 16 beats, so the wrap is seamless.
    u.uBeat.value = beat % 16;
    u.uHype.value = hype;
    u.uPulse.value = beatPulse;
    u.uUnison.value = unison;
  }

  /** One small draw on every tier; nothing to scale down. */
  setQuality() {}

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
