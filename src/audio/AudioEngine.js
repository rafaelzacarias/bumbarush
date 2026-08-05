/**
 * ============================================================================
 *  AUDIO ENGINE  —  Web Audio graph, patches, dynamic filtering, voice routing
 * ============================================================================
 *
 *  Signal flow
 *  -----------
 *                       ┌── panA ─┐
 *   percussion voices ──┤ …       ├─► percTone(hi-shelf) ─► percLPF ─► percGain ┐
 *                       └── panD ─┘                                             │
 *   arrangement voices ──► patch filter ─┐                                      │
 *                                        ├──────────────────► melodicGain ──────┼─► bus ─► limiter ─► master ─► out
 *   toada / pad voices ──► (tone) ───────┴─► melodicLPF ─────►               │
 *   curinga / fx voices ──────────► fxDelay(slapback) ────────► fxGain ─────────┤
 *   crowd bed ────────────────────────────────────────────────► crowdGain ──────┘
 *
 *  Nothing is streamed and nothing is fetched: every drum, horn and shout is
 *  synthesised here. The song itself is a MIDI transcription played live by the
 *  patch voices below, which is why the chart and the music cannot drift apart
 *  — they are the same data resolved through the same tempo map.
 *
 *  The percussion stem is the expressive one: its low-pass cutoff and its
 *  high-shelf "crisp" are driven every frame by the Galera meter and the combo.
 *  Blow the run and the bateria sounds like it is playing behind a wall; ride a
 *  combo and the caixas snap right in your ear. The arrangement rides the same
 *  curve through melodicLPF, so the whole band closes up when you are failing.
 *
 *  There is deliberately no clipper on the master. The only node that could fix
 *  a hot mix sits in front of every sound the game makes, and one WebKit quirk
 *  there means silence on a device you cannot debug — which is exactly what
 *  happened when this shipped with a WaveShaper on the output. Peak safety is
 *  bought with gain staging instead: boring, measurable, cannot fail closed.
 *
 *  One more thing this graph has to get right before it makes any sound at all:
 *  WHICH VOLUME CONTROL it lands under. On iOS that is a property of the audio
 *  *session*, not of the graph, and the default session is the one the silent
 *  switch mutes. See `_claimMediaSession` / `_startKeeper`.
 */

import {
  renderSurdo, renderCaixa, renderRepique, renderAgogo, renderChocalho,
  renderTamborim, renderApito, renderGrito, renderRiff, renderCrowd, renderImpact,
  toBuffer,
} from './dsp.js';
import { clamp } from '../core/MathUtils.js';

const LPF_MIN = 340;    // fully muffled
const LPF_MAX = 20000;  // wide open

const IS_IOS = typeof navigator !== 'undefined' && (
  /iP(hone|ad|od)/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
);

/**
 * Length of the silent keeper clip. Long enough that the loop seam never lands
 * often enough to matter, short enough that the data URL stays a few KB.
 */
const KEEPER_SECONDS = 0.5;
const KEEPER_RATE = 8000;

/**
 * A silent 16-bit mono WAV as a data URL.
 *
 * Built rather than pasted so the header and the payload cannot disagree: a
 * zero-length WAV "ends" the instant it starts, and an element that is not
 * actually playing does not move the audio session anywhere.
 */
function silentWavURL(seconds = KEEPER_SECONDS, rate = KEEPER_RATE) {
  const samples = Math.max(1, Math.round(seconds * rate));
  const bytes = new Uint8Array(44 + samples * 2);   // PCM16 silence == all zeros
  const view = new DataView(bytes.buffer);
  const ascii = (off, s) => { for (let i = 0; i < s.length; i++) view.setUint8(off + i, s.charCodeAt(i)); };
  ascii(0, 'RIFF');
  view.setUint32(4, 36 + samples * 2, true);
  ascii(8, 'WAVEfmt ');
  view.setUint32(16, 16, true);        // fmt chunk size
  view.setUint16(20, 1, true);         // PCM
  view.setUint16(22, 1, true);         // mono
  view.setUint32(24, rate, true);
  view.setUint32(28, rate * 2, true);  // byte rate
  view.setUint16(32, 2, true);         // block align
  view.setUint16(34, 16, true);        // bits per sample
  ascii(36, 'data');
  view.setUint32(40, samples * 2, true);

  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) {
    bin += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
  }
  return `data:audio/wav;base64,${btoa(bin)}`;
}

