/**
 * Garantido and Caprichoso from Motocar Parintins (src/gfx/boi.ts), rigged to dance on a round stage at the end of the
 * road. Writes public/models/boi-garantido.bin and boi-caprichoso.bin, one draw each, for src/render/Boi.js.
 *
 *   node tools/motocar/bake-boi.mjs
 *
 * aColor: display RGB, then (glossy ? 128 : 0) + 1..127 for its openness to the key light, or 0 for a flat line or bulb.
 * aRig, by part:
 *   head     1, 0, 0, 0                  the body's neck fades in from 0
 *   ear      1, 0, side, distance from the root
 *   eyelid   1, 1, 0, 0
 *   cloth    0, looseness, flutter, 0    skirt, ribbons, tail
 *   leg      0, -looseness, side, knee
 *   stage    0, 0, bulb ? +-1 : 0, -1    odd and even bulbs take turns
 */
import { withMotocar } from './host.mjs';
import { writeModel } from './pack.mjs';
import { HUE, INK } from '../../src/render/toon.js';

const SCALE = 9.6;           // metres of the original to world units
const HEAD_SCALE = 0.6;
const HEAD_CELL = 0.064, BODY_CELL = 0.1;
const EYE_SCALE = 1.28;      // he is seen from a hundred metres away
const SPAN = 24;             // world units at the end of the i16 range
const WAIST_Z = -0.16;       // middle of the skirt
const LINING = 4;            // boiBody: hide, tail, tuft, satin, its lining
const STEP_Z = { 1: 0.15, '-1': -0.13 };   // how far apart the original's feet are caught

const { PI, abs, cos, sin, hypot, max, min, round, sign } = Math;
const clamp = (x, a = 0, b = 1) => min(b, max(a, x));
const smooth = (a, b, x) => { const t = clamp((x - a) / (b - a)); return t * t * (3 - 2 * t); };
const sub = (a, b) => [a[0] - b[0], a[1] - b[1], a[2] - b[2]];
const dot = (a, b) => a[0] * b[0] + a[1] * b[1] + a[2] * b[2];
const cross = (a, b) => [a[1] * b[2] - a[2] * b[1], a[2] * b[0] - a[0] * b[2], a[0] * b[1] - a[1] * b[0]];
const unit = (a) => { const l = hypot(...a) || 1; return a.map((x) => x / l); };

const LOOKS = {
  garantido: { main: HUE.red, deep: HUE.redDeep, hull: INK, line: 0.16, hide: 0xfbf7f1, nose: 0x1d1817, trim: 0xd5141c, lining: 0x86757c, lid: 0xd6c1b8 },
  // His own near-black would sink into the night: a blue-black coat, and a blue line around it.
  caprichoso: { main: HUE.blue, deep: HUE.blueDeep, hull: 0x3f86ff, line: 0.2, hide: 0x30354f, nose: 0x70768c, trim: 0x1550d2, lining: 0x6675a0, lid: 0x5a648c },
};

/** Runs in Motocar's page: every part as plain arrays, with one flat colour per triangle. */
async function parts({ team, headCell, bodyCell }) {
  const { boiBody, boiHead, HEAD_ON_BODY } = await import('/src/gfx/boi.ts');
  const { BOI } = await import('/src/gfx/boiface.ts');
  const k = BOI[team], TAU = Math.PI * 2;
  const band = (stops, colours) => (v) => colours[stops.filter((s) => v > s).length];
  const horn = band([0.2, 0.42, 0.62, 0.84], [...k.horn.slice(0, 4), 0x2e1a14]);
  const flat = {
    horn: (_u, v) => horn(v),
    lining: (_u, v) => k.lining[v < 0.36 ? 0 : 1],
    satin: (u) => (Math.sin((u + 0.5 / 104) * TAU * 13) < -0.3 ? k.fold : k.satin),
  };
  const list = (where, all) => all.map(({ stuff, geo, paint }, order) => {
    const P = geo.getAttribute('position'), T = geo.getAttribute('uv'), I = geo.getIndex().array;
    const paints = [];
    for (let i = 0; i < I.length; i += 3) {
      const t = [I[i], I[i + 1], I[i + 2]];
      const mean = (f) => (f(t[0]) + f(t[1]) + f(t[2])) / 3;
      // the near corner of the quad, so that both its halves get the same paint
      const u = T ? Math.min(...t.map((a) => T.getX(a))) + 1e-4 : 0, v = T ? Math.min(...t.map((a) => T.getY(a))) + 1e-4 : 0;
      const own = flat[stuff];
      paints.push(own ? own(u, v) : paint(mean((a) => P.getX(a)), mean((a) => P.getY(a)), mean((a) => P.getZ(a)), u, v));
    }
    return {
      where, stuff, order, paints, idx: [...I], pos: [...P.array], nor: [...geo.getAttribute('normal').array],
      uv: T ? [...T.array] : new Array(P.count * 2).fill(0),
    };
  });
  return { at: HEAD_ON_BODY.at, tilt: HEAD_ON_BODY.tilt, parts: [...list('head', boiHead(team, headCell)), ...list('body', boiBody(team, bodyCell))] };
}

