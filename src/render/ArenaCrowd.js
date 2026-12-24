import * as THREE from 'three';
import { rng } from '../core/MathUtils.js';
import { MaskPainter, mask, maskTexture, heart, star } from './ArenaMasks.js';

/**
 * The galera. Every spectator is a quad cut from one painted mask atlas:
 * R takes the shirt colour, G the skin, B whatever light is on them (rim, card,
 * phone, feather), A covers. Each figure has a resting frame and, one cell
 * below, an arms-up frame; the vertex shader picks one on the beat. Near the
 * road a quad is one fan, further off a cluster of seven. Masts and the big
 * flags along the ridge ride in the same draw.
 *
 * Only the half whose boi is playing does any of that. The rules of the
 * festival keep the other galera quiet, so it takes the seated frames instead:
 * nobody stands, nothing is waved and nothing moves to the beat.
 */
const ATLAS = 512;
const ONE_W = 64, ONE_H = 96;
const PACK_W = 128, PACK_H = 80;
const PACK_Y = ONE_H * 2;
const RIG_Y = PACK_Y + PACK_H * 2;
/** Seated frames along the foot of the atlas: four single fans, then two clusters. */
const SIT_Y = RIG_Y + ONE_H, SIT_H = 64, SIT_ONES = 4, SIT_PACKS = 2;
/** How far a fan comes down when they sit, in figure units. */
const SIT_DROP = 17;

const PLAIN = 0, CLAP = 1, FLAG = 2, CARD = 3, PHONE = 4, COCAR = 5, TOWEL = 6, FAN = 7;

/* ---------------------------------------------------------------- atlas */

function feathers(p, x, y, r0, r1, a0, a1, n, w) {
  for (let i = 0; i < n; i++) {
    const a = a0 + (a1 - a0) * (i / (n - 1));
    const long = r1 * (i % 2 ? 0.90 : 1);
    p.solid(i % 2 ? mask(245, 0, 20) : mask(30, 0, 205), 1, (c) => {
      c.save();
      c.translate(x, y);
      c.rotate(a);
      c.beginPath();
      c.moveTo(-w * 0.3, -r0);
      c.quadraticCurveTo(-w, -(r0 + long) * 0.62, 0, -long);
      c.quadraticCurveTo(w, -(r0 + long) * 0.62, w * 0.3, -r0);
      c.fill();
      c.restore();
    });
  }
}