/**
 * Percussion bus level, from fully muffled to wide open.
 *
 * This bus carries the player's strokes AND, on a chart with a transcribed
 * bateria, the backing strokes they were not asked to play. It was tuned when
 * it only ever carried one of those: with both on it the bus peaked at 1.87,
 * which the master could not absorb no matter what the melodic side did.
 */
const PERC_BASE = 0.48;
const PERC_SPAN = 0.34;

/**
 * Instrument patches for the transcribed arrangement.
 *
 * The reference is a Parintins toada, so the band is a brass section over bass
 * and a plucked mid comp — not the electric piano the MIDI file nominally asks
 * for. `lead` is the one that matters: paired saws a few cents apart, a fast
 * filter sweep on the attack and a slight scoop into pitch, which is most of
 * what makes a horn line read as horns rather than as a synth lead.
 *
 * `cutoff` is [start, peak] for the filter envelope. That sweep is the whole
 * articulation of each patch, so it is per-instrument rather than a shared curve.
 *
 * Levels are measured, not chosen, and they are tied to how dense the
 * arrangement is: the transcription carries four separated tracks now, so far
 * more notes land together than when this was one blended part. Raise these and
 * the stacked attacks punch straight through the bus limiter's 4 ms attack, and
 * the output clips on the thickest chords rather than on anything you can hear
 * coming.
 */
