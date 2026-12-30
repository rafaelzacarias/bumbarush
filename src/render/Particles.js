import * as THREE from 'three';
import { BEND_CHUNK, EMBLEM_CHUNK } from './shaders.js';
import { GLARE, HUE, INK, VEIL, glsl, rgb } from './toon.js';

/**
 * SPARKS — everything that flies, cut out of paper and inked: starbursts, darts,
 * puffs, hearts and stars, little flags, and the lights of the fireworks. One draw.
 *
 * A particle is a closed-form function of its spawn data, so JS writes 16 floats
 * once and the vertex shader does the rest. A spawn time in the future is a
 * schedule: the particle stays hidden until the song gets there. Slots are handed
 * out in a ring and only the stretch that still holds live ones is submitted.
 */

/** Shader branches rely on this order. */
const DART = 0, PUFF = 1, STAR = 2, EMBLEM = 3, PAPER = 4, BANG = 5;

/** What each boi throws, as displayed. */
const paints = (...list) => list.map((hex) => rgb(hex).toArray());
const PALETTE = {
  garantido: {
    emblem: paints(0xe8262b, 0xe8262b, HUE.gold),
    paper: paints(HUE.red, HUE.cream, HUE.gold, HUE.red, HUE.amber),
    shell: paints(0xff4438, 0xff8a2a, HUE.gold),
  },
  caprichoso: {
    emblem: paints(0x2478ee, 0x2478ee, HUE.gold),
    paper: paints(HUE.blue, HUE.cream, HUE.blueHot, HUE.blue, HUE.gold),
    shell: paints(0x3f8cff, 0x58c4ff, HUE.cream),
  },
};
const GOLD = rgb(HUE.gold).toArray();
const PUFF_TINT = rgb(0xf2e3c6).toArray();
const tint = new THREE.Color();

const TAU = Math.PI * 2;
/** Just outside the kerb, and which kerb is nearer: the middle takes turns. */
const KERB = 3.4;
const outward = (x, i) => Math.abs(x) > 0.1 ? Math.sign(x) : i % 2 ? 1 : -1;
const pick = (list) => list[(Math.random() * list.length) | 0];

/** Outlines a shell can open into: points on a unit-sized heart or star. */
function outline(cold, u) {
  if (!cold) {
    const a = u * TAU, s = Math.sin(a);
    return [s * s * s, (13 * Math.cos(a) - 5 * Math.cos(2 * a) - 2 * Math.cos(3 * a) - Math.cos(4 * a)) / 16];
  }
  const k = u * 10, i = Math.floor(k), f = k - i;
  const at = (n) => {
    const a = Math.PI / 2 + n * Math.PI / 5, r = n % 2 ? 0.44 : 1.08;
    return [Math.cos(a) * r, Math.sin(a) * r];
  };
  const [ax, ay] = at(i), [bx, by] = at(i + 1);
  return [ax + (bx - ax) * f, ay + (by - ay) * f];
}

export class Sparks {
  constructor(theme, max = 2000) {
    this.max = max;
    this.budget = 1;
    this.head = 0;           // next slot to hand out
    this.tail = 0;           // oldest slot that may still be alive
    this.used = 0;
    this._fresh = 0;         // slots written since the last upload
    this._until = new Float32Array(max);

    const corners = new Float32Array(max * 12);
    const index = new Uint16Array(max * 6);
    for (let i = 0; i < max; i++) {
      corners.set([-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0], i * 12);
      const v = i * 4;
      index.set([v, v + 1, v + 2, v, v + 2, v + 3], i * 6);
    }

    this.aFrom = new Float32Array(max * 16);   // origin, spawn time
    this.aGo = new Float32Array(max * 16);     // velocity, life
    this.aTint = new Float32Array(max * 16);   // display colour, size
    this.aKind = new Float32Array(max * 16);   // seed, spin, kind, gravity

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(corners, 3));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    for (const name of ['aFrom', 'aGo', 'aTint', 'aKind']) {
      // BufferAttribute keeps this very array; Float32BufferAttribute would copy
      // it, and nothing written afterwards would ever be uploaded.
      const attribute = new THREE.BufferAttribute(this[name], 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      geo.setAttribute(name, attribute);
    }
    geo.setDrawRange(0, 0);
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSongTime: { value: 0 },
        uCurveAmp: { value: 3.2 },
        uCurveTwist: { value: 0 },
        uCold: { value: 0 },
      },
      ...VEIL,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute vec4 aFrom, aGo, aTint, aKind;
        varying vec4 vTint;    // colour, how far through its life
        varying vec4 vShape;   // quad x, y, stretch (dart, light) or side shown (solid), kind
        varying float vSeed;

