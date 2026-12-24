import * as THREE from 'three';
import { BEND_CHUNK, EMBLEM_CHUNK } from './shaders.js';

/**
 * SPARKS — everything that flies: streaks, embers, hearts and stars, paper and
 * fireworks, in one draw.
 *
 * A particle is a closed-form function of its spawn data, so JS writes 16 floats
 * once and the vertex shader does the rest. A spawn time in the future is a
 * schedule: the particle stays hidden until the song gets there. Slots are handed
 * out in a ring and only the stretch that still holds live ones is submitted.
 */

/** Shader branches rely on this order: light first, then the solid kinds. */
const STREAK = 0, EMBER = 1, STAR = 2, EMBLEM = 3, PAPER = 4;

/** What each boi throws. Values the shader writes, not THREE.Colors. */
const PALETTE = {
  garantido: {
    emblem: [[0.88, 0.08, 0.12], [0.96, 0.28, 0.10], [0.92, 0.62, 0.14]],
    paper: [[0.93, 0.13, 0.17], [1.0, 0.95, 0.86], [1.0, 0.72, 0.22], [0.98, 0.40, 0.16]],
    shell: [[1.0, 0.10, 0.08], [1.0, 0.36, 0.06], [1.0, 0.62, 0.16]],
  },
  caprichoso: {
    emblem: [[0.10, 0.36, 0.92], [0.12, 0.62, 0.92], [0.62, 0.86, 0.98]],
    paper: [[0.12, 0.42, 0.95], [0.94, 0.98, 1.0], [0.44, 0.88, 1.0], [0.72, 0.80, 0.96]],
    shell: [[0.05, 0.26, 1.0], [0.08, 0.60, 1.0], [0.46, 0.80, 1.0]],
  },
};
const GOLD = [1.0, 0.76, 0.26];

