/**
 * ============================================================================
 *  DSP — offline procedural instrument rendering
 * ============================================================================
 *  Drums, whistle, shouts and the crowd bed are synthesised at load time.
 *  The recorded HEY chant and apito replace their procedural fallbacks on successful decode.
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
  for (let i = 0; i < n; i++) buf[start + i] *= (n - 1 - i) / n;
  return buf;
}

const expEnv = (t, decay) => Math.exp(-t * decay);

/** A freely ringing mode. Two poles give a decaying sinusoid without a sin/exp per sample. */
function ring(out, fs, hz, decay, level) {
  const angle = TAU * hz / fs;
  const r = Math.exp(-decay / fs);
  const a = 2 * r * Math.cos(angle), b = r * r;
  let y = 0, prev = -level * Math.sin(angle) / r;
  const end = Math.min(out.length, Math.ceil(8 * fs / decay));
  for (let i = 0; i < end; i++) {
    out[i] += y;
    const next = a * y - b * prev;
    prev = y;
    y = next;
  }
}

/** Keep the first contact ahead of the ringing head even on dense rolls. */
function strike(out, fs, strength, decay) {
  const r = Math.exp(-decay / fs);
  for (let i = 0; i < out.length && strength > 0.0001; i++) {
    out[i] *= 1 + strength;
    strength *= r;
  }
}

/** Two quiet returns from the stands. Work backwards so they never feed back. */
function reflections(out, fs) {
  const a = Math.round(fs * 0.013), b = Math.round(fs * 0.023);
  for (let i = out.length - 1; i >= a; i--) {
    out[i] += out[i - a] * 0.085 - (i >= b ? out[i - b] * 0.055 : 0);
  }
}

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
  // The rim and the mallet's wood speak above the phone speaker's cutoff.
  ring(out, fs, 5.34 * f1, 15, 0.16 * click);
  ring(out, fs, 7.76 * f1, 31, 0.12 * click);
  ring(out, fs, 710, 133, 0.11 * click);
  let felt = 0;

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    // Integrate the falling head tension once, including for the sub.
    const phase = TAU * (f1 * t + ((f0 - f1) / 26) * (1 - Math.exp(-t * 26)));
    let s = Math.sin(phase) * expEnv(t, 3.4) * (1 - Math.exp(-t * 780));
    s += Math.sin(phase * 0.5) * expEnv(t, 4.6) * 0.32;
    s += Math.sin(phase * 1.594) * expEnv(t, 9) * 0.23;
    s += Math.sin(phase * 2.295) * expEnv(t, 13) * 0.22;
    s += Math.sin(phase * 3.598) * expEnv(t, 19) * 0.14;
    if (t < 0.04) {
      felt = felt * 0.74 + (rand() * 2 - 1) * 0.26;
      out[i] += felt * expEnv(t, 185) * 0.72 * click;
    }
    out[i] += s * tone;
  }
  saturate(out, 1.62);
  strike(out, fs, 0.38 * Math.min(1, 96 / f0), 240);
  dcBlock(out);
  fadeOut(out, 600);
  return normalize(out, 0.91);
}

/**
 * CAIXA — Amazonian snare. Bright, tight, buzzing wire bed. Marujada's weapon.
 */
export function renderCaixa(fs, { dur = 0.22, bright = 4200, body = 235, buzz = 1 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const noise = new Float32Array(n);
  const rand = rng(0xca17a + bright);

  for (let i = 0; i < n; i++) noise[i] = rand() * 2 - 1;
  const wire = noise.slice();
  svf(wire, fs, bright * 0.44, 0.38, 'hp');
  svf(noise, fs, bright * 0.36, 0.47, 'bp');
  ring(out, fs, body * 1.59, 48, 0.27);
  ring(out, fs, body * 2.14, 67, 0.19);
  ring(out, fs, body * 3.6, 90, 0.18);
  ring(out, fs, 1740, 235, 0.31);

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const head = Math.sin(TAU * body * t) * expEnv(t, 32);
    // The wires chatter against the moving skin, not at a steady volume.
    const chatter = 0.63 + Math.abs(head + out[i]) * 0.85;
    const contact = expEnv(t, 380) * 0.55 + expEnv(t, 44) * 0.52;
    out[i] += head * 0.5 + noise[i] * contact + wire[i] * chatter * expEnv(t, 18) * buzz;
  }
  saturate(out, 1.5);
  strike(out, fs, 0.17, 480);
  reflections(out, fs);
  dcBlock(out);
  fadeOut(out, 260);
  return normalize(out, 0.85);
}

