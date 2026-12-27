import * as THREE from 'three';
import { rng } from '../core/MathUtils.js';
import { HUE, TEXTURES, VEIL, rgb } from './toon.js';

/**
 * The galera, played by the people of Motocar Parintins. Every spectator is a quad
 * cut from one atlas (tools/motocar/bake-people.mjs) that says where the first
 * colour of an outfit goes (R), the skin (G), the second colour (B) and gold (R and
 * G at once); the seat brings its own colours. Each figure has a resting frame and,
 * one cell below, an arms-up frame; the vertex shader picks one on the beat. Near
 * the road a quad is one fan, inked; further off a cluster of nine without lines, so
 * the far stands stay a mosaic of flat colour. The big flags ride along.
 *
 * Only the half whose boi is playing does any of that. The rules of the
 * festival keep the other galera quiet, so it takes the seated frames instead:
 * nobody stands, nothing is waved and nothing moves to the beat.
 */
const ATLAS_W = 2048, ATLAS_H = 1424;
/** Cells: x of the first one, y, width, height. */
const ONE = [0, 0, 128, 192], PACK = [0, 768, 128, 80], SIT = [0, 928, 128, 128], SIT_PACK = [0, 1056, 128, 80];
const CLOTH = [0, 1136, 384, 288];

const PLAIN = 0, CLAP = 1, FLAG = 2, CARD = 3, PHONE = 4, COCAR = 5, PUNCH = 6, FAN = 7;
/** Of the two people who play each part, the ones in a pale shirt. */
const PALE = [[1], [1], [0], [1], [1], [], [1], [0]];

/* --------------------------------------------------------------- seating */

const ROWS = 40;
const Z_NEAR = 15.4, Z_SWITCH = -34, Z_FAR = -99;
const AISLE = 11;
const FULL_HOUSE = 11774;
const FAN_W = 1.12, FAN_H = 1.68, CLUSTER_W = 3.80, CLUSTER_H = 2.375;
const rowAt = (t) => [6.1 + t * 24.4, 0.3 + t * 12.75];
const aisleAt = (z) => { const f = z / AISLE + 0.4475; return Math.min(f - Math.floor(f), Math.ceil(f) - f) * AISLE; };

/** What a block of seating does together: [prop, share], and what it wears. */
const BLOCKS = [
  { prop: CLAP, share: 0.30, pack: 0, team: 0.74, white: 0.10, gold: 0.05 },
  { prop: FLAG, share: 0.42, pack: 2, team: 0.62, white: 0.20, gold: 0.06 },
  { prop: CARD, share: 0.86, pack: 1, team: 0.55, white: 0.15, gold: 0.05 },
  { prop: FAN, share: 0.46, pack: 2, team: 0.34, white: 0.44, gold: 0.12 },
  { prop: PHONE, share: 0.50, pack: 3, team: 0.40, white: 0.08, gold: 0.02 },
  { prop: PUNCH, share: 0.40, pack: 0, team: 0.40, white: 0.38, gold: 0.06 },
];
const PLAN = [
  [1, 0, 3, 5, 0, 1, 3, 0, 5, 1, 0, 3],
  [2, 5, 0, 2, 1, 0, 2, 5, 0, 2, 0, 1],
  [4, 0, 4, 0, 4, 4, 0, 4, 0, 4, 4, 0],
];