function rigger({ at, tilt }) {
  const c = cos(tilt), s = sin(tilt);
  const turn = ([x, y, z]) => [x, y * c - z * s, y * s + z * c];
  const place = (p) => turn(p).map((v, k) => (v * HEAD_SCALE + at[k]) * SCALE);
  const EAR = [0.21, 0.215, -0.05], NECK = [[1.1, 0.12], [1.52, 0.32]];
  const EYE = [0.21, 0.44 - 0.345 * 0.91 - 0.07 * 0.414, 0.13 + 0.345 * 0.414 - 0.07 * 0.91];
  const enlarge = ([x, y, z]) => [x, y, z].map((v, k) => { const c = k ? EYE[k] : EYE[0] * sign(x); return c + (v - c) * EYE_SCALE; });

  /** Straightens the original's mid-step: its foot is dz ahead, its knee a bit over half of that. */
  const unstep = ([x, y, z]) => {
    const keys = [[0.86, 0], [0.64, 0.4], [0.4, 0.8], [0.2, 1], [-1, 1]];
    let i = 0;
    while (i < 3 && y < keys[i + 1][0]) i++;
    const t = clamp((keys[i][0] - y) / (keys[i][0] - keys[i + 1][0]));
    return [x, y, z - STEP_Z[x > 0 ? 1 : -1] * 0.8 * (keys[i][1] + (keys[i + 1][1] - keys[i][1]) * t)];
  };

  const rig = (part, p, v, middle) => {
    const { where, stuff, order } = part;
    if (where === 'head') {
      if (stuff === 'lid') return [1, 1, 0, 0];
      const ear = stuff === 'lining' || (stuff === 'hide' && order > 0);
      return ear ? [1, 0, sign(middle), clamp(hypot(...sub([abs(p[0]), p[1], p[2]], EAR)) / 0.66, 0.02)] : [1, 0, 0, 0];
    }
    if (stuff === 'dancer') return [0, -clamp((0.86 - p[1]) / 0.6, 0.02), sign(p[0]), smooth(0.8, 0.46, p[1]) * smooth(0.16, 0.4, p[1])];
    if (stuff === 'satin') return [0, v, 0, 0];
    if (stuff === 'cord') return [0, part.t, 0, 0];
    if (stuff === 'ribbon') return [0, v * part.long, part.flutter, 0];
    if (order === 1) return [0, v * 0.7, 0, 0];
    if (order === 2) return [0, 0.7 + v * 0.3, 0, 0];
    const [a, b] = NECK, d = [b[0] - a[0], b[1] - a[1]];
    return [smooth(0.3, 1.1, ((p[1] - a[0]) * d[0] + (p[2] - a[1]) * d[1]) / (d[0] ** 2 + d[1] ** 2)), 0, 0, 0];
  };
  return {
    rig,
    pos: (part, p) => (part.where === 'head' ? place(part.stuff === 'eye' || part.stuff === 'lid' ? enlarge(p) : p) : (part.stuff === 'dancer' ? unstep(p) : p).map((v) => v * SCALE)),
    nor: (part, n) => (part.where === 'head' ? turn(n) : n),
    pivots: { neck: [0, 1.36 * SCALE, 0.2 * SCALE], ear: place(EAR), eye: place(EYE) },
  };
}

class Mesh {
  constructor() { this.verts = []; this.idx = []; }

  vert(p, n, colour, gloss, rig, block = false) {
    this.verts.push({ p, n: unit(n), colour, gloss, rig, open: 1, block });
    return this.verts.length - 1;
  }

  /** Flat colours: vertices are shared only between triangles of the same paint. */
  add(part, R) {
    const block = part.where === 'body' || part.stuff === 'hide';
    const seen = new Map(), gloss = ['nose', 'horn'].includes(part.stuff);
    let middle = 0;
    for (let i = 0; i < part.pos.length; i += 3) middle += part.pos[i];
    part.idx.forEach((v, i) => {
      const colour = part.paints[(i / 3) | 0], key = `${v}/${colour}`;
      if (!seen.has(key)) {
        const p = part.pos.slice(v * 3, v * 3 + 3), n = part.nor.slice(v * 3, v * 3 + 3);
        seen.set(key, this.vert(R.pos(part, p), R.nor(part, n), colour, gloss, R.rig(part, p, part.uv[v * 2 + 1], middle), block));
      }
      this.idx.push(seen.get(key));
    });
  }

