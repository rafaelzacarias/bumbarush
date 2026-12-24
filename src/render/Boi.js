import * as THREE from 'three';
import { HORIZON_LIFT } from './layout.js';

/**
 * The festival ox, sculpted after the real ones: a long face with the nose
 * painted black, lyre horns, wide leaf ears, a zebu's hump, a satin skirt, and
 * under it the legs of the tripa, the man who dances him. One opaque mesh on a
 * small stage at the end of the road: every part is a lofted surface with
 * analytic smooth normals, baked occlusion and rig weights, painted and danced
 * entirely in the shader.
 *
 * Model space is world units with +z toward the player. Head parts are modelled
 * around HEAD and swing about NECK.
 */
const ROOT_Z = -90;
const HEAD = [0, 12.05, 6.2];
const HEAD_SIZE = 0.91;
const NECK = [0, 11.7, 3.0];
const TURN_Z = 1.4;
const FOLDS = 18;
/** Body plan, shared by the barrel's lower edge and the top of the skirt. */
const PLAN = { a: 3.8, b: 6.4, z: -2.0, belt: 6.7, hem: 2.75, e: 2.4 };

/** In the order the paint shader tells them apart; the coat needs no paint and comes last. */
const PART = { HEAD: 0, HORN: 1, EAR: 2, EYE: 3, SKIRT: 4, LEG: 5, STAGE: 6, TUFT: 7, FITA: 8, COAT: 9 };

const { PI, sin, cos, abs, pow, sqrt, exp, max, min } = Math;
const TAU = PI * 2;
const mix = (a, b, t) => a + (b - a) * t;
const spow = (x, e) => Math.sign(x) * pow(abs(x), e);
/** Union of two volumes with the seam filleted over a width k. */
const fuse = (a, b, k) => { const h = max(0, k - abs(a - b)) / k; return min(a, b) - h * h * k * 0.25; };
/** A soft bump, 1 at the centre: brows, sockets and cheekbones are modelled with it. */
const dab = (x, y, cx, cy, rx, ry) => exp(-(((x - cx) / rx) ** 2) - ((y - cy) / ry) ** 2);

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

/** Signed distance, near enough, to the body: barrel, hump, neck and dewlap in one skin. */
function flesh([x, y, z]) {
  const { a, b, z: z0, belt, e } = PLAN;
  const flat = pow(pow(abs(x) / a, e) + pow(abs(z - z0) / b, e), 1 / e) * (1 + 0.09 * max(0, belt - y));
  const barrel = (pow(pow(flat, 2.3) + pow(max(0, y - belt) / 4.6, 2.3), 1 / 2.3) - 1) * 3.6;
  const blob = (cy, cz, rx, ry, rz) => (Math.hypot(x / rx, (y - cy) / ry, (z - cz) / rz) - 1) * min(rx, ry, rz);
  const t = min(1, max(0, ((y - 8.6) * 4.2 + (z - 0.6) * 5.4) / 46.8));
  const neck = Math.hypot(x, y - 8.6 - 4.2 * t, z - 0.6 - 5.4 * t) - mix(3.0, 1.35, t);
  return fuse(fuse(fuse(barrel, blob(11.7, -0.2, 2.0, 2.5, 2.7), 2.0), neck, 2.0), blob(10.0, 4.1, 0.6, 1.9, 1.2), 0.9);
}

/** Where a ray from inside the body leaves it, or meets the floor the skirt hides. */
function skin(o, d) {
  const at = (t) => o.map((c, k) => c + d[k] * t);
  let lo = 0, hi = d[1] < 0 ? min(12, (PLAN.belt - 1.4 - o[1]) / d[1]) : 12;
  if (flesh(at(hi)) < 0) return at(hi);
  for (let i = 0; i < 28; i++) { const m = (lo + hi) / 2; if (flesh(at(m)) < 0) lo = m; else hi = m; }
  return at(lo);
}