/** REPIQUE — high, cutting, the caller of the bateria. */
export function renderRepique(fs, { dur = 0.3, f = 420 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x8ec1);
  // Split the rim resonance slightly: a stick near the edge excites both axes.
  ring(out, fs, f * 1.59, 28, 0.52);
  ring(out, fs, f * 2.14, 32, 0.4);
  ring(out, fs, f * 2.295, 37, 0.33);
  ring(out, fs, f * 3.60, 35, 0.43);
  ring(out, fs, f * 3.64, 48, 0.35);
  ring(out, fs, f * 5.31, 72, 0.34);
  ring(out, fs, 3470, 310, 0.39);
  let prev = 0;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const white = rand() * 2 - 1;
    const phase = TAU * f * (t + 0.00062 * (1 - expEnv(t, 130)));
    out[i] += Math.sin(phase) * expEnv(t, 25) * 0.77;
    out[i] += (white - prev * 0.72) * expEnv(t, 160) * 0.46;
    prev = white;
  }
  saturate(out, 1.75);
  strike(out, fs, 0.13, 540);
  reflections(out, fs);
  dcBlock(out);
  fadeOut(out, 240);
  return normalize(out, 0.77);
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
  // The loose plates arrive in clusters, then chatter as the frame stops.
  svf(out, fs, 3050, 0.55, 'hp');
  const plates = svf(out.slice(), fs, 3780, 0.69, 'bp');
  let rattle = 0;
  const fall = expEnv(1 / fs, 300);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    if (rand() < 320 / fs) rattle += rand() * 0.32;
    rattle *= fall;
    out[i] = (out[i] + 0.36 * plates[i]) * (0.75 + rattle) * expEnv(t, 52) * (1 - expEnv(t, 2300));
  }
  saturate(out, 0.24);
  strike(out, fs, 0.16, 390);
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
 * The rolling pea briefly interrupts the jet and bends both resonances.
 */
export function renderApito(fs, { dur = 0.62 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0xa917);
  let pea = 0, air = 0, low = 0, high = 0;
  const step = TAU / fs;
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const breath = Math.min(1, t * 180) * Math.min(1, (dur - t) * 12);
    air = air * 0.79 + (rand() * 2 - 1) * 0.21;
    pea += step * (28 + 5 * Math.sin(TAU * 4.1 * t) + 12 * air);
    const valve = Math.sin(pea);
    const bend = valve * 31 + air * 85 - 180 * (1 - breath);
    low += step * (2680 + bend);
    high += step * (3410 + bend * 1.3);
    const jet = Math.sin(low) * 0.6 + Math.sin(high) * 0.34;
    out[i] = (jet * (0.78 + valve * 0.22) + air * 0.34) * breath;
  }
  svf(out, fs, 1400, 0.6, 'hp');
  strike(out, fs, 0.43, 26);
  fadeOut(out, 900);
  return normalize(out, 0.55);
}

/** A finite glottal spectrum instead of sampling a discontinuous saw. */
function throats(fs, n, base, count, rand) {
  const wave = new Float32Array(1025);
  const harmonics = Math.min(22, Math.floor(fs * 0.4 / (base * 1.5)));
  for (let h = 1; h <= harmonics; h++) {
    for (let j = 0; j < 1024; j++) wave[j] += Math.sin(TAU * h * j / 1024) / h;
  }

  const out = new Float32Array(n);
  for (let v = 0; v < count; v++) {
    const step = 1024 * base * (0.78 + rand() * 0.53) / fs;
    let phase = rand() * 1024;
    let pitch = 1.1 + rand() * 0.07;
    // Independent pitch drifts. Interpolate between breaths without resetting phase.
    const span = Math.round(fs * (0.07 + rand() * 0.09));
    for (let start = 0; start < n; start += span) {
      const next = 0.94 + rand() * 0.12;
      const drift = (next - pitch) / span;
      const end = Math.min(start + span, n);
      for (let i = start; i < end; i++) {
        const j = phase | 0;
        out[i] += wave[j] + (wave[j + 1] - wave[j]) * (phase - j);
        pitch += drift;
        phase += pitch * step;
        if (phase >= 1024) phase -= 1024;
      }
    }
  }
  return out;
}