function seatPlan() {
  const rand = rng(0xb01);
  const out = [];
  const blockAt = (z, r, s) => {
    const bz = Math.floor(z / AISLE + 0.4475) + 9 + (s > 0 ? 5 : 0);
    return BLOCKS[PLAN[r < 13 ? 0 : r < 27 ? 1 : 2][((bz % 12) + 12) % 12]];
  };
  const wear = (b) => {
    const k = rand();
    return k < b.team ? 'team' : k < b.team + b.white ? 'white' : k < b.team + b.white + b.gold ? 'gold' : 'deep';
  };
  const lit = (t, z) => {
    // Three tiers of light, a step brighter along the stairs.
    return 1 - 0.09 * Math.floor(t * 2.999) + (aisleAt(z) < 1.5 ? 0.06 : 0);
  };
  for (const s of [-1, 1]) {
    for (let r = 0; r < ROWS; r++) {
      const t = r / (ROWS - 1);
      const [x, y] = rowAt(t);
      const pitch = 0.80 + t * 0.20;
      for (let z = Z_NEAR - (r % 2) * pitch * 0.5; z > Z_SWITCH; z -= pitch) {
        const zz = z + (rand() - 0.5) * 0.26;
        if (aisleAt(zz) < 0.62) continue;
        const b = blockAt(zz, r, s);
        const k = rand();
        const prop = k < b.share ? b.prop : k < b.share + 0.05 ? COCAR : k < b.share + 0.30 ? CLAP : PLAIN;
        const chevron = (r + Math.abs((((zz % AISLE) + AISLE) % AISLE) - AISLE / 2) * 1.5) % 6 < 3;
        out.push({
          x: s * (x + (rand() - 0.5) * 0.3), y, z: zz, w: FAN_W, h: FAN_H, kind: 0, flip: s > 0,
          lit: lit(t, zz), wear: wear(b), prop, chevron, seed: rand(),
        });
      }
      if (r % 2) continue;
      for (let z = Z_SWITCH - 1.2 - (r % 4) * 0.6; z > Z_FAR; z -= 2.45) {
        const b = blockAt(z, r, s);
        const k = rand();
        const pack = k < 0.78 ? b.pack : 0;
        const chevron = (r + Math.abs((((z % AISLE) + AISLE) % AISLE) - AISLE / 2) * 1.5) % 6 < 3;
        out.push({
          // A cluster is wide: keep the front one behind the LED boards.
          x: s * Math.max(x, 7.2), y: y + 0.05, z, w: CLUSTER_W, h: CLUSTER_H, pack, kind: 1, flip: (s > 0) !== rand() < 0.3,
          lit: lit(t, z), wear: wear(b), prop: [CLAP, CARD, FLAG, PHONE][pack], chevron, seed: rand(),
        });
      }
    }
    for (const [r, z] of [[9, -19], [24, -31], [6, -41], [18, -52], [30, -63], [10, -70], [24, -86]]) {
      const [x, y] = rowAt(r / (ROWS - 1));
      out.push({
        x: s * x, y: y + 0.7, z, w: 4.6, h: 3.45, col: (s < 0 ? 0 : 2) + (r % 4 ? 1 : 0), kind: 2, flip: false,
        lit: 1, wear: 'team', prop: FLAG, seed: rand(),
      });
    }
  }
  // Far to near, so every head lands on the shoulders of the rank behind it.
  const c = Math.cos(0.16), n = Math.sin(0.16);
  const depth = (o) => (12.2 - o.z) * c + (6.4 - o.y) * n;
  return out.sort((a, b) => depth(b) - depth(a));
}

const SKINS = [0xf0c39f, 0xe6b189, 0xdba373, 0xdba373, 0xcd8d5e, 0xcd8d5e, 0xbf7d4e, 0xa9673c, 0x8f5430];
/** Red sits on the left and blue on the right, whoever is playing. */
const SIDES = [
  { team: [HUE.red, HUE.red, 0xee2a2a, 0xc4141c], deep: 0x9c0f18, light: 0xff6a4a },
  { team: [HUE.blue, HUE.blue, 0x2076ea, 0x0f4fc4], deep: 0x0c379a, light: 0x57b2ff },
];

/** First and second colour of an outfit. */
function dress(o) {
  const side = SIDES[o.x > 0 ? 1 : 0], k = (n) => Math.floor(o.seed * 997 * n) % n;
  const first = o.wear === 'deep' ? (k(3) ? side.deep : side.light) : side.team[k(4)];
  if (o.prop === CARD) return [first, o.chevron ? HUE.cream : HUE.gold];
  if (o.kind === 0 && o.wear === 'gold') return [first, HUE.gold];
  return [first, k(5) ? 0xfff1d6 : 0xe9dcc4];
}

