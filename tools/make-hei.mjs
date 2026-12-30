/**
 * Makes the GALERA's chant: women shouting HEY.
 *
 *   node tools/make-hei.mjs            # writes public/audio/hei.wav
 *
 * Source: sources/hey-rapaziada.ogg, "Men Shouting Hey" by Jace, CC0,
 * https://freesound.org/people/Jace/sounds/57204/
 *
 * No free recording of women shouting it together was found, so they are those men with women's
 * voices: a shorter throat (all resonances up) and a higher note, moved separately. Two layers,
 * all opening their mouths at once, and no echo. With many voices spread in time the word is lost
 * and only the noise of a crowd is left.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEI_LEAD, HEI_TAKES } from '../src/audio/takes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RATE = 44100, HOP = 441, PEAK = 0.89;
const { at: slots, length } = HEI_TAKES.hei, size = Math.round(length * RATE);

/**
 * One shout in stereo, cut so that everyone's vowel opens HEI_LEAD after the start, at the same
 * loudness. `throat` moves the resonances and `note` the pitch, each as a factor.
 */
function shout({ throat, note }) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(ROOT, 'tools/sources/hey-rapaziada.ogg'), '-af', [
    `aresample=${RATE}`, `asetrate=${Math.round(RATE * throat)}`, `aresample=${RATE}`,
    `rubberband=tempo=${1 / throat}:pitch=${note / throat}:formant=preserved:transients=crisp`,
  ].join(','), '-ac', '2', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 26 });
  const sound = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
  const level = Array.from({ length: Math.floor(sound.length / 2 / HOP) }, (_, i) => Math.hypot(...sound.subarray(i * HOP * 2, (i + 1) * HOP * 2)));
  const half = level.findIndex((v) => v > Math.max(...level) * 0.5) * HOP, start = half - Math.round(HEI_LEAD * RATE);
  const cut = Float32Array.from({ length: size * 2 }, (_, i) => sound[start * 2 + i] || 0);
  const rms = Math.sqrt(cut.reduce((sum, v) => sum + v * v, 0) / cut.length);
  return cut.map((v) => v / rms);
}

function add(into, sound, level, late = 0) {
  const shift = Math.round(late * RATE) * 2;
  for (let i = shift; i < into.length; i++) into[i] += sound[i - shift] * level;
}

/** The takes: the same shout with small differences, as nobody shouts twice the same. */
const TAKES = [{ note: 1, late: 0.006 }, { note: 1.025, late: 0.011 }, { note: 0.98, late: 0.003 }];

const out = new Float32Array(Math.round((slots.at(-1) + length) * RATE) * 2);
slots.forEach((slot, n) => {
  const { note, late } = TAKES[n], take = new Float32Array(size * 2);
  add(take, shout({ throat: 1.16, note: 1.5 * note }), 0.8);
  add(take, shout({ throat: 1.22, note: 1.78 * note }), 0.55, late);
  const loudest = take.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  take.forEach((v, i) => {
    const t = (i >> 1) / RATE;
    out[Math.round(slot * RATE) * 2 + i] = v / loudest * PEAK * Math.max(0, Math.min(1, t / 0.005, (length - t) / 0.08));
  });
});

const wav = Buffer.alloc(44 + out.length * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(wav.length - 8, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(2, 22);
wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 4, 28); wav.writeUInt16LE(4, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(out.length * 2, 40);
out.forEach((v, i) => wav.writeInt16LE(Math.round(v * 32767), 44 + i * 2));
fs.writeFileSync(path.join(ROOT, 'public/audio/hei.wav'), wav);
console.log(`hei.wav ${(wav.length / 1024).toFixed(0)} KB`);
