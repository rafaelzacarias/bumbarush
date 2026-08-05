#!/usr/bin/env node
/**
 * ============================================================================
 *  MIDI FROM AUDIO — multi-track transcription of a master recording
 * ============================================================================
 *
 *  Usage
 *  -----
 *    node tools/midi-from-audio.mjs \
 *      --source  songs/caprichoso/malu-dudu-source.mp3 \
 *      --drums   songs/caprichoso/malu-dudu-splits/drumplaylist.mp3 \
 *      --harmony songs/caprichoso/malu-dudu-splits/nodrumplaylist.mp3 \
 *      --out     generated_midi/caprichoso/malu-dudu.mid
 *
 *  Optional: --bpm <n> forces the tempo, --bpmMin/--bpmMax bound the search,
 *  --name <s> names the conductor track.
 *
 *  Why three files
 *  ---------------
 *  Both songs ship with a real source separation, and it took measuring to
 *  notice how lopsided it is: the drum stem puts 85% of its energy below 120 Hz
 *  and almost none above 800, while the no-drums stem has 3% below 120. They
 *  are not two mixes — they are the bateria and everything else. Transcribing
 *  each in isolation is worth far more than any classifier run over the full
 *  mix, which is why a source-only run is supported but not recommended.
 *
 *  The catch is that stems are rendered separately from the master, so they sit
 *  on their own clock: for Caprichoso, `stem = source * 1.00255 + 0.0096s`,
 *  which is half a second of drift by the end of the song. That map is measured
 *  here rather than assumed, and every transcribed event is converted back onto
 *  the master's timeline, so all four tracks share one clock.
 *
 *  Tempo comes from the master and nothing else. For Caprichoso that is 98.000
 *  BPM, exactly what the lead sheet says; the stems each read ~97.75 because of
 *  how their MP3s decode, which is the kind of thing that silently poisons a
 *  chart if you take it from whichever file you happened to open.
 *
 *  The search is bounded because a 16th-note grid scores a half-tempo reading
 *  almost as well as the true one. The bounds default to the Caprichoso range;
 *  a faster song must pass --bpmMin/--bpmMax or it will lock onto a subdivision
 *  and every bar line in the chart will be wrong.
 *
 *  Output tracks
 *  -------------
 *    0  tempo map / conductor
 *    1  BATERIA   ch10  GM percussion, classified per onset
 *    2  BAIXO     ch1   prog 33  fingered bass
 *    3  METAIS    ch2   prog 61  brass section  (the melody)
 *    4  CAVACO    ch3   prog 105 banjo          (offbeat comping)
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';

/* ========================================================================== */
/* args                                                                       */
/* ========================================================================== */

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith('--')) { args[a.slice(2)] = next; i++; } else args[a.slice(2)] = true;
}
if (!args.source || !args.out) {
  console.error('usage: midi-from-audio.mjs --source <mix.mp3> [--drums <f>] [--harmony <f>]'
    + ' [--bpm <n>] [--bpmMin <n>] [--bpmMax <n>] [--name <s>] --out <file.mid>');
  process.exit(1);
}

const SR = 22050;
const NFFT = 2048;
const HOP = 256;
const FPS = SR / HOP;
const BIN_HZ = SR / NFFT;
const TPQ = 480;

/* ========================================================================== */
/* dsp helpers                                                                */
/* ========================================================================== */

function decode(file) {
  const tmp = path.join(os.tmpdir(), `mfa-${path.basename(file)}.raw`);
  execFileSync('ffmpeg', ['-v', 'error', '-y', '-i', file, '-map', '0:a:0', '-ac', '1', '-ar', String(SR), '-f', 'f32le', tmp]);
  const b = fs.readFileSync(tmp);
  const x = new Float32Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
  fs.unlinkSync(tmp);
  return x;
}