/** Spheres standing in for the big masses when occlusion is baked. */
const OCCLUDERS = [
  [0, 8.8, 1.2, 3.5], [0, 8.8, -4.0, 3.6],
  [HEAD[0], HEAD[1] + 0.8, HEAD[2] - 0.3, 1.8], [HEAD[0], HEAD[1] - 1.7, HEAD[2] + 1.2, 1.2],
];

class Sculptor {
  constructor() {
    this.pos = []; this.nor = []; this.surf = []; this.rig = []; this.idx = [];
  }

  /**
   * Loft fn(u, v) → [x, y, z] over rows × cols. Rows run along the part, columns
   * around it. `rig(u, v, p)` → [head, cloth, side, flap]; below zero, cloth is a leg.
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
  const inHead = (p) => p.map((c, k) => c * HEAD_SIZE + HEAD[k]);
  const headRig = () => [1, 0, 0, 0];

  /* body: one skin from the rump to behind the jaw, in rings about a spine that turns up the neck */
  const { a: BA, b: BB, z: BZ, belt, hem, e: BE } = PLAN, CAP = 0.2;
  const spine = [[0, belt + 1.4, -7], [0, belt + 2.2, 0], [0, belt + 1.6, 2.4], [0, 12.0, 5.0]];
  const nape = (u) => max(0, (u - CAP) / (1 - CAP));
  S.loft(PART.COAT, 20, 20, (u, v) => {
    const t = nape(u), q = bezier(spine, min(1, t + 0.01)), o = bezier(spine, max(0, t - 0.01));
    const l = Math.hypot(q[1] - o[1], q[2] - o[2]), ty = (q[1] - o[1]) / l, tz = (q[2] - o[2]) / l;
    const a = v * TAU, tilt = min(1, u / CAP) * PI / 2, r = sin(tilt), back = cos(tilt);
    return skin(bezier(spine, t), [cos(a) * r, sin(a) * tz * r - ty * back, -sin(a) * ty * r - tz * back]);
  }, {
    rig: (u) => [pow(max(0, nape(u) - 0.45) / 0.55, 1.5), 0, 0, 0], uv: (u, v, p) => [u, p[1] - belt],
    ao: (u, v, p) => 1 - 0.5 * (p[2] > 2 ? dab(abs(p[0]), p[1], 1.05, 9.4, 0.5, 2.4) : 0),
  });

  /* skirt: satin, gathered at the belt */
  S.loft(PART.SKIRT, 4, FOLDS * 4, (u, v) => {
    const a = v * TAU, w = mix(u, u * u, 0.5), f = cos(a * FOLDS), k = 1 + 0.05 * u * f;
    return [
      mix(BA * 1.06, BA * 1.37, w) * k * spow(cos(a), 2 / BE),
      mix(belt + 0.35, hem + 0.16 * f, u),
      BZ + mix(BB * 1.035, BB * 1.17, w) * k * spow(sin(a), 2 / BE),
    ];
  }, { rig: (u) => [0, u, 0, 0], uv: (u, v) => [v * FOLDS, u] });

  /* the tripa: white trousers and trainers. */
  for (const side of [-1, 1]) {
    const x = (y) => side * mix(2.0, 1.3, y / 5.4);
    S.loft(PART.LEG, 3, 8, (u, v) => {
      const y = mix(5.4, 0.62, u), a = v * TAU, r = mix(1.15, 0.84, u);
      return [x(y) + r * cos(a), y, 0.8 + r * sin(a)];
    }, { rig: (u) => [0, -max(0.01, u), side, 0], uv: (u) => [1, 9], ao: (u) => 0.4 + 0.6 * u });
    S.loft(PART.LEG, 6, 10, (u, v) => {
      const t = cos(u * PI), k = pow(sin(u * PI), 0.6), a = v * TAU, up = max(0, sin(a));
      return [x(0) + side * 0.18 * t + 0.76 * k * cos(a), (0.34 * (1 + min(0, sin(a))) + up * mix(0.95, 0.42, t * 0.5 + 0.5)) * k, 1.45 + 1.7 * t];
    }, { rig: () => [0, -1, side, 0], uv: (u, v, p) => [0, p[1]] });
  }