/** GRITO DE GUERRA — the stand opens from a rounded /o/ into a sustained /a/. */
export function renderGrito(fs, { dur = 1.25, base = 138 } = {}) {
  const n = (fs * dur) | 0;
  const rand = rng(0x6817 + base);
  const out = throats(fs, n, base, 17, rand);
  for (let i = 0; i < n; i++) out[i] = out[i] / 17 + (rand() - 0.5) * 0.34;
  // The state-variable filter steps twice per sample; use half the vowel frequency.
  const round = svf(out.slice(), fs, 245, 0.68, 'bp');
  const open = svf(out.slice(), fs, 385, 0.67, 'bp');
  const mid = svf(out.slice(), fs, 615, 0.77, 'bp');
  const air = svf(out.slice(), fs, 1320, 0.78, 'bp');
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const mouth = Math.min(1, t * 7);
    const env = Math.min(1, t * 40) * expEnv(Math.max(0, t - 0.42), 3.1);
    const vowel = round[i] * (1 - mouth) + open[i] * mouth;
    out[i] = (vowel + mid[i] * 0.66 + air[i] * 0.38 + out[i] * 0.34) * env;
  }
  saturate(out, 2.65);
  strike(out, fs, 0.32, 16);
  dcBlock(out);
  fadeOut(out, 1600);
  // The fuller vowel also drives the FX bus's 2.4 kHz slapback harder.
  return normalize(out, 0.56);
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
 * This is only the fallback if the recorded stand cannot be loaded.
 */
export function renderHei(fs, { dur = 0.34, base = 148, voices = 11 } = {}) {
  const n = (fs * dur) | 0;
  const roar = new Float32Array(n);
  const rand = rng(0x51ea);
  const src = throats(fs, n, base, voices, rand);

  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const env = Math.min(1, t * 90) * Math.exp(-Math.max(0, t - 0.10) * 15.0);
    src[i] *= env / voices;
    roar[i] = (rand() * 2 - 1) * env * 0.75;
  }

  const e1 = src.slice(); svf(e1, fs, 260, 0.78, 'bp');
  const e2 = src.slice(); svf(e2, fs, 900, 0.80, 'bp');
  const i1 = src.slice(); svf(i1, fs, 160, 0.78, 'bp');
  const i2 = src.slice(); svf(i2, fs, 1175, 0.83, 'bp');
  const air = src.slice(); svf(air, fs, 1450, 0.79, 'bp');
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
  saturate(out, 1.68);
  strike(out, fs, 0.34, 35);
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
  const voices = throats(fs, n, 192, 12, rand);
  svf(voices, fs, 475, 0.61, 'bp');
  // slow swells + crossfade the seam so the loop is inaudible
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const swell = 0.7 + 0.3 * Math.sin(TAU * 0.11 * t) + 0.14 * Math.sin(TAU * 0.37 * t + 1.1);
    const chant = 0.5 + 0.22 * Math.sin(TAU * 0.65 * t) + 0.15 * Math.sin(TAU * 1.2 * t);
    out[i] = (out[i] + voices[i] * chant * 0.034) * swell;
  }
  const x = (fs * 0.35) | 0;
  for (let i = 0; i < x; i++) {
    const g = i / x;
    out[i] = out[i] * Math.sqrt(g) + out[n - x + i] * Math.sqrt(1 - g);
  }
  return normalize(out.subarray(0, n - x), 0.47);
}

/** Impact whoosh used for Curinga activations and section drops. */
export function renderImpact(fs, { dur = 1.1 } = {}) {
  const n = (fs * dur) | 0;
  const out = new Float32Array(n);
  const rand = rng(0x1a9);
  for (let i = 0; i < n; i++) {
    const t = i / fs;
    const phase = TAU * (40 * t + 75 * (1 - expEnv(t, 12)));
    let s = Math.sin(phase) * expEnv(t, 3.2);
    s += (rand() * 2 - 1) * expEnv(t, 9) * 0.5;
    out[i] = s;
  }
  svf(out, fs, 260, 0.5, 'lp');
  saturate(out, 1.8);
  dcBlock(out);
  strike(out, fs, 0.24, 40);
  fadeOut(out, 900);
  return normalize(out, 0.8);
}

/** Opposed early reflections: folding to mono recovers the direct hit exactly. */
export function toBuffer(ctx, mono, width = 0) {
  const channels = width > 0 ? 2 : 1;
  const buf = ctx.createBuffer(channels, mono.length, ctx.sampleRate);
  if (channels === 1) {
    buf.copyToChannel(mono, 0);
    return buf;
  }
  const left = buf.getChannelData(0), right = buf.getChannelData(1);
  const a = Math.round(ctx.sampleRate * 0.0073), b = Math.round(ctx.sampleRate * 0.0131);
  let peak = 0;
  for (let i = 0; i < mono.length; i++) peak = Math.max(peak, Math.abs(mono[i]));
  const widthGain = width * 0.36 / (peak || 1);
  for (let i = 0; i < mono.length; i++) {
    const mid = mono[i];
    const early = (i >= a ? mono[i - a] : 0) - (i >= b ? mono[i - b] * 0.71 : 0);
    // Leave the direct peak untouched and fade the reflections out with the tail.
    const side = early * widthGain * (peak - Math.abs(mid)) * Math.min(1, (mono.length - i - 1) / a);
    left[i] = mid + side;
    right[i] = mid - side;
  }
  return buf;
}