function fft(re, im) {
  const n = re.length;
  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;
    for (; j & bit; bit >>= 1) j ^= bit;
    j ^= bit;
    if (i < j) { const t = re[i]; re[i] = re[j]; re[j] = t; const u = im[i]; im[i] = im[j]; im[j] = u; }
  }
  for (let len = 2; len <= n; len <<= 1) {
    const ang = -2 * Math.PI / len, wr = Math.cos(ang), wi = Math.sin(ang), h = len >> 1;
    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;
      for (let k = 0; k < h; k++) {
        const ur = re[i + k], ui = im[i + k];
        const vr = re[i + k + h] * cr - im[i + k + h] * ci;
        const vi = re[i + k + h] * ci + im[i + k + h] * cr;
        re[i + k] = ur + vr; im[i + k] = ui + vi;
        re[i + k + h] = ur - vr; im[i + k + h] = ui - vi;
        const n2 = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = n2;
      }
    }
  }
}

const WIN = new Float64Array(NFFT);
for (let i = 0; i < NFFT; i++) WIN[i] = 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / NFFT);

/** magnitude spectrogram — the one expensive pass everything else reads from */
function spectrogram(x) {
  const frames = Math.max(0, Math.floor((x.length - NFFT) / HOP));
  const bins = NFFT >> 1;
  const mag = new Float32Array(frames * bins);
  const re = new Float64Array(NFFT), im = new Float64Array(NFFT);
  for (let f = 0; f < frames; f++) {
    const off = f * HOP;
    for (let i = 0; i < NFFT; i++) { re[i] = x[off + i] * WIN[i]; im[i] = 0; }
    fft(re, im);
    const base = f * bins;
    for (let k = 0; k < bins; k++) mag[base + k] = Math.hypot(re[k], im[k]) / NFFT;
  }
  return { mag, frames, bins };
}

function onsetEnvelope(S, loHz = 0, hiHz = SR / 2) {
  const { mag, frames, bins } = S;
  const kLo = Math.max(1, Math.round(loHz / BIN_HZ));
  const kHi = Math.min(bins - 1, Math.round(hiHz / BIN_HZ));
  const env = new Float32Array(frames);
  for (let f = 1; f < frames; f++) {
    let acc = 0;
    const b = f * bins, p = (f - 1) * bins;
    for (let k = kLo; k <= kHi; k++) {
      const d = Math.log1p(200 * mag[b + k]) - Math.log1p(200 * mag[p + k]);
      if (d > 0) acc += d;
    }
    env[f] = acc;
  }
  let m = 0; for (const v of env) m += v; m /= Math.max(1, frames);
  for (let f = 0; f < frames; f++) env[f] = Math.max(0, env[f] - m);
  return env;
}

function bandEnergy(S, f, loHz, hiHz) {
  const kLo = Math.max(1, Math.round(loHz / BIN_HZ));
  const kHi = Math.min(S.bins - 1, Math.round(hiHz / BIN_HZ));
  const base = f * S.bins;
  let acc = 0;
  for (let k = kLo; k <= kHi; k++) acc += S.mag[base + k] * S.mag[base + k];
  return Math.sqrt(acc);
}

/* ========================================================================== */
/* tempo grid from the master                                                 */
/* ========================================================================== */

function fitTempo(env, frames, lo = 80, hi = 130) {
  const score = (bpm, ph) => {
    const step = 60 / bpm / 4;
    let s = 0, n = 0;
    for (let k = 0; ; k++) {
      const f = Math.round((ph + k * step) * FPS);
      if (f >= frames - 1) break;
      if (f < 1) continue;
      s += Math.max(env[f - 1], env[f], env[f + 1]); n++;
    }
    return n ? s / n : 0;
  };
  let best = { s: -1 };
  // Keep every coarse peak, not just the winner. A 16th-note grid scores a
  // half or two-thirds reading nearly as well as the true tempo, and the only
  // cheap way to catch that is to look at what came second.
  const coarse = [];
  const sweep = (l, h, bs, ps, collect) => {
    for (let bpm = l; bpm <= h; bpm += bs) {
      const step = 60 / bpm / 4;
      let atBpm = { s: -1 };
      for (let ph = 0; ph < step; ph += ps) {
        const s = score(bpm, ph);
        if (s > atBpm.s) atBpm = { s, bpm, ph };
        if (s > best.s) best = { s, bpm, ph };
      }
      if (collect) coarse.push(atBpm);
    }
  };
  sweep(lo, hi, 0.02, 0.005, true);
  const seed = best.bpm; best.s = -1;
  sweep(seed - 0.3, seed + 0.3, 0.002, 0.002, false);

  // report the distinct local maxima so an octave error is visible, not silent
  coarse.sort((a, b) => b.s - a.s);
  const alts = [];
  for (const c of coarse) {
    if (alts.length >= 4) break;
    if (alts.some((a) => Math.abs(a.bpm - c.bpm) < 3)) continue;
    alts.push(c);
  }
  best.alts = alts;
  return best;
}

