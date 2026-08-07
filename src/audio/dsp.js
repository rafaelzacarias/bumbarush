/**
 * ============================================================================
 *  DSP — offline procedural instrument rendering
 * ============================================================================
 *  Every drum, whistle and shout in this game is synthesised at load time into
 *  AudioBuffers. No network fetches, no decode stalls, deterministic output and
 *  zero asset weight — which also means the chart and the audio can never drift
 *  apart because of a bad decode.
 *
 *  All buffers are rendered with plain Float32Array math (faster and more
 *  predictable than spinning up OfflineAudioContexts for 30 tiny sounds).
 */

import { rng } from '../core/MathUtils.js';

const TAU = Math.PI * 2;

/* -------------------------------------------------------------------------- */
/* primitives                                                                  */
/* -------------------------------------------------------------------------- */

/** Chamberlin state-variable filter — gives LP / BP / HP from one pass. */
function svf(buf, fs, fc, q, mode = 'lp', drive = 1) {
  const f = 2 * Math.sin((Math.PI * Math.min(fc, fs * 0.45)) / fs);
  const damp = Math.min(2 * (1 - Math.pow(q, 0.25)), Math.min(2, 2 / f - f * 0.5));
  let low = 0, band = 0;
  for (let i = 0; i < buf.length; i++) {
    const input = buf[i] * drive;
    // two passes per sample = 2x oversampling, keeps it stable at high fc
    let notch, high;
    for (let p = 0; p < 2; p++) {
      notch = input - damp * band;
      low = low + f * band;
      high = notch - low;
      band = f * high + band;
    }
    buf[i] = mode === 'lp' ? low : mode === 'hp' ? high : band;
  }
  return buf;
}

/** One-pole DC blocker — keeps sub-heavy hits from pumping the master bus. */
function dcBlock(buf) {
  let x1 = 0, y1 = 0;
  for (let i = 0; i < buf.length; i++) {
    const x = buf[i];
    y1 = x - x1 + 0.995 * y1;
    x1 = x;
    buf[i] = y1;
  }
  return buf;
}

/** Soft saturation — adds the "cardboard + skin" grit real drums have. */
function saturate(buf, amount = 1.6) {
  const k = amount;
  for (let i = 0; i < buf.length; i++) buf[i] = Math.tanh(buf[i] * k) / Math.tanh(k);
  return buf;
}

function normalize(buf, peak = 0.92) {
  let max = 0;
  for (let i = 0; i < buf.length; i++) { const a = Math.abs(buf[i]); if (a > max) max = a; }
  if (max < 1e-6) return buf;
  const g = peak / max;
  for (let i = 0; i < buf.length; i++) buf[i] *= g;
  return buf;
}

/** Short fade at the tail so a truncated buffer never clicks. */
function fadeOut(buf, samples = 220) {
  const n = Math.min(samples, buf.length);
  const start = buf.length - n;
  for (let i = 0; i < n; i++) buf[start + i] *= 1 - i / n;
  return buf;
}

const expEnv = (t, decay) => Math.exp(-t * decay);

/* -------------------------------------------------------------------------- */
/* instruments                                                                 */
/* -------------------------------------------------------------------------- */

/**
 * SURDO — the heart of the batucada. A big membrane pitched around 55–95 Hz
 * with a fast downward pitch sweep (the "baque"), a mallet click transient and
 * a long body resonance. This is the sound the phone motor has to answer to.
 */
export function renderSurdo(fs, { f0 = 78, f1 = 46, dur = 1.05, click = 1, tone = 1 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x5170 + (f0 | 0));
  let clickState = 0;

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    // pitch sweep: fast drop in the first 60 ms, then settles
    const sweep = f1 + (f0 - f1) * Math.exp(-t * 26);
    const phase = TAU * (f1 * t + ((f0 - f1) / 26) * (1 - Math.exp(-t * 26)));
    const bodyEnv = expEnv(t, 3.4) * (1 - Math.exp(-t * 620));
    let s = Math.sin(phase) * bodyEnv * tone;
    // second mode of the head (slightly detuned octave-ish partial)
    s += Math.sin(phase * 2.42 + 0.7) * expEnv(t, 12) * 0.20 * tone;
    // sub reinforcement — what you feel in your chest at the Bumbódromo
    s += Math.sin(TAU * (sweep * 0.5) * t) * expEnv(t, 4.6) * 0.42 * tone;
    // mallet click
    clickState = clickState * 0.62 + (rand() * 2 - 1) * 0.38;
    s += clickState * expEnv(t, 240) * 0.55 * click;
    out[i] = s;
  }
  saturate(out, 1.35);
  dcBlock(out);
  fadeOut(out, 600);
  return normalize(out, 0.95);
}

