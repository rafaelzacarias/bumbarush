import * as THREE from 'three';
import { rng, clamp } from '../core/MathUtils.js';
import { MaskPainter, mask, maskTexture, heart, star } from './ArenaMasks.js';

/**
 * The far end of the Bumbódromo: sky, treeline, arches, floodlights and the end
 * terrace. It is painted once per screen shape into mask textures, in view
 * tangents from the resting eye (x right, y up, 0 = eye level), and hung as a
 * flat sheet at WALL_Z. Each boi has its own painting, both made up front, so
 * changing side is one upload. Colour, light and motion come from uniforms.
 *
 * Masks: R steel and stars, G lamps, B terrace crowd and high cloud, A cover.
 */
const EYE_Y = 6.4;
const EYE_Z = 12.2;
const WALL_Z = -150;
const PITCH = Math.atan2(5.5, 34.2);
const TEXELS = 800000;
const X_MAX = 0.74;             // past this the side roofs hide the wall
const Y_MIN = -0.045;

const w3 = (r, g, b) => new THREE.Vector3(r, g, b);

/* Written (display-referred) values. */
const LOOK = {
  garantido: {
    zenith: w3(0.095, 0.050, 0.125), midL: w3(0.270, 0.070, 0.095), midR: w3(0.110, 0.070, 0.210),
    mistL: w3(0.640, 0.250, 0.120), mistR: w3(0.190, 0.190, 0.430), core: w3(0.050, 0.010, 0.020), gate: w3(0.230, 0.070, 0.070),
    steelL: w3(1.000, 0.560, 0.360), steelR: w3(0.560, 0.540, 0.820),
    teamL: w3(0.980, 0.270, 0.180), teamR: w3(0.180, 0.300, 0.720),
    lamp: w3(1.000, 0.800, 0.520), cloud: w3(0.340, 0.130, 0.110), star: w3(0.700, 0.600, 0.540),
  },
  caprichoso: {
    zenith: w3(0.035, 0.080, 0.190), midL: w3(0.130, 0.080, 0.230), midR: w3(0.045, 0.180, 0.370),
    mistL: w3(0.380, 0.110, 0.260), mistR: w3(0.130, 0.440, 0.660), core: w3(0.060, 0.130, 0.170), gate: w3(0.110, 0.270, 0.390),
    steelL: w3(0.720, 0.500, 0.720), steelR: w3(0.560, 0.840, 1.000),
    teamL: w3(0.660, 0.130, 0.190), teamR: w3(0.200, 0.580, 1.000),
    lamp: w3(0.760, 0.920, 1.000), cloud: w3(0.110, 0.270, 0.420), star: w3(0.900, 1.000, 1.080),
  },
};

const ARCH = { foot: 0.335, base: 0.035, apex: 0.395 };
const NEAR_ARCH = { foot: 0.530, base: -0.02, apex: 0.520 };
const archY = (x, a = ARCH) => a.base + (a.apex - a.base) * (1 - (x / a.foot) ** 2);
const RIM = (x) => 0.066 + 0.24 * x * x;

/** 1 in open sky, 0 where the boi stands. */
const clear = (x, y) => clamp(Math.hypot(x / 0.105, (y - 0.17) / 0.125) * 1.5 - 1, 0, 1);