  /** Inside-out shell: a line around the part wherever it passes in front of another. */
  hull(part, R, colour, width) {
    const base = this.verts.length;
    let middle = 0;
    for (let i = 0; i < part.pos.length; i += 3) middle += part.pos[i];
    for (let i = 0; i < part.pos.length; i += 3) {
      const p = part.pos.slice(i, i + 3), n = unit(R.nor(part, part.nor.slice(i, i + 3)));
      this.verts.push({ p: R.pos(part, p).map((x, k) => x + n[k] * width), n, colour, gloss: false, open: 0, rig: R.rig(part, p, 0, middle) });
    }
    for (let i = 0; i < part.idx.length; i += 3) this.idx.push(base + part.idx[i], base + part.idx[i + 2], base + part.idx[i + 1]);
  }

  /** Drops what faces away however he turns (body and head together stay within about 70 degrees). */
  prune() {
    const REACH = 1.25, idx = [], used = new Map(), verts = [];
    for (let i = 0; i < this.idx.length; i += 3) {
      const t = this.idx.slice(i, i + 3), [a, b, c] = t.map((k) => this.verts[k].p);
      const n = unit(cross(sub(b, a), sub(c, a))), beyond = max(0, abs(Math.atan2(n[0], n[2])) - REACH);
      if (hypot(n[0], n[2]) * cos(beyond) + abs(n[1]) * 0.3 <= 0) continue;
      for (const k of t) {
        if (!used.has(k)) { used.set(k, verts.length); verts.push(this.verts[k]); }
        idx.push(used.get(k));
      }
    }
    this.verts = verts;
    this.idx = idx;
  }

  /** How open each vertex is to the key light, from rays around its direction. Horns swing too far to cast a shadow. */
  shadows(key) {
    const tris = [];
    for (let i = 0; i < this.idx.length; i += 3) {
      const v = [0, 1, 2].map((k) => this.verts[this.idx[i + k]]);
      if (!v[0].block) continue;
      const [a, b, c] = v.map((q) => q.p), e = sub(b, a), f = sub(c, a);
      tris.push([a, e, f]);
    }
    const side = unit(cross(key, [0, 1, 0])), up = cross(side, key);
    const rays = [[0, 0], [0.22, 0], [-0.22, 0], [0, 0.22], [0, -0.22], [0.4, 0.3], [-0.4, 0.3]].map(([x, y]) => unit(key.map((k, i) => k + side[i] * x + up[i] * y)));
    const blocked = (o, d) => tris.some(([a, e, f]) => {
      const h = cross(d, f), det = dot(e, h);
      if (abs(det) < 1e-9) return false;
      const s = sub(o, a), u = dot(s, h) / det;
      if (u < 0 || u > 1) return false;
      const q = cross(s, e), v = dot(d, q) / det;
      return v >= 0 && u + v <= 1 && dot(f, q) / det > 0.12;
    });
    for (const v of this.verts) {
      if (!v.open || dot(v.n, key) < -0.2) continue;
      const o = v.p.map((x, k) => x + v.n[k] * 0.12);
      v.open = max(0.01, rays.filter((d) => !blocked(o, d)).length / rays.length);
    }
    // the edge of a shadow is as coarse as the mesh: round it off
    for (let pass = 0; pass < 12; pass++) {
      const sum = this.verts.map((v) => [v.open * 2, 2]);
      for (let i = 0; i < this.idx.length; i += 3) for (let k = 0; k < 3; k++) {
        const a = this.idx[i + k], b = this.verts[this.idx[i + (k + 1) % 3]].open;
        sum[a][0] += b;
        sum[a][1]++;
      }
      this.verts.forEach((v, i) => { if (v.open) v.open = sum[i][0] / sum[i][1]; });
    }
  }

  write(name, extra) {
    const pos = [], nor = [], col = [], rig = [];
    for (const v of this.verts) {
      pos.push(...v.p.map((x) => round(clamp(x / SPAN, -1, 1) * 32767)));
      nor.push(...v.n.map((x) => round(x * 127)));
      col.push(v.colour >> 16 & 255, v.colour >> 8 & 255, v.colour & 255, (v.gloss ? 128 : 0) + Math.ceil(v.open * 127));
      rig.push(...v.rig.map((x) => round(clamp(x, -1, 1) * 127)));
    }
    writeModel(name, {
      position: { type: 'i16', size: 3, normalized: true, data: pos },
      normal: { type: 'i8', size: 3, normalized: true, data: nor },
      aColor: { type: 'u8', size: 4, normalized: true, data: col },
      aRig: { type: 'i8', size: 4, normalized: true, data: rig },
    }, this.idx, extra);
  }
}