  /* head: horizontal slices. Broad at the brow, narrow down the bridge, flared at the nostrils. */
  const hw = curve([[-3.55, 0], [-3.3, 0.82], [-2.6, 1.28], [-1.9, 1.14], [-0.9, 1.34], [0, 1.78], [0.8, 2.08], [1.6, 1.98], [2.4, 1.72], [3.0, 1.2], [3.3, 0]]);
  const hf = curve([[-3.55, 1.9], [-3.2, 2.5], [-2.6, 2.76], [-1.9, 2.52], [-0.9, 2.04], [0, 1.72], [0.8, 1.52], [1.6, 1.32], [2.4, 0.96], [3.0, 0.4], [3.3, -0.4]]);
  const hb = curve([[-3.55, 1.7], [-3.2, 0.9], [-2.6, 0.5], [-0.9, -0.6], [0, -1.35], [0.8, -1.9], [1.6, -2.1], [2.4, -2.0], [3.0, -1.5], [3.3, -0.6]]);
  const pinch = curve([[-3.55, 0], [-2.7, 0.04], [-1.8, 0.24], [-0.6, 0.42], [0.4, 0.2], [1.2, 0.02], [3.3, 0]]);
  S.loft(PART.HEAD, 18, 20, (u, v) => {
    const y = -0.125 - 3.425 * cos(u * PI), a = v * TAU, f = hf(y), b = hb(y), up = max(0, sin(a));
    const x = hw(y) * spow(cos(a), 0.8) * (1 - pinch(y) * up), ax = abs(x);
    const lump = up * (0.34 * dab(ax, y, 1.3, 1.3, 0.62, 0.42) - 0.3 * dab(ax, y, 1.35, 0.5, 0.5, 0.42)
      + 0.16 * dab(ax, y, 0.86, -2.45, 0.4, 0.42) - 0.12 * dab(ax, y, 0, 1.0, 0.4, 0.7));
    return inHead([x * (1 + 0.5 * lump), y, (f + b) / 2 + ((f - b) / 2) * spow(sin(a), 0.8) + lump]);
  }, { rig: headRig, uv: (u, v, p) => [p[0] / HEAD_SIZE, (p[1] - HEAD[1]) / HEAD_SIZE] });

  for (const side of [-1, 1]) {
    /* horn: a lyre. Out of the poll, wide, up, and the tips back in. */
    const H = [[0.5, 1.7, -0.7], [4.2, 2.5, -1.1], [5.9, 5.2, -0.3], [3.0, 7.75, 0.8]];
    S.loft(PART.HORN, 11, 8, (u, v) => {
      const c = bezier(H, u), q = bezier(H, min(1, u + 0.01)), o = bezier(H, max(0, u - 0.01));
      const tx = q[0] - o[0], ty = q[1] - o[1], l = Math.hypot(tx, ty), a = v * TAU;
      const r = 0.92 * pow(1 - u, 0.62) + 0.03;
      return inHead([side * (c[0] - (ty / l) * r * cos(a)), c[1] + (tx / l) * r * cos(a), c[2] + r * sin(a)]);
    }, { rig: headRig });

    /* ear: a long cupped leaf */
    S.loft(PART.EAR, 7, 8, (u, v) => {
      const a = v * TAU, w = 1.02 * pow(sin(PI * pow(u, 0.66)), 0.85) + 0.3 * (1 - u) ** 2, t = 0.26 * (1 - u * 0.6);
      const y = w * cos(a), cup = 0.3 * (y * y);
      return inHead([side * (1.6 + 4.7 * u), 1.75 - 0.35 * u * u + y, -0.75 + 0.5 * u + t * sin(a) * sin(PI * min(0.985, u * 1.02 + 0.02)) + cup]);
    }, { rig: (u) => [1, 0, side, u], uv: (u, v) => [u, cos(v * TAU)] });

    /* eye: small and set to the side. uv is the disc the lids and the pupil are drawn on. */
    S.loft(PART.EYE, 3, 12, (u, v) => {
      const r = u * PI * 0.5, a = v * TAU, x = 0.7 * sin(r) * cos(a), z = 0.3 * cos(r), k = 0.72 * side;
      return inHead([side * 1.42 + x * cos(k) + z * sin(k), 0.5 + (sin(a) < 0 ? 0.44 : 0.58) * sin(r) * sin(a), 1.12 + z * cos(k) - x * sin(k)]);
    }, { rig: headRig, uv: (u, v) => [side * sin(u * PI * 0.5) * cos(v * TAU), sin(u * PI * 0.5) * sin(v * TAU)] });
  }