function paintSky(p, win, rand, ice) {
  const { x0, x1, y1 } = win;
  const span = x1 - x0;
  const dot = (x, y, r, v) => p.light(mask(v, 0, 0), 1, (c) => { c.beginPath(); c.arc(x, y, r, 0, 7); c.fill(); });
  for (let i = 0, n = Math.round(span * (ice ? 1000 : 620)); i < n; i++) {
    const x = x0 + rand() * span;
    const y = 0.10 + rand() * (y1 - 0.10);
    const big = rand() > 0.965, glint = rand() > 0.6;
    const v = Math.min(255, (0.22 + 0.55 * rand() * rand() + (big ? 0.4 : 0)) * clamp((y - 0.10) / 0.10, 0, 1) * 255);
    const r = (big ? 0.00135 : 0.00062) + rand() * 0.0004;
    if (rand() > 0.12 + clear(x, y)) continue;
    dot(x, y, r, v);
    if (big && glint) p.light(mask(v * 0.75, 0, 0), 1, (c) => star(c, x, y, ice ? 0.0085 : 0.005, 4, 0.10));
  }
  if (ice) {
    // The Milky Way over the river, rising behind the arch, and a thin moon.
    const way = (t) => [-0.42 + t * 0.92, 0.08 + t * 0.50 + 0.05 * Math.sin(t * 5)];
    for (let i = 0; i < 34; i++) {
      const [x, y] = way(rand());
      p.glow(x + (rand() - 0.5) * 0.05, y + (rand() - 0.5) * 0.05, 0.05 + rand() * 0.07, 0.022 + rand() * 0.03, '0,0,255', (0.10 + rand() * 0.16) * (0.25 + 0.75 * clear(x, y)));
    }
    for (let i = 0; i < 900; i++) {
      const [x, y] = way(rand());
      const k = (rand() + rand() - 1) * 0.055;
      if (rand() < clear(x, y)) dot(x + k * 0.5, y + k, 0.00045 + rand() * 0.0003, 40 + rand() * 120);
    }
    const mx = -0.126, my = 0.288, r = 0.0190;
    p.glow(mx, my, 0.105, 0.105, '40,0,190', 0.42);
    p.light(mask(235, 0, 0), 1, (c) => {
      c.beginPath();
      c.arc(mx, my, r, 0.9, 0.9 + Math.PI, true);
      c.ellipse(mx, my, r, r * 0.52, 0.9 + Math.PI, 0, Math.PI, false);
      c.fill();
    });
  } else {
    // Drum-fire smoke, lit from below: long soft strokes on one slant.
    for (let i = 0; i < 24; i++) {
      const t = rand();
      const x = x0 + t * span;
      const y = 0.20 + (0.5 - Math.abs(t - 0.5)) * 0.24 + (rand() - 0.5) * 0.10;
      p.glow(x, y, 0.09 + rand() * 0.14, 0.012 + rand() * 0.024, '0,0,255', (0.16 + rand() * 0.24) * (0.3 + 0.7 * clear(x, y)));
    }
    for (const s of [-1, 1]) {
      for (let i = 0; i < 16; i++) {
        const t = i / 15;
        p.glow(s * (0.150 + 0.05 * t + 0.022 * Math.sin(i * 1.9)), 0.13 + t * 0.17, 0.024 + t * 0.050, 0.020 + t * 0.026, '0,0,255', 0.30 * (1 - t * 0.75));
      }
    }
  }
}