const PATCHES = {
  // baixo — round, short, stays under everything else
  bass: {
    oscs: [['sawtooth', 0], ['sine', -1200]],
    level: 0.44, cutoff: [160, 820], q: 4.5,
    attack: 0.008, decay: 0.16, sustain: 0.6, release: 0.13,
  },
  // cavaquinho-ish comp — plucked and tight so it never fights the tune
  comp: {
    oscs: [['sawtooth', -6], ['sawtooth', 7]],
    level: 0.115, cutoff: [1100, 4000], q: 2.4,
    attack: 0.004, decay: 0.10, sustain: 0.14, release: 0.09,
  },
  // metais — the Caprichoso signature, and the voice carrying the melody
  lead: {
    oscs: [['sawtooth', -8], ['sawtooth', 9]],
    level: 0.24, cutoff: [430, 3300], q: 1.8,
    attack: 0.026, decay: 0.19, sustain: 0.76, release: 0.17, scoop: 0.985,
  },
};
/** chart `song` role index -> patch name */
const PATCH_BY_ROLE = ['bass', 'comp', 'lead'];

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.buffers = {};
    this._panBuses = [];
    this._crowdSource = null;
    this._brightness = 1;      // 0..1 target for the percussion stem
    this._brightnessNow = 1;
    this._unlocked = false;
    this._latencyHint = 0;
    this._keeper = null;       // silent <audio> holding the media session open
    this._sessionClaimed = false;
  }

  /* ------------------------------------------------------------------ */
  /* lifecycle                                                           */
  /* ------------------------------------------------------------------ */

  async init(onProgress = () => {}) {
    if (this.ready) return;

    // Ask for the media channel BEFORE the context exists: on iOS the session
    // category is what decides whether the ringer switch mutes us, and the
    // context inherits whatever category is in force when it starts.
    this._claimMediaSession();

    const AC = window.AudioContext || window.webkitAudioContext;
    // "interactive" == smallest buffer the platform will give us. Critical:
    // every extra buffer of latency is latency the player feels on every tap.
    this.ctx = new AC({ latencyHint: 'interactive' });

    const ctx = this.ctx;
    const fs = ctx.sampleRate;

    /* ---- master chain ---- */
    this.master = ctx.createGain();
    this.master.gain.value = 0.85;
    this.master.connect(ctx.destination);

    // Gentle bus compression so surdo hits do not swallow the melody.
    // The attack has to be short enough to catch a drum: at 4 ms a stacked
    // transient walks straight past it, and the percussion bus peaked at 1.87
    // while its RMS was 0.07 — all spike, no loudness.
    this.limiter = ctx.createDynamicsCompressor();
    this.limiter.threshold.value = -9;
    this.limiter.knee.value = 12;
    this.limiter.ratio.value = 4;
    this.limiter.attack.value = 0.0015;
    this.limiter.release.value = 0.16;

    this.bus = ctx.createGain();
    this.bus.connect(this.limiter);
    this.limiter.connect(this.master);

    /* ---- percussion stem ---- */
    this.percGain = ctx.createGain();
    this.percGain.gain.value = 1.0;

    this.percLPF = ctx.createBiquadFilter();
    this.percLPF.type = 'lowpass';
    this.percLPF.frequency.value = LPF_MAX;
    this.percLPF.Q.value = 0.72;

    this.percTone = ctx.createBiquadFilter(); // "crisp" control
    this.percTone.type = 'highshelf';
    this.percTone.frequency.value = 3200;
    this.percTone.gain.value = 0;

    this.percTone.connect(this.percLPF);
    this.percLPF.connect(this.percGain);
    this.percGain.connect(this.bus);

    // four static pan buses = drum-line spread with zero per-voice allocation
    for (const p of [-0.62, -0.22, 0.22, 0.62]) {
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
      if (pan.pan) pan.pan.value = p;
      pan.connect(this.percTone);
      this._panBuses.push(pan);
    }

    /* ---- melodic stem ---- */
    this.melodicGain = ctx.createGain();
    this.melodicGain.gain.value = 0.85;
    this.melodicLPF = ctx.createBiquadFilter();
    this.melodicLPF.type = 'lowpass';
    this.melodicLPF.frequency.value = 16000;
    this.melodicLPF.Q.value = 0.4;
    this.melodicLPF.connect(this.melodicGain);
    this.melodicGain.connect(this.bus);

    /* ---- fx / curinga stem (with slap-back so shouts feel like a stadium) --- */
    this.fxGain = ctx.createGain();
    this.fxGain.gain.value = 0.95;
    this.fxGain.connect(this.bus);

    this.fxDelay = ctx.createDelay(0.6);
    this.fxDelay.delayTime.value = 0.19;
    this.fxFeedback = ctx.createGain();
    this.fxFeedback.gain.value = 0.28;
    this.fxDelayTone = ctx.createBiquadFilter();
    this.fxDelayTone.type = 'lowpass';
    this.fxDelayTone.frequency.value = 2400;

    this.fxSend = ctx.createGain();
    this.fxSend.gain.value = 1;
    this.fxSend.connect(this.fxGain);
    this.fxSend.connect(this.fxDelay);
    this.fxDelay.connect(this.fxDelayTone);
    this.fxDelayTone.connect(this.fxFeedback);
    this.fxFeedback.connect(this.fxDelay);
    this.fxDelayTone.connect(this.fxGain);

    /* ---- crowd bed ---- */
    this.crowdGain = ctx.createGain();
    this.crowdGain.gain.value = 0.0;
    this.crowdGain.connect(this.bus);

    /* ---- render the sample bank ---- */
    const jobs = [
      ['surdo1',   () => renderSurdo(fs, { f0: 74, f1: 41, dur: 1.25, tone: 1.05 }), 0.35],
      ['surdo2',   () => renderSurdo(fs, { f0: 96, f1: 58, dur: 0.95 }), 0.3],
      ['surdo3',   () => renderSurdo(fs, { f0: 132, f1: 88, dur: 0.6, click: 1.3 }), 0.25],
      ['caixa',    () => renderCaixa(fs, {}), 0.55],
      ['caixaGho', () => renderCaixa(fs, { dur: 0.11, bright: 5200, buzz: 0.45 }), 0.6],
      ['caixaAcc', () => renderCaixa(fs, { dur: 0.3, bright: 5600, body: 265, buzz: 1.25 }), 0.5],
      ['repique',  () => renderRepique(fs, {}), 0.45],
      ['repiqueHi',() => renderRepique(fs, { f: 620, dur: 0.2 }), 0.5],
      ['agogo',    () => renderAgogo(fs, {}), 0.6],
      ['agogoLo',  () => renderAgogo(fs, { f: 660 }), 0.6],
      ['chocalho', () => renderChocalho(fs, {}), 0.8],
      ['tamborim', () => renderTamborim(fs, {}), 0.5],
      ['apito',    () => renderApito(fs, {}), 0.3],
      ['grito',    () => renderGrito(fs, {}), 0.5],
      ['gritoHi',  () => renderGrito(fs, { base: 186, dur: 1.05 }), 0.5],
      ['riffRed',  () => renderRiff(fs, { notes: [146.83, 220, 293.66, 349.23], tone: 0.35, drive: 2.6 }), 0.35],
      ['riffBlue', () => renderRiff(fs, { notes: [293.66, 440, 587.33, 880], tone: 0.72, drive: 1.4, spread: 0.028 }), 0.35],
      ['impact',   () => renderImpact(fs, {}), 0.2],
      ['crowd',    () => renderCrowd(fs, {}), 0.0],
    ];

    for (let i = 0; i < jobs.length; i++) {
      const [name, fn, width] = jobs[i];
      this.buffers[name] = toBuffer(ctx, fn(), width);
      onProgress((i + 1) / jobs.length, name);
      // Yield to the compositor so the loading bar actually animates.
      if (i % 3 === 2) await new Promise((r) => setTimeout(r, 0));
    }

    this.ready = true;
    this._measureLatency();
  }

  /* ------------------------------------------------------------------ */
  /* arrangement voices                                                  */
  /* ------------------------------------------------------------------ */

  /**
   * One note of the transcribed arrangement.
   *
   * A patch is an oscillator stack into a resonant low-pass with its own
   * envelope, which is the cheapest structure that still sounds like an
   * instrument rather than a beep. The filter envelope does most of the work:
   * horns open bright and settle, a plucked comp slams shut, bass barely moves.
   *
   * Everything is torn down by `onended`. At up to eleven simultaneous notes for
   * four minutes, a leaked oscillator is not a slow leak — it is a stuck drone.
   *
   * @param {{when:number, freq:number, dur:number, role:number, vel:number, gain:number}} o
   */
  voice(o = {}) {
    if (!this.ready) return;
    const patch = PATCHES[PATCH_BY_ROLE[o.role | 0] || 'lead'];
    const ctx = this.ctx;
    const freq = o.freq ?? 220;
    const dur = Math.max(0.05, o.dur ?? 0.25);
    const vel = clamp(o.vel ?? 0.8, 0.05, 1);
    const peak = patch.level * vel * (o.gain ?? 1);

    /* Every OscillatorNode starts at phase zero. Start a chord's worth on the
     * same timestamp and their attacks add coherently — measured here, the peak
     * of N identical voices was exactly N times one voice (8 notes hit 2.48 on
     * a 0.31 voice), so a thick chord clipped the master no matter how far the
     * patch levels came down. A couple of milliseconds of spread decorrelates
     * the phases and the same eight notes peak at 1.32 instead. It is well under
     * the threshold where anyone hears an attack as late, and a horn section
     * does not arrive sample-locked anyway. */
    const spread = (Math.random() - 0.5) * 0.006;
    const when = Math.max((o.when ?? ctx.currentTime) + spread, ctx.currentTime);

    const amp = ctx.createGain();
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.Q.value = patch.q;
    filter.connect(amp);
    amp.connect(this.melodicLPF);

    /* filter envelope — harder playing opens it further, as on a real horn */
    const [lo, hi] = patch.cutoff;
    const top = Math.min(LPF_MAX, hi * (0.6 + vel * 0.6));
    filter.frequency.setValueAtTime(lo, when);
    filter.frequency.exponentialRampToValueAtTime(top, when + patch.attack);
    filter.frequency.setTargetAtTime(lo + (top - lo) * 0.45, when + patch.attack, patch.decay);

    /* amp envelope */
    amp.gain.setValueAtTime(0.0001, when);
    amp.gain.linearRampToValueAtTime(peak, when + patch.attack);
    amp.gain.setTargetAtTime(peak * patch.sustain, when + patch.attack, patch.decay);
    amp.gain.setTargetAtTime(0.0001, when + dur, patch.release * 0.4);

    const stop = when + dur + patch.release + 0.25;
    const oscs = [];
    for (const [type, cents] of patch.oscs) {
      // A sub an octave under an already-low bass note is subsonic: it costs
      // headroom and cone travel and nobody hears a note.
      if (cents <= -1200 && freq * Math.pow(2, cents / 1200) < 40) continue;
      const osc = ctx.createOscillator();
      osc.type = type;
      osc.frequency.value = freq;
      osc.detune.value = cents;
      // A horn section does not arrive perfectly in tune; the scoop is small
      // enough to read as articulation rather than as a pitch bend.
      if (patch.scoop) {
        osc.frequency.setValueAtTime(freq * patch.scoop, when);
        osc.frequency.exponentialRampToValueAtTime(freq, when + patch.attack * 1.4);
      }
      osc.connect(filter);
      osc.start(when);
      osc.stop(stop);
      oscs.push(osc);
    }
    oscs[0].onended = () => {
      try { for (const osc of oscs) osc.disconnect(); filter.disconnect(); amp.disconnect(); } catch { /* already gone */ }
    };
  }
  _measureLatency() {
    const ctx = this.ctx;
    // outputLatency is the honest number (Chrome/Firefox). Safari only exposes
    // baseLatency, so we pad it with a conservative device estimate.
    const out = typeof ctx.outputLatency === 'number' && ctx.outputLatency > 0 ? ctx.outputLatency : null;
    const base = typeof ctx.baseLatency === 'number' ? ctx.baseLatency : 0.01;
    const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
      (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    this._latencyHint = out ?? (base + (isIOS ? 0.028 : 0.045));
  }

  /** Seconds between "scheduled in the graph" and "vibrating the speaker". */
  get outputLatency() { return this._latencyHint; }

  /* ------------------------------------------------------------------ */
  /* audio session — "media volume", not "ringer volume"                 */
  /* ------------------------------------------------------------------ */

  /**
   * ==================================================================
   *  WHY THIS EXISTS
   * ==================================================================
   *  On iOS a web page gets the *ambient* audio session by default, and an
   *  ambient session is exactly the one the hardware silent switch kills. The
   *  phone is not broken and the mix is not wrong: the game is simply playing
   *  on the ringer channel of a phone whose ringer is off, which is why the
   *  media volume the player is holding down does nothing.
   *
   *  `navigator.audioSession.type = 'playback'` is the supported fix — it maps
   *  to AVAudioSessionCategoryPlayback, i.e. the same category a music app
   *  uses: media volume, silent switch ignored. It needs no user gesture and no
   *  permission, so we set it before the context is even constructed. It landed
   *  in Safari 16.4 but only started overriding the silent switch in iOS 17.
   *
   *  Everything before iOS 17 needs `_startKeeper()` below.
   */
  _claimMediaSession() {
    try {
      const s = navigator.audioSession;
      if (s && s.type !== 'playback') s.type = 'playback';
      if (s) this._sessionClaimed = true;
    } catch { /* not supported here — the keeper is the fallback */ }
  }

  /**
   * iOS < 17 fallback: keep one silent <audio> element looping forever.
   *
   * A media element that is *playing* is what promotes the page's session to
   * the playback category, and the AudioContext rides along on it. Three
   * details are the whole trick and all three are easy to get wrong:
   *
   *   • `volume = 0`, never `muted = true`. A muted element is treated as "not
   *     really playing" and the session is never promoted.
   *   • It has to start inside the user gesture, like every other first sound.
   *   • It has to *stay* playing. Pause it and the category falls back, so the
   *     game goes silent again the next time the player flicks the switch.
   *
   * iOS only: elsewhere the silent switch does not exist and an element looping
   * for the whole session would just be a stray media entry in the OS UI.
   */
  _startKeeper() {
    if (!IS_IOS || typeof Audio === 'undefined') return;
    if (!this._keeper) {
      try {
        const el = new Audio(silentWavURL());
        el.loop = true;
        el.volume = 0;              // NOT el.muted — see above
        el.preload = 'auto';
        el.setAttribute('playsinline', '');
        el.setAttribute('webkit-playsinline', '');
        el.setAttribute('x-webkit-airplay', 'deny');  // stay out of the AirPlay picker
        this._keeper = el;
      } catch { return; }
    }
    // Must be called synchronously from the gesture; a rejection here just
    // means we try again on the next tap.
    const p = this._keeper.play();
    if (p && p.catch) p.catch(() => { /* retried on the next gesture */ });
  }

  _stopKeeper() {
    // Only ever called alongside ctx.suspend(), i.e. when the game has stopped
    // asking for sound at all. Letting a silent element loop through a paused
    // game would keep the OS media route open for nothing; resume() puts it
    // back, and it does so from the same gesture that resumes the context.
    try { this._keeper?.pause(); } catch { /* noop */ }
  }

  /** True when the output is on the media channel rather than the ringer. */
  get onMediaChannel() { return this._sessionClaimed || !!(this._keeper && !this._keeper.paused); }

  async resume() {
    if (!this.ctx) return false;

    // Order matters, and only on iOS. The silent-buffer trick has to run inside
    // the user gesture, which means BEFORE the first await — once we yield,
    // Safari no longer counts the call as user-initiated and never hands the
    // page an audio session. Do it after `await ctx.resume()` and you get a
    // context that reports "running", a game that plays perfectly, and complete
    // silence out of the speaker.
    this._claimMediaSession();
    this._startKeeper();

    if (!this._unlocked) {
      try {
        const s = this.ctx.createBufferSource();
        s.buffer = this.ctx.createBuffer(1, 1, this.ctx.sampleRate);
        s.connect(this.ctx.destination);
        s.start(0);
        this._unlocked = true;
      } catch { /* nothing to unlock on this build */ }
    }

    if (this.ctx.state !== 'running') {
      try { await this.ctx.resume(); } catch { /* not a user gesture; try again on the next one */ }
    }
    if (this.ctx.state === 'running') this._measureLatency();
    return this.ctx.state === 'running';
  }

  suspend() {
    this.ctx?.suspend?.();
    this._stopKeeper();
  }

  get now() { return this.ctx ? this.ctx.currentTime : 0; }

  setVolume(v) {
    if (!this.master) return;
    this.master.gain.setTargetAtTime(clamp(v, 0, 1), this.now, 0.02);
  }

  /* ------------------------------------------------------------------ */
  /* voices                                                              */
  /* ------------------------------------------------------------------ */

  /**
   * Fire a one-shot.
   * @param {string} name  sample bank key
   * @param {object} o     { when, gain, rate, pan (0..3 bus index), stem }
   */
  play(name, o = {}) {
    if (!this.ready) return null;
    const buf = this.buffers[name];
    if (!buf) return null;
    const ctx = this.ctx;
    const when = o.when != null ? Math.max(o.when, ctx.currentTime) : ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    if (o.rate) src.playbackRate.value = o.rate;

    const g = ctx.createGain();
    g.gain.value = o.gain != null ? o.gain : 1;
    src.connect(g);

    const stem = o.stem || 'perc';
    if (stem === 'perc') {
      g.connect(this._panBuses[o.pan != null ? clamp(o.pan | 0, 0, 3) : 1]);
    } else if (stem === 'fx') {
      g.connect(o.dry ? this.fxGain : this.fxSend);
    } else if (stem === 'melodic') {
      g.connect(this.melodicLPF);
    } else {
      g.connect(this.bus);
    }

    src.start(when);
    if (o.duration) src.stop(when + o.duration);
    src.onended = () => { try { g.disconnect(); src.disconnect(); } catch { /* already gone */ } };
    return src;
  }

  /**
   * Sustained tonal voice for the melodic stem (toada pads / bass / "vocal").
   * Nodes are torn down by onended so nothing leaks over a 3-minute chart.
   */
  tone(o = {}) {
    if (!this.ready) return;
    const ctx = this.ctx;
    const when = Math.max(o.when ?? ctx.currentTime, ctx.currentTime);
    const dur = o.dur ?? 0.4;
    const freq = o.freq ?? 220;
    const peak = o.gain ?? 0.2;

    const osc = ctx.createOscillator();
    osc.type = o.type || 'sawtooth';
    osc.frequency.setValueAtTime(freq * (o.slideFrom || 1), when);
    if (o.slideFrom) osc.frequency.exponentialRampToValueAtTime(freq, when + 0.07);

    const g = ctx.createGain();
    const a = o.attack ?? 0.012;
    const r = o.release ?? 0.22;
    g.gain.setValueAtTime(0.0001, when);
    g.gain.linearRampToValueAtTime(peak, when + a);
    g.gain.setTargetAtTime(peak * (o.sustain ?? 0.75), when + a, 0.09);
    g.gain.setTargetAtTime(0.0001, when + dur, r * 0.35);

    let node = osc;
    if (o.formant) {
      // three band-passes ≈ a sung vowel; this is our "vocal" layer
      const mix = ctx.createGain();
      mix.gain.value = 1;
      for (const [f, q, gain] of [[700, 6, 1], [1180, 8, 0.55], [2650, 9, 0.3]]) {
        const bp = ctx.createBiquadFilter();
        bp.type = 'bandpass';
        bp.frequency.value = f;
        bp.Q.value = q;
        const bg = ctx.createGain();
        bg.gain.value = gain;
        osc.connect(bp); bp.connect(bg); bg.connect(mix);
      }
      const dry = ctx.createGain();
      dry.gain.value = 0.22;
      osc.connect(dry); dry.connect(mix);
      node = mix;
      if (o.vibrato !== false) {
        const lfo = ctx.createOscillator();
        const lfoG = ctx.createGain();
        lfo.frequency.value = 5.2;
        lfoG.gain.value = freq * 0.012;
        lfo.connect(lfoG); lfoG.connect(osc.frequency);
        lfo.start(when); lfo.stop(when + dur + r + 0.3);
      }
    } else if (o.filter) {
      const lp = ctx.createBiquadFilter();
      lp.type = 'lowpass';
      lp.frequency.setValueAtTime(o.filter, when);
      lp.Q.value = o.filterQ ?? 1;
      osc.connect(lp);
      node = lp;
    }

    node.connect(g);
    g.connect(o.stem === 'fx' ? this.fxGain : this.melodicLPF);

    osc.start(when);
    osc.stop(when + dur + r + 0.35);
    osc.onended = () => { try { g.disconnect(); node !== osc && node.disconnect?.(); } catch { /* noop */ } };
  }

  /* ------------------------------------------------------------------ */
  /* dynamic stem mixing                                                 */
  /* ------------------------------------------------------------------ */

  startCrowd(level = 0.16) {
    if (!this.ready || this._crowdSource) return;
    const src = this.ctx.createBufferSource();
    src.buffer = this.buffers.crowd;
    src.loop = true;
    src.connect(this.crowdGain);
    src.start(0);
    this._crowdSource = src;
    this.crowdGain.gain.setTargetAtTime(level, this.now, 0.9);
  }

  stopCrowd() {
    if (!this._crowdSource) return;
    this.crowdGain.gain.setTargetAtTime(0, this.now, 0.25);
    const s = this._crowdSource;
    this._crowdSource = null;
    setTimeout(() => { try { s.stop(); s.disconnect(); } catch { /* noop */ } }, 900);
  }

  setCrowdLevel(v) {
    if (!this.ready) return;
    this.crowdGain.gain.setTargetAtTime(clamp(v, 0, 1), this.now, 0.25);
  }

  /**
   * @param {number} v 0 = drums drowned behind the arena wall, 1 = in your face.
   * Called every frame from the game loop; setTargetAtTime does the smoothing
   * on the audio thread so it never steps.
   */
  setPercussionBrightness(v) {
    if (!this.ready) return;
    v = clamp(v, 0, 1);
    if (Math.abs(v - this._brightness) < 0.004) return;
    this._brightness = v;
    const t = this.now;
    // exponential mapping — linear Hz sounds wrong to the ear
    const cutoff = LPF_MIN * Math.pow(LPF_MAX / LPF_MIN, Math.pow(v, 0.72));
    this.percLPF.frequency.setTargetAtTime(cutoff, t, 0.10);
    this.percLPF.Q.setTargetAtTime(0.7 + (1 - v) * 1.9, t, 0.12);
    this.percTone.gain.setTargetAtTime(-7 + v * 11, t, 0.12);
    this.percGain.gain.setTargetAtTime(PERC_BASE + v * PERC_SPAN, t, 0.14);
    this.melodicLPF.frequency.setTargetAtTime(2600 + v * 14000, t, 0.18);
  }

  /** Quick duck — used on MISS so the bateria audibly stumbles. */
  duck(amount = 0.45, time = 0.22) {
    if (!this.ready) return;
    const t = this.now;
    const g = this.percGain.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(Math.max(0.12, g.value * (1 - amount)), t + 0.02);
    g.setTargetAtTime(PERC_BASE + this._brightness * PERC_SPAN, t + 0.03, time);

    const f = this.percLPF.frequency;
    f.cancelScheduledValues(t);
    f.setValueAtTime(Math.max(LPF_MIN, f.value), t);
    f.linearRampToValueAtTime(LPF_MIN * 1.6, t + 0.03);
  }

  /** Big filtered swell for Curinga activation. */
  riser(dur = 0.5) {
    if (!this.ready) return;
    const t = this.now;
    this.percLPF.frequency.cancelScheduledValues(t);
    this.percLPF.frequency.setValueAtTime(700, t);
    this.percLPF.frequency.exponentialRampToValueAtTime(LPF_MAX, t + dur);
  }
}

export const audio = new AudioEngine();