  /* fitas: ribbons tied round each horn below the tip. Only Caprichoso wears them. */
  for (const side of [-1, 1]) {
    for (let i = 0; i < 4; i++) {
      const lean = 0.42 - i * 0.22, len = [1.9, 2.5, 2.8, 2.1][i];
      S.loft(PART.FITA, 4, 1, (u, v) => [
        side * (4.15 + sin(lean) * len * u + 0.12 * sin(u * 6 + i * 2)) + (v - 0.5) * 0.36,
        HEAD[1] + 5.75 * HEAD_SIZE - cos(lean) * len * u, HEAD[2] + 0.95 - 0.05 * i,
      ], { open: true, rig: (u) => [1, u, side, 0], uv: (u) => [i + (side > 0 ? 3 : 0), u] });
    }
  }

  /* tail: off the rump and straight down to a brush */
  const T = [[0, 9.4, -7.6], [0, 11.0, -10.6], [0, 7.4, -11.2], [0, 4.0, -10.7]];
  S.loft(PART.COAT, 6, 6, (u, v) => {
    const c = bezier(T, u), a = v * TAU, r = mix(0.55, 0.26, u);
    return [c[0] + r * cos(a), c[1] + r * sin(a) * 0.5, c[2] + r * sin(a)];
  }, { rig: (u) => [0, u * 0.9, 0, 0], uv: () => [0, 9] });
  S.loft(PART.TUFT, 4, 7, (u, v) => {
    const a = v * TAU, r = 0.12 + 0.72 * pow(sin(PI * pow(u, 0.62)), 0.8);
    return [r * cos(a), 4.5 - 3.2 * u, -10.7 + r * sin(a)];
  }, { rig: (u) => [0, 0.9 + 0.25 * u, 0, 0] });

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
    uStar: 0, uDroop: 0.34, uSatin: 0.10,
    uCoat: [0.90, 0.885, 0.86], uShade: [0.36, 0.27, 0.28], uNose: [0.045, 0.030, 0.038],
    uHorn: [0.95, 0.90, 0.78], uHornMid: [0.62, 0.40, 0.19], uTip: [0.13, 0.062, 0.040],
    uEar: [0.66, 0.46, 0.34], uEarTip: [0.22, 0.10, 0.04], uIris: [0.150, 0.065, 0.035],
    uTrim: [0.70, 0.03, 0.05], uMetal: [0.86, 0.50, 0.10], uCloth: [0.93, 0.87, 0.82], uTuft: [0.80, 0.72, 0.62],
    uKey: [1.0, 0.965, 0.91], uRim: [1.0, 0.42, 0.20], uGlow: [0.34, 0.07, 0.05],
  },
  caprichoso: {
    uStar: 1, uDroop: 0.12, uSatin: 0.55,
    uCoat: [0.044, 0.048, 0.064], uShade: [0.012, 0.018, 0.040], uNose: [0.090, 0.098, 0.125],
    uHorn: [0.90, 0.84, 0.68], uHornMid: [0.95, 0.52, 0.06], uTip: [0.13, 0.050, 0.025],
    uEar: [0.66, 0.22, 0.02], uEarTip: [0.95, 0.66, 0.16], uIris: [0.62, 0.34, 0.05],
    uTrim: [0.045, 0.20, 0.82], uMetal: [0.66, 0.78, 0.92], uCloth: [0.84, 0.89, 0.95], uTuft: [0.30, 0.42, 0.46],
    uKey: [0.90, 0.96, 1.0], uRim: [0.36, 0.72, 1.0], uGlow: [0.03, 0.16, 0.42],
  },
};