/* ========================================================================== */
/* stem -> master time map                                                    */
/* ========================================================================== */

function fitTimeMap(envSrc, envStem, label) {
  // Stems cut from the master by a separator (demucs) are sample-aligned with
  // it by construction, so there is nothing to measure and measuring anyway is
  // actively harmful — see the periodicity note below.
  if (args.aligned) {
    console.log(`  ${label}: --aligned, identical clocks assumed`);
    return { k: 0, rate: 1 };
  }
  const localOffset = (atSec, winSec = 12, searchSec = 1.5) => {
    const c = Math.round(atSec * FPS), w = Math.round(winSec * FPS);
    const maxLag = Math.round(searchSec * FPS);
    let best = { lag: 0, s: -Infinity };
    for (let lag = -maxLag; lag <= maxLag; lag++) {
      let dot = 0, na = 0, nb = 0;
      for (let i = 0; i < w; i++) {
        const ia = c + i, ib = c + i + lag;
        if (ia < 0 || ia >= envSrc.length || ib < 0 || ib >= envStem.length) continue;
        dot += envSrc[ia] * envStem[ib]; na += envSrc[ia] ** 2; nb += envStem[ib] ** 2;
      }
      const s = dot / Math.sqrt(Math.max(1e-9, na * nb));
      if (s > best.s) best = { lag, s };
    }
    return { off: best.lag / FPS, corr: best.s };
  };

  const pts = [];
  for (const t of [20, 45, 70, 95, 120, 145, 170, 195, 215]) {
    const r = localOffset(t);
    if (r.corr > 0.3) pts.push({ t, off: r.off });
  }
  if (pts.length < 3) {
    console.log(`  ${label}: too few reliable anchors, assuming identical clocks`);
    return { k: 0, rate: 1 };
  }
  // Robust line fit: drop the worst outlier once, then refit. A single bad
  // anchor (a section that repeats, say) otherwise tilts the whole map.
  const fit = (list) => {
    const n = list.length;
    const st = list.reduce((s, p) => s + p.t, 0), so = list.reduce((s, p) => s + p.off, 0);
    const stt = list.reduce((s, p) => s + p.t * p.t, 0), sto = list.reduce((s, p) => s + p.t * p.off, 0);
    const m = (n * sto - st * so) / (n * stt - st * st);
    return { m, k: (so - m * st) / n };
  };
  let f = fit(pts);
  const resid = pts.map((p) => Math.abs(f.k + f.m * p.t - p.off));
  const worst = resid.indexOf(Math.max(...resid));
  if (resid[worst] > 0.03 && pts.length > 4) { pts.splice(worst, 1); f = fit(pts); }
  const rms = Math.sqrt(pts.reduce((s, p) => s + (f.k + f.m * p.t - p.off) ** 2, 0) / pts.length);
  console.log(`  ${label}: stem = src*${(1 + f.m).toFixed(6)} + ${f.k.toFixed(4)}s  (${pts.length} anchors, rms ${(rms * 1000).toFixed(1)}ms)`);

  /* A drum pattern correlates with itself at every beat, so each anchor can
     lock onto a neighbouring bar instead of the true lag and the line through
     them comes out as nonsense. The anchors disagreeing with each other is the
     tell, and the resulting map is far worse than no map at all: it would slide
     every stroke by its own arbitrary amount. Fall back to the identity the
     stems most likely already have, and say so. */
  if (rms > 0.03) {
    console.log(`  ${label}: ** anchors disagree (rms ${(rms * 1000).toFixed(0)}ms) — fit rejected, assuming identical clocks`);
    return { k: 0, rate: 1 };
  }
  return { k: f.k, rate: f.m + 1 };
}

