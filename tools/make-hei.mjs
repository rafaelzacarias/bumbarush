/**
 * Build the GALERA chant sample.
 *
 *   node tools/make-hei.mjs            # writes public/audio/hei.wav
 *
 * The source recording (public/audio/hey.mp3) is a fast terrace chant: 35
 * shouts at 0.2 s spacing, 300/min. Cutting one out of it gives a 170 ms bark
 * — "pa-pa-pa" — because that is genuinely all there is between one shout and
 * the next. A drawn-out "heeeey" does not exist anywhere in the file to cut.
 *
 * So it is built instead:
 *
 *   attack   the real onset of one shout, verbatim, because that is the part
 *            the ear times the beat by and it must not be synthetic
 *   sustain  grains drawn from the steady vowel of ALL 35 shouts, overlap-added
 *            with Hann windows at 50% hop. Sampling across every shout rather
 *            than looping one is what stops it flanging into a held tone: the
 *            spectral centroid of this crowd holds 2.1-2.6 kHz throughout, so
 *            grains from different shouts splice without a seam, but their
 *            phase and detail differ, which is what a room full of people is.
 *   release  a fall, not a cut
 *
 * Grains are RMS-matched before they go in, or the loud shouts pump against the
 * quiet ones and the sustain breathes in a way no crowd does.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const SRC = path.join(ROOT, 'public/audio/hey.mp3');
const OUT = path.join(ROOT, 'public/audio/hei.wav');
const FF = '/opt/homebrew/bin/ffmpeg';
const SR = 44100;

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith('--')) { args[a.slice(2)] = next; i++; } else args[a.slice(2)] = true;
}

const LEN = +(args.len ?? 0.46);        // total sample length, seconds
/* Start on the trough BEFORE the shout, not part-way up it. The rise from
   trough to peak takes ~44 ms and it is the soft "h" of the word; cutting into
   it is half of why the first attempt read as a bark. Note this is sampled
   directly rather than seeked to with ffmpeg -ss, which snaps to the nearest
   MP3 frame and can land 26 ms away from where it was asked to. */
const ATTACK_FROM = +(args.attack ?? 1.470);
const ATT = 0.090;                      // how much of that onset is verbatim
const XF = 0.030;                       // crossfade from real attack into grains
const GRAIN = 0.055;                    // grain length
const SUS_END = LEN - 0.130;            // where the release begins
/* How loud the held vowel sits under the attack. The grains come from 45 ms
   into a shout, by which point the source has already fallen ~7 dB, and left
   there the result is still a bark with a tail on it. A shout somebody is
   holding stays within about 4 dB of its own onset, so the bed is lifted to
   meet it. */
const SUS_GAIN = +(args.sus ?? 1.55);

/* ---- decode ---- */
const raw = execFileSync(FF, ['-v', 'quiet', '-i', SRC, '-ac', '2', '-ar', String(SR), '-f', 'f32le', '-'],
  { maxBuffer: 1 << 30 });
const inter = new Float32Array(raw.buffer, raw.byteOffset, raw.length / 4);
const N = inter.length / 2;
const L = new Float32Array(N), R = new Float32Array(N);
for (let i = 0; i < N; i++) { L[i] = inter[i * 2]; R[i] = inter[i * 2 + 1]; }

/* ---- find every shout, so the sustain can borrow from all of them ---- */
const HOP = 128, WIN = 512;
const nf = Math.floor((N - WIN) / HOP);
const env = new Float32Array(nf);
let prev = 0;
for (let i = 0; i < nf; i++) {
  let e = 0;
  for (let j = i * HOP; j < i * HOP + WIN; j++) { const m = (L[j] + R[j]) * 0.5; e += m * m; }
  e = Math.sqrt(e / WIN);
  env[i] = Math.max(0, e - prev);
  prev = e;
}
const fps = SR / HOP, W = Math.round(fps * 0.25);
const onsets = [];
for (let i = 2; i < nf - 2; i++) {
  let m = 0, n = 0;
  for (let j = Math.max(0, i - W); j < Math.min(nf, i + W); j++) { m += env[j]; n++; }
  if (env[i] > (m / n) * 2.2 && env[i] >= env[i - 1] && env[i] >= env[i + 1] && env[i] > env[i - 2] && env[i] > env[i + 2]) {
    if (!onsets.length || i / fps - onsets[onsets.length - 1] > 0.18) onsets.push(i / fps);
  }
}

/* Steady-vowel windows: past the onset's transient, stopping short of the next
   shout so no grain carries a second attack into the sustain. */
const pool = [];
for (const o of onsets) {
  const a = o + 0.045, b = o + 0.150;
  if (b * SR + GRAIN * SR < N) pool.push([a, b - GRAIN]);
}
if (pool.length < 8) throw new Error(`only ${pool.length} usable shouts in the source`);