const VERT = /* glsl */ `
attribute vec4 aSurf;
attribute vec4 aRig;
uniform highp vec3 uRoot;
uniform highp float uBeat;
uniform highp float uHype;
uniform highp float uUnison;
uniform float uDroop;
uniform highp float uStar;
varying vec4 vSurf;
varying vec3 vN;

const float PI = 3.14159265, TURN_Z = ${TURN_Z.toFixed(1)};

void rot(inout vec2 a, float t){ float c = cos(t), s = sin(t); a = vec2(a.x * c - a.y * s, a.x * s + a.y * c); }
/* -1..1 over two beats, landing on each beat rather than gliding through it */
float step2(float b){ float s = cos(PI * b); return s * (1.5 - 0.5 * s * s); }
/* the boi shows one flank, then the other, every eight beats */
float turnAt(float b){ float s = sin(PI * (b - 1.0) / 8.0); return 0.74 * s * (1.9 - 0.9 * s * s); }

void main(){
  vec3 p = position, n = normal;
  bool fita = abs(aSurf.x - ${PART.FITA.toFixed(1)}) < 0.5;
  float head = aRig.x, cloth = max(aRig.y, 0.0), leg = max(-aRig.y, 0.0), side = aRig.z, flap = aRig.w;
  if (flap >= 0.0) {
    float amp = 0.5 + 0.5 * uHype + 0.3 * uUnison;
    float up = 0.5 - 0.5 * cos(2.0 * PI * uBeat);
    float air = up * uUnison;
    float lean = step2(uBeat), late = step2(uBeat - 0.2);

    if (flap > 0.0) {
      float f = fract(uBeat * 0.5 + 0.25 * side) * 2.0;
      float flick = (0.26 * late * side + 0.45 * exp(-5.0 * f) * sin(f * 14.0)) * amp - 0.5 * air;
      vec2 root = vec2(side * ${(1.6 * HEAD_SIZE).toFixed(3)}, ${(HEAD[1] + 1.75 * HEAD_SIZE).toFixed(3)}), q = p.xy - root;
      float t = -side * (uDroop + 0.6 * flick * smoothstep(0.0, 0.4, flap));
      rot(q, t); rot(n.xy, t);
      p.xy = q + root;
    }

    float turn = turnAt(uBeat - 0.45 * cloth) * (1.0 - 0.6 * uUnison);

    if (head > 0.0) {
      float bar = fract(uBeat * 0.25) * 4.0;
      float toss = smoothstep(2.5, 3.1, bar) * (1.0 - smoothstep(3.35, 4.0, bar));
      float bow = 0.04 + 0.12 * (1.0 - up) - 0.24 * toss + uUnison * mix(0.18, -0.24, up);
      vec3 q = p - vec3(${NECK.map((x) => x.toFixed(2)).join(', ')});
      float pitch = bow * amp * head, roll = -0.15 * late * amp * head, yaw = -0.60 * turn * head;
      rot(q.zy, -pitch); rot(n.zy, -pitch);
      rot(q.xy, roll); rot(n.xy, roll);
      rot(q.zx, yaw); rot(n.zx, yaw);
      p = q + vec3(${NECK.map((x) => x.toFixed(2)).join(', ')});
    }

    if (fita) {
      p.x += (late - lean) * 0.8 * amp * cloth + 0.16 * sin(uBeat * PI + aSurf.y * 1.7) * cloth;
    } else if (cloth > 0.0) {
      float w = cloth * cloth;
      p.x += (late - lean) * 0.7 * amp * w;
      p.xz *= 1.0 + w * (0.05 * (1.0 - up) * amp + 0.13 * air);
      p.y += w * 0.28 * amp * (0.5 + 0.5 * sin(aSurf.y * 0.5 * PI + PI * uBeat));
    }

    // Two to the side, two back: the foot without the weight lifts, and lands on the beat.
    float lift = max(0.0, -side * sin(PI * uBeat)) * leg * amp;
    p += vec3(side * 0.45 * lift, 1.25 * lift + 0.6 * air * leg, 0.35 * lift);

    p.y *= 1.0 + amp * (0.045 * up - 0.03);
    p.z -= TURN_Z;
    rot(p.zx, turn); rot(n.zx, turn);
    p.z += TURN_Z;
    p.x += lean * amp * (0.25 * (1.0 - leg) + 0.062 * p.y);
    p.y += air * 2.1 * (1.0 - 0.45 * cloth);
  }
  // A landscape phone has little sky between the score bar and the road.
  p *= mix(1.0, 0.72, smoothstep(1.85, 2.1, projectionMatrix[1][1] / projectionMatrix[0][0]));
  vSurf = aSurf;
  vN = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + uRoot, 1.0);
  if (fita && uStar < 0.5) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uCoat, uShade, uNose, uHorn, uHornMid, uTip, uEar, uEarTip, uIris, uTrim, uMetal, uCloth, uTuft, uKey, uRim, uGlow;
uniform highp float uStar;
uniform float uSatin;
uniform highp float uBeat;
uniform float uPulse;
uniform highp float uHype;
varying vec4 vSurf;
varying vec3 vN;

/* The colours of Caprichoso's fitas, on the skirt and the horns. */
const vec3 FITA[7] = vec3[7](vec3(0.05, 0.20, 0.80), vec3(0.92, 0.36, 0.05), vec3(0.36, 0.66, 0.08), vec3(0.72, 0.05, 0.32),
  vec3(0.90, 0.68, 0.08), vec3(0.14, 0.09, 0.46), vec3(0.03, 0.46, 0.30));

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

void main(){
  vec3 n = normalize(vN);
  float part = vSurf.x, ao = vSurf.w;
  vec2 uv = vSurf.yz;
  vec3 col = uCoat, glow = vec3(0.0);
  float gloss = 0.12 + uSatin, satin = 1.0;

  // The heart or the star, high between the horns.
  vec2 at = vec2(uv.x, uv.y - 2.16) / 1.62;
  float d = (uStar > 0.5 ? star(at) : heart(at + vec2(0.0, 0.58))) * 1.62;

  if (part < 0.5) {                       /* head */
    float badge = fill(d);
    col = mix(col, vec3(0.86, 0.90, 0.96), fill(d - 0.13) * uStar);
    col = mix(col, uTrim * (0.90 + 0.24 * uPulse), badge);
    glow = (uTrim * 0.25 + 0.05) * badge * smoothstep(0.0, 0.55, at.y - at.x * 0.6);
    // The nose: one black pad from the nostrils to the lip.
    vec2 q = vec2(abs(uv.x), uv.y + 2.52);
    q.x += 0.42 * max(-q.y, 0.0);
    float pad = length(max(vec2(q.x, abs(q.y)) - vec2(0.60, 0.16), 0.0)) - 0.46;
    col = mix(col, uNose, fill(pad));
    vec2 h = q - vec2(0.62, 0.05);
    h = vec2(h.x * 0.86 + h.y * 0.5, h.y * 0.86 - h.x * 0.5);
    float hole = length(h * vec2(1.0, 1.7)) - 0.30;
    col = mix(col, uNose * 2.2 + 0.13, fill(hole - 0.13) * smoothstep(-0.10, 0.16, h.y));
    col = mix(col, vec3(0.004), fill(hole));
    col = mix(col, uShade * 0.4, fill(abs(uv.y + 3.08 - 0.10 * uv.x * uv.x) - 0.05) * step(q.x, 1.3));
    satin = 1.0 - badge;
    gloss = mix(gloss, 0.42, fill(pad)) * satin;
  } else if (part < 1.5) {                /* horn: bone, amber, a burnt tip */
    col = mix(uHorn, uHornMid, smoothstep(0.24, 0.60, uv.x));
    col = mix(col, uTip, smoothstep(0.62, 0.88, uv.x));
    gloss = 0.5;
    satin = 0.0;
  } else if (part < 2.5) {                /* ear: painted inside; Caprichoso's right to the tip */
    float inner = fill(abs(uv.y) - 0.72) * smoothstep(0.10, 0.22, uv.x) * (1.0 - smoothstep(0.93, 0.97, uv.x));
    inner = max(inner, uStar * smoothstep(0.40, 0.60, uv.x));
    col = mix(col, mix(uEar, uEarTip, smoothstep(0.38, 0.86, uv.x)), inner);
    satin = 1.0 - inner;
  } else if (part < 3.5) {                /* eye: a dark almond under a heavy lid */
    vec2 g = uv - vec2(-0.08, 0.02);
    float arc = 1.0 - 0.86 * uv.x * uv.x;
    // Garantido's lids fall to the outside, Caprichoso's to the inside: one gentle, one fierce.
    float beats = abs(fract((uBeat + 1.5) * 0.125) - 0.5) * 8.0;
    float lid = uv.y - mix(-0.50, 0.46 + mix(-0.16, 0.26, uStar) * uv.x, smoothstep(0.05, 0.2, beats)) * arc;
    float almond = max(lid, -uv.y - 0.72 * arc);
    vec3 ball = mix(uIris, vec3(0.006), fill(length(g) - 0.32));
    ball = mix(ball, vec3(1.0), fill(length(g - vec2(-0.20, 0.17)) - 0.15));
    float open = fill(almond);
    col = mix(mix(col, vec3(0.010), fill(max(almond - 0.13, lid - 0.26 * arc))), ball, open);
    col = mix(col, vec3(0.010), fill(abs(lid - 0.10) - 0.12) * fill(-uv.y - 0.6));
    glow = col * 0.22 * open;
    gloss = 0.0;
    satin = 0.0;
  } else if (part < 4.5) {                /* skirt: white satin, and Caprichoso's fitas over it */
    float v = uv.y;
    col = uCloth;
    float strip = uv.x * 2.0, id = mod(floor(strip), 36.0), f = fract(strip) - 0.5;
    float len = 0.60 + 0.30 * fract(id * 0.618 + 0.2);
    float fita = fill(abs(f) - 0.40) * fill(v - len + abs(f) * 0.10) * uStar;
    col = mix(col, FITA[int(mod(id * 3.0 + floor(id / 7.0), 7.0))] * (0.80 + 0.35 * f), fita);
    float hem = mix(abs(v - 0.93) - 0.022, v - 0.05, step(v, 0.4));
    col = mix(col, uTrim, fill(hem) * (1.0 - fita));
    float s = cos(uv.x * 6.2831853);
    gloss = 0.34 * (1.0 - fita);
    satin = 0.0;
    ao *= 0.56 + 0.44 * smoothstep(-1.0, 0.6, s);
    ao = max(ao, 0.40);
  } else if (part < 5.5) {                /* the tripa: white trousers, white trainers */
    col = uCloth * mix(1.0, 0.92, uv.x);
    col = mix(col, uTrim, fill(uv.y - 0.20) * (1.0 - uv.x));
    gloss = 0.05;
    satin = 0.0;
  } else if (part < 6.5) {                /* stage */
    col = mix(uTrim * 0.30, uMetal * 0.75, fill(uv.y - 0.22) + fill(abs(uv.y - 1.42) - 0.09));
    col *= 1.0 - smoothstep(1.5, 2.3, uv.y);
    float on = step(0.5, fract((floor(uv.x) + floor(uBeat)) * 0.5));
    glow = uMetal * fill(length(vec2((fract(uv.x) - 0.5) * 1.25, uv.y - 0.82)) - 0.18) * mix(0.14, 0.48, on);
    satin = 0.0;
  } else if (part < 7.5) {                /* tail brush */
    col = uTuft;
    satin = 0.0;
  } else if (part < 8.5) {                /* fitas on the horns */
    col = FITA[int(mod(uv.x + 0.5, 7.0))];
    gloss = 0.0;
    satin = 0.0;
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
      uDroop: { value: 0 },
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