/** Origin at the feet, y up the canvas is negative, about 75 units to the crown. */
function person(p, x, y, s, up, prop, hair, { dim = 1, turn = 1, sit = false } = {}) {
  p.each((c) => { c.save(); c.translate(x, y + (sit ? SIT_DROP * s : 0)); c.scale(s * turn, s); c.lineCap = 'round'; c.lineJoin = 'round'; });
  const line = (style, width, pts) => p.solid(style, 1, (c) => {
    c.lineWidth = width;
    c.beginPath();
    pts.forEach(([px, py], i) => (i ? c.lineTo(px, py) : c.moveTo(px, py)));
    c.stroke();
  });
  const S = (v) => mask(v * dim, 0, 0), K = (v) => mask(0, v * dim, 0), L = (v) => mask(0, 0, v * dim);
  const HAIR = mask(12 * dim, 16 * dim, 0);
  const two = up && prop !== FLAG && prop !== PHONE;
  const hand = up ? [13, -87] : prop === FLAG || prop === PHONE || prop === CARD ? [13, -66] : [5, -45];

  if (prop === COCAR) feathers(p, 0, -64, 8, 29, -1.35, 1.35, 11, 4.6);
  if (hair === 1) p.solid(HAIR, 1, (c) => { c.beginPath(); c.ellipse(0, -59, 9.5, 14, 0, 0, 7); c.fill(); });

  const hem = sit ? -27 : -6;
  if (!sit) p.solid(S(38), 1, (c) => c.fillRect(-9, -30, 18, 30));
  const g = p.c.createLinearGradient(0, -56, 0, -8);
  g.addColorStop(0, S(238)); g.addColorStop(0.45, S(170)); g.addColorStop(1, S(58));
  p.solid(g, 1, (c) => {
    c.beginPath();
    c.moveTo(-6, -57); c.quadraticCurveTo(-15, -56, -15, -48); c.lineTo(-11, hem);
    c.lineTo(11, hem); c.lineTo(15, -48); c.quadraticCurveTo(15, -56, 6, -57);
    c.fill();
  });
  p.solid(S(70), 0.45, (c) => {
    c.beginPath(); c.moveTo(-14, -52); c.lineTo(-4, -56); c.lineTo(-5, hem); c.lineTo(-11, hem); c.fill();
  });
  if (sit) {
    // Shorts, bare knees towards us, shins straight down.
    p.solid(S(74), 1, (c) => { c.beginPath(); c.ellipse(0, -31, 14.5, 6, 0, 0, 7); c.fill(); });
    for (const k of [-1, 1]) {
      p.solid(K(k > 0 ? 128 : 92), 1, (c) => c.fillRect(k * 8 - 3.4, -27, 6.8, 12));
      p.solid(K(k > 0 ? 220 : 170), 1, (c) => { c.beginPath(); c.ellipse(k * 8, -27.5, 5, 4.6, 0, 0, 7); c.fill(); });
    }
  }
  p.solid(K(140), 1, (c) => c.fillRect(-3, -60, 6, 6));

  const arm = (sx, h) => {
    const el = up ? [sx * 18, -67] : [sx * 17, -39];
    line(S(sx > 0 ? 235 : 165), 7.5, [[sx * 12, -51], el]);
    line(K(sx > 0 ? 235 : 180), 5.5, [el, h]);
  };
  arm(-1, two ? [-13, -87] : up ? [-15, -52] : sit ? [-9, -32] : [-4, -45]);
  arm(1, sit ? [9, -32] : hand);

  p.solid(K(225), 1, (c) => { c.beginPath(); c.ellipse(0, -67, 7.6, 8.8, 0, 0, 7); c.fill(); });
  p.solid(K(105), 0.55, (c) => { c.beginPath(); c.ellipse(-4, -66, 4.2, 8, 0, 0, 7); c.fill(); });
  if (hair === 2) {
    p.solid(S(250), 1, (c) => { c.beginPath(); c.ellipse(0, -70, 8.6, 6.8, 0, Math.PI, 0); c.fill(); c.fillRect(-1, -71.5, 14, 2.6); });
  } else {
    p.solid(HAIR, 1, (c) => { c.beginPath(); c.ellipse(-0.6, -70, 8.4, 7.2, -0.15, Math.PI * 0.98, Math.PI * 2.02); c.fill(); });
  }

  // Rim: the arena is on the +x side of every figure.
  p.solid(L(215), 0.80, (c) => {
    c.lineWidth = 2.1;
    c.beginPath(); c.ellipse(0, -67, 7.8, 9, 0, -1.25, 0.75); c.stroke();
    c.beginPath(); c.moveTo(8, -56.5); c.quadraticCurveTo(15, -55, 15, -47); c.lineTo(13, -26); c.stroke();
  });
  if (up) line(L(150), 1.8, [[15, -51], [20.5, -67], [16, -84]]);

  const [hx, hy] = hand;
  if (prop === FLAG) {
    const lift = up ? 0 : 8;
    line(S(60), 1.8, [[hx, hy + 8], [hx + 2, -98 + lift]]);
    p.solid(S(245), 1, (c) => {
      const t = -97 + lift;
      c.beginPath();
      c.moveTo(hx + 2, t); c.bezierCurveTo(hx - 8, t - 5, hx - 16, t + 6, hx - 29, t - 1);
      c.lineTo(hx - 28, t + 17); c.bezierCurveTo(hx - 16, t + 23, hx - 8, t + 12, hx + 1, t + 18);
      c.fill();
    });
    p.solid(L(215), 1, (c) => {
      const t = -97 + lift;
      c.lineWidth = 4.2;
      c.beginPath(); c.moveTo(hx + 1, t + 9); c.bezierCurveTo(hx - 8, t + 4, hx - 16, t + 14, hx - 28, t + 8); c.stroke();
    });
  } else if (prop === CARD) {
    const cy = up ? -93 : -72;
    p.solid(L(225), 1, (c) => c.fillRect(-13, cy - 2, 27, 19));
    p.solid(L(120), 0.7, (c) => c.fillRect(-13, cy + 12, 27, 5));
  } else if (prop === PHONE) {
    p.solid(L(255), 1, (c) => c.fillRect(hx - 3, hy - 8, 6, 9));
    p.glow(hx, hy - 4, 15, 15, '0,0,255', 0.62);
  } else if (prop === TOWEL) {
    if (up) {
      p.solid(L(215), 1, (c) => {
        c.beginPath(); c.moveTo(-17, -92); c.quadraticCurveTo(0, -84, 17, -92); c.lineTo(16, -80); c.quadraticCurveTo(0, -73, -16, -80); c.fill();
      });
      p.solid(S(235), 1, (c) => { c.lineWidth = 2.6; c.beginPath(); c.moveTo(-16, -86); c.quadraticCurveTo(0, -78, 16, -86); c.stroke(); });
    } else line(L(195), 5, [[-9, -55], [-8, -34]]);
  } else if (prop === FAN) {
    const spread = up ? [[-13, -80], [13, -80]] : [[10, -47]];
    for (const [fx, fy] of spread) feathers(p, fx, fy, 2, up ? 17 : 15, -1.15, 1.15, 7, 3.4);
  }
  p.each((c) => c.restore());
}