function paintTrees(p, win, rand) {
  const { x0, x1 } = win;
  const canopy = (lift, size, lum, alpha) => p.solid(mask(lum, 0, 0), alpha, (c) => {
    const r = rng(Math.round(lift * 1e4));
    c.beginPath();
    for (let x = x0 - 0.02; x < x1 + 0.02; x += size * 0.72) {
      const y = RIM(x) + lift + size * (0.55 * Math.sin(x * 23 + lift * 90) + 0.45 * Math.sin(x * 9.7));
      const k = size * (0.72 + r() * 0.62);
      c.moveTo(x + k * 1.15, y);
      c.ellipse(x, y, k * 1.15, k * 0.86, 0, 0, 7);
    }
    c.rect(x0 - 0.02, -0.05, x1 - x0 + 0.04, RIM(0) + lift + 0.05);
    c.fill();
  });
  // Samaúma: one bare trunk and a flat crown standing clear of the canopy.
  const emergent = (x, h, r, alpha) => p.solid(mask(8, 0, 0), alpha, (c) => {
    const y = RIM(x);
    c.fillRect(x - 0.0011, y, 0.0022, h);
    c.beginPath();
    for (const [dx, dy, k] of [[-0.62, -0.10, 0.52], [0, 0.10, 0.72], [0.66, -0.06, 0.50], [0.25, 0.26, 0.42]]) {
      c.moveTo(x + r * (dx + k), y + h + r * dy);
      c.ellipse(x + r * dx, y + h + r * dy, r * k, r * k * 0.52, 0, 0, 7);
    }
    c.fill();
  });
  canopy(0.026, 0.0085, 6, 0.42);
  for (const [x, h, r] of [[-0.128, 0.050, 0.017], [0.121, 0.046, 0.016], [-0.300, 0.062, 0.020], [0.305, 0.058, 0.021], [0.560, 0.060, 0.024], [-0.600, 0.066, 0.024]]) emergent(x, h, r, 0.62);
  canopy(0.010, 0.0105, 4, 0.90);
  const palm = (x, h, s) => {
    const y = RIM(x) + 0.004;
    const lean = (rand() - 0.5) * 0.012;
    p.solid(mask(10, 0, 0), 0.94, (c) => {
      c.lineCap = 'round';
      c.lineWidth = 0.0016 * s;
      c.beginPath(); c.moveTo(x, y); c.quadraticCurveTo(x, y + h * 0.6, x + lean, y + h); c.stroke();
      c.lineWidth = 0.0014 * s;
      for (let k = 0; k < 9; k++) {
        const a = -0.35 + k * 0.48 + rand() * 0.16;
        const rx = Math.cos(a) * 0.017 * s, ry = Math.sin(a) * 0.011 * s;
        c.beginPath();
        c.moveTo(x + lean, y + h);
        c.quadraticCurveTo(x + lean + rx * 0.6, y + h + ry + 0.006 * s, x + lean + rx, y + h + ry - 0.007 * s);
        c.stroke();
      }
    });
  };
  for (const s of [-1, 1]) {
    for (const [x, h] of [[0.186, 0.040], [0.200, 0.052], [0.278, 0.044], [0.290, 0.034], [0.430, 0.05], [0.448, 0.04]]) {
      palm(s * (x + rand() * 0.006), h + rand() * 0.006, 0.9 + rand() * 0.25);
    }
  }
}

/** One lattice arch: two chords, a zigzag web and posts, lit from the feet. */
function paintArch(p, a, depth, lum0, fade) {
  const n = a.bays;
  const pts = [];
  for (let i = 0; i <= n; i++) {
    const th = (i / n) * 2 - 1;
    const x = a.foot * Math.sin(th * Math.PI * 0.5) * 0.5 + a.foot * th * 0.5;
    const y = archY(x, a);
    const slope = -2 * (a.apex - a.base) * x / (a.foot * a.foot);
    const k = 1 / Math.hypot(1, slope);
    pts.push([x, y, -slope * k * depth, k * depth]);
  }
  const run = (off, width, lum) => {
    for (let i = 0; i < n; i++) {
      const [ax, ay, anx, any] = pts[i], [bx, by, bnx, bny] = pts[i + 1];
      const low = 1 - clamp((ay - a.base) / (a.apex - a.base), 0, 1);
      const v = Math.min(255, lum0 * lum * (0.62 + 0.38 * low));
      p.solid(mask(v, 0, 0), fade, (c) => {
        c.lineWidth = width;
        c.lineCap = 'round';
        c.beginPath();
        c.moveTo(ax + anx * off, ay + any * off);
        c.lineTo(bx + bnx * off, by + bny * off);
        c.stroke();
      });
    }
  };
  p.solid(mask(104 * lum0, 0, 0), fade * 0.9, (c) => {
    c.lineWidth = depth * 0.12;
    c.lineCap = 'butt';
    c.beginPath();
    for (let i = 0; i < n; i++) {
      const [ax, ay, anx, any] = pts[i], [bx, by, bnx, bny] = pts[i + 1];
      const s = i % 2 ? 1 : -1;
      c.moveTo(ax + anx * s, ay + any * s);
      c.lineTo(bx - bnx * s, by - bny * s);
      c.moveTo(ax - anx, ay - any);
      c.lineTo(ax + anx, ay + any);
    }
    c.stroke();
  });
  run(1, depth * 0.24, 150);
  run(-1, depth * 0.34, 250);
  return pts;
}