const rms = (buf, s, n) => {
  let e = 0;
  for (let i = s; i < s + n; i++) e += buf[i] * buf[i];
  return Math.sqrt(e / n);
};

/* ---- build ---- */
const out = { l: new Float32Array(Math.round(LEN * SR)), r: new Float32Array(Math.round(LEN * SR)) };
const total = out.l.length;

// 1. the real attack, faded out across the crossfade into the grain bed
const a0 = Math.round(ATTACK_FROM * SR);
const attN = Math.round(ATT * SR), xfN = Math.round(XF * SR);
for (let i = 0; i < attN; i++) {
  const tail = i > attN - xfN ? 0.5 + 0.5 * Math.cos(Math.PI * (i - (attN - xfN)) / xfN) : 1;
  out.l[i] = L[a0 + i] * tail;
  out.r[i] = R[a0 + i] * tail;
}

// 2. grain bed from ATT-XF to the end
let seed = 20240609;
const rnd = () => (seed = (seed * 1664525 + 1013904223) >>> 0) / 4294967296;
const gN = Math.round(GRAIN * SR), hop = gN >> 1;
const refRms = rms(L, a0 + Math.round(0.045 * SR), gN) || 0.1;
for (let pos = Math.round((ATT - XF) * SR); pos < total; pos += hop) {
  const [ga, gb] = pool[(rnd() * pool.length) | 0];
  const gs = Math.round((ga + rnd() * Math.max(0, gb - ga)) * SR);
  const lvl = rms(L, gs, gN) || 1;
    const k = (refRms / lvl) * SUS_GAIN;          // RMS-match, or loud shouts pump
  for (let i = 0; i < gN; i++) {
    const j = pos + i;
    if (j >= total) break;
    const w = 0.5 - 0.5 * Math.cos(2 * Math.PI * i / gN);   // Hann, 50% hop => flat sum
    const fadeIn = j < attN ? 1 - (0.5 + 0.5 * Math.cos(Math.PI * (j - (attN - xfN)) / xfN)) : 1;
    out.l[j] += L[gs + i] * w * k * fadeIn;
    out.r[j] += R[gs + i] * w * k * fadeIn;
  }
}

// 3. envelope: a crowd holds the vowel, sags a little, then lets it go
const susEndN = Math.round(SUS_END * SR);
for (let i = 0; i < total; i++) {
  const t = i / SR;
  let g;
  if (i < attN - xfN) g = 1;
  else if (i < susEndN) {
    const u = (i - (attN - xfN)) / (susEndN - (attN - xfN));
    g = 1 - 0.22 * u;                            // gentle sag
  } else {
    const u = (i - susEndN) / (total - susEndN);
    g = (1 - 0.22) * Math.pow(1 - u, 1.7);       // release
  }
  // voices waver; a dead-steady sustain is the giveaway that it is a machine
  g *= 1 + 0.05 * Math.sin(2 * Math.PI * 5.3 * t) + 0.03 * Math.sin(2 * Math.PI * 8.9 * t + 1.1);
  out.l[i] *= g;
  out.r[i] *= g;
}

/* The source never goes quiet between shouts — the trough is only 5 dB below
   the peak — so the slice necessarily opens at about half level. A 10 ms
   raised-cosine entry keeps that from reading as an edit without blunting the
   onset; the tail is already taken care of by the release envelope. */
const inN = Math.round(0.010 * SR), outN = Math.round(0.004 * SR);
for (let i = 0; i < inN; i++) {
  const f = 0.5 - 0.5 * Math.cos(Math.PI * i / inN);
  out.l[i] *= f; out.r[i] *= f;
}
for (let i = 0; i < outN; i++) {
  const f = i / outN;
  out.l[total - 1 - i] *= f; out.r[total - 1 - i] *= f;
}

// normalise to the same peak the hand-cut sample had, so the mix stays put
let pk = 0;
for (let i = 0; i < total; i++) pk = Math.max(pk, Math.abs(out.l[i]), Math.abs(out.r[i]));
const norm = 0.72 / pk;
const buf = Buffer.alloc(total * 2 * 4);
for (let i = 0; i < total; i++) {
  buf.writeFloatLE(out.l[i] * norm, (i * 2) * 4);
  buf.writeFloatLE(out.r[i] * norm, (i * 2 + 1) * 4);
}

execFileSync(FF, ['-v', 'quiet', '-y', '-f', 'f32le', '-ar', String(SR), '-ac', '2', '-i', 'pipe:0',
  '-c:a', 'pcm_s16le', OUT], { input: buf });

console.log(`${onsets.length} shouts found, ${pool.length} usable for grains`);
console.log(`wrote ${path.relative(ROOT, OUT)}  ${(LEN * 1000).toFixed(0)}ms  peak ${(0.72).toFixed(2)}`);