function paintAtlas() {
  const p = new MaskPainter(ATLAS, ATLAS);
  p.each((c) => { c.fillStyle = '#000'; c.fillRect(0, 0, ATLAS, ATLAS); });
  const cell = (x, y, w, h, draw) => {
    p.each((c) => { c.save(); c.beginPath(); c.rect(x + 1, y + 1, w - 2, h - 2); c.clip(); c.translate(x, y); });
    draw();
    p.each((c) => c.restore());
  };
  const hairs = [0, 2, 0, 1, 0, 0, 2, 1];
  for (const up of [0, 1]) {
    for (let i = 0; i < 8; i++) {
      cell(i * ONE_W, up * ONE_H, ONE_W, ONE_H, () => person(p, 32, 96, 0.94, up, i, hairs[i]));
    }
    const packs = [
      [PLAIN, CLAP, TOWEL, PLAIN, FAN, PLAIN, CLAP],
      [CARD, CARD, CARD, PLAIN, CARD, CARD, CARD],
      [FLAG, FAN, PLAIN, FLAG, COCAR, FLAG, PLAIN],
      [PHONE, PLAIN, PHONE, CLAP, PHONE, PLAIN, PHONE],
    ];
    packs.forEach((who, i) => cell(i * PACK_W, PACK_Y + up * PACK_H, PACK_W, PACK_H, () => {
      const back = [30, 64, 98], front = [15, 47, 81, 113];
      back.forEach((x, k) => person(p, x, PACK_H - 15 + (k % 2) * 2, 0.62, up, who[k], (k + i) % 3, { dim: 0.72, turn: k % 2 ? 1 : 0.94 }));
      front.forEach((x, k) => person(p, x, PACK_H + (k % 2) * 3, 0.62, up, who[k + 3], (k * 2 + i) % 3));
    }));
  }
  for (let i = 0; i < SIT_ONES; i++) {
    cell(i * ONE_W, SIT_Y, ONE_W, SIT_H, () => person(p, 32, SIT_H, 0.94, 0, PLAIN, [0, 2, 1, 0][i], { sit: true, turn: i === 3 ? 0.9 : 1 }));
  }
  for (let i = 0; i < SIT_PACKS; i++) {
    cell(SIT_ONES * ONE_W + i * PACK_W, SIT_Y, PACK_W, SIT_H, () => {
      [30, 64, 98].forEach((x, k) => person(p, x, SIT_H - 13, 0.62, 0, PLAIN, (k + i) % 3, { dim: 0.72, sit: true }));
      [15, 47, 81, 113].forEach((x, k) => person(p, x, SIT_H + (k % 2), 0.62, 0, PLAIN, (k * 2 + i) % 3, { sit: true }));
    });
  }
  // Ridge: floodlight mast, pennant pole, then the two bois' own big flags.
  cell(0, RIG_Y, ONE_W, ONE_H, () => {
    p.solid(mask(34, 0, 0), 1, (c) => { c.fillRect(30.6, 24, 2.8, 72); c.fillRect(12, 12, 40, 15); });
    p.glow(32, 19, 31, 18, '0,0,255', 0.40);
    for (let r = 0; r < 2; r++) for (let i = 0; i < 5; i++) {
      p.solid(mask(0, 0, 255), 1, (c) => { c.beginPath(); c.arc(16.5 + i * 7.8, 16 + r * 7, 2.7, 0, 7); c.fill(); });
    }
  });
  cell(ONE_W, RIG_Y, ONE_W, ONE_H, () => {
    p.solid(mask(70, 0, 40), 1, (c) => c.fillRect(8, 4, 2, 92));
    p.solid(mask(235, 0, 0), 1, (c) => { c.beginPath(); c.moveTo(10, 6); c.quadraticCurveTo(32, 2, 58, 14); c.quadraticCurveTo(34, 20, 10, 30); c.fill(); });
    p.solid(mask(0, 0, 200), 1, (c) => { c.lineWidth = 3; c.beginPath(); c.moveTo(10, 17); c.quadraticCurveTo(32, 11, 54, 14); c.stroke(); });
  });
  [heart, star].forEach((motif, i) => cell(PACK_W + i * PACK_W, RIG_Y, PACK_W, ONE_H, () => {
    p.solid(mask(90, 0, 60), 1, (c) => c.fillRect(13, 2, 2.6, 94));
    const g = p.c.createLinearGradient(14, 0, 122, 0);
    [[0, 235], [0.22, 175], [0.42, 250], [0.66, 160], [0.86, 240], [1, 190]].forEach(([t, v]) => g.addColorStop(t, mask(v, 0, 0)));
    p.solid(g, 1, (c) => {
      c.beginPath();
      c.moveTo(15, 6); c.bezierCurveTo(48, -4, 78, 18, 121, 6);
      c.lineTo(119, 60); c.bezierCurveTo(80, 72, 50, 50, 15, 61); c.fill();
    });
    p.solid(mask(0, 0, 225), 1, (c) => {
      c.lineWidth = 3.4;
      c.beginPath(); c.moveTo(15, 12); c.bezierCurveTo(48, 2, 78, 24, 120, 12); c.stroke();
      c.beginPath(); c.moveTo(15, 55); c.bezierCurveTo(50, 44, 80, 66, 119, 54); c.stroke();
      motif(c, 67, 35, 13);
    });
  }));
  const tex = maskTexture(p.data(), ATLAS, ATLAS);
  tex.minFilter = THREE.LinearMipmapNearestFilter;
  return tex;
}