/**
 * CAIXA — Amazonian snare. Bright, tight, buzzing wire bed. Marujada's weapon.
 */
export function renderCaixa(fs, { dur = 0.22, bright = 4200, body = 235, buzz = 1 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rand = rng(0xca17a);

  for (let i = 0; i < n; i++) noise[i] = rand() * 2 - 1;
  const wire = noise.slice();
  svf(wire, fs, bright, 0.55, 'hp');
  svf(noise, fs, bright * 0.42, 0.5, 'bp');

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const crack = expEnv(t, 46);
    const tail = expEnv(t, 20) * buzz;
    let s = noise[i] * crack * 0.85 + wire[i] * tail * 0.55;
    // tonal shell
    s += Math.sin(TAU * body * t) * expEnv(t, 42) * 0.34;
    s += Math.sin(TAU * body * 1.58 * t) * expEnv(t, 60) * 0.18;
    out[i] = s;
  }
  saturate(out, 1.5);
  dcBlock(out);
  fadeOut(out, 260);
  return normalize(out, 0.85);
}

/** REPIQUE — high, cutting, the caller of the bateria. */
export function renderRepique(fs, { dur = 0.3, f = 420 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x8ec1);
  let hp = 0, prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const white = rand() * 2 - 1;
    hp = 0.82 * (hp + white - prev);
    prev = white;
    let s = Math.sin(TAU * f * t + Math.sin(TAU * f * 2.7 * t) * 1.6) * expEnv(t, 26);
    s += Math.sin(TAU * f * 1.51 * t) * expEnv(t, 38) * 0.4;
    s += hp * expEnv(t, 120) * 0.5;
    out[i] = s;
  }
  saturate(out, 1.3);
  dcBlock(out);
  fadeOut(out, 240);
  return normalize(out, 0.8);
}

/** AGOGÔ / bell — two-tone FM bell used to mark turnarounds. */
export function renderAgogo(fs, { dur = 0.55, f = 880 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const mod = Math.sin(TAU * f * 1.41 * t) * expEnv(t, 16) * 3.2;
    let s = Math.sin(TAU * f * t + mod) * expEnv(t, 7.5);
    s += Math.sin(TAU * f * 2.76 * t) * expEnv(t, 20) * 0.25;
    out[i] = s;
  }
  dcBlock(out);
  fadeOut(out, 500);
  return normalize(out, 0.62);
}

/** CHOCALHO / rocar — the wall of shakers that carries the 16ths. */
export function renderChocalho(fs, { dur = 0.14 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x53a4);
  for (let i = 0; i < n; i++) out[i] = rand() * 2 - 1;
  svf(out, fs, 6800, 0.35, 'hp');
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    out[i] *= expEnv(t, 58) * (1 - Math.exp(-t * 900));
  }
  fadeOut(out, 200);
  return normalize(out, 0.42);
}

/** TAMBORIM — sharp little slap that spices the swipe rolls. */
export function renderTamborim(fs, { dur = 0.13 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x7a11);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    let s = (rand() * 2 - 1) * expEnv(t, 150);
    s += Math.sin(TAU * 640 * t) * expEnv(t, 70) * 0.6;
    s += Math.sin(TAU * 1180 * t) * expEnv(t, 95) * 0.3;
    out[i] = s;
  }
  svf(out, fs, 900, 0.5, 'hp');
  fadeOut(out, 180);
  return normalize(out, 0.66);
}

/**
 * APITO — the referee-style pea whistle that cuts through 35,000 people.
 * Two close sines beating against each other + a modulated pea rattle.
 */
export function renderApito(fs, { dur = 0.62 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0xa917);
  let peaState = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const env = Math.min(1, t * 90) * Math.min(1, (dur - t) * 12) * (0.85 + 0.15 * Math.sin(TAU * 7 * t));
    const wobble = Math.sin(TAU * 27 * t) * 26;
    let s = Math.sin(TAU * (2680 + wobble) * t) * 0.6;
    s += Math.sin(TAU * (3410 + wobble * 1.3) * t + 0.9) * 0.34;
    peaState = peaState * 0.5 + (rand() * 2 - 1) * 0.5;
    s += peaState * 0.16 * (0.6 + 0.4 * Math.sin(TAU * 33 * t));
    out[i] = s * env;
  }
  svf(out, fs, 1400, 0.6, 'hp');
  fadeOut(out, 900);
  return normalize(out, 0.55);
}