/** Festa string: bulbs and paper flags, or glass stars and hanging drops. */
function paintString(p, ax, ay, bx, by, sag, n, ice) {
  const at = (t) => [ax + (bx - ax) * t, ay + (by - ay) * t - sag * 4 * t * (1 - t)];
  p.solid(mask(46, 0, 0), 0.8, (c) => {
    c.lineWidth = 0.0009;
    c.beginPath();
    for (let i = 0; i <= 24; i++) { const [x, y] = at(i / 24); if (i) c.lineTo(x, y); else c.moveTo(x, y); }
    c.stroke();
  });
  for (let i = 1; i < n; i++) {
    const [x, y] = at(i / n);
    if (i % 2 === 0) {
      p.light(mask(0, 230, 0), 1, (c) => { if (ice) star(c, x, y - 0.002, 0.0036, 4, 0.30); else { c.beginPath(); c.arc(x, y - 0.0016, 0.0016, 0, 7); c.fill(); } });
      p.glow(x, y - 0.0016, 0.0105, 0.0105, '0,255,0', ice ? 0.30 : 0.42);
    } else if (ice) {
      const drop = i % 4 === 1 ? 0.017 : 0.010;
      p.solid(mask(150, 40, 60), 0.85, (c) => {
        c.beginPath();
        c.moveTo(x, y); c.lineTo(x + 0.0014, y - drop * 0.72); c.lineTo(x, y - drop); c.lineTo(x - 0.0014, y - drop * 0.72);
        c.fill();
      });
    } else {
      p.solid(i % 4 === 1 ? mask(20, 10, 190) : mask(190, 30, 20), 0.95, (c) => {
        c.beginPath();
        c.moveTo(x - 0.0036, y); c.lineTo(x + 0.0036, y); c.lineTo(x + 0.0036, y - 0.0092);
        c.lineTo(x, y - 0.0064); c.lineTo(x - 0.0036, y - 0.0092);
        c.fill();
      });
    }
  }
}

function paintTerrace(p, win, rand) {
  const x0 = Math.max(win.x0 - 0.01, -0.42), x1 = Math.min(win.x1 + 0.01, 0.42);
  p.solid(mask(12, 0, 14), 1, (c) => {
    c.beginPath();
    c.moveTo(x0, -0.05);
    for (let x = x0; x <= x1; x += 0.01) c.lineTo(x, RIM(x));
    c.lineTo(x1, -0.05);
    c.fill();
  });
  const ROWS = 15;
  for (let r = ROWS; r >= 0; r--) {
    const t = r / ROWS;
    const y = (x) => 0.031 + (RIM(x) - 0.035) * t;
    const pitch = 0.0042;
    for (let x = x0 + (r % 2) * pitch * 0.5; x < x1; x += pitch) {
      const ax = Math.abs(x);
      if (ax < 0.104) continue;
      const block = Math.floor((ax - 0.104) / 0.043);
      const inBlock = (ax - 0.104) / 0.043 - block;
      if (inBlock < 0.07) continue;
      const kind = (block * 7 + (r > 7 ? 3 : 0) + (x > 0 ? 1 : 0)) % 5;
      const s = rand();
      const jx = x + (rand() - 0.5) * 0.0016;
      const jy = y(x) + (rand() - 0.5) * 0.0012;
      const lit = (1 - 0.58 * t) * (0.62 + 0.38 * rand());
      const card = kind === 1 ? (r + block) % 3 === 0 && s > 0.15 : s > 0.93;
      const phone = kind === 3 ? s > 0.80 : s > 0.985;
      const style = phone ? mask(20, 225, 60) : card ? mask(215 * lit, 20 * lit, 60 * lit) : mask(26 * lit, 0, 225 * lit);
      p.solid(style, 1, (c) => {
        c.beginPath();
        if (phone) c.arc(jx, jy, 0.00085, 0, 7);
        else c.ellipse(jx, jy, card ? 0.0018 : 0.0014, card ? 0.0013 : 0.0019, 0, 0, 7);
        c.fill();
      });
      if (!phone && !card) p.solid(mask(150 * lit, 6, 40 * lit), 1, (c) => { c.beginPath(); c.arc(jx, jy + 0.0020, 0.00078, 0, 7); c.fill(); });
    }
  }
  p.solid(mask(150, 24, 0), 1, (c) => {
    c.lineWidth = 0.0022;
    c.beginPath();
    for (let x = x0; x <= x1; x += 0.01) { if (x === x0) c.moveTo(x, RIM(x)); else c.lineTo(x, RIM(x)); }
    c.stroke();
  });
}