/** Leaves out the triangles of a part that nobody can see. */
function trim(part, hidden) {
  const idx = [], paints = [];
  for (let i = 0; i < part.idx.length; i += 3) {
    const t = part.idx.slice(i, i + 3);
    if (t.every((v) => hidden(part.pos[v * 3 + 1], part.uv[v * 2 + 1]))) continue;
    idx.push(...t);
    paints.push(part.paints[i / 3]);
  }
  Object.assign(part, { idx, paints });
}

/** The original's ribbons stand off the skirt, which from afar is only noise along its edge. */
function flatten({ pos, uv }, i) {
  for (let k = 0; k < uv.length / 2; k++) {
    const x = pos[k * 3], z = pos[k * 3 + 2] - WAIST_Z, s = 1 - (0.02 + 0.02 * sin(i * 1.7)) * uv[k * 2 + 1] / hypot(x, z);
    pos[k * 3] = x * s;
    pos[k * 3 + 2] = WAIST_Z + z * s;
  }
}

/** Two round tiers like the decks of Motocar's arena. The camera sits below the top, so only the front is built. */
function stage(mesh, { main, deep }) {
  const COLS = 48, Z = 2.6, SQUASH = 0.42;
  const at = (a, r, y) => [r * cos(a), y, Z + r * SQUASH * sin(a)];
  const quad = (a, b, r, y0, y1, colour) => {
    const v = [[a, y0], [b, y0], [b, y1], [a, y1]].map(([t, y]) => mesh.vert(at(t, r, y), [cos(t), 0, sin(t)], colour, false, [0, 0, 0, -1]));
    mesh.idx.push(v[0], v[2], v[1], v[0], v[3], v[2]);
  };
  const bulbs = (n, r, y, size) => {
    for (let i = 0; i < n; i++) {
      const a = ((i + 0.5) / n) * PI, along = [-sin(a), 0, cos(a) * SQUASH], c = at(a, r + 0.06, y);
      const ring = Array.from({ length: 8 }, (_, k) => {
        const t = (k + 0.5) / 8 * PI * 2;
        const v = mesh.vert(c.map((x, j) => x + (along[j] * cos(t) + (j === 1) * sin(t)) * size), [0, 1, 0], HUE.cream, false, [0, 0, i % 2 ? 1 : -1, -1]);
        mesh.verts[v].open = 0;
        return v;
      });
      for (let k = 1; k < 7; k++) mesh.idx.push(ring[0], ring[k + 1], ring[k]);
    }
  };
  for (let i = 0; i < COLS; i++) {
    const a = (i / COLS) * PI, b = ((i + 1) / COLS) * PI;
    quad(a, b, 9.75, -0.42, 0, HUE.gold);
    quad(a, b, 9.45, -1.75, -0.1, main);
    quad(a, b, 10.3, -2.0, -1.7, HUE.gold);
    quad(a, b, 10.05, -3.3, -1.8, i % 4 < 2 ? deep : main);
  }
  bulbs(22, 9.45, -1.06, 0.33);
}

await withMotocar(async (page) => {
  for (const [team, look] of Object.entries(LOOKS)) {
    const model = await page.evaluate(parts, { team, headCell: HEAD_CELL, bodyCell: BODY_CELL });
    const R = rigger(model), mesh = new Mesh();
    let cords = 0, ribbons = 0;
    for (const part of model.parts) {
      if (part.stuff === 'cord' && part.where === 'body') {
        part.t = cords++;
        trim(part, (_y, v) => v > 0.3 && v < 0.7);
        part.paints.fill(look.trim);
      }
      if (part.stuff === 'satin' && part.order === LINING) part.paints.fill(look.lining);
      if (part.stuff === 'dancer') trim(part, (y) => y > 0.7);
      if (part.stuff === 'ribbon') {
        if (ribbons++ % 2) continue;   // the side towards the skirt
        const i = ribbons >> 1;
        part.long = [0.94, 0.7, 0.84, 0.62, 0.78][i % 5];
        part.flutter = 0.3 + 0.7 * ((i * 0.618) % 1);
        flatten(part, i);
      }
      if (part.stuff === 'hide' && part.where === 'body' && part.order === 0) trim(part, (y) => y < 0.86);
      if (part.stuff === 'hide' && !(part.where === 'body' && part.order === 2)) part.paints.fill(look.hide);
      if (part.stuff === 'lid') part.paints.fill(look.lid);
      if (part.stuff === 'nose' && part.idx.length > 200) part.paints.fill(look.nose);
      mesh.add(part, R);
    }
    for (const part of model.parts) {
      const body = part.where === 'body';
      if (part.stuff === 'hide' && (!body || part.order === 0)) mesh.hull(part, R, look.hull, look.line);
    }
    mesh.shadows(unit([-0.502, 0.622, 0.602]));
    mesh.prune();
    stage(mesh, look);
    mesh.write(`boi-${team}`, { span: SPAN, ...R.pivots });
  }
});