/**
 * GRITO DE GUERRA — a crowd shout. Built from a band of voices: a handful of
 * detuned saw-ish glottal pulses run through three formant band-passes, plus a
 * roar layer of filtered noise. Sounds like a torcida, costs 40 ms to render.
 */
export function renderGrito(fs, { dur = 1.25, base = 138 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const roar = new Float32Array(n);
  const rand = rng(0x6817);
  const voices = 9;
  const det = [];
  for (let v = 0; v < voices; v++) det.push(base * (0.94 + rand() * 0.13) * (v % 3 === 0 ? 1 : v % 3 === 1 ? 1.005 : 0.994));

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    // shout envelope: fast attack, held, ragged release
    const env = Math.min(1, t * 22) * Math.exp(-Math.max(0, t - 0.42) * 3.1);
    const pitchEnv = 1 + 0.16 * Math.exp(-t * 6) - 0.06 * t;
    let s = 0;
    for (let v = 0; v < voices; v++) {
      const f = det[v] * pitchEnv;
      const ph = (t * f) % 1;
      s += (2 * ph - 1) * (1 - ph * 0.55); // glottal-ish saw
    }
    s /= voices;
    out[i] = s * env;
    roar[i] = (rand() * 2 - 1) * env * 0.9;
  }

  // formants ≈ /a/ vowel
  const f1 = out.slice(); svf(f1, fs, 720, 0.86, 'bp');
  const f2 = out.slice(); svf(f2, fs, 1180, 0.9, 'bp');
  const f3 = out.slice(); svf(f3, fs, 2600, 0.92, 'bp');
  svf(roar, fs, 1500, 0.4, 'bp');

  for (let i = 0; i < n; i++) {
    out[i] = f1[i] * 1.0 + f2[i] * 0.62 + f3[i] * 0.3 + roar[i] * 0.5 + out[i] * 0.18;
  }
  saturate(out, 1.7);
  dcBlock(out);
  fadeOut(out, 1600);
  return normalize(out, 0.72);
}

/**
 * HEI — one syllable of a torcida chant.
 *
 * The grito is a held roar; this is the opposite, and it has to be, because it
 * lands on every beat. Straight in, flat for a tenth of a second, cut. Anything
 * with a tail smears into the next one and the chant turns to mush.
 *
 * "ei" is a diphthong, and that is the whole trick: a single set of formants
 * gives you "heh", not "hei". Two vowels are filtered separately — an open /e/
 * and a close /i/ — and crossfaded across the syllable, so the mouth audibly
 * closes the way it does when a stand shouts.
 *
 * Voices are detuned across a wide ±10%: a crowd is not a choir, and the spread
 * is what stops eleven copies of one shout sounding like one loud person.
 */
export function renderHei(fs, { dur = 0.34, base = 148, voices = 11 } = {}) {
  const n = (fs * dur) | 0;
  const src = new Float32Array(n);
  const roar = new Float32Array(n);
  const rand = rng(0x51ea);
  const det = [];
  for (let v = 0; v < voices; v++) det.push(base * (0.9 + rand() * 0.2));

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const env = Math.min(1, t * 90) * Math.exp(-Math.max(0, t - 0.10) * 15.0);
    // a shout starts pushed and falls away as the breath goes
    const pitchEnv = 1 + 0.10 * Math.exp(-t * 14) - 0.14 * t;
    let s = 0;
    for (let v = 0; v < voices; v++) {
      const ph = (t * det[v] * pitchEnv) % 1;
      s += (2 * ph - 1) * (1 - ph * 0.55);   // glottal-ish saw
    }
    src[i] = (s / voices) * env;
    roar[i] = (rand() * 2 - 1) * env * 0.75;
  }

  const e1 = src.slice(); svf(e1, fs, 520, 0.90, 'bp');
  const e2 = src.slice(); svf(e2, fs, 1800, 0.92, 'bp');
  const i1 = src.slice(); svf(i1, fs, 320, 0.90, 'bp');
  const i2 = src.slice(); svf(i2, fs, 2350, 0.94, 'bp');
  const air = src.slice(); svf(air, fs, 2900, 0.90, 'bp');
  svf(roar, fs, 1700, 0.35, 'bp');

  const out = new Float32Array(n);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const g = Math.min(1, Math.max(0, (t - 0.045) / 0.075));  // /e/ -> /i/
    out[i] = (e1[i] * (1 - g) + i1[i] * g)
           + (e2[i] * (1 - g) + i2[i] * g) * 0.72
           + air[i] * 0.26
           + roar[i] * 0.42
           + src[i] * 0.14;
  }
  saturate(out, 1.9);
  dcBlock(out);
  fadeOut(out, 900);
  return normalize(out, 0.8);
}