/** The gate the procession comes through: quiet and low-lit, mist at its foot. */
function paintGate(p, ice) {
  p.solid(mask(6, 0, 0), 1, (c) => c.fillRect(-0.092, -0.05, 0.184, 0.136));
  p.solid(mask(34, 0, 6), 1, (c) => {
    c.beginPath();
    c.moveTo(-0.099, 0.082); c.quadraticCurveTo(0, 0.100, 0.099, 0.082);
    c.lineTo(0.099, 0.100); c.quadraticCurveTo(0, 0.120, -0.099, 0.100);
    c.fill();
  });
  const mid = (x) => 0.1005 - 0.0095 * (x / 0.099) ** 2;
  p.solid(mask(150, 0, 20), 1, (c) => {
    c.lineWidth = 0.0016;
    c.beginPath();
    for (let i = 0; i <= 32; i++) { const x = -0.088 + i * 0.0055; c[i ? 'lineTo' : 'moveTo'](x, mid(x) + (i % 2 ? 0.0036 : -0.0036)); }
    c.stroke();
  });
  p.solid(mask(170, 40, 0), 1, (c) => {
    c.lineWidth = 0.0018;
    c.beginPath(); c.moveTo(-0.099, 0.100); c.quadraticCurveTo(0, 0.120, 0.099, 0.100); c.stroke();
  });
  for (const s of [-1, 1]) {
    p.solid(mask(30, 0, 8), 1, (c) => { c.fillRect(s * 0.096 - 0.0065, 0.026, 0.013, 0.082); });
    p.solid(mask(150, 14, 0), 1, (c) => { c.fillRect(s * 0.0902 - 0.0008, 0.026, 0.0016, 0.082); });
    p.solid(mask(150, 0, 50), 1, (c) => {
      for (let y = 0.030; y < 0.100; y += 0.0125) {
        c.beginPath();
        c.moveTo(s * 0.0965 - 0.0036, y); c.lineTo(s * 0.0965, y + 0.0052);
        c.lineTo(s * 0.0965 + 0.0036, y); c.lineTo(s * 0.0965, y - 0.0052);
        c.fill();
      }
    });
    p.solid(mask(190, 60, 0), 1, (c) => { c.fillRect(s * 0.096 - 0.0085, 0.1065, 0.017, 0.0032); });
    p.glow(s * 0.096, 0.1195, 0.034, 0.034, '0,255,0', 0.42);
    // The painter's y points up, so the heart is drawn from its point.
    p.light(mask(0, 245, 0), 1, (c) => (ice ? star(c, s * 0.096, 0.1195, -0.0092) : heart(c, s * 0.096, 0.1190, -0.0080)));
  }
}

