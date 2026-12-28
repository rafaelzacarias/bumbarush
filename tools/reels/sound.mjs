/** Joins the sound of the cuts, puts an impact on the hard ones and fades out the end. */
import fs from 'node:fs';
import { spawnSync } from 'node:child_process';
import { renderImpact } from '../../src/audio/dsp.js';
import { RATE } from './capture.mjs';

const CROSSFADE = Math.round(0.012 * RATE), FADE_OUT = Math.round(1.5 * RATE), IMPACT = 0.3;

const continues = (a, b) => !!a && !!b && a.heard === b.heard && Math.abs(a.heardAt + a.length - b.heardAt) < 1e-6;

export function mixCuts(cuts, soundFile) {
  const end = cuts.at(-1), mix = new Float32Array(Math.round((end.start + end.length) * RATE) * 2);
  const add = (at, left, right) => {
    if (at * 2 + 1 < mix.length) { mix[at * 2] += left; mix[at * 2 + 1] += right; }
  };
  const read = (clip) => { const file = fs.readFileSync(soundFile(clip)); return new Float32Array(file.buffer.slice(file.byteOffset, file.byteOffset + file.length)); };
  const sounds = Object.fromEntries([...new Set(cuts.map((cut) => cut.heard))].map((clip) => [clip, read(clip)]));
  const impact = renderImpact(RATE);

  cuts.forEach((cut, i) => {
    const sound = sounds[cut.heard], from = Math.round(cut.heardAt * RATE), at = Math.round(cut.start * RATE), length = Math.round(cut.length * RATE);
    const fadeIn = continues(cuts[i - 1], cut) ? 0 : CROSSFADE, fadeOut = continues(cut, cuts[i + 1]) ? 0 : CROSSFADE;
    for (let k = 0; k < length + fadeOut; k++) {
      const level = k < fadeIn ? k / fadeIn : k >= length ? 1 - (k - length) / fadeOut : 1;
      add(at + k, (sound[(from + k) * 2] || 0) * level, (sound[(from + k) * 2 + 1] || 0) * level);
    }
    if (cut.hits) impact.forEach((v, k) => add(at + k, v * IMPACT, v * IMPACT));
  });
  for (let k = 0; k < FADE_OUT * 2; k++) mix[mix.length - 1 - k] *= ((k >> 1) / FADE_OUT) ** 0.8;
  return mix;
}

/** ffmpeg's filter for the loudness phones expect (-14 LUFS), measured first so it only turns the volume. */
export function loudnessFilter(file) {
  const target = 'loudnorm=I=-14:TP=-1.5:LRA=11';
  const { stderr } = spawnSync('ffmpeg', ['-hide_banner', ...rawInput(file), '-af', `${target}:print_format=json`, '-f', 'null', '-'], { encoding: 'utf8' });
  const m = JSON.parse(stderr.match(/\{[\s\S]*\}/)[0]);
  return `${target}:measured_I=${m.input_i}:measured_TP=${m.input_tp}:measured_LRA=${m.input_lra}:measured_thresh=${m.input_thresh}:offset=${m.target_offset}:linear=true`;
}

export const rawInput = (file) => ['-f', 'f32le', '-ar', String(RATE), '-ac', '2', '-i', file];