const TAU = Math.PI * 2;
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
    this.aTint = new Float32Array(max * 16);   // colour, size
    this.aKind = new Float32Array(max * 16);   // seed, spin (light: how white-hot it starts), kind, gravity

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
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      // premultiplied: light writes alpha 0 and adds, paper writes its coverage and covers
      blending: THREE.NormalBlending,
      premultipliedAlpha: true,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute vec4 aFrom, aGo, aTint, aKind;
        varying vec4 vTint;    // colour, opacity
        varying vec4 vShape;   // quad x, y, stretch (light) or facing (solid), kind

        // dv/dt = -k v - g, solved: it launches hard, stalls, and falls at g / k
        vec3 path(float t, float k){
          float i = (1.0 - exp(-k * t)) / k;
          vec3 p = aFrom.xyz + aGo.xyz * i;
          p.y -= aKind.w / k * (t - i);
          float sway = aKind.z > 3.5 ? 0.42 : 0.07;
          sway *= min(t, 1.0);
          p.x += sin(t * 5.1 + aKind.x * 37.0) * sway;
          p.z += cos(t * 4.3 + aKind.x * 29.0) * sway;
          p.y = max(p.y, 0.02);   // hot debris lands on the road, it does not tunnel through
          return p;
        }

        void main(){
          float age = uSongTime - aFrom.w, life = aGo.w;
          if (age < 0.0 || age >= life) {
            vTint = vec4(0.0); vShape = vec4(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
          float n = age / life, kind = aKind.z, seed = aKind.x;
          float k = kind < 0.5 ? 2.6 : kind < 1.5 ? 4.2 : kind < 2.5 ? 1.9 : kind < 3.5 ? 3.2 : 2.0;
          vec3 eye = (modelViewMatrix * vec4(bmBend(path(age, k)), 1.0)).xyz;
          float r = aTint.w * 0.0125;
          vec2 c = position.xy, off;
          vShape = vec4(c, 1.0, kind);

          if (kind < 2.5) {
            // light: a capsule laid along the stretch it has just covered
            float shutter = kind < 0.5 ? 0.060 : kind < 1.5 ? 0.022 : 0.10;
            vec3 was = (modelViewMatrix * vec4(bmBend(path(max(age - shutter, 0.0), k)), 1.0)).xyz;
            vec2 d = eye.xy - was.xy;
            float len = length(d);
            vec2 dir = len > 1e-4 ? d / len : vec2(0.0, 1.0);
            r *= 1.0 - n * (kind < 0.5 ? 0.35 : 0.60);
            float reach = r + min(len * (kind < 0.5 ? 1.1 : 0.62), r * 9.0);
            off = dir * (c.y * reach) + vec2(dir.y, -dir.x) * (c.x * r);
            vShape.z = reach / max(r, 1e-4);

            // white-hot off the head, then the boi's colour, then a dim coal
            float heat = exp(-n * (kind < 0.5 ? 4.5 : 3.0));
            vec3 col = mix(aTint.rgb * aTint.rgb * 0.6, aTint.rgb, smoothstep(0.0, 0.45, heat));
            col = mix(col, vec3(1.0, 0.97, 0.92), smoothstep(0.55, 1.0, heat) * aKind.y);
            float fade = pow(1.0 - n, 1.25);
            // shells crackle out instead of dimming together
            float crackle = step(0.45, fract(sin(seed * 91.7 + floor(age * 17.0)) * 437.58));
            if (kind > 1.5) fade = smoothstep(1.0, 0.72, n) * mix(1.0, crackle, smoothstep(0.45, 0.70, n));
            // the same energy over a longer streak is a dimmer streak
            vTint = vec4(col, fade * (kind < 1.5 ? 1.35 : 1.7) / sqrt(vShape.z));
          } else {
            float roll = seed * 6.2831853 + aKind.y * age;
            float turn = cos(roll);
            float tilt = kind < 3.5 ? (seed - 0.5) * 0.9 + sin(roll * 0.5) * 0.25 : seed * 40.0 + aKind.y * 0.23 * age;
            // hearts and stars pop out and flip like a coin; paper tumbles edge over edge
            float grow = kind < 3.5 ? smoothstep(0.0, 0.10, n) * (1.0 + 0.35 * smoothstep(0.18, 0.06, n)) : 1.0;
            vec2 q = c * r * grow * (kind < 3.5 ? vec2(turn, 1.0) : vec2(1.0, 0.62 * turn));
            float cs = cos(tilt), sn = sin(tilt);
            off = vec2(q.x * cs - q.y * sn, q.x * sn + q.y * cs);
            vShape.z = turn > 0.0 ? 0.62 + 0.42 * turn : 0.34 - 0.26 * turn;
            vTint = vec4(aTint.rgb, smoothstep(1.0, kind < 3.5 ? 0.55 : 0.78, n));
          }
          gl_Position = projectionMatrix * vec4(eye.xy + off, eye.z, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform float uCold;
        varying vec4 vTint;
        varying vec4 vShape;
        ${EMBLEM_CHUNK}
        void main(){
          vec2 p = vShape.xy;
          if (vShape.w < 2.5) {
            float over = max(abs(p.y) * vShape.z - (vShape.z - 1.0), 0.0);
            float glow = max(1.0 - length(vec2(p.x, over)), 0.0);
            float core = glow * glow * glow;
            core *= core;
            float lead = 0.40 + 0.60 * smoothstep(-1.0, 1.0, p.y);
            gl_FragColor = vec4(mix(vTint.rgb, vec3(1.0), core * 0.5) * (core * 1.5 + glow * glow * 0.32) * lead * vTint.a, 0.0);
          } else if (vShape.w < 3.5) {
            float d = uCold > 0.5 ? bmStar(p * 1.18) : bmHeart(p * 1.22);
            float aa = max(fwidth(d), 0.02);
            float body = clamp(0.5 - d / aa, 0.0, 1.0);
            float rim = clamp(0.5 - (-d - 0.17) / aa, 0.0, 1.0);
            vec3 col = vTint.rgb * vShape.z * (0.82 + 0.22 * p.y);
            col = mix(col, vec3(1.0, 0.97, 0.90), rim * 0.85);
            gl_FragColor = vec4(col, 1.0) * body * vTint.a;
          } else {
            vec2 edge = clamp((1.0 - abs(p)) / max(fwidth(p), 0.02), 0.0, 1.0);
            gl_FragColor = vec4(vTint.rgb * vShape.z, 1.0) * edge.x * edge.y * vTint.a;
          }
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

  _put(kind, x, y, z, vx, vy, vz, rgb, tint, spawn, life, size, gravity, spin) {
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
      this.aTint[v] = rgb[0] * tint; this.aTint[v + 1] = rgb[1] * tint; this.aTint[v + 2] = rgb[2] * tint; this.aTint[v + 3] = size;
      this.aKind[v] = seed; this.aKind[v + 1] = spin; this.aKind[v + 2] = kind; this.aKind[v + 3] = gravity;
    }
  }

  /**
   * A crown of streaks with slower embers lofting out of the middle of it.
   * @param {object} o { speed, spread, life, size, grav, color:THREE.Color, up, lean }
   */
  burst(x, y, z, count, songTime, o = {}) {
    const n = this._count(count);
    const c = o.color || this.theme.particle;
    const rgb = this._rgb ||= [0, 0, 0];
    rgb[0] = c.r; rgb[1] = c.g; rgb[2] = c.b;
    const speed = o.speed ?? 6, spread = o.spread ?? 1, life = o.life ?? 0.72;
    const size = o.size ?? 12, grav = o.grav ?? 9, up = o.up ?? 1, lean = o.lean ?? 0;
    const turn = Math.random() * TAU;
    for (let i = 0; i < n; i++) {
      const ember = i % 3 === 2;
      const a = turn + ((i + Math.random() * 0.7) / n) * TAU;
      const sp = speed * (ember ? 0.35 + Math.random() * 0.5 : 0.75 + Math.random() * Math.random() * 1.1);
      const lift = ember ? 0.9 + Math.random() * 0.9 : 0.35 + Math.random() * 0.75;
      this._put(ember ? EMBER : STREAK,
        x + Math.cos(a) * 0.30, y, z + Math.sin(a) * 0.30,
        (Math.cos(a) * spread + lean) * sp, lift * sp * up, Math.sin(a) * sp * spread * 0.8,
        rgb, 0.8 + Math.random() * 0.4, songTime,
        life * (ember ? 0.8 + Math.random() * 0.6 : 0.34 + Math.random() * 0.34),
        size * (ember ? 0.55 + Math.random() * 0.6 : 0.34 + Math.random() * 0.24), grav, 0.9);
    }
  }

  /** Alias, so either verb works at a call site. */
  emit(x, y, z, count, songTime, o) { this.burst(x, y, z, count, songTime, o); }

  /** Hearts or stars popping off a drum. */
  emblems(x, y, z, count, songTime, { speed = 5, size = 15, life = 0.7, lean = 0 } = {}) {
    const n = this._count(count);
    for (let i = 0; i < n; i++) {
      const side = n > 1 ? (i / (n - 1)) * 2 - 1 : Math.random() - 0.5;
      this._put(EMBLEM, x + side * 0.35, y, z,
        (side * 0.75 + (Math.random() - 0.5) * 0.4 + lean) * speed, (1.15 + Math.random() * 0.5) * speed, -Math.random() * speed * 0.5,
        pick(this.palette.emblem), 1, songTime + i * 0.012,
        life * (0.8 + Math.random() * 0.4), size * (0.75 + Math.random() * 0.5), 9, (Math.random() < 0.5 ? -1 : 1) * (4 + Math.random() * 5));
    }
  }

  /** Paper thrown from a point along (vx, vy, vz), with some scatter. */
  confetti(x, y, z, count, songTime, { vx = 0, vy = 9, vz = 0, scatter = 3, life = 1.6, size = 13, grav = 6, stagger = 0, gold = false } = {}) {
    const n = this._count(count);
    const jitter = () => (Math.random() - 0.5) * 2 * scatter;
    for (let i = 0; i < n; i++) {
      this._put(PAPER, x, y, z, vx + jitter(), vy + jitter() * 0.8, vz + jitter(),
        gold && i % 3 ? GOLD : pick(this.palette.paper), 1, songTime + Math.random() * stagger,
        life * (0.75 + Math.random() * 0.5), size * (0.7 + Math.random() * 0.6), grav, (Math.random() < 0.5 ? -1 : 1) * (7 + Math.random() * 9));
    }
  }

  /** A shell over the arena: a comet climbs, then it opens into a sphere, or into the boi's own emblem. */
  firework(x, y, z, songTime, { size = 1, emblem = false, gold = false } = {}) {
    const cold = this.theme.key === 'caprichoso';
    const main = gold ? GOLD : pick(this.palette.shell), second = pick(this.palette.shell);
    this._put(STAR, x * 0.86, y - 17, z, x * 0.42, 52, 0, second, 1, songTime, 0.52, 60, 9, 0.6);
    const at = songTime + 0.48;
    this._put(EMBER, x, y, z, 0, 0, 0, main, 0.55, at, 0.38, 900 * size, 0, 0.15);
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
        !emblem && i % 4 === 0 ? second : main, 1, at, 1.2 + Math.random() * 0.5, (emblem ? 54 : 46) + Math.random() * 18, 3.2, 0.35);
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

/* ========================================================================== */
/*  AMBIENT DUST — embers (Garantido) / star dust (Caprichoso)                 */
/*  Zero CPU cost, ever: position is a pure function of time and a seed.       */
/*                                                                            */
/*  The job here is depth, not decoration. The old field was a 52-unit-wide    */
/*  slab of identical specks all drifting at the same rate, which the eye      */
/*  reads as a texture stuck to the lens rather than as air. Four things fix   */
/*  it and none of them cost a draw call: shape the field like the frustum     */
/*  instead of like a box, bias its density toward the horizon, give the motes */
/*  a heavy-tailed speed so they cannot move as one sheet, and let them lose   */
/*  saturation into the fog with distance.                                    */
/* ========================================================================== */

export class AmbientDust {
  constructor(theme, count = 900) {
    this.maxCount = count;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      // Depth biased with a power curve. Uniform depth puts as many motes in
      // the ten units nearest the eye as in the ten nearest the horizon, and
      // the horizon is the only place the air is supposed to look thick.
      const depth = Math.pow(Math.random(), 0.62);
      // Keep the ember field ahead of the camera (which sits near z = +12), so
      // nothing ever drifts between the eye and the judgment line.
      pos[i * 3 + 2] = -4 - 86 * depth;
      // The frustum widens with distance. A constant-width slab is a corridor:
      // packed edge to edge up close, and a narrow column of specks in the
      // middle of the screen at the far end, which is exactly backwards.
      pos[i * 3] = (Math.random() - 0.5) * (22 + depth * 52);
      pos[i * 3 + 1] = Math.random() * 30;
      seed[i * 4] = Math.random();
      seed[i * 4 + 1] = Math.random();
      seed[i * 4 + 2] = Math.random();
      // Class, drawn per index rather than assigned by index range on purpose.
      // setBudget renders a prefix of this buffer, so anything laid out in
      // blocks would lose a whole class at the lowest quality tier.
      seed[i * 4 + 3] = Math.random();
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
        uColor: { value: theme.dust.clone() },
        uColor2: { value: theme.accent.clone() },
        uFog: { value: theme.fog.clone() },
        uRise: { value: theme.key === 'garantido' ? 1 : -1 },
        uSpeed: { value: theme.dustSpeed },
        uSize: { value: theme.dustSize },
        uGlint: { value: theme.key === 'caprichoso' ? 1 : 0.3 },
        uHype: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        // uTime is song time and reaches 240 s. It is highp here (the vertex
        // stage default) and is deliberately never referenced in the fragment
        // stage: a mediump copy over there would quantise 240 s into visible
        // steps and would also fail to link against this declaration.
        uniform highp float uTime;
        uniform float uPixelRatio, uRise, uSpeed, uSize, uHype, uGlint;
        uniform vec3 uColor, uColor2, uFog;
        varying vec3 vTint;
        varying float vAlpha, vNarrow, vGlintAmt, vSoft;
        void main(){
          // The top eighth of the class range is haze: big, dim, nearly static
          // puffs. They are what actually gives the arena air. Motes alone can
          // only ever say "there are specks in front of the camera", never
          // "the space between me and the horizon is full of something".
          float puff = step(0.88, aSeed.w);
          vec3 p = position;
          float t = uTime * uSpeed;

          // Squaring the speed seed gives a long tail: most motes barely move
          // and a few streak past. A uniform rate is what made the old field
          // drift as one rigid sheet.
          float vy = mix(0.55 + aSeed.y * aSeed.y * 3.8, 0.22, puff);
          float rise = mod(p.y + t * vy * uRise + 60.0, 30.0);
          p.y = rise;

          float ph = aSeed.x * 6.2831;
          // Two octaves that do not share a period. One sine is a pendulum and
          // the whole field visibly swings together; the second costs four ALU
          // and reads as turbulence.
          p.x += sin(t * (0.34 + aSeed.y * 0.6) + ph) * (0.9 + aSeed.y * 2.4)
               + sin(t * 1.55 + ph * 3.3) * 0.42;
          p.z += cos(t * 0.29 + ph * 1.9) * 1.6;

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(-mv.z, 1.0);
          float far = smoothstep(12.0, 78.0, dist);

          // Aerial perspective: a distant mote is seen through more air, so it
          // loses saturation toward the fog before it loses brightness.
          // Without it every mote sits on the same visual plane no matter how
          // small it happens to be drawn.
          vTint = mix(mix(uColor, uColor2, aSeed.z), uFog, far * 0.55);

          // Fade at BOTH ends of the 30-unit cycle. The old field only faded
          // at the top, so every mote popped into existence at the wrap.
          float band = smoothstep(0.0, 3.5, rise) * smoothstep(30.0, 9.0, rise);
          // Embers that drift within ~14 units of the eye turn into screen-wide
          // blurry discs and bury the track. Fade them out instead of clamping,
          // and start the haze puffs fading much further out since they are up
          // to seven times the size.
          float nearCull = smoothstep(mix(9.0, 20.0, puff), mix(22.0, 44.0, puff), dist);
          float tw = mix(0.58 + 0.42 * sin(uTime * (3.0 + aSeed.y * 7.0) + aSeed.z * 20.0), 1.0, puff);
          // Density has to climb toward the horizon or the arena reads as an
          // empty box with a lit floor, then roll off before the far plane so
          // there is never a hard edge of dust hanging in the sky.
          float depthGain = (0.6 + far) * (1.0 - smoothstep(88.0, 118.0, dist));

          vAlpha = tw * band * nearCull * depthGain * mix(0.16 + uHype * 0.30, 0.055, puff);
          // A mote moving fast should smear. Narrowing the across-axis of the
          // sprite is the only way a point sprite gets a direction at all.
          vNarrow = mix(clamp(1.0 - vy * 0.11, 0.42, 1.0), 1.0, puff);
          vGlintAmt = uGlint * (1.0 - puff) * step(0.72, aSeed.y);
          vSoft = puff;
          gl_PointSize = clamp(uSize * (0.85 + aSeed.y * 1.25) * mix(1.0, 7.0, puff)
                               * uPixelRatio * (90.0 / dist), 1.0, mix(13.0, 26.0, puff));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec3 vTint;
        varying float vAlpha, vNarrow, vGlintAmt, vSoft;
        void main(){
          vec2 c0 = gl_PointCoord - 0.5;
          // Narrow the across-axis instead of stretching the along-axis. The
          // sprite is a fixed square, so scaling the long axis would push the
          // ellipse off the edge and clip it into a flat-topped capsule.
          vec2 c = vec2(c0.x / vNarrow, c0.y);
          float d = length(c) * 2.0;
          // The star arms below reach past the inscribed circle, so only the
          // motes that have no arms can take the cheap early out.
          if (d > 1.0 && vGlintAmt < 0.01) discard;
          float g = max(0.0, 1.0 - d);
          // A haze puff is all falloff and no core; a mote is the opposite.
          // That one contrast is the whole difference between smoke and spark
          // when both are four pixels across.
          float core = mix(pow(g, 2.6), g * g * 0.55, vSoft);
          float glint = pow(max(0.0, 1.0 - abs(c0.x) * 7.0), 3.0) * max(0.0, 1.0 - abs(c0.y) * 1.6)
                      + pow(max(0.0, 1.0 - abs(c0.y) * 7.0), 3.0) * max(0.0, 1.0 - abs(c0.x) * 1.6);
          float m = core + glint * vGlintAmt * 0.45;
          float a = m * vAlpha;
          if (a < 0.002) discard;
          gl_FragColor = vec4(vTint * (0.6 + core * 0.9), a);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  setTheme(theme) {
    const u = this.mat.uniforms;
    u.uColor.value.copy(theme.dust);
    u.uColor2.value.copy(theme.accent);
    u.uFog.value.copy(theme.fog);
    u.uRise.value = theme.key === 'garantido' ? 1 : -1;
    u.uSpeed.value = theme.dustSpeed;
    u.uSize.value = theme.dustSize;
    // Caprichoso's field is star dust and wants the four-point glint;
    // Garantido's is burning debris, which does not diffract.
    u.uGlint.value = theme.key === 'caprichoso' ? 1 : 0.3;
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