export class ArenaCrowd {
  constructor(theme) {
    this.seats = seatPlan();
    this.tex = TEXTURES['people-crowd'];
    this.tex.flipY = false;
    this.tex.premultiplyAlpha = true;
    this.tex.anisotropy = 1;
    this.tex.minFilter = THREE.LinearMipmapNearestFilter;
    const n = this.seats.length;
    const pos = new Float32Array(n * 12);
    const quad = new Float32Array(n * 16);
    const cut = new Uint16Array(n * 16);
    const first = new Uint8Array(n * 16);
    const skin = new Uint8Array(n * 16);
    const second = new Uint8Array(n * 16);
    const put = (to, v, hex, last) => to.set([hex >> 16, hex >> 8 & 255, hex & 255, last * 255], v * 4);
    this.seats.forEach((o, i) => {
      const right = o.x > 0 ? 1 : 0, live = o.kind < 2;
      const pale = o.wear === 'white' || o.wear === 'gold';
      const who = PALE[o.prop].includes(1) ? +pale : PALE[o.prop].includes(0) ? +!pale : o.seed > 0.5 ? 1 : 0;
      const [cell, col] = [[ONE, o.prop * 2 + who], [PACK, o.pack * 4 + (o.seed > 0.5 ? 2 : 0) + right], [CLOTH, o.col]][o.kind];
      const y0 = o.kind === 0 ? right * ONE[3] * 2 : 0;
      const [rest, turn] = o.kind === 0 ? [SIT, right * 8 + Math.floor(o.seed * 8)] : [SIT_PACK, Math.floor(o.seed * 8) * 2 + right];
      const [a, b] = dress(o);
      const u = (c, k, to) => (c[0] + k * c[2] + 1.5 + to * (c[2] - 3)) / ATLAS_W * 65535;
      const v = (c, up) => (c[1] + (c === cell ? y0 : 0) + c[3] - 1.5 - up * (c[3] - 3)) / ATLAS_H * 65535;
      for (let k = 0; k < 4; k++) {
        const at = i * 4 + k, side = k & 1, top = k >> 1;
        const to = o.flip ? 1 - side : side;
        // Past the front of the stand the rank below hides everything up to the
        // chest, so that half is never drawn.
        const up = live && !top ? (o.z < -6 ? 0.30 : 0.04) : top;
        pos.set([o.x, o.y, o.z], at * 3);
        quad.set([(side - 0.5) * o.w, up * o.h, up * o.h * (rest[3] / cell[3]), o.seed], at * 4);
        cut.set([u(cell, col, to), v(cell, up), u(rest, turn, to), v(rest, up)], at * 4);
        put(first, at, a, live ? up : 1);
        put(skin, at, SKINS[Math.floor(o.seed * 7919) % SKINS.length], o.lit / 1.2);
        put(second, at, b, [1, 0.75, 0.5][o.kind]);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aQuad', new THREE.BufferAttribute(quad, 4));
    geo.setAttribute('aCut', new THREE.BufferAttribute(cut, 4, true));
    geo.setAttribute('aFirst', new THREE.BufferAttribute(first, 4, true));
    geo.setAttribute('aSkin', new THREE.BufferAttribute(skin, 4, true));
    geo.setAttribute('aSecond', new THREE.BufferAttribute(second, 4, true));
    geo.setIndex(new THREE.BufferAttribute(new Uint16Array(n * 6), 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    // Whom to keep when the budget is short: ridge and big flags first, then
    // clusters, then single fans in a fixed shuffle.
    const rand = rng(0x51de);
    this.rank = this.seats.map((o, i) => [o.kind >= 2 ? 0 : o.kind === 1 ? 0.35 + rand() * 0.5 : 0.35 + rand(), i])
      .sort((a, b) => a[0] - b[0]).map((e) => e[1]);
    this.pick = new Uint8Array(n);
    this.share = 1;
    this.tanX = 0;
    this.aspect = 0;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tMap: { value: this.tex },
        uMySide: { value: -1 }, uTime: { value: 0 }, uBeatPos: { value: 0 },
        uHype: { value: 0.5 }, uUnison: { value: 0 }, uPool: { value: new THREE.Vector4() },
        uGrow: { value: 1 }, uGold: { value: rgb(HUE.gold) },
      },
      ...VEIL,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec4 aQuad, aCut, aFirst, aSkin, aSecond;
        uniform highp float uTime, uBeatPos;
        uniform highp vec4 uPool;
        uniform float uMySide, uHype, uUnison, uGrow;
        varying highp vec2 vUv;
        varying vec3 vFirst, vSkin, vSecond;
        varying vec4 vAir;
        void main(){
          float right = step(0.0, position.x);
          float home = step(0.0, position.x * uMySide);
          float person = step(0.6, aSecond.a), one = step(0.9, aSecond.a);
          float live = person * home;      // on their feet, and in time
          float sit = person - live;
          float seed = aQuad.w;
          float drive = clamp(uHype + uUnison * 0.6, 0.0, 1.3) * home;

          // A wave runs up the bowl, one lap in eight beats, landing on beats.
          highp float lap = fract(uBeatPos * 0.125 + position.z * 0.0125);
          float wave = smoothstep(0.86, 0.95, lap) * smoothstep(1.0, 0.95, lap) * home;
          highp float f = fract(uBeatPos + (seed - 0.5) * 0.18 * (1.0 - uUnison));
          float pump = step(f, 0.58) * step(seed, drive * 0.78);
          float up = max(max(pump, step(0.30 + seed * 0.4, wave)), step(0.35 + seed * 0.3, uUnison * home)) * live;
          float hop = 4.0 * f * (1.0 - f) * (0.05 + drive * 0.17 + up * 0.10) * live;

          vec2 q = vec2(aQuad.x, mix(aQuad.y, aQuad.z, sit)) * mix(1.0, uGrow, person);
          vUv = mix(aCut.xy, aCut.zw, sit);
          vUv.y += up * mix(${(PACK[3] / ATLAS_H).toFixed(6)}, ${(ONE[3] / ATLAS_H).toFixed(6)}, one);
          float sway = sin(uBeatPos * 3.14159 + seed * 6.2832) * (0.03 + 0.05 * drive);
          float idle = sin(uTime * mix(1.9, 0.5, sit) + seed * 6.2832) * mix(0.07, 0.012, sit);
          q.x += q.y * mix(idle, sway, live);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float depth = -mv.z;
          mv.xy += q;
          mv.y += hop;

          // Stage lights have edges: whoever is in one is lit from head to waist.
          float pool = max(step(abs(position.z - uPool.x), 7.0), step(abs(position.z - uPool.y), 8.0)) * home;
          float light = aSkin.a * 1.2 * mix(0.78, 0.90 + 0.08 * drive, home) + 0.12 * pool + 0.08 * step(0.4, wave);
          light = min(light, 1.0) * mix(1.0, mix(0.50, 1.0, smoothstep(0.10, 0.58, aFirst.a)), person);
          // Hair and shade take the colour of the stand with distance: no black noise.
          float far = smoothstep(14.0, 60.0, depth) * mix(0.42, 0.34, home) + smoothstep(50.0, 116.0, depth) * 0.16;
          vFirst = aFirst.rgb * light * (1.0 - far);
          vSkin = aSkin.rgb * light * (1.0 - far);
          vSecond = aSecond.rgb * light * (1.0 - far) * mix(1.0, 0.94, person);
          vAir = vec4(mix(vec3(0.80, 0.07, 0.11), vec3(0.07, 0.30, 0.82), right) * mix(0.62, 1.0, home) * far + vec3(0.043, 0.051, 0.086) * (1.0 - far), light * (1.0 - far));
          gl_Position = projectionMatrix * mv;
          // The rival's big flags are down.
          if (home + person < 0.5) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tMap;
        uniform vec3 uGold;
        varying highp vec2 vUv;
        varying vec3 vFirst, vSkin, vSecond;
        varying vec4 vAir;
        void main(){
          vec4 t = texture2D(tMap, vUv);
          float gold = min(t.r, t.g);
          gl_FragColor = vec4(vFirst * (t.r - gold) + vSkin * (t.g - gold) + vSecond * t.b + uGold * (gold * vAir.a) + vAir.rgb * t.a, t.a);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -3;
    this.setTheme(theme);
  }

  /** Packs only the fans this screen can see, far to near, into the index. */
  pack() {
    const { seats, rank, pick, geo } = this;
    let left = 0;
    for (let i = 0; i < seats.length; i++) {
      const o = seats[i], d = 12.8 - o.z;
      pick[i] = d > 0.6 && Math.abs(o.x) - o.w * 0.5 - 1.2 < d * this.tanX ? 1 : 0;
      left += pick[i];
    }
    left = Math.ceil(left * this.share);
    for (let i = 0; i < rank.length; i++) {
      if (!pick[rank[i]]) continue;
      if (left > 0) left--; else pick[rank[i]] = 0;
    }
    const idx = geo.index.array;
    let k = 0;
    for (let i = 0; i < seats.length; i++) {
      if (!pick[i]) continue;
      const v = i * 4;
      idx[k++] = v; idx[k++] = v + 1; idx[k++] = v + 3;
      idx[k++] = v; idx[k++] = v + 3; idx[k++] = v + 2;
    }
    geo.index.needsUpdate = true;
    geo.instanceCount = k / 6;
    geo.setDrawRange(0, k);
  }

  /** Repacks only when the screen changes shape; the margin covers dolly zoom. */
  fit(aspect, fov) {
    if (Math.abs(aspect - this.aspect) < 0.002) return;
    this.aspect = aspect;
    this.tanX = Math.tan((fov + 5) * Math.PI / 360) * aspect;
    this.pack();
  }

  /** Tier budgets count spectators out of a full house; a cut one is thinned to no less than half. */
  setBudget(n) {
    const share = 0.50 + 0.50 * Math.min(1, Math.max(0, n) / FULL_HOUSE) ** 0.8;
    if (share === this.share) return;
    this.share = share;
    this.mat.uniforms.uGrow.value = 1 + (1 - share) * 0.45;
    this.pack();
  }

  setTheme(theme) {
    this.mat.uniforms.uMySide.value = theme.key === 'garantido' ? -1 : 1;
  }

  update(time, hype, beat, unison) {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uBeatPos.value = beat;
    u.uHype.value = hype;
    u.uUnison.value = unison;
  }

  dispose() {
    this.tex.dispose();
    this.geo.dispose();
    this.mat.dispose();
  }
}
