import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

export const MODELS_DIR = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../public/models');
const TYPES = { i16: Int16Array, u16: Uint16Array, u32: Uint32Array, i8: Int8Array, u8: Uint8Array, f32: Float32Array };

/**
 * Writes public/models/<name>.bin for unpackModel() in src/render/toon.js.
 * attributes: { name: { type: 'i16', size: 3, normalized: false, data: number[] } }
 * index: number[]; extra: JSON kept in geometry.userData (scale, offsets, groups...).
 */
export function writeModel(name, attributes, index, extra = {}) {
  const parts = [];
  let at = 0;
  const add = (type, data) => {
    const buf = Buffer.from(TYPES[type].from(data).buffer);
    const start = at, pad = Buffer.alloc((4 - (buf.length % 4)) % 4);
    parts.push(buf, pad);
    at += buf.length + pad.length;
    return start;
  };
  const head = { ...extra, attributes: {}, index: null };
  let verts = 0;
  for (const [key, a] of Object.entries(attributes)) {
    verts = a.data.length / a.size;
    head.attributes[key] = { type: a.type, size: a.size, normalized: !!a.normalized, at: add(a.type, a.data), count: verts };
  }
  const type = verts > 65535 ? 'u32' : 'u16';
  head.index = { type, at: add(type, index), count: index.length };
  let json = JSON.stringify(head);
  while (Buffer.byteLength(json) % 4) json += ' ';
  const size = Buffer.alloc(4);
  size.writeUInt32LE(Buffer.byteLength(json));
  const out = zlib.gzipSync(Buffer.concat([size, Buffer.from(json), ...parts]), { level: 9 });
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  fs.writeFileSync(path.join(MODELS_DIR, `${name}.bin`), out);
  console.log(`${name}.bin: ${verts} vertices, ${index.length / 3} triangles, ${(out.length / 1024).toFixed(0)} KB`);
}

export function writeImage(name, dataUrl) {
  const buf = Buffer.from(dataUrl.slice(dataUrl.indexOf(',') + 1), 'base64');
  fs.mkdirSync(MODELS_DIR, { recursive: true });
  fs.writeFileSync(path.join(MODELS_DIR, name), buf);
  console.log(`${name}: ${(buf.length / 1024).toFixed(0)} KB`);
}