/** stem seconds -> master seconds */
const toMaster = (map, t) => (t - map.k) / map.rate;

/* ========================================================================== */
/* percussion transcription                                                   */
/* ========================================================================== */

/* General MIDI percussion that maps onto a bateria */
const GM = {
  surdoLow: 35,     // Acoustic Bass Drum  — surdo de marcação
  surdoMid: 41,     // Low Floor Tom       — surdo resposta
  caixa: 38,        // Acoustic Snare      — caixa
  caixaGhost: 40,   // Electric Snare      — ghost / rim work
  repique: 48,      // Hi-Mid Tom          — repique
  chocalho: 70,     // Maracas             — chocalho / ganzá
  agogo: 67,        // High Agogo
  tamborim: 65,     // High Timbale        — tamborim
};

function transcribeDrums(x, map) {
  const S = spectrogram(x);
  const envAll = onsetEnvelope(S);
  const envLow = onsetEnvelope(S, 30, 180);
  const envHigh = onsetEnvelope(S, 2500, 9000);

  const peaks = [];
  const pick = (env, minGapFrames, tag) => {
    let mean = 0; for (const v of env) mean += v; mean /= env.length;
    let last = -999;
    for (let f = 2; f < env.length - 2; f++) {
      if (env[f] <= env[f - 1] || env[f] < env[f + 1]) continue;
      if (env[f] < mean * 1.4) continue;
      if (f - last < minGapFrames) continue;
      last = f;
      peaks.push({ f, tag, strength: env[f] });
    }
  };
  pick(envLow, 5, 'low');
  pick(envHigh, 3, 'high');
  pick(envAll, 4, 'all');

  // merge peaks that are the same stroke seen by different detectors
  peaks.sort((a, b) => a.f - b.f);
  const merged = [];
  for (const p of peaks) {
    const prev = merged[merged.length - 1];
    if (prev && p.f - prev.f <= 2) {
      if (p.strength > prev.strength) { prev.f = p.f; prev.strength = p.strength; }
      continue;
    }
    merged.push({ ...p });
  }

  const notes = [];
  let maxStrength = 0;
  for (const p of merged) maxStrength = Math.max(maxStrength, p.strength);

  /* Measure every stroke first, classify second.
     An isolated bateria stem puts 85% of its energy under 120 Hz, so absolute
     band thresholds send almost everything to the same bucket. What separates a
     caixa from a surdo is not "has treble" but "has more treble than the strokes
     around it", so each band is scored against this stem's own median. */
  const feats = merged.map((p) => {
    const f = p.f;
    const e0 = bandEnergy(S, f, 200, 9000);
    const e1 = bandEnergy(S, Math.min(S.frames - 1, f + 8), 200, 9000);
    return {
      p,
      sub: bandEnergy(S, f, 30, 120),
      low: bandEnergy(S, f, 120, 400),
      mid: bandEnergy(S, f, 400, 1600),
      hi: bandEnergy(S, f, 2500, 9000),
      decay: e1 / (e0 + 1e-9),
    };
  });

  const median = (arr) => {
    const s = [...arr].sort((a, b) => a - b);
    return s[s.length >> 1] || 1e-9;
  };
  const med = {
    sub: median(feats.map((x) => x.sub)),
    low: median(feats.map((x) => x.low)),
    mid: median(feats.map((x) => x.mid)),
    hi: median(feats.map((x) => x.hi)),
  };

  for (const x of feats) {
    const r = {
      sub: x.sub / med.sub,
      low: x.low / med.low,
      mid: x.mid / med.mid,
      hi: x.hi / med.hi,
    };
    const winner = Object.keys(r).reduce((a, b) => (r[a] >= r[b] ? a : b));

    let note;
    if (winner === 'sub') note = r.sub > 2.2 ? GM.surdoLow : GM.surdoMid;
    else if (winner === 'hi') note = x.decay > 0.45 ? GM.chocalho : GM.caixa;
    else if (winner === 'mid') note = x.decay > 0.5 ? GM.agogo : GM.repique;
    else note = r.hi > 1.2 ? GM.caixaGhost : GM.repique;

    const vel = Math.max(28, Math.min(127, Math.round(40 + 87 * (x.p.strength / (maxStrength || 1)))));
    notes.push({ t: toMaster(map, x.p.f / FPS), note, vel, dur: 0.08 });
  }
  notes.sort((a, b) => a.t - b.t);

  // Two strokes of the same drum inside 60 ms is the detector stuttering, not
  // a player. Keep the louder one.
  const out = [];
  for (const n of notes) {
    const clash = out.find((o) => o.note === n.note && n.t - o.t < 0.06);
    if (clash) { if (n.vel > clash.vel) clash.vel = n.vel; continue; }
    out.push(n);
  }
  return out;
}

/* ========================================================================== */
/* pitch transcription                                                        */
/* ========================================================================== */

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

/**
 * Predominant F0 per frame by harmonic summation.
 *
 * Cheap, and well suited to this material: sum the spectrum at f0 and its first
 * few harmonics for every semitone candidate and take the best. Full polyphonic
 * transcription would be guesswork; one confident line per register is
 * something we can actually stand behind.
 */
function trackPitch(S, midiLo, midiHi, harmonics, minRel) {
  const out = new Array(S.frames).fill(null);
  const cand = [];
  for (let m = midiLo; m <= midiHi; m++) cand.push({ m, k: mtof(m) / BIN_HZ });

  let peakFrame = 0;
  for (let f = 0; f < S.frames; f++) {
    const base = f * S.bins;
    let tot = 0;
    for (let k = 2; k < S.bins; k++) tot += S.mag[base + k];
    if (tot > peakFrame) peakFrame = tot;
  }

  for (let f = 0; f < S.frames; f++) {
    const base = f * S.bins;
    let tot = 0;
    for (let k = 2; k < S.bins; k++) tot += S.mag[base + k];
    if (tot < peakFrame * minRel) continue;

    let best = { score: 0, m: 0 };
    for (const c of cand) {
      let score = 0;
      for (let h = 1; h <= harmonics; h++) {
        const k = Math.round(c.k * h);
        if (k >= S.bins - 1) break;
        // take the local max so a slightly detuned partial still counts
        const v = Math.max(S.mag[base + k - 1], S.mag[base + k], S.mag[base + k + 1]);
        score += v / h;
      }
      if (score > best.score) best = { score, m: c.m };
    }
    if (best.score > 0) out[f] = { midi: best.m, score: best.score };
  }
  return out;
}

/** median-filter the pitch track, then cut it into notes */
function segmentNotes(track, map, opts) {
  const { minFrames = 4, smooth = 3 } = opts;
  const n = track.length;
  const pitch = new Array(n).fill(0);
  for (let f = 0; f < n; f++) pitch[f] = track[f] ? track[f].midi : 0;

  const med = new Array(n).fill(0);
  for (let f = 0; f < n; f++) {
    const w = [];
    for (let i = Math.max(0, f - smooth); i <= Math.min(n - 1, f + smooth); i++) if (pitch[i]) w.push(pitch[i]);
    if (!w.length) { med[f] = 0; continue; }
    w.sort((a, b) => a - b);
    med[f] = w[w.length >> 1];
  }

  const notes = [];
  let cur = null;
  for (let f = 0; f < n; f++) {
    const p = med[f];
    if (cur && (p !== cur.midi || !p)) {
      if (f - cur.f0 >= minFrames) {
        notes.push({
          t: toMaster(map, cur.f0 / FPS),
          end: toMaster(map, f / FPS),
          midi: cur.midi,
          vel: Math.max(40, Math.min(120, Math.round(50 + 70 * cur.peak))),
        });
      }
      cur = null;
    }
    if (p && !cur) cur = { midi: p, f0: f, peak: 0 };
    if (cur && track[f]) cur.peak = Math.max(cur.peak, track[f].score);
  }
  // normalise the velocity scale across the whole part
  const top = Math.max(...notes.map((x) => x.vel), 1);
  for (const x of notes) x.vel = Math.max(38, Math.min(120, Math.round((x.vel / top) * 110)));
  return notes;
}

/* ========================================================================== */
/* SMF writer                                                                 */
/* ========================================================================== */

function vlq(n) {
  const out = [n & 0x7f];
  n >>= 7;
  while (n > 0) { out.unshift((n & 0x7f) | 0x80); n >>= 7; }
  return out;
}

function buildTrack(events, name) {
  const bytes = [];
  if (name) {
    const t = Buffer.from(name, 'utf8');
    bytes.push(0x00, 0xff, 0x03, ...vlq(t.length), ...t);
  }
  events.sort((a, b) => a.tick - b.tick || (a.data[0] & 0xf0) - (b.data[0] & 0xf0));
  let last = 0;
  for (const e of events) {
    bytes.push(...vlq(Math.max(0, e.tick - last)), ...e.data);
    last = e.tick;
  }
  bytes.push(0x00, 0xff, 0x2f, 0x00);
  const body = Buffer.from(bytes);
  const head = Buffer.alloc(8);
  head.write('MTrk', 0, 'latin1');
  head.writeUInt32BE(body.length, 4);
  return Buffer.concat([head, body]);
}

function writeMidi(file, tracks, tpq) {
  const head = Buffer.alloc(14);
  head.write('MThd', 0, 'latin1');
  head.writeUInt32BE(6, 4);
  head.writeUInt16BE(1, 8);
  head.writeUInt16BE(tracks.length, 10);
  head.writeUInt16BE(tpq, 12);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, Buffer.concat([head, ...tracks]));
}

/* ========================================================================== */
/* build                                                                      */
/* ========================================================================== */

console.log(`source: ${path.basename(args.source)}`);
const srcPcm = decode(args.source);
const srcSpec = spectrogram(srcPcm);
const srcEnv = onsetEnvelope(srcSpec);
const grid = args.bpm
  ? { bpm: +args.bpm, ph: fitTempo(srcEnv, srcSpec.frames, +args.bpm - 0.01, +args.bpm + 0.01).ph, alts: [] }
  : fitTempo(srcEnv, srcSpec.frames, +args.bpmMin || 80, +args.bpmMax || 130);
const beatSec = 60 / grid.bpm;
console.log(`tempo: ${grid.bpm.toFixed(3)} bpm · 16th phase ${grid.ph.toFixed(4)}s · ${(srcPcm.length / SR).toFixed(1)}s`);
if (grid.alts?.length > 1) {
  console.log(`  runners-up: ${grid.alts.slice(1).map((a) => `${a.bpm.toFixed(1)} (${(a.s / grid.alts[0].s * 100).toFixed(1)}%)`).join('  ')}`);
  // A subdivision of the winner scoring within a few percent of it is the
  // signature of an octave error, and it is worth a shout because the chart it
  // produces looks plausible right up until you try to play it.
  for (const a of grid.alts.slice(1)) {
    for (const r of [0.5, 2, 1.5, 2 / 3, 4 / 3, 0.75]) {
      if (Math.abs(a.bpm - grid.bpm * r) < 1.5 && a.s > grid.alts[0].s * 0.97) {
        console.log(`  ** ${a.bpm.toFixed(1)} is ${r}x the winner and nearly ties it — check --bpm`);
      }
    }
  }
}

const secToTick = (t) => Math.max(0, Math.round((t / beatSec) * TPQ));

console.log('time maps:');
let drumNotes = [];
let bassNotes = [];
let leadNotes = [];
let compNotes = [];

if (args.drums) {
  const pcm = decode(args.drums);
  const env = onsetEnvelope(spectrogram(pcm));
  const map = fitTimeMap(srcEnv, env, 'drums  ');
  drumNotes = transcribeDrums(pcm, map);
  console.log(`  -> ${drumNotes.length} percussion strokes`);
}

if (args.harmony) {
  const pcm = decode(args.harmony);
  const S = spectrogram(pcm);
  const map = fitTimeMap(srcEnv, onsetEnvelope(S), 'harmony');

  const bassTrack = trackPitch(S, 28, 55, 5, 0.05);
  bassNotes = segmentNotes(bassTrack, map, { minFrames: 5, smooth: 4 });
  console.log(`  -> ${bassNotes.length} bass notes`);

  const leadTrack = trackPitch(S, 55, 84, 4, 0.08);
  leadNotes = segmentNotes(leadTrack, map, { minFrames: 4, smooth: 3 });
  console.log(`  -> ${leadNotes.length} melody notes`);

  /* ---- comping: one chord per half bar, voiced off the melody + bass ----
     A chord track guessed note-by-note would be fiction. Chroma over a whole
     half-bar is something the audio actually supports. */
  const bins = S.bins;
  const halfBar = beatSec * 2;
  const songLen = pcm.length / SR;
  for (let t = 0; t + halfBar < songLen; t += halfBar) {
    const f0 = Math.round(t * FPS), f1 = Math.round((t + halfBar) * FPS);
    const chroma = new Array(12).fill(0);
    for (let f = f0; f < Math.min(f1, S.frames); f += 2) {
      const base = f * bins;
      for (let k = 4; k < bins / 4; k++) {
        const hz = k * BIN_HZ;
        if (hz < 80 || hz > 2000) continue;
        const m = Math.round(69 + 12 * Math.log2(hz / 440));
        chroma[((m % 12) + 12) % 12] += S.mag[base + k];
      }
    }
    const tot = chroma.reduce((a, b) => a + b, 0);
    if (tot <= 0) continue;
    let best = { score: -1 };
    for (let root = 0; root < 12; root++) {
      for (const [name, ivals] of [['m', [0, 3, 7]], ['', [0, 4, 7]], ['7', [0, 4, 7, 10]], ['m7', [0, 3, 7, 10]]]) {
        let s = 0;
        for (const iv of ivals) s += chroma[(root + iv) % 12];
        s /= ivals.length;
        if (s > best.score) best = { score: s, root, ivals, name };
      }
    }
    // two offbeat stabs per half bar — the cavaquinho's job in a toada
    for (const off of [beatSec * 0.5, beatSec * 1.5]) {
      for (const iv of best.ivals.slice(0, 3)) {
        const midi = 60 + ((best.root + iv) % 12);
        compNotes.push({
          t: toMaster(map, t + off),
          end: toMaster(map, t + off + beatSec * 0.28),
          midi,
          vel: 62,
        });
      }
    }
  }
  console.log(`  -> ${compNotes.length} comp notes`);
}

/* ---- assemble ---- */
const conductor = [];
const us = Math.round(60000000 / grid.bpm);
conductor.push({ tick: 0, data: [0xff, 0x51, 0x03, (us >> 16) & 0xff, (us >> 8) & 0xff, us & 0xff] });
conductor.push({ tick: 0, data: [0xff, 0x58, 0x04, 2, 2, 24, 8] });   // 2/4, as notated

const trackFor = (notes, ch, program, isDrum = false) => {
  const ev = [];
  if (program != null) ev.push({ tick: 0, data: [0xc0 | ch, program] });
  for (const n of notes) {
    const t0 = secToTick(n.t);
    const t1 = Math.max(t0 + 8, secToTick(n.end != null ? n.end : n.t + (n.dur || 0.1)));
    ev.push({ tick: t0, data: [0x90 | ch, n.midi != null ? n.midi : n.note, n.vel] });
    ev.push({ tick: t1, data: [0x80 | ch, n.midi != null ? n.midi : n.note, 0] });
  }
  return ev;
};

const tracks = [
  buildTrack(conductor, `${args.name || path.basename(args.out, '.mid').toUpperCase()} — conductor`),
  buildTrack(trackFor(drumNotes, 9, null, true), 'BATERIA'),
  buildTrack(trackFor(bassNotes, 0, 33), 'BAIXO'),
  buildTrack(trackFor(leadNotes, 1, 61), 'METAIS'),
  buildTrack(trackFor(compNotes, 2, 105), 'CAVACO'),
];

writeMidi(args.out, tracks, TPQ);
console.log(`\nwrote ${args.out}  (${(fs.statSync(args.out).size / 1024).toFixed(0)} kB, ${tracks.length} tracks)`);

const kit = {};
for (const n of drumNotes) kit[n.note] = (kit[n.note] || 0) + 1;
const NAMES = Object.fromEntries(Object.entries(GM).map(([k, v]) => [v, k]));
console.log('  bateria:', Object.entries(kit).sort((a, b) => b[1] - a[1]).map(([n, c]) => `${NAMES[n] || n}:${c}`).join(' '));