/**
 * RIFF — Karplus–Strong plucked string stack. Doubles as the charango-ish
 * high strum (Caprichoso) and the dirty guitar chop (Garantido).
 */
export function renderRiff(fs, { dur = 1.5, notes = [196, 294, 392, 523.25], spread = 0.045, tone = 0.5, drive = 1.2 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x9127);

  for (let k = 0; k < notes.length; k++) {
    const f = notes[k];
    const delay = Math.max(2, Math.round(fs / f));
    const buf = new Float32Array(delay);
    for (let i = 0; i < delay; i++) buf[i] = rand() * 2 - 1;
    const start = Math.round(k * spread * fs);
    let idx = 0, last = 0;
    const damp = 0.5 + tone * 0.48;
    const amp = 1 / Math.sqrt(notes.length) * (1 - k * 0.07);
    for (let i = start; i < n; i++) {
      const cur = buf[idx];
      const v = damp * (cur + last) * 0.5 + (1 - damp) * cur * 0.5;
      buf[idx] = v * 0.997;
      last = cur;
      idx = (idx + 1) % delay;
      out[i] += cur * amp * Math.exp(-(i - start) / fs * 1.4);
    }
  }
  saturate(out, drive);
  svf(out, fs, 120, 0.4, 'hp');
  dcBlock(out);
  fadeOut(out, 2000);
  return normalize(out, 0.6);
}

/** Crowd bed — a seamless loop of breathing stadium noise. */
export function renderCrowd(fs, { dur = 4.0 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0xc70d);
  let a = 0, b = 0;
  for (let i = 0; i < n; i++) {
    const w = rand() * 2 - 1;
    a = a * 0.92 + w * 0.08;
    b = b * 0.66 + w * 0.34;
    out[i] = a * 0.85 + b * 0.25;
  }
  svf(out, fs, 1100, 0.35, 'bp');
  // slow swells + crossfade the seam so the loop is inaudible
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    out[i] *= 0.7 + 0.3 * Math.sin(TAU * 0.11 * t) + 0.14 * Math.sin(TAU * 0.37 * t + 1.1);
  }
  const x = (fs * 0.35) | 0;
  for (let i = 0; i < x; i++) {
    const g = i / x;
    out[i] = out[i] * g + out[n - x + i] * (1 - g);
  }
  return normalize(out.subarray(0, n - x).slice(), 0.5);
}

/** Impact whoosh used for Curinga activations and section drops. */
export function renderImpact(fs, { dur = 1.1 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x1a9);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const sweep = 40 + 900 * Math.exp(-t * 5);
    let s = Math.sin(TAU * sweep * t) * expEnv(t, 3.2);
    s += (rand() * 2 - 1) * expEnv(t, 9) * 0.5;
    out[i] = s;
  }
  svf(out, fs, 260, 0.5, 'lp');
  saturate(out, 1.8);
  dcBlock(out);
  fadeOut(out, 900);
  return normalize(out, 0.8);
}

/** Convert a mono Float32Array into a (slightly widened) stereo AudioBuffer. */
export function toBuffer(ctx, mono, width = 0) {
  const channels = width > 0 ? 2 : 1;
  const buf = ctx.createBuffer(channels, mono.length, ctx.sampleRate);
  buf.copyToChannel(mono, 0);
  if (channels === 2) {
    const right = new Float32Array(mono.length);
    const d = Math.max(1, Math.round(ctx.sampleRate * 0.0008 * width));
    for (let i = 0; i < mono.length; i++) right[i] = mono[Math.max(0, i - d)] * (1 - width * 0.12);
    buf.copyToChannel(right, 1);
  }
  return buf;
}
