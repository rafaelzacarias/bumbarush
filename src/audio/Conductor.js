/**
 * ============================================================================
 *  CONDUCTOR — the single source of truth for "where are we in the song?"
 * ============================================================================
 *
 *  Nothing in this game reads Date.now() or counts rAF deltas to track song
 *  position. Both drift: rAF accumulates error at ~1 frame per few seconds and
 *  setInterval is worse. The only honest clock is the audio hardware clock,
 *  `AudioContext.currentTime`.
 *
 *  But currentTime only advances once per render quantum (~2.7 ms at 48 kHz,
 *  coarser on some mobile builds), so reading it raw makes notes visibly step.
 *  So we run a tiny PLL: a linear model  t = anchorT + (perf - anchorP) * rate
 *  that is continuously trimmed toward the audio clock. That gives a perfectly
 *  smooth per-frame position AND long-term zero drift, and it lets us convert
 *  a pointer event's DOMHighResTimeStamp into an exact song position — which is
 *  what makes the hit judging honest instead of "whenever the frame landed".
 *
 *      visual/judged song time = rawGraphTime − outputLatency − userOffset
 *
 *  outputLatency = how long after scheduling the speaker actually moves.
 *  userOffset    = per-player calibration (bluetooth buds, slow panel, habit).
 */

import { clamp } from '../core/MathUtils.js';

const MAX_SLEW = 0.0015;  // s of correction allowed per frame (≈1.5 ms)
const HARD_RESYNC = 0.09; // s — beyond this we assume a real discontinuity

export class Conductor {
  constructor(audio) {
    this.audio = audio;
    this.running = false;
    this.startCtx = 0;
    this.offsetSec = 0;

    this._anchorT = 0;
    this._anchorP = 0;
    this._rate = 1;
    this._lastRaw = -1;
    this._raw = 0;
    this._t = 0;
    this._err = 0;
    this._errAvg = 0;
    this._resyncs = 0;
  }

  /** @param {number} leadIn seconds of silence before beat 0 */
  start(leadIn = 2.4) {
    const ctx = this.audio.ctx;
    this.startCtx = ctx.currentTime + leadIn;
    this._anchorT = -leadIn;
    this._anchorP = performance.now();
    this._rate = 1;
    this._lastRaw = -1;
    this._t = -leadIn;
    this._err = 0;
    this._resyncs = 0;
    this.running = true;
  }

  stop() { this.running = false; }

  /** Context time at which a given song position will be heard-scheduled. */
  ctxTimeOf(songTime) { return this.startCtx + songTime; }

  /** Raw graph-domain song position (what the scheduler must aim at). */
  get rawTime() { return this._t; }

  /** Song position the player is actually hearing / should be seeing. */
  get songTime() { return this._t - this.audio.outputLatency - this.offsetSec; }

  get syncErrorMs() { return this._errAvg * 1000; }
  get resyncCount() { return this._resyncs; }

  /**
   * Song position at an arbitrary performance.now()-domain timestamp.
   * Used to judge a tap at the instant the finger actually landed, not at the
   * next animation frame (which alone would add up to 16.7 ms of fake error).
   */
  timeAt(perfMs) {
    return this._anchorT + ((perfMs - this._anchorP) / 1000) * this._rate
      - this.audio.outputLatency - this.offsetSec;
  }

  /** Call once per animation frame, before anything else reads the time. */
  update(perfNow) {
    if (!this.running) return this._t;
    const ctx = this.audio.ctx;
    const raw = ctx.currentTime;

    if (raw !== this._lastRaw) {
      this._lastRaw = raw;
      const truth = raw - this.startCtx;
      const predicted = this._anchorT + ((perfNow - this._anchorP) / 1000) * this._rate;
      const err = truth - predicted;
      this._err = err;
      this._errAvg += (err - this._errAvg) * 0.05;

      if (Math.abs(err) > HARD_RESYNC) {
        // Backgrounded tab, audio glitch, device sleep — snap, do not crawl.
        this._anchorT = truth;
        this._anchorP = perfNow;
        this._rate = 1;
        this._resyncs++;
      } else {
        const slew = clamp(err * 0.12, -MAX_SLEW, MAX_SLEW);
        this._anchorT = predicted + slew;
        this._anchorP = perfNow;
        // Trim the rate too: the audio clock and the vsync clock are different
        // crystals and really do run at slightly different speeds.
        this._rate = clamp(this._rate + err * 0.004, 0.9975, 1.0025);
      }
      this._t = this._anchorT;
    } else {
      this._t = this._anchorT + ((perfNow - this._anchorP) / 1000) * this._rate;
    }
    return this._t;
  }

  /** Re-anchor after a pause without pretending time stood still. */
  resync() {
    if (!this.audio.ctx) return;
    this._anchorT = this.audio.ctx.currentTime - this.startCtx;
    this._anchorP = performance.now();
    this._lastRaw = -1;
    this._rate = 1;
    this._t = this._anchorT;
  }

  /** Shift the whole timeline (used when pausing freezes the context). */
  shiftStart(deltaSec) {
    this.startCtx += deltaSec;
    this.resync();
  }
}
