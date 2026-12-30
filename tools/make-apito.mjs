/**
 * Cuts the apito out of a recording of a real samba whistle.
 *
 *   node tools/make-apito.mjs            # writes public/audio/apito.wav
 *
 * Source: tools/sources/sambawhistle3.ogg, "sambawhistle3.wav" by reinsamba,
 * https://freesound.org/people/reinsamba/sounds/34602/, CC BY 4.0. The licence asks for the
 * author to be credited wherever it is used: see the settings screen and the README.
 *
 * Every blow is kept whole, from the tongue to the last of the air, and there are several takes
 * of each: a whistle that repeats itself exactly is what gives a sample away. The long ones are
 * blown with the hole covered (2 kHz), the short ones with it open (2.6 kHz).
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { APITO_TAKES } from '../src/audio/takes.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const RATE = 44100;
/** Where each blow starts in the recording and how long it is blown, in seconds. */
const BLOWS = {
  apitoLong: [[5.227, 0.352], [3.246, 0.280], [1.266, 0.268]],
  apitoShort: [[1.030, 0.125], [2.985, 0.132], [0.085, 0.151], [4.967, 0.130]],
};
const LEAD = 0.003, TAIL = 0.09, FADE = 0.04, PEAK = 0.8;

const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', path.join(ROOT, 'tools/sources/sambawhistle3.ogg'), '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 26 });
const recording = new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));

/** The first moment of a blow that can be heard, near where it was marked. */
function onset(near) {
  const from = Math.round((near - 0.03) * RATE), window = recording.subarray(from, from + Math.round(0.08 * RATE));
  const loudest = window.reduce((most, v) => Math.max(most, Math.abs(v)), 0);
  return from + window.findIndex((v) => Math.abs(v) > loudest * 0.08);
}

const ends = Object.values(APITO_TAKES).flatMap(({ at, length }) => at.map((start) => start + length));
const out = new Float32Array(Math.round(Math.max(...ends) * RATE));
for (const [name, { at, length }] of Object.entries(APITO_TAKES)) {
  at.forEach((slot, n) => {
    const [mark, blown] = BLOWS[name][n], start = onset(mark) - Math.round(LEAD * RATE);
    const take = recording.slice(start, start + Math.round(Math.min(length, LEAD + blown + TAIL) * RATE));
    const loudest = take.reduce((most, v) => Math.max(most, Math.abs(v)), 0), fade = Math.round(FADE * RATE);
    take.forEach((v, i) => {
      const edge = Math.min(1, i / (LEAD * RATE), (take.length - 1 - i) / fade);
      out[Math.round(slot * RATE) + i] = v / loudest * PEAK * edge;
    });
  });
}

const wav = Buffer.alloc(44 + out.length * 2);
wav.write('RIFF', 0); wav.writeUInt32LE(36 + out.length * 2, 4); wav.write('WAVEfmt ', 8);
wav.writeUInt32LE(16, 16); wav.writeUInt16LE(1, 20); wav.writeUInt16LE(1, 22);
wav.writeUInt32LE(RATE, 24); wav.writeUInt32LE(RATE * 2, 28); wav.writeUInt16LE(2, 32); wav.writeUInt16LE(16, 34);
wav.write('data', 36); wav.writeUInt32LE(out.length * 2, 40);
out.forEach((v, i) => wav.writeInt16LE(Math.round(v * 32767), 44 + i * 2));
fs.writeFileSync(path.join(ROOT, 'public/audio/apito.wav'), wav);
console.log(`apito.wav ${(wav.length / 1024).toFixed(0)} KB`);