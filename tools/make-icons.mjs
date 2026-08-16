/**
 * Icon generator — writes the PWA/App icons as real PNGs with no dependencies.
 *
 *  Node ships zlib, and PNG is a simple container: signature + IHDR + IDAT +
 *  IEND, each chunk length-prefixed and CRC32-suffixed. That is a few dozen
 *  lines, versus pulling a whole image library into the build for three files
 *  that never change.
 *
 *  Run: npm run icons
 */

import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

/* ------------------------------------------------------------------ */
/* PNG encoding                                                        */
/* ------------------------------------------------------------------ */

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c >>> 0;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([len, body, crc]);
}

function encodePNG(width, height, rgba) {
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8;   // bit depth
  ihdr[9] = 6;   // colour type: RGBA
  ihdr[10] = 0;  // deflate
  ihdr[11] = 0;  // adaptive filtering
  ihdr[12] = 0;  // no interlace

  // one filter byte (0 = None) per scanline
  const raw = Buffer.alloc(height * (width * 4 + 1));
  for (let y = 0; y < height; y++) {
    const o = y * (width * 4 + 1);
    raw[o] = 0;
    rgba.copy(raw, o + 1, y * width * 4, (y + 1) * width * 4);
  }

  return Buffer.concat([
    sig,
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ------------------------------------------------------------------ */
/* artwork                                                             */
/* ------------------------------------------------------------------ */

const clamp01 = (v) => (v < 0 ? 0 : v > 1 ? 1 : v);
const smooth = (e0, e1, x) => { const t = clamp01((x - e0) / (e1 - e0)); return t * t * (3 - 2 * t); };
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t);

/**
 * The mark: a bold B/R monogram over the two boi colours. It uses stroked
 * geometry instead of a font so the same shape remains readable at 32 px and
 * the generator stays dependency-free.
 *
 * @param {number} size
 * @param {number} inset 0..1 padding for maskable icons' safe zone
 */
function drawIcon(size, inset = 0) {
  const S = 3; // supersampling factor
  const rgba = Buffer.alloc(size * size * 4);
  const scale = 1 - inset;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < S; sy++) {
        for (let sx = 0; sx < S; sx++) {
          const px = ((x + (sx + 0.5) / S) / size - 0.5) * 2 / scale;
          const py = ((y + (sy + 0.5) / S) / size - 0.5) * 2 / scale;
          const [cr, cg, cb, ca] = shade(px, py, 1 / (size * S) * 2 / scale);
          r += cr; g += cg; b += cb; a += ca;
        }
      }
      const n = S * S;
      const i = (y * size + x) * 4;
      rgba[i] = Math.round(clamp01(r / n) * 255);
      rgba[i + 1] = Math.round(clamp01(g / n) * 255);
      rgba[i + 2] = Math.round(clamp01(b / n) * 255);
      rgba[i + 3] = Math.round(clamp01(a / n) * 255);
    }
  }
  return rgba;
}

const RED = [1.0, 0.14, 0.20];
const RED_HOT = [1.0, 0.26, 0.20];
const BLUE = [0.16, 0.62, 1.0];
const BLUE_HOT = [0.42, 0.86, 1.0];
const INK = [0.035, 0.02, 0.045];

function shade(x, y, aa) {
  const d = Math.hypot(x, y);
  const px = Math.max(aa * 1.6, 0.006);

  // rounded-square backdrop
  const q = Math.max(Math.abs(x), Math.abs(y));
  const sq = Math.hypot(Math.max(Math.abs(x) - 0.72, 0), Math.max(Math.abs(y) - 0.72, 0)) - 0.26;
  const bgMask = smooth(px, -px, sq);
  let col = [...INK];

  // Full-field rivalry split: red/blue remains obvious at favicon scale.
  const sideT = smooth(-0.06, 0.06, x);
  const wash = mix(RED, BLUE, sideT);
  const field = smooth(1.08, 0.15, d);
  col = mix(col, wash.map((v) => v * (0.48 + field * 0.30)), field * 0.94);

  // Dark centre keeps the cream monogram neutral across both saturated sides.
  const plate = smooth(0.70 + px, 0.70 - px, d);
  col = mix(col, [0.025, 0.018, 0.035], plate * 0.54);

  const segment = (ax, ay, bx, by) => {
    const vx = bx - ax, vy = by - ay;
    const wx = x - ax, wy = y - ay;
    const h = clamp01((wx * vx + wy * vy) / (vx * vx + vy * vy));
    return Math.hypot(wx - vx * h, wy - vy * h);
  };
  const stroke = 0.074;
  const glyph = (...segments) => {
    let dist = 9;
    for (const s of segments) dist = Math.min(dist, segment(...s));
    return smooth(stroke + px, stroke - px, dist);
  };

  const B = glyph(
    [-0.43, -0.38, -0.43, 0.38],
    [-0.43, -0.35, -0.17, -0.35],
    [-0.43, 0.00, -0.17, 0.00],
    [-0.43, 0.35, -0.17, 0.35],
    [-0.12, -0.31, -0.08, -0.06],
    [-0.08, 0.06, -0.12, 0.31],
  );
  const R = glyph(
    [0.06, -0.38, 0.06, 0.38],
    [0.06, -0.35, 0.32, -0.35],
    [0.06, 0.00, 0.32, 0.00],
    [0.36, -0.31, 0.36, -0.06],
    [0.18, 0.02, 0.43, 0.38],
  );
  const monogram = Math.max(B, R) * plate;
  col = mix(col, [1.0, 0.95, 0.72], monogram);

  // A short gold rush underline gives the mark a directional base at 16–32 px.
  const rush = smooth(0.032 + px, 0.032 - px, segment(-0.45, 0.49, 0.45, 0.49));
  col = mix(col, [1.0, 0.72, 0.12], rush * plate);

  // Rounded-square keyline, brightened by each side's own colour.
  const edge = Math.max(0, smooth(px, -px, sq + 0.035) - smooth(px, -px, sq - 0.005));
  col = mix(col, mix(RED_HOT, BLUE_HOT, sideT), edge * 0.9);

  return [col[0], col[1], col[2], bgMask];
}

/* ------------------------------------------------------------------ */

mkdirSync(OUT, { recursive: true });
const targets = [
  ['favicon-32.png', 32, 0],
  ['icon-192.png', 192, 0],
  ['icon-512.png', 512, 0],
  ['icon-maskable-512.png', 512, 0.20], // 20% safe-zone padding per spec
  ['apple-touch-icon.png', 180, 0],
];

for (const [name, size, inset] of targets) {
  const png = encodePNG(size, size, drawIcon(size, inset));
  writeFileSync(join(OUT, name), png);
  console.log(`wrote ${name}  ${size}×${size}  ${(png.length / 1024).toFixed(1)} kB`);
}