/* --------------------------------------------------------------- seating */

const ROWS = 40;
const Z_NEAR = 15.4, Z_SWITCH = -34, Z_FAR = -99;
const AISLE = 11;
const FULL_HOUSE = 11774;
const FAN_H = 1.20, CLUSTER_H = 1.72;
const rowAt = (t) => [6.1 + t * 24.4, 0.3 + t * 12.75];
const aisleAt = (z) => { const f = z / AISLE + 0.4475; return Math.min(f - Math.floor(f), Math.ceil(f) - f) * AISLE; };

/** What a block of seating does together: [prop, share], and what it wears. */
const BLOCKS = [
  { prop: CLAP, share: 0.30, pack: 0, team: 0.74, white: 0.10, gold: 0.05 },
  { prop: FLAG, share: 0.42, pack: 2, team: 0.62, white: 0.20, gold: 0.06 },
  { prop: CARD, share: 0.86, pack: 1, team: 0.55, white: 0.15, gold: 0.05 },
  { prop: FAN, share: 0.46, pack: 2, team: 0.34, white: 0.44, gold: 0.12 },
  { prop: PHONE, share: 0.50, pack: 3, team: 0.40, white: 0.08, gold: 0.02 },
  { prop: TOWEL, share: 0.40, pack: 0, team: 0.40, white: 0.38, gold: 0.06 },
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
    const v = 0.72 + rand() * 0.28;
    if (k < b.team) return [v, 0.03, 0.02 * rand()];
    if (k < b.team + b.white) return [0.10, 0.94 * v, 0];
    if (k < b.team + b.white + b.gold) return [0.08, 0, 0.90 * v];
    return [0.20, 0.05, 0.02];
  };
  const lit = (t, z) => {
    const row = 1.06 - 0.76 * t ** 0.9;
    const open = Math.max(0, 1 - aisleAt(z) / 2.4);
    return row * (1 + open * 0.22);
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
          x: s * (x + (rand() - 0.5) * 0.3), y, z: zz, w: 0.80, h: FAN_H, col: prop, kind: 0, flip: s > 0,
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
          x: s * Math.max(x, 7.2), y: y + 0.05, z, w: 2.75, h: CLUSTER_H, col: pack, kind: 1, flip: (s > 0) !== rand() < 0.3,
          lit: lit(t, z), wear: wear(b), prop: [CLAP, CARD, FLAG, PHONE][pack], chevron, seed: rand(),
        });
      }
    }
    for (let z = -26, i = 0; z > -98; z -= 7.6, i++) {
      const lamp = i % 2 === 0;
      out.push({
        x: s * 30.9, y: 13.6, z, w: lamp ? 3.6 : 3.0, h: lamp ? 5.4 : 4.5, col: lamp ? 0 : 1, kind: 2, flip: s > 0,
        lit: lamp ? 1.25 : 0.8, wear: [0.9, 0.05, 0], prop: lamp ? PHONE : FLAG, seed: rand(),
      });
    }
    for (const [r, z] of [[9, -19], [24, -31], [6, -41], [18, -52], [30, -63], [10, -70], [24, -86]]) {
      const [x, y] = rowAt(r / (ROWS - 1));
      out.push({
        x: s * x, y: y + 0.7, z, w: 4.6, h: 3.45, col: s < 0 ? 1 : 2, kind: 3, flip: false,
        lit: 0.80 - r / 90, wear: [0.95, 0, 0], prop: FLAG, seed: rand(),
      });
    }
  }
  // Far to near, so every head lands on the shoulders of the rank behind it.
  const c = Math.cos(0.16), n = Math.sin(0.16);
  const depth = (o) => (12.2 - o.z) * c + (6.4 - o.y) * n;
  return out.sort((a, b) => depth(b) - depth(a));
}