function paintFloods(p, x, y, s, cols) {
  p.solid(mask(22, 0, 0), 1, (c) => {
    c.fillRect(x - 0.0011 * s, RIM(x) - 0.004, 0.0022 * s, y - RIM(x));
    c.fillRect(x - 0.0065 * s * cols * 0.5 - 0.002, y - 0.0088 * s, 0.0065 * s * cols + 0.004, 0.0176 * s);
  });
  p.glow(x, y, 0.105 * s, 0.075 * s, '0,255,0', 0.40);
  p.glow(x, y, 0.135 * s, 0.0052 * s, '0,255,0', 0.42);
  p.glow(x, y + 0.012 * s, 0.040 * s, 0.040 * s, '0,255,0', 0.30);
  for (let r = 0; r < 2; r++) {
    for (let i = 0; i < cols; i++) {
      const lx = x + (i - (cols - 1) / 2) * 0.0065 * s;
      const ly = y + (r - 0.5) * 0.0076 * s;
      p.light(mask(0, 255, 0), 1, (c) => { c.beginPath(); c.arc(lx, ly, 0.00255 * s, 0, 7); c.fill(); });
    }
  }
}

function paint(win, ice) {
  const { x0, x1, y0, y1, w, h } = win;
  const p = new MaskPainter(w, h);
  const sx = w / (x1 - x0), sy = h / (y1 - y0);
  p.each((c) => {
    c.fillStyle = '#000';
    c.fillRect(0, 0, w, h);
    c.setTransform(sx, 0, 0, -sy, -x0 * sx, y1 * sy);
  });
  const rand = rng(0x5a17);
  paintSky(p, win, rand, ice);
  paintTrees(p, win, rand);
  // The open vault: a near arch, a far arch, and purlins fanning between them.
  const far = { ...ARCH, bays: 44 }, near = { ...NEAR_ARCH, bays: 44 };
  const at = (a, th) => { const x = a.foot * (Math.sin(th * Math.PI * 0.5) + th) * 0.5; return [x, archY(x, a)]; };
  for (let k = -8; k <= 8; k++) {
    if (Math.abs(k) < 2) continue;
    const [ax, ay] = at(far, k / 11), [bx, by] = at(near, k / 11);
    const g = p.c.createLinearGradient(ax, ay, bx, by);
    g.addColorStop(0, mask(190, 0, 0)); g.addColorStop(0.4, mask(96, 0, 0)); g.addColorStop(1, mask(48, 0, 0));
    p.solid(g, 0.95, (c) => {
      c.beginPath();
      c.moveTo(ax - 0.0011, ay); c.lineTo(ax + 0.0011, ay); c.lineTo(bx + 0.0030, by); c.lineTo(bx - 0.0030, by);
      c.fill();
    });
  }
  paintArch(p, near, 0.0185, 0.42, 1);
  const pts = paintArch(p, far, 0.0125, 0.96, 1);
  if (ice) {
    // One unbroken tube of light under the arch.
    for (const [width, v, a] of [[0.0150, 40, 0.35], [0.0066, 70, 0.5], [0.0021, 165, 1]]) {
      p.light(mask(0, v, 0), a, (c) => {
        c.lineWidth = width;
        c.lineJoin = 'round';
        c.beginPath();
        pts.forEach(([x, y, nx, ny], k) => c[k ? 'lineTo' : 'moveTo'](x - nx * 1.50, y - ny * 1.50));
        c.stroke();
      });
    }
  } else {
    for (let i = 3; i < pts.length - 3; i += 1) {
      const [x, y, nx, ny] = pts[i];
      const lx = x - nx * 1.45, ly = y - ny * 1.45;
      p.light(mask(0, 235, 0), 1, (c) => { c.beginPath(); c.arc(lx, ly, 0.0018, 0, 7); c.fill(); });
      p.glow(lx, ly, 0.015, 0.015, '0,255,0', 0.34);
    }
  }
  for (const s of [-1, 1]) {
    paintString(p, s * 0.176, archY(0.176) - 0.010, s * 0.345, 0.150, 0.034, 26, ice);
    paintString(p, s * 0.255, archY(0.255) - 0.010, s * 0.135, 0.108, 0.022, 22, ice);
    paintString(p, s * 0.345, 0.150, s * 0.70, 0.215, 0.040, 40, ice);
  }
  paintTerrace(p, win, rand);
  paintGate(p, ice);
  for (const s of [-1, 1]) {
    paintFloods(p, s * 0.150, 0.118, 1.0, 5);
    paintFloods(p, s * 0.243, 0.128, 1.12, 5);
    paintFloods(p, s * 0.352, 0.150, 1.25, 6);
    paintFloods(p, s * 0.500, 0.185, 1.35, 6);
  }
  return p.data();
}