        // dv/dt = -k v - g, solved: it launches hard, stalls, and falls at g / k
        vec3 path(float t, float k){
          float i = (1.0 - exp(-k * t)) / k;
          vec3 p = aFrom.xyz + aGo.xyz * i;
          p.y -= aKind.w / k * (t - i);
          float sway = aKind.z > 3.5 ? 0.42 : 0.07;
          sway *= min(t, 1.0);
          p.x += sin(t * 5.1 + aKind.x * 37.0) * sway;
          p.z += cos(t * 4.3 + aKind.x * 29.0) * sway;
          p.y = max(p.y, 0.02);   // debris lands on the road, it does not tunnel through
          return p;
        }

        void main(){
          float age = uSongTime - aFrom.w, life = aGo.w;
          vSeed = aKind.x;
          if (age < 0.0 || age >= life) {
            vTint = vec4(0.0); vShape = vec4(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
          float n = age / life, kind = aKind.z, seed = aKind.x;
          float k = kind < 0.5 ? 2.6 : kind < 1.5 ? 4.2 : kind < 2.5 ? 1.9 : kind < 3.5 ? 3.2 : 2.0;
          vec3 at = path(age, k);
          vec3 eye = (modelViewMatrix * vec4(bmBend(at), 1.0)).xyz;
          float r = aTint.w * 0.0125;
          if (kind < 1.5 || (kind > 2.5 && kind < 4.5)) {
            // The lanes ahead of the drums belong to the notes: whatever would cover
            // that stretch of road, seen from here, shrinks away before it gets there.
            float down = max(cameraPosition.y - at.y, 0.05);
            vec3 seen = mix(cameraPosition, at, cameraPosition.y / down);
            float line = aFrom.z < -4.5 ? -4.0 : aFrom.z;
            r *= max(smoothstep(-2.2, -1.2, seen.z - line), smoothstep(3.2, 4.0, abs(seen.x)));
            r *= step(1e-4, r);
          }
          vec2 c = position.xy, off;
          vShape = vec4(c, 1.0, kind);
          vTint = vec4(aTint.rgb, n);

          if (kind < 0.5 || (kind > 1.5 && kind < 2.5)) {
            // laid along the stretch it has just covered
            float shutter = kind < 0.5 ? 0.050 : 0.09;
            vec3 was = (modelViewMatrix * vec4(bmBend(path(max(age - shutter, 0.0), k)), 1.0)).xyz;
            vec2 d = eye.xy - was.xy;
            float len = length(d);
            vec2 dir = len > 1e-4 ? d / len : vec2(0.0, 1.0);
            // nothing fades: it is there, then it is thinner, then it is gone
            r *= sqrt(max(1.0 - n, 0.0));
            // shells crackle out instead of dimming together
            if (kind > 1.5) r *= mix(1.0, step(0.45, fract(sin(seed * 91.7 + floor(age * 17.0)) * 437.58)), step(0.55, n));
            float reach = r + min(len * 0.9, r * 4.0);
            off = dir * (c.y * reach) + vec2(dir.y, -dir.x) * (c.x * r);
            vShape.z = reach / max(r, 1e-4);
          } else if (kind < 1.5) {
            // swells, then shrinks to nothing
            r *= (0.55 + 0.75 * sqrt(n)) * sqrt(max(1.0 - n * n * n, 0.0));
            off = vec2(seed > 0.5 ? c.x : -c.x, c.y) * r;
          } else if (kind < 4.5) {
            float roll = seed * 6.2831853 + aKind.y * age;
            float turn = cos(roll);
            float tilt = kind < 3.5 ? (seed - 0.5) * 0.9 + sin(roll * 0.5) * 0.25 : seed * 40.0 + aKind.y * 0.23 * age;
            // hearts and stars pop out and flip like a coin; paper tumbles edge over edge
            float grow = kind < 3.5 ? smoothstep(0.0, 0.10, n) * (1.0 + 0.35 * smoothstep(0.18, 0.06, n)) : 1.0;
            grow *= smoothstep(1.0, 0.80, n);
            vec2 q = c * r * grow * (kind < 3.5 ? vec2(turn, 1.0) : vec2(1.0, 0.62 * turn));
            float cs = cos(tilt), sn = sin(tilt);
            off = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
            vShape.z = step(0.0, turn);
          } else {
            r *= 1.0 - 0.45 * pow(1.0 - n, 5.0);
            off = c * r;
            eye *= 1.0 - 1.3 * r / length(eye);     // in front of the drum it comes from
          }
          gl_Position = projectionMatrix * vec4(eye.xy + off, eye.z, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform float uCold;
        varying vec4 vTint;
        varying vec4 vShape;
        varying float vSeed;
        const vec3 INK = ${glsl(INK)};
        const vec3 CREAM = ${glsl(HUE.cream)};
        #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)
        ${EMBLEM_CHUNK}

        void main(){
          vec2 p = vShape.xy;
          vec2 px = max(fwidth(p), 0.004);
          float n = vTint.a, d, aa = max(px.x, px.y), ink = max(0.11, aa);
          vec3 col = vTint.rgb;

          if (vShape.w < 0.5) {
            // a dart: round at the head, drawn out to a point behind
            float s = vShape.z, y = p.y * s;
            float half_ = mix(0.06, 0.66, clamp((y + s) / (2.0 * s - 1.0), 0.0, 1.0));
            d = y > s - 1.0 ? length(vec2(p.x, y - s + 1.0)) - 0.66 : abs(p.x) - half_;
            aa = px.x; ink = max(0.24, aa * 1.1);
            col = mix(col, CREAM, COV(d + 0.34, aa) * step(n, 0.5));
          } else if (vShape.w < 1.5) {
            // a puff: four lobes and one hard shade
            d = min(min(length(p - vec2(0.30, 0.12)) - 0.44, length(p - vec2(-0.30, 0.20)) - 0.40),
                    min(length(p - vec2(-0.08, -0.32)) - 0.42, length(p) - 0.46));
            col = mix(col * vec3(0.74, 0.66, 0.62), col, COV(length(p - vec2(-0.12, 0.16)) - 0.56, aa));
          } else if (vShape.w < 2.5) {
            // a light in the sky: flat, no ink
            float s = vShape.z;
            d = length(vec2(p.x, max(abs(p.y) * s - s + 1.0, 0.0))) - 0.72;
            float lit = COV(d, px.x);
            gl_FragColor = vec4(mix(col, CREAM, COV(d + 0.42, px.x) * step(n, 0.6)) * lit, lit);
            return;
          } else if (vShape.w < 3.5) {
            d = uCold > 0.5 ? bmStar(p * 1.34) : bmHeart(p * 1.38);
            aa = max(fwidth(d), 0.02);
            ink = max(0.17, aa * 1.1);
            col *= mix(0.62, 1.0, max(vShape.z * COV(p.x * 0.8 - p.y * 0.5 - 0.14, aa), 0.0));
          } else if (vShape.w < 4.5) {
            // little flags with a cut tail, and plain slips of paper
            vec2 q = abs(p);
            float tail = vSeed > 0.45 ? 0.80 - max(0.46 - q.x, 0.0) * 1.3 : 0.80;
            float dy = p.y > 0.0 ? p.y - 0.80 : -p.y - tail;
            float inside = min(COV(q.x - 0.80, px.x), COV(dy, px.y));
            float edge = min(COV(q.x - 0.98, px.x), COV(dy - 0.18, px.y));
            col *= mix(0.62, 1.0, vShape.z);
            gl_FragColor = vec4(mix(INK, col, inside) * edge, edge);
            return;
          } else {
            // the bang: twelve cut points that burst open and leave only their tips
            float r = length(p);
            float a = atan(p.y, p.x) * 1.90986 + vSeed * 7.0;
            float spike = abs(fract(a) - 0.5) * 2.0;
            float tall = 0.80 + 0.18 * step(0.5, fract(floor(a) * 0.5));
            float open = 1.0 - (1.0 - n) * (1.0 - n);
            d = (r - mix(0.54, tall, spike) + 0.04) * 0.62;
            d = max(d, (open * 1.02 - 0.16 - r + spike * 0.10) * 0.8);
            aa *= 1.2; ink = max(0.045, aa * 1.1);
            col = mix(col, CREAM, COV((r - mix(0.40, 0.70, spike)) * 0.62, aa));
          }
          float edge = COV(d - ink, aa);
          gl_FragColor = vec4(mix(INK, col, COV(d, aa)) * edge, edge);
        }
      `,
    });

    this.points = new THREE.Mesh(geo, this.mat);   // Game and the perf harness know it by this name
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    this.setTheme(theme);
  }

  setTheme(theme) {
    this.theme = theme;
    this.palette = PALETTE[theme.key];
    this.mat.uniforms.uCold.value = theme.key === 'caprichoso' ? 1 : 0;
  }

  setBudget(scale) { this.budget = scale; }

  _count(n, floor = 1) { return Math.max(floor, Math.round(n * this.budget)); }

  _put(kind, x, y, z, vx, vy, vz, colour, spawn, life, size, gravity, spin) {
    const i = this.head;
    this.head = (i + 1) % this.max;
    if (this.used < this.max) this.used++;
    else this.tail = this.head;
    if (this._fresh < this.max) this._fresh++;
    this._until[i] = spawn + life;
    const seed = Math.random();
    for (let v = i * 16; v < i * 16 + 16; v += 4) {
      this.aFrom[v] = x; this.aFrom[v + 1] = y; this.aFrom[v + 2] = z; this.aFrom[v + 3] = spawn;
      this.aGo[v] = vx; this.aGo[v + 1] = vy; this.aGo[v + 2] = vz; this.aGo[v + 3] = life;
      this.aTint[v] = colour[0]; this.aTint[v + 1] = colour[1]; this.aTint[v + 2] = colour[2]; this.aTint[v + 3] = size;
      this.aKind[v] = seed; this.aKind[v + 1] = spin; this.aKind[v + 2] = kind; this.aKind[v + 3] = gravity;
    }
  }

  /**
   * A starburst, a crown of darts, and puffs lofting out of the middle of it.
   * @param {object} o { speed, spread, life, size, grav, color:THREE.Color, up, lean, bang: size of the starburst }
   */
  burst(x, y, z, count, songTime, o = {}) {
    const n = this._count(count);
    tint.copy(o.color || this.theme.particle).convertLinearToSRGB();
    const paint = this._paint ||= [0, 0, 0];
    paint[0] = tint.r; paint[1] = tint.g; paint[2] = tint.b;
    const speed = o.speed ?? 6, spread = o.spread ?? 1, life = o.life ?? 0.72;
    const size = o.size ?? 12, grav = o.grav ?? 9, up = o.up ?? 1, lean = o.lean ?? 0;
    const turn = Math.random() * TAU;
    this._put(BANG, x, y, z, 0, 0, 0, paint, songTime, 0.16 + life * 0.08, size * 6 * (o.bang ?? 1), 0, 0);
    for (let i = 1; i < n; i++) {
      const puff = i % 9 === 8;
      const a = turn + ((i + Math.random() * 0.7) / n) * TAU;
      const sp = speed * (puff ? 0.35 + Math.random() * 0.4 : 0.75 + Math.random() * Math.random() * 1.1);
      const lift = puff ? 0.3 + Math.random() * 0.4 : 0.25 + Math.random() * 0.45;
      this._put(puff ? PUFF : DART,
        x + Math.cos(a) * 0.30, y, z + Math.sin(a) * 0.30,
        (Math.cos(a) * spread + lean) * sp, lift * sp * up, Math.abs(Math.sin(a)) * sp * spread * 0.8,
        puff ? PUFF_TINT : paint, songTime,
        life * (puff ? 0.28 + Math.random() * 0.16 : 0.28 + Math.random() * 0.30),
        size * (puff ? 1.1 + Math.random() * 0.7 : 0.40 + Math.random() * 0.24), puff ? -1 : grav, 0);
    }
  }

  /** Alias, so either verb works at a call site. */
  emit(x, y, z, count, songTime, o) { this.burst(x, y, z, count, songTime, o); }

  /** Hearts or stars popping off a drum and over the nearer kerb, or the way a swipe went. */
  emblems(x, y, z, count, songTime, { speed = 5, size = 15, life = 0.7, lean = 0 } = {}) {
    const n = this._count(count);
    for (let i = 0; i < n; i++) {
      const side = Math.sign(lean) || outward(x, i);
      const reach = (side * (KERB + 0.5 + Math.random() * 1.6) - x) * (0.6 + speed * 0.08);
      this._put(EMBLEM, x + side * 0.35, y, z,
        reach * 3.4, (0.45 + Math.random() * 0.35) * speed, Math.random() * speed * 0.6,
        pick(this.palette.emblem), songTime + i * 0.012,
        life * (0.8 + Math.random() * 0.4), size * (0.75 + Math.random() * 0.5), 9, (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 5));
    }
  }

  /** Paper thrown from a point along (vx, vy, vz), with some scatter. */
  confetti(x, y, z, count, songTime, { vx = 0, vy = 9, vz = 0, scatter = 3, life = 1.6, size = 13, grav = 6, stagger = 0, gold = false } = {}) {
    const n = this._count(count);
    const jitter = () => (Math.random() - 0.5) * 2 * scatter;
    const inLanes = Math.abs(x) < KERB && z > -5;     // thrown from a drum: over the kerb with it
    for (let i = 0; i < n; i++) {
      this._put(PAPER, x, y, z,
        inLanes ? (outward(x, i) * (KERB + 0.8 + Math.random() * 2) - x) * 2.4 : vx + jitter(), vy + jitter() * 0.8, vz + jitter(),
        gold && i % 3 ? GOLD : pick(this.palette.paper), songTime + Math.random() * stagger,
        life * (0.75 + Math.random() * 0.5), size * (0.7 + Math.random() * 0.6), grav, (Math.random() < 0.5 ? -1 : 1) * (7 + Math.random() * 9));
    }
  }

  /** A shell over the arena: a comet climbs, then it opens into a sphere, or into the boi's own emblem. */
  firework(x, y, z, songTime, { size = 1, emblem = false, gold = false } = {}) {
    const cold = this.theme.key === 'caprichoso';
    const main = gold ? GOLD : pick(this.palette.shell), second = pick(this.palette.shell);
    this._put(STAR, x * 0.86, y - 17, z, x * 0.42, 52, 0, second, songTime, 0.52, 60, 9, 0);
    const at = songTime + 0.48;
    this._put(BANG, x, y, z, 0, 0, 0, main, at, 0.22, 380 * size, 0, 0);
    const n = this._count(emblem ? 46 : 58, 20);
    for (let i = 0; i < n; i++) {
      let vx, vy, vz;
      if (emblem) {
        const [ox, oy] = outline(cold, i / n);
        vx = ox; vy = oy; vz = (Math.random() - 0.5) * 0.1;
      } else {
        // evenly over a sphere, so a shell never opens lopsided
        const h = 1 - 2 * (i + 0.5) / n, a = i * 2.399963, r = Math.sqrt(1 - h * h);
        const s = 0.9 + Math.random() * 0.2;
        vx = Math.cos(a) * r * s; vy = h * s; vz = Math.sin(a) * r * s;
      }
      const sp = 20 * size;
      this._put(STAR, x, y, z, vx * sp, vy * sp, vz * sp,
        !emblem && i % 4 === 0 ? second : main, at, 1.2 + Math.random() * 0.5, (emblem ? 40 : 34) + Math.random() * 12, 3.2, 0);
    }
  }

  update(songTime, curveAmp, curveTwist) {
    const u = this.mat.uniforms;
    u.uSongTime.value = songTime;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    while (this.used && this._until[this.tail] <= songTime) {
      this.tail = (this.tail + 1) % this.max;
      this.used--;
    }
    if (this._fresh) this._upload();
    if (!this.used) this.head = this.tail = 0;
    // once the ring wraps, the live stretch is in two pieces: submit the lot until it closes again
    if (this.tail + this.used <= this.max) this.geo.setDrawRange(this.tail * 6, this.used * 6);
    else this.geo.setDrawRange(0, this.max * 6);
  }

  _upload() {
    const start = (this.head - this._fresh + this.max) % this.max;
    const first = Math.min(this._fresh, this.max - start), rest = this._fresh - first;
    for (const name of ['aFrom', 'aGo', 'aTint', 'aKind']) {
      const attribute = this.geo.attributes[name];
      attribute.addUpdateRange(start * 16, first * 16);
      if (rest) attribute.addUpdateRange(0, rest * 16);
      attribute.needsUpdate = true;
    }
    this._fresh = 0;
  }

  clear() {
    this.head = this.tail = this.used = this._fresh = 0;
    this.geo.setDrawRange(0, 0);
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/**
 * AMBIENT DUST — paper and glitter hanging in the arena's air. No CPU cost: position
 * is a pure function of time and a seed. The field is shaped like the frustum, denser
 * toward the horizon, and its speeds are heavy-tailed so it never moves as one sheet.
 */
export class AmbientDust {
  constructor(theme, count = 900) {
    this.maxCount = count;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      const depth = Math.pow(Math.random(), 0.62);
      pos[i * 3] = (Math.random() - 0.5) * (22 + depth * 52);
      pos[i * 3 + 1] = Math.random() * 30;
      // ahead of the camera (z = +12): nothing drifts between the eye and the judgment line
      pos[i * 3 + 2] = -4 - 86 * depth;
      for (let k = 0; k < 4; k++) seed[i * 4 + k] = Math.random();
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    geo.setDrawRange(0, count);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uColor: { value: new THREE.Vector3() },
        uColor2: { value: new THREE.Vector3() },
        uRise: { value: 1 },
        uSpeed: { value: theme.dustSpeed },
        uSize: { value: theme.dustSize },
        uHype: { value: 0.5 },
      },
      ...GLARE,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        uniform float uTime, uPixelRatio, uRise, uSpeed, uSize, uHype;
        uniform vec3 uColor, uColor2;
        varying vec3 vTint;
        varying vec2 vTurn;
        void main(){
          vec3 p = position;
          float t = uTime * uSpeed;
          float vy = 0.55 + aSeed.y * aSeed.y * 3.8;
          float rise = mod(p.y + t * vy * uRise + 60.0, 30.0);
          p.y = rise;
          float ph = aSeed.x * 6.2831;
          p.x += sin(t * (0.34 + aSeed.y * 0.6) + ph) * (0.9 + aSeed.y * 2.4) + sin(t * 1.55 + ph * 3.3) * 0.42;
          p.z += cos(t * 0.29 + ph * 1.9) * 1.6;

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(-mv.z, 1.0);
          // shrinks away at both ends of its climb and close to the lens, never fades
          float grow = smoothstep(0.0, 3.5, rise) * smoothstep(30.0, 18.0, rise)
                     * smoothstep(9.0, 22.0, dist) * (1.0 - smoothstep(88.0, 118.0, dist));
          float flip = 0.35 + 0.65 * abs(sin(uTime * (1.4 + aSeed.y * 2.6) + aSeed.z * 20.0));
          vTint = mix(uColor, uColor2, step(0.5, aSeed.z)) * (0.22 + 0.34 * uHype) * flip * step(0.2, grow);
          float a = ph + uTime * (aSeed.w - 0.5) * 2.0;
          vTurn = vec2(cos(a), sin(a));
          gl_PointSize = clamp(uSize * (0.7 + aSeed.y * 0.9) * grow * uPixelRatio * (90.0 / dist), 1.0, 11.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec3 vTint;
        varying vec2 vTurn;
        void main(){
          // a slip of paper turned on its own axis
          vec2 c = gl_PointCoord - 0.5;
          c = abs(vec2(c.x * vTurn.x - c.y * vTurn.y, c.x * vTurn.y + c.y * vTurn.x));
          if (max(c.x, c.y * 1.7) > 0.38) discard;
          gl_FragColor = vec4(vTint, 0.0);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
    this.setTheme(theme);
  }

  setTheme(theme) {
    const u = this.mat.uniforms;
    u.uColor.value.copy(rgb(theme.dust.getHex()));
    u.uColor2.value.copy(rgb(theme.accent.getHex()));
    u.uRise.value = theme.key === 'garantido' ? 1 : -1;
    u.uSpeed.value = theme.dustSpeed;
    u.uSize.value = theme.dustSize;
  }

  setBudget(scale) {
    this.geo.setDrawRange(0, Math.max(60, Math.round(this.maxCount * scale)));
  }

  update(time, pixelRatio, hype) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uPixelRatio.value = pixelRatio;
    this.mat.uniforms.uHype.value = hype;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