const w3 = (r, g, b) => new THREE.Vector3(r, g, b);
const LOOK = {
  garantido: {
    teamL: w3(0.960, 0.200, 0.140), teamR: w3(0.190, 0.330, 0.800),
    paper: w3(1.000, 0.830, 0.690), gold: w3(1.000, 0.640, 0.180), skin: w3(0.880, 0.530, 0.360),
    rim: w3(1.000, 0.720, 0.420), phone: w3(1.150, 0.960, 0.700),
    hazeL: w3(0.330, 0.085, 0.070), hazeR: w3(0.070, 0.090, 0.250), band: w3(0, 0, 0),
  },
  caprichoso: {
    teamL: w3(0.720, 0.130, 0.180), teamR: w3(0.150, 0.520, 0.980),
    paper: w3(0.800, 0.900, 0.980), gold: w3(0.880, 0.720, 0.360), skin: w3(0.700, 0.530, 0.470),
    rim: w3(0.620, 0.920, 1.000), phone: w3(0.850, 1.050, 1.180),
    hazeL: w3(0.210, 0.045, 0.100), hazeR: w3(0.050, 0.170, 0.340), band: w3(0.340, 0.900, 1.050),
  },
};

export class ArenaCrowd {
  constructor(theme) {
    this.seats = seatPlan();
    this.tex = paintAtlas();
    const n = this.seats.length;
    const pos = new Float32Array(n * 12);
    const quad = new Float32Array(n * 16);
    const fx = new Uint8Array(n * 16);
    const tint = new Uint8Array(n * 16);
    const glow = new Uint8Array(n * 16);
    const b255 = (v) => Math.max(0, Math.min(255, Math.round(v * 255)));
    this.seats.forEach((o, i) => {
      const cw = o.kind === 0 || o.kind === 2 ? ONE_W : PACK_W;
      const ch = o.kind === 1 ? PACK_H : ONE_H;
      const cy = o.kind === 0 ? 0 : o.kind === 1 ? PACK_Y : RIG_Y;
      const live = o.kind < 2 ? 1 : 0;
      // Weights of rim, white, gold/team, phone on the light mask.
      const g = o.kind === 3 ? [0, 1, 0, 0] : o.prop === CARD ? (o.chevron ? [0.10, 0.72, 0, 0] : [0.10, 0.04, 0.72, 0])
        : o.prop === PHONE ? [0.12, 0, 0, 0.90]
          : o.prop === FLAG || o.prop === TOWEL || o.prop === FAN ? [0.22, 0.58, 0.04, 0] : [0.78, 0.06, 0, 0];
      for (let k = 0; k < 4; k++) {
        const v = i * 4 + k, right = k & 1, top = k >> 1;
        pos.set([o.x, o.y, o.z], v * 3);
        const inset = 1.5;
        const u = o.flip ? 1 - right : right;
        // Past the front of the stand the rank below hides everything up to the
        // chest, so that half is never drawn.
        const up = live && !top ? (o.z < -6 ? 0.34 : 0.06) : top;
        quad.set([
          (right - 0.5) * o.w, up * o.h,
          (o.col * cw + inset + u * (cw - inset * 2)) / ATLAS,
          (cy + ch - inset - up * (ch - inset * 2)) / ATLAS,
        ], v * 4);
        fx.set([b255(o.seed), b255(o.lit / 1.3), live ? 255 : 0, live ? ch : 0], v * 4);
        tint.set([b255(o.wear[0]), b255(o.wear[1]), b255(o.wear[2]), top * 255], v * 4);
        glow.set(g.map(b255), v * 4);
      }
    });
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aQuad', new THREE.BufferAttribute(quad, 4));
    geo.setAttribute('aFx', new THREE.BufferAttribute(fx, 4, true));
    geo.setAttribute('aTint', new THREE.BufferAttribute(tint, 4, true));
    geo.setAttribute('aGlow', new THREE.BufferAttribute(glow, 4, true));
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

    const look = LOOK.garantido;
    const uniforms = {
      tMap: { value: this.tex },
      uMySide: { value: -1 }, uTime: { value: 0 }, uBeatPos: { value: 0 },
      uHype: { value: 0.5 }, uUnison: { value: 0 }, uPool: { value: new THREE.Vector4() },
      uGrow: { value: 1 },
    };
    for (const k of Object.keys(look)) uniforms[`u_${k}`] = { value: look[k].clone() };
    this.mat = new THREE.ShaderMaterial({
      uniforms,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec4 aQuad, aFx, aTint, aGlow;
        uniform vec3 ${Object.keys(look).map((k) => `u_${k}`).join(', ')};
        uniform highp float uTime, uBeatPos;
        uniform highp vec4 uPool;
        uniform float uMySide, uHype, uUnison, uGrow;
        varying highp vec2 vUv;
        varying vec3 vShirt, vSkin, vGlow, vAir;
        void main(){
          float right = step(0.0, position.x);
          float home = step(0.0, position.x * uMySide);
          float live = aFx.z * home;       // on their feet, and in time
          float sit = aFx.z - live;
          float seed = aFx.x;
          float drive = clamp(uHype + uUnison * 0.6, 0.0, 1.3) * home;

          // A wave runs up the bowl, one lap in eight beats, landing on beats.
          highp float lap = fract(uBeatPos * 0.125 + position.z * 0.0125);
          float wave = smoothstep(0.86, 0.95, lap) * smoothstep(1.0, 0.95, lap) * home;
          highp float f = fract(uBeatPos + (seed - 0.5) * 0.18 * (1.0 - uUnison));
          float pump = step(f, 0.58) * step(seed, drive * 0.78);
          float up = max(max(pump, step(0.30 + seed * 0.4, wave)), step(0.35 + seed * 0.3, uUnison * home)) * live;
          float hop = 4.0 * f * (1.0 - f) * (0.05 + drive * 0.17 + up * 0.10) * live;

          vec2 q = aQuad.xy * mix(1.0, uGrow, aFx.z);
          vUv = vec2(aQuad.z, aQuad.w + up * aFx.w * ${(255 / ATLAS).toFixed(6)});
          if (sit > 0.5) {
            // Same place, another frame: a seated single or a seated cluster.
            float one = step(${(PACK_H / 255 + 0.03).toFixed(3)}, aFx.w), pick = fract(seed * 13.7);
            float u = abs(step(0.0, aQuad.x) - right);
            float x = one > 0.5 ? floor(pick * ${SIT_ONES.toFixed(1)}) * ${ONE_W.toFixed(1)} : ${(SIT_ONES * ONE_W).toFixed(1)} + floor(pick * ${SIT_PACKS.toFixed(1)}) * ${PACK_W.toFixed(1)};
            float w = mix(${PACK_W.toFixed(1)}, ${ONE_W.toFixed(1)}, one);
            vUv = vec2(x + 1.5 + u * (w - 3.0), ${(SIT_Y + SIT_H - 1.5).toFixed(1)} - aTint.w * ${(SIT_H - 3).toFixed(1)}) / ${ATLAS.toFixed(1)};
            q.y = aTint.w * uGrow * mix(${(CLUSTER_H * SIT_H / PACK_H).toFixed(4)}, ${(FAN_H * SIT_H / ONE_H).toFixed(4)}, one);
          }
          float sway = sin(uBeatPos * 3.14159 + seed * 6.2832) * (0.03 + 0.05 * drive);
          float idle = sin(uTime * mix(1.9, 0.5, sit) + seed * 6.2832) * mix(0.07, 0.012, sit);
          q.x += q.y * mix(idle, sway, live);
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float depth = -mv.z;
          mv.xy += q;
          mv.y += hop;

          float pool = exp(-abs(position.z - uPool.x) * 0.10) + exp(-abs(position.z - uPool.y) * 0.10);
          float lit = aFx.y * 1.3 * mix(0.86, 1.26, home) * (0.84 + drive * 0.20 + wave * 0.45 + pool * (0.12 + 0.20 * drive));
          lit = min(lit, 1.34);
          float foot = mix(mix(0.40, 0.66, sit), 1.0, aTint.w);
          vec3 team = mix(u_teamL, u_teamR, right);
          float far = smoothstep(28.0, 112.0, depth) * 0.55;
          float keep = (1.0 - far) * foot * lit;
          vShirt = (team * aTint.x + u_paper * aTint.y + u_gold * aTint.z) * keep;
          vSkin = u_skin * (0.54 + 0.46 * fract(seed * 7.31)) * keep;
          vec4 light = mix(aGlow, vec4(0.55, 0.0, 0.0, 0.0), sit);   // empty hands: only the rim is left
          vGlow = (mix(u_rim, team, 0.30) * light.x + (u_paper * light.y + mix(u_gold, team, 0.55) * light.z) * 0.86) * min(keep, 0.92)
                + u_phone * light.w * (0.62 + 0.30 * drive + 0.22 * sin(uTime * 1.7 + seed * 40.0));
          // LED wristbands: Caprichoso's half answers the beat in light, not cloth.
          vGlow += u_band * step(0.62, seed) * live * (0.10 + 0.55 * pow(1.0 - f, 3.0) * (0.4 + drive)) * aGlow.x;
          // Bounce: the block's own colour fills every shadow, so none goes black.
          vec3 bounce = mix(u_hazeL, u_hazeR, right);
          vAir = bounce * (0.20 + 0.75 * far) * (0.60 + 0.40 * foot) * (0.75 + drive * 0.40) * min(aFx.y * 1.9 + far, 1.0);
          gl_Position = projectionMatrix * mv;
          // The rival's big flags are down.
          if (home < 0.5 && aGlow.y > 0.99) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tMap;
        varying highp vec2 vUv;
        varying vec3 vShirt, vSkin, vGlow, vAir;
        void main(){
          vec4 t = texture2D(tMap, vUv);
          gl_FragColor = vec4(vShirt * t.r + vSkin * t.g + vGlow * t.b + vAir * t.a, t.a);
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
    const look = LOOK[theme.key] || LOOK.garantido;
    const u = this.mat.uniforms;
    for (const k of Object.keys(look)) u[`u_${k}`].value.copy(look[k]);
    u.uMySide.value = theme.key === 'garantido' ? -1 : 1;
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