export class ArenaBackdrop {
  constructor(theme) {
    this.win = { x0: 0, x1: 0, y0: 0, y1: 0, w: 0, h: 0 };
    this.aspect = 0;
    this.tex = maskTexture(new Uint8Array(4), 1, 1);
    this.data = null;
    this.side = theme.key;

    const geo = new THREE.PlaneGeometry(1, 1, 24, 14);
    geo.translate(0.5, 0.5, 0);
    const look = LOOK.garantido;
    const uniforms = {
      tMap: { value: this.tex },
      uWin: { value: new THREE.Vector4(-0.35, Y_MIN, 0.35, 0.5) },
      uMySide: { value: -1 },
      uTime: { value: 0 }, uBeatPos: { value: 0 }, uBeat: { value: 0 },
      uHype: { value: 0.5 }, uUnison: { value: 0 },
    };
    for (const k of Object.keys(look)) uniforms[`u_${k}`] = { value: look[k].clone() };
    const names = Object.keys(look).filter((k) => k !== 'star').map((k) => `u_${k}`).join(', ');

    this.mat = new THREE.ShaderMaterial({
      uniforms,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        uniform vec4 uWin;
        uniform vec3 ${names};
        uniform highp float uBeatPos;
        uniform float uMySide, uBeat, uHype, uUnison;
        varying highp vec2 vUv;
        varying vec3 vSky, vBase, vSteel, vTeam, vLamp;
        void main(){
          // The sheet runs on past the painting (edges clamp), so no shake or
          // zoom can uncover the void behind it.
          vec2 e = position.xy * vec2(1.4, 1.2) - vec2(0.2, 0.0);
          vec2 q = mix(uWin.xy, uWin.zw, e);
          vUv = vec2(e.x, 1.0 - e.y);
          float right = smoothstep(-0.03, 0.03, q.x);
          float wide = smoothstep(-0.20, 0.20, q.x);
          float home = step(0.0, q.x * uMySide);
          float drive = clamp(uHype * 0.8 + uUnison * 0.6, 0.0, 1.4);
          float up = max(q.y, 0.0);
          float mist = exp(-up * 8.5);
          float gate = exp(-dot(q - vec2(0.0, 0.14), (q - vec2(0.0, 0.14)) * vec2(52.0, 30.0)));

          vec3 sky = mix(mix(u_midL, u_midR, wide), u_zenith, smoothstep(0.05, 0.42, q.y));
          vec3 mistC = mix(u_mistL, u_mistR, wide);
          sky += mistC * mist * (0.62 + drive * 0.42 + uBeat * 0.14) * (1.0 - gate * 0.62);
          sky += u_core * gate * (0.85 + drive * 0.35);
          vSky = sky;
          vec2 g2 = q - vec2(0.0, 0.035);
          vBase = mistC * (0.05 + 0.16 * exp(-up * 14.0)) + u_zenith * 0.35
                + u_gate * exp(-dot(g2 * g2, vec2(150.0, 340.0))) * (0.85 + drive * 0.30);

          float key = 0.52 + drive * 0.34 + uBeat * 0.10;
          vSteel = mix(u_steelL, u_steelR, wide) * key * mix(0.82, 1.08, home);

          float wave = 0.5 + 0.5 * cos(uBeatPos * 1.5708 - abs(q.x) * 26.0);
          vec3 crowd = mix(u_teamL, u_teamR, right)
                     * mix(0.50 + drive * 0.12, 0.60 + drive * 0.42 + wave * wave * (0.22 + 0.45 * drive), home);
          vTeam = mix(crowd, u_cloud, smoothstep(0.11, 0.15, q.y));

          float chase = 0.5 + 0.5 * cos((uBeatPos - abs(q.x) * 9.0) * 3.14159);
          vLamp = u_lamp * (0.74 + drive * 0.20 + (uBeat * 0.5 + chase * 0.5) * (0.12 + 0.26 * drive));
          gl_Position = projectionMatrix * modelViewMatrix
            * vec4(q.x * ${(EYE_Z - WALL_Z).toFixed(1)}, ${EYE_Y.toFixed(1)} + q.y * ${(EYE_Z - WALL_Z).toFixed(1)}, ${WALL_Z.toFixed(1)}, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tMap;
        uniform vec3 u_star;
        uniform highp float uTime;
        varying highp vec2 vUv;
        varying vec3 vSky, vBase, vSteel, vTeam, vLamp;
        void main(){
          vec4 t = texture2D(tMap, vUv);
          highp float ph = vUv.x * 410.0 + vUv.y * 290.0 + uTime * 1.9;
          vec3 star = u_star * (0.78 + 0.34 * sin(ph));
          vec3 col = mix(vSky + star * t.r, vBase + vSteel * t.r, t.a);
          float hot = t.g * t.g;
          col += vTeam * t.b + vLamp * t.g + hot * hot * 0.42;
          highp float d = fract(dot(gl_FragCoord.xy, vec2(0.7548777, 0.5698403)));
          gl_FragColor = vec4(col + (d - 0.5) * 0.006, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(geo, this.mat);
    this.mesh.frustumCulled = false;
    // Last of the opaque queue, so early-Z drops everything the road, the floor
    // and the stands already cover.
    this.mesh.renderOrder = 0.5;
    this.mesh.onBeforeRender = (_r, _s, camera) => this.fit(camera.aspect, camera.fov);
    this.setTheme(theme);
  }

  /** Repaints on rotation or a real resize; a sliding address bar fits the margin. */
  fit(aspect, fov) {
    if (Math.abs(aspect - this.aspect) < this.aspect * 0.12) return;
    this.aspect = aspect;
    const half = fov * Math.PI / 360;
    const win = this.win;
    win.x1 = Math.min(X_MAX, Math.tan(half) * aspect + 0.045);
    win.x0 = -win.x1;
    win.y0 = Y_MIN;
    win.y1 = Math.tan(half - PITCH + 0.05);
    const ratio = (win.x1 - win.x0) / (win.y1 - win.y0);
    win.w = Math.round(Math.sqrt(TEXELS * ratio) / 8) * 8;
    win.h = Math.round(TEXELS / win.w / 8) * 8;
    this.data = { garantido: paint(win, false), caprichoso: paint(win, true) };
    this.tex.dispose();
    this._show();
    this.mat.uniforms.uWin.value.set(win.x0, win.y0, win.x1, win.y1);
  }

  _show() {
    this.tex.image = { data: this.data[this.side], width: this.win.w, height: this.win.h };
    this.tex.needsUpdate = true;
  }

  setTheme(theme) {
    if (theme.key !== this.side) {
      this.side = theme.key;
      if (this.data) this._show();
    }
    const look = LOOK[theme.key] || LOOK.garantido;
    const u = this.mat.uniforms;
    for (const k of Object.keys(look)) u[`u_${k}`].value.copy(look[k]);
    u.uMySide.value = theme.key === 'garantido' ? -1 : 1;
  }

  update(time, hype, beatPulse, beat, unison) {
    const u = this.mat.uniforms;
    u.uTime.value = time;
    u.uBeatPos.value = beat;
    u.uBeat.value = beatPulse;
    u.uHype.value = hype;
    u.uUnison.value = unison;
  }

  dispose() {
    this.tex.dispose();
    this.mesh.geometry.dispose();
    this.mat.dispose();
  }
}
