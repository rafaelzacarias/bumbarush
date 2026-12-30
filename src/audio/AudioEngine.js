/**
 * ============================================================================
 *  AUDIO ENGINE  —  Web Audio graph, stem streaming, dynamic filtering
 * ============================================================================
 *
 *  Signal flow
 *  -----------
 *                       ┌── panA ─┐
 *   percussion voices ──┤ …       ├─► hitTrim ─┐
 *                       └── panD ─┘            ├─► percTone ─► percLPF ─► percGain ┐
 *   drum stem ──────────► drumGate ───────────┘                                   │
 *                                                                                 │
 *   backing stem ──────────────────────────────────────────► songGain ────────────┼─► bus ─► limiter ─► master ─► out
 *   curinga / fx voices ──────────► fxDelay(slapback) ─────► fxGain ──────────────┤
 *   crowd bed ─────────────────────────────────────────────► crowdGain ───────────┘
 *
 *  The song is the master recording, streamed as two stems and started on the
 *  conductor's clock. It used to be a MIDI transcription played live by a rack
 *  of synth patches in this file; that transcription turned out to be a pitch
 *  tracker's random walk rather than the song, so the patches and the notes
 *  they played are both gone. See MusicDirector for the measurements.
 *
 *  The two stems matter differently. The backing goes straight to the bus — it
 *  is the record, and nothing the player does should filter it. The bateria
 *  goes through the percussion chain behind a gate that is shut by default,
 *  because that track is the player's to earn: it opens on a landed stroke and
 *  shuts on a miss, and while it is open it rides the same low-pass and
 *  high-shelf the synthesised drums do. Blow the run and the bateria sounds
 *  like it is playing behind a wall; ride a combo and the caixas snap right in
 *  your ear.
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
  renderTamborim, renderApito, renderGrito, renderHei, renderRiff, renderCrowd,
  renderImpact,
  toBuffer,
} from './dsp.js';
import { APITO_TAKES, HEI_TAKES } from './takes.js';
import { clamp, IS_IOS } from '../core/MathUtils.js';

const LPF_MIN = 340;    // fully muffled
const LPF_MAX = 20000;  // wide open

// Small differences in head tension between strokes, without another sample bank.
const HIT_RATES = [1, 0.988, 1.009, 0.994, 1.013, 0.991, 1.005];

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

export class AudioEngine {
  constructor() {
    this.ctx = null;
    this.ready = false;
    this.buffers = {};
    this._panBuses = [];
    this._stroke = 0;
    this._takes = {};          // for samples with several takes, the one played last
    this._crowdSource = null;
    this._brightness = 1;      // 0..1 target for the percussion stem
    this._brightnessNow = 1;
    this._crowdLevel = -1;     // last level pushed to crowdGain
    this._unlocked = false;
    this._latencyHint = 0;
    this._keeper = null;       // silent <audio> holding the media session open
    this._sessionClaimed = false;
    this._songBufs = null;     // { backing, drums } decoded stems
    this._songSrc = [];        // live stem sources, so they can be stopped
    this._songKey = '';        // which song is decoded right now
    this._voices = new Set();  // live / scheduled one-shot voices
    this._activeVoices = 0;
    this._peakVoices = 0;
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

    // Recover most of the 3 dB lost when panning one channel instead of two.
    // Only the player's feedback needs this, never the recorded drum stem.
    const hitTrim = ctx.createGain();
    hitTrim.gain.value = 1.36;
    hitTrim.connect(this.percTone);
    for (const p of [-0.62, -0.22, 0.22, 0.62]) {
      const pan = ctx.createStereoPanner ? ctx.createStereoPanner() : ctx.createGain();
      if (pan.pan) pan.pan.value = p;
      pan.connect(hitTrim);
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

    /* ---- the record itself -------------------------------------------
       Two stems of the master: everything-but-drums, and the bateria.

       The backing goes straight to the bus. It is the song, and nothing the
       player does should filter or duck it.

       The bateria goes through the percussion chain instead, so it ducks on a
       miss and opens up with the combo exactly like the synthesised drums did
       — and through a gate that is shut by default, because that track is the
       player's to earn. */
    this.songGain = ctx.createGain();
    this.songGain.gain.value = 0.82;
    this.songGain.connect(this.bus);

    this.drumGate = ctx.createGain();
    this.drumGate.gain.value = 0;
    this.drumGate.connect(this.percTone);

    /* ---- render the sample bank ---- */
    const jobs = [
      // Pan mono drums once. A stereo pair gets summed into the near channel
      // by StereoPanner, eating the headroom needed for two-handed accents.
      ['surdo1',   () => renderSurdo(fs, { f0: 74, f1: 41, dur: 1.25, tone: 1.05 })],
      ['surdo2',   () => renderSurdo(fs, { f0: 96, f1: 58, dur: 0.95 })],
      ['surdo3',   () => renderSurdo(fs, { f0: 132, f1: 88, dur: 0.6, click: 1.3 })],
      ['caixa',    () => renderCaixa(fs)],
      ['caixaGho', () => renderCaixa(fs, { dur: 0.11, bright: 5200, buzz: 0.45 })],
      ['caixaAcc', () => renderCaixa(fs, { dur: 0.3, bright: 5600, body: 265, buzz: 1.25 })],
      ['repique',  () => renderRepique(fs)],
      ['repiqueHi',() => renderRepique(fs, { f: 620, dur: 0.2 })],
      ['agogo',    () => renderAgogo(fs)],
      ['agogoLo',  () => renderAgogo(fs, { f: 660 })],
      ['chocalho', () => renderChocalho(fs)],
      ['tamborim', () => renderTamborim(fs)],
      // stand-ins, like 'hei' below, until the real whistle is loaded over them
      ['apitoLong',  () => renderApito(fs, { dur: 0.34 }), 0.3],
      ['apitoShort', () => renderApito(fs, { dur: 0.15 }), 0.3],
      ['grito',    () => renderGrito(fs, {}), 0.5],
      ['gritoHi',  () => renderGrito(fs, { base: 186, dur: 1.05 }), 0.5],
      // stand-in for the chant until the real crowd is loaded over it
      ['hei',      () => renderHei(fs, {}), 0.55],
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

    // The chant is real people and the apito a real whistle. Swapped in over the
    // synthesised stand-ins only on success: a missing file should cost them
    // their timbre, not their voice.
    await this._loadTakes('audio/hei.wav', HEI_TAKES);
    await this._loadTakes('audio/apito.wav', APITO_TAKES);

    this._decodedBufferCount = Object.keys(this.buffers).length;
    this.ready = true;
    this._measureLatency();
  }

  /**
   * Replace rendered samples with real recordings, several takes of each: play()
   * goes round them, so nothing that repeats on the beat repeats itself exactly.
   *
   * decodeAudioData rather than any hand-rolled decode: it is the only path
   * that honours the file's own padding, which is what keeps a one-shot's
   * attack where the editor put it.
   */
  async _loadTakes(url, layout) {
    try {
      // Revalidate rather than force-cache. The big stems use force-cache
      // because they are immutable and not worth a round trip; these are
      // small and get re-cut, and a forced cache hit means a new version is
      // never heard. Offline is the service worker's job, not this flag's.
      const res = await fetch(new URL(url, document.baseURI).href, { cache: 'no-cache' });
      if (!res.ok) throw new Error(`${url}: ${res.status}`);
      const file = await this.ctx.decodeAudioData(await res.arrayBuffer()), rate = file.sampleRate;
      for (const [name, { at, length }] of Object.entries(layout)) {
        this.buffers[name] = at.map((start) => {
          const from = Math.round(start * rate), take = this.ctx.createBuffer(file.numberOfChannels, Math.round(length * rate), rate);
          for (let c = 0; c < file.numberOfChannels; c++) take.copyToChannel(file.getChannelData(c).subarray(from, from + take.length), c);
          return take;
        });
      }
    } catch (err) {
      console.warn(`[audio] ${url} unavailable — keeping the synthesised stand-ins`, err);
    }
  }

  _measureLatency() {
    const ctx = this.ctx;
    // outputLatency is the honest number (Chrome/Firefox). Safari only exposes
    // baseLatency, so we pad it with a conservative device estimate.
    const out = typeof ctx.outputLatency === 'number' && ctx.outputLatency > 0 ? ctx.outputLatency : null;
    const base = typeof ctx.baseLatency === 'number' ? ctx.baseLatency : 0.01;
    this._latencyHint = out ?? (base + (IS_IOS ? 0.028 : 0.045));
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
  /* the record                                                          */
  /* ------------------------------------------------------------------ */

  /**
   * Decode a song's two stems.
   *
   * Everything else in here is synthesised, and the arrangement used to be too
   * — re-played off a pitch transcription of the master. A monophonic pitch
   * tracker pointed at a full band does not come back with the song, it comes
   * back with a random walk, and no amount of tuning the synth voices fixes a
   * bass line that moves by a fifth between notes. So the arrangement is now
   * the actual recording, and the only part still generated is the part the
   * player is supposed to be generating.
   *
   * Resolves false when the stems are not deployed, and the caller falls back
   * to the synthesised arrangement rather than playing nothing.
   */
  async loadSong(key, urls, onProgress = () => {}) {
    if (!this.ctx) return false;
    if (this._songKey === key && this._songBufs) {
      onProgress(1);
      return true;
    }
    this.stopSong();
    this._songBufs = null;
    this._songKey = '';
    try {
      let fetched = 0;
      let decoded = 0;
      let reported = 0;
      const report = (value) => {
        reported = Math.max(reported, value);
        onProgress(reported);
      };
      report(0);
      const grab = async (url) => {
        const res = await fetch(url, { cache: 'force-cache' });
        if (!res.ok) throw new Error(`${url}: ${res.status}`);
        const bytes = await res.arrayBuffer();
        fetched++;
        report(0.12 + (fetched / 2) * 0.38);
        // decodeAudioData is the only decoder that honours the encoder's
        // gapless padding, which is what keeps the two stems phase-locked.
        const buffer = await this.ctx.decodeAudioData(bytes);
        decoded++;
        report(0.5 + (decoded / 2) * 0.46);
        return buffer;
      };
      const [backing, drums] = await Promise.all([
        grab(urls.backing),
        grab(urls.drums),
      ]);
      this._songBufs = { backing, drums };
      this._songKey = key;
      report(1);
      return true;
    } catch {
      this._songBufs = null;
      return false;
    }
  }

  get songLoaded() { return !!this._songBufs; }

  resetDiagnostics() {
    this._peakVoices = this._activeVoices;
  }

  get diagnostics() {
    return {
      activeTransientVoices: this._activeVoices,
      peakTransientVoices: this._peakVoices,
      songSources: this._songSrc.length,
      crowdSource: this._crowdSource ? 1 : 0,
      decodedBuffers: (this._decodedBufferCount || 0) + (this._songBufs ? 2 : 0),
    };
  }

  /**
   * Start both stems locked to one clock.
   *
   * They are started in the same call, at the same context time, from the same
   * offset: two `start()` calls on the same tick are sample-accurate against
   * each other, which is the whole reason the drums can be muted and unmuted
   * without ever sliding out of the song.
   *
   * `when` is a context time, so this lands on the conductor's timeline the
   * same way every scheduled note does.
   */
  startSong(when, offset = 0) {
    if (!this._songBufs) return false;
    this.stopSong();
    this._stroke = 0;
    const at = Math.max(when, this.now);
    const off = Math.max(0, offset);
    for (const [buf, dest] of [[this._songBufs.backing, this.songGain],
      [this._songBufs.drums, this.drumGate]]) {
      const src = this.ctx.createBufferSource();
      src.buffer = buf;
      src.connect(dest);
      src.start(at, Math.min(off, buf.duration));
      this._songSrc.push(src);
    }
    return true;
  }

  stopSong() {
    for (const s of this._songSrc) {
      try { s.stop(); s.disconnect(); } catch { /* already finished */ }
    }
    this._songSrc.length = 0;
    this.stopVoices();
  }

  stopVoices(stemFilter = null) {
    for (const entry of this._voices) {
      if (stemFilter && entry.stem !== stemFilter) continue;
      this._voices.delete(entry);
      if (entry.active) {
        entry.active = false;
        this._activeVoices = Math.max(0, this._activeVoices - 1);
      }
      try { entry.src.onended = null; entry.src.stop(); } catch { /* already finished */ }
      try { entry.gain?.disconnect(); entry.src.disconnect(); } catch { /* already gone */ }
    }
  }

  /**
   * Open or shut the bateria.
   *
   * @param {number} v    0 = the drummer stopped playing, 1 = full track
   * @param {number} ramp seconds. Opening is near-instant so a hit feels like
   *                      the drum speaking; shutting is slower, because a hard
   *                      cut on the tail of a surdo is a click, not a silence.
   */
  openDrums(v, ramp = 0.01) {
    if (!this.drumGate) return;
    const t = this.now;
    const g = this.drumGate.gain;
    g.cancelScheduledValues(t);
    g.setValueAtTime(g.value, t);
    g.linearRampToValueAtTime(clamp(v, 0, 1), t + Math.max(0.004, ramp));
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
    let buf = this.buffers[name];
    if (Array.isArray(buf)) buf = buf[this._takes[name] = ((this._takes[name] ?? -1) + 1) % buf.length];
    if (!buf) return null;
    const ctx = this.ctx;
    const when = o.when != null ? Math.max(o.when, ctx.currentTime) : ctx.currentTime;

    const src = ctx.createBufferSource();
    src.buffer = buf;
    const stem = o.stem || 'perc';
    // Only gameplay strokes specify a percussion rate. Calibration stays fixed.
    if (o.rate) {
      src.playbackRate.value = stem === 'perc'
        ? o.rate * HIT_RATES[this._stroke++ % HIT_RATES.length]
        : o.rate;
    }
    const dest = stem === 'perc'
      ? this._panBuses[o.pan != null ? clamp(o.pan | 0, 0, 3) : 1]
      : stem === 'fx'
        ? (o.dry ? this.fxGain : this.fxSend)
        : stem === 'melodic'
          ? this.melodicLPF
          : this.bus;

    const needGain = o.gain != null && o.gain !== 1;
    let g = null;
    if (needGain) {
      g = ctx.createGain();
      g.gain.value = o.gain != null ? o.gain : 1;
      src.connect(g);
      g.connect(dest);
    } else {
      src.connect(dest);
    }

    src.start(when);
    const entry = { src, gain: g, stem, active: true };
    this._voices.add(entry);
    this._activeVoices++;
    this._peakVoices = Math.max(this._peakVoices, this._activeVoices);
    if (o.duration) src.stop(when + o.duration);   // a hard stop: only for a drum meant to sound choked
    src.onended = () => {
      this._voices.delete(entry);
      if (entry.active) {
        entry.active = false;
        this._activeVoices = Math.max(0, this._activeVoices - 1);
      }
      try { g?.disconnect(); src.disconnect(); } catch { /* already gone */ }
    };
    return src;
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
    this._crowdLevel = level;
    this.crowdGain.gain.setTargetAtTime(level, this.now, 0.9);
  }

  stopCrowd() {
    if (!this._crowdSource) return;
    this._crowdLevel = 0;
    this.crowdGain.gain.setTargetAtTime(0, this.now, 0.25);
    const s = this._crowdSource;
    this._crowdSource = null;
    setTimeout(() => { try { s.stop(); s.disconnect(); } catch { /* noop */ } }, 900);
  }

  setCrowdLevel(v) {
    if (!this.ready) return;
    v = clamp(v, 0, 1);
    // Driven straight off the galera meter, i.e. called every frame. The ramp
    // it schedules is a quarter of a second long, so re-scheduling it for a
    // change of half a percent buys nothing audible and costs an event on the
    // audio thread sixty times a second.
    if (Math.abs(v - this._crowdLevel) < 0.004) return;
    this._crowdLevel = v;
    this.crowdGain.gain.setTargetAtTime(v, this.now, 0.25);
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
