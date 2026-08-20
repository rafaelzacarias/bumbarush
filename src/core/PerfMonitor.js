/**
 * Rolling frame-time monitor, adaptive quality director AND frame pacer.
 *
 * Two jobs, in this order of importance:
 *
 *  1. HOLD A CADENCE. A rhythm game is read off its worst frames, not its
 *     average ones: 52 fps of alternating 16 and 33 ms frames looks far worse
 *     than a locked 30, because the highway jerks several times a second while
 *     the audio it is glued to does not. So the loop presents on a fixed
 *     multiple of the panel's own refresh — full rate first, half rate if the
 *     device cannot hold it — and never in between. "60 or 30" is not a
 *     compromise, it is the point: an even cadence at half rate is legible, an
 *     uneven one at three quarters is not.
 *
 *  2. SPEND QUALITY TO STAY ON THE FAST CADENCE. Tiers come down BEFORE the
 *     cadence does — a thinner crowd costs the player less than half the frame
 *     rate. Only when the bottom tier still misses vsync do we halve it.
 *
 * Everything is judged on the 95th percentile of a rolling window, and every
 * decision empties that window: a tier or cadence change makes every sample
 * taken before it a measurement of a different game.
 */

const TIERS = ['low', 'med', 'high'];

/** Presented frames between decisions — ~0.75 s at 60 fps, ~1.5 s at 30. */
const WINDOW = 45;
/** Clean windows in a row before the director spends headroom on quality. */
const CLIMB_WINDOWS = 6;
/** Windows spent at half rate before the full rate is probed again. */
const PACE_RETRY = 20;
const PACE_RETRY_MAX = 320;
/** Panel rates a measurement is allowed to snap onto. */
const REFRESH_STEPS = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];

/**
 * Crowd counts are high because the Bumbódromo has to look full. They are also
 * the cheapest thing here to spend on: the crowd is one instanced draw of two
 * triangles each, and at this distance a person covers a few dozen pixels, so
 * even the top tier is a rounding error next to the particles and the bloom.
 * The instances are shuffled across the seating plan, so a lower tier thins the
 * whole stand evenly instead of emptying one end of it.
 */
export const TIER_PRESETS = {
  low: {
    tier: 'low',
    pixelRatioCap: 1.0,
    particleScale: 0.35,
    crowdCount: 2600,
    bloom: false,
    embers: 0.3,
    hudFps: 20,
  },
  med: {
    tier: 'med',
    pixelRatioCap: 1.5,
    particleScale: 0.65,
    crowdCount: 6000,
    bloom: false,
    embers: 0.7,
    hudFps: 30,
  },
  high: {
    tier: 'high',
    pixelRatioCap: 2.0,
    particleScale: 1.0,
    crowdCount: 99999,   // clamped to the full seating plan
    bloom: true,
    embers: 1.0,
    hudFps: 30,
  },
};

export class PerfMonitor {
  constructor(onTierChange, onPaceChange) {
    this.onTierChange = onTierChange;
    this.onPaceChange = onPaceChange;
    this.samples = new Float32Array(WINDOW);
    this.idx = 0;
    this.filled = 0;
    this._sorted = new Float32Array(WINDOW);

    this.fps = 60;
    this.frameMs = 16.6;
    this.p95 = 16.6;
    this.longFrames = 0;   // frames that missed their slot (jank counter)
    this.totalFrames = 0;

    /* ---- presentation cadence ----
       `baseStride` is how many vsyncs one frame may take at full rate: 1 on a
       60 Hz panel, 2 on 120 Hz. `paceStep` is the director's own halving on top
       of that. Their product is what the loop actually paces to. */
    this.pacing = true;
    this.refreshHz = 60;
    this.vsyncMs = 1000 / 60;
    this.baseStride = 1;
    this.paceStep = 1;
    this._lastPresent = 0;
    this._lastVsync = 0;
    this._rawLow = new Float32Array(5).fill(Infinity);   // shortest vsync gaps
    this._paceWait = PACE_RETRY;
    this._paceRetry = PACE_RETRY;
    this._paceProbing = false;
    this._paceFloor = 0;      // tier that failed to make full rate

    this.tierIndex = this._detectInitialTier();
    this.tier = TIERS[this.tierIndex];
    this.maxTierIndex = this.tierIndex;
    this.enabled = true;
    this.calibrated = false;
    this.measuredMs = 0;
    this.pinned = false;      // the player chose a tier by hand
    this._quality = 'auto';
    this._autoIndex = null;   // what the director would pick, kept while pinned

    this._badStreak = 0;
    this._goodStreak = 0;
    this._sinceDecision = 0;
    this._climbCooldown = CLIMB_WINDOWS;
    this._climbHold = 4;      // windows to sit still after a shift; grows on failure
    this._lastDir = 0;
  }

  _detectInitialTier() {
    const mem = navigator.deviceMemory || 4;
    const cores = navigator.hardwareConcurrency || 4;
    const dpr = window.devicePixelRatio || 1;
    const coarse = matchMedia('(pointer: coarse)').matches;
    let score = 0;
    if (mem >= 6) score += 2; else if (mem >= 4) score += 1;
    if (cores >= 8) score += 2; else if (cores >= 6) score += 1;
    if (!coarse) score += 2;              // desktop GPUs get headroom
    if (dpr > 2.5) score -= 1;            // very dense screens cost fill rate
    if (score >= 4) return 2;
    if (score >= 2) return 1;
    return 0;
  }

  /* ==================================================================== */
  /* cadence                                                              */
  /* ==================================================================== */

  /** Interval the loop is currently pacing to, in ms. */
  get frameIntervalMs() { return this.vsyncMs * this.baseStride * this.paceStep; }
  /** Nominal rate that interval works out to — 60, 30, 72, 45… */
  get targetFps() { return 1000 / this.frameIntervalMs; }
  /** True while the director is deliberately running at half rate. */
  get paced() { return this.paceStep > 1; }

  /**
   * Tell the pacer what the display actually does.
   *
   * Measured at boot rather than assumed, because the whole scheme is built on
   * multiples of the panel's period: a 120 Hz phone paced as if it were 60 Hz
   * would target 120 fps, fail, and reach 60 by the long road. We never present
   * faster than one frame per vsync, and on a fast panel we take the largest
   * stride that still clears 60 fps — 120 → 60, 144 → 72, 90 → 90.
   */
  setRefreshHz(hz) {
    if (!isFinite(hz) || hz < 24 || hz > 480) return;
    // Snap to a rate a panel actually runs at. Every estimate here comes from a
    // MINIMUM over jittered rAF timestamps, so it lands a couple of percent low
    // — a 120 Hz panel measures about 116 — and an exact division would then
    // read that as one vsync per frame and aim at 116 fps.
    for (const stepHz of REFRESH_STEPS) {
      if (Math.abs(hz - stepHz) <= stepHz * 0.05) { hz = stepHz; break; }
    }
    if (hz === this.refreshHz) return;
    this.refreshHz = hz;
    this.vsyncMs = 1000 / hz;
    this.baseStride = Math.max(1, Math.floor(hz / 60 + 0.06));
    this._resetWindow();
  }

  /**
   * Frame gate: true if this vsync is the one to draw.
   *
   * Measured from the LAST PRESENTED frame rather than against a running
   * schedule, so a hitch can never leave the loop owing frames it then tries to
   * catch up on — the cadence simply re-locks onto whichever vsync it landed
   * on. The half-vsync slack is what makes it lock at all: rAF timestamps
   * arrive a hair under the nominal period often enough that an exact
   * comparison would drop an extra frame every couple of seconds.
   *
   * @param {number} now rAF timestamp, ms
   */
  presentDue(now) {
    // Called on EVERY vsync, including the ones this cadence skips, so it is
    // the only place the panel's true period is visible once we stop drawing
    // on all of them. Five slots rather than one minimum: a callback that
    // arrives late and is followed by a catch-up one lands a couple of ms
    // behind its predecessor, and a strict minimum reads that as a fast panel.
    const raw = now - this._lastVsync;
    this._lastVsync = now;
    if (raw > 3 && raw < 60) {
      const lo = this._rawLow;
      if (raw < lo[4]) {
        let i = 4;
        while (i > 0 && lo[i - 1] > raw) { lo[i] = lo[i - 1]; i--; }
        lo[i] = raw;
      }
    }

    if (!this.pacing || this.baseStride * this.paceStep <= 1) {
      this._lastPresent = now;
      return true;
    }
    const since = now - this._lastPresent;
    if (since < 0 || since > 1000 || since >= this.frameIntervalMs - this.vsyncMs * 0.5) {
      this._lastPresent = now;
      return true;
    }
    return false;
  }

  /**
   * Pin the renderer to a tier, or hand it back to the director.
   *
   * A pin is not a ceiling: it switches the adaptive tier shifting off
   * entirely. A player who asks for ALTA and then watches it quietly settle
   * back to média has been overruled, not helped — and on a phone that is
   * exactly what would happen, because the device profile scores every iPhone
   * into the bottom tier no matter how well it actually renders.
   *
   * PACING IS NOT PINNED WITH IT. Holding a chosen tier is a promise about how
   * the game LOOKS; it is not a request to be shown an uneven 44 fps. If the
   * pinned tier cannot make vsync, the cadence still halves.
   *
   * @param {'auto'|'low'|'med'|'high'} name
   */
  setQuality(name) {
    if (name === this._quality) return this.tier;   // applySettings runs often
    this._quality = name;

    if (name === 'auto') {
      this.enabled = true;
      this.pinned = false;
      // whatever the boot measurement concluded; the profile if it never ran
      this.tierIndex = this._autoIndex ?? this._detectInitialTier();
    } else {
      const i = TIERS.indexOf(name);
      if (i < 0) return this.tier;
      this.enabled = false;
      this.pinned = true;
      this.tierIndex = i;
    }
    this.maxTierIndex = this.tierIndex;
    this.tier = TIERS[this.tierIndex];
    // A deliberate quality change invalidates everything the director learned:
    // give the full rate a fresh chance at the new cost.
    this._restartLadder();
    this.onTierChange?.(this.preset, this.tier);
    return this.tier;
  }

  forceTier(name) {
    const i = TIERS.indexOf(name);
    if (i < 0) return;
    this.tierIndex = i;
    this.maxTierIndex = i;
    this.tier = TIERS[i];
    this._resetWindow();
    this.onTierChange?.(this.preset, this.tier);
  }

  /**
   * Replace the guess with a measurement.
   *
   *  `deviceMemory` and `hardwareConcurrency` say nothing about the GPU, which
   *  is what actually decides whether this game holds 60. A phone with 8 cores
   *  and a weak Mali part will happily fail a tier the heuristic hands it. So
   *  we render real frames at boot and pick from the measured cost.
   *
   *  Thresholds target ~40% of the 16.67 ms budget at boot, leaving headroom for
   *  particle bursts, thermal throttling and the browser's own compositing.
   *
   *  @param {number} msPerFrame measured cost, 0 if measurement failed
   */
  calibrate(msPerFrame) {
    this.measuredMs = msPerFrame;
    if (!msPerFrame || !isFinite(msPerFrame) || msPerFrame <= 0) {
      this.calibrated = false;
      return this.tier;
    }
    const measured = msPerFrame < 3.2 ? 2 : msPerFrame < 7.0 ? 1 : 0;
    // Never let the measurement promote past what the device profile suggests
    // by more than one step: a cold GPU can flatter itself before it heats up.
    const i = Math.min(measured, this._detectInitialTier() + 1);
    this.calibrated = true;
    this._autoIndex = i;
    // A hand-picked tier outranks the measurement. Still recorded above, so
    // switching back to AUTO later lands on the measured answer rather than
    // re-deriving it from the profile alone.
    if (this.pinned) return this.tier;
    this.tierIndex = i;
    this.maxTierIndex = i;
    this.tier = TIERS[i];
    this._restartLadder();
    this.onTierChange?.(this.preset, this.tier);
    return this.tier;
  }

  get preset() { return TIER_PRESETS[this.tier]; }

  /** @param {number} dtMs interval since the previous PRESENTED frame, in ms */
  sample(dtMs) {
    // A 250 ms+ gap is not jank, it is a discontinuity: the tab was occluded,
    // the OS descheduled us, or a modal stole the compositor. Folding those
    // into the percentile would make the quality director downgrade a device
    // that is actually fine.
    if (dtMs > 250 || dtMs <= 0) return;

    this.totalFrames++;
    if (dtMs > this.frameIntervalMs * 1.45) this.longFrames++;

    this.samples[this.idx] = dtMs;
    this.idx = (this.idx + 1) % this.samples.length;
    if (this.filled < this.samples.length) this.filled++;

    // Cheap smoothed readouts every frame.
    this.frameMs += (dtMs - this.frameMs) * 0.08;
    this.fps = 1000 / Math.max(this.frameMs, 0.001);

    // Percentile + decisions once per window, not per frame.
    if (++this._sinceDecision < WINDOW || this.filled < WINDOW) return;
    this._sinceDecision = 0;

    const n = this.filled;
    const s = this._sorted.subarray(0, n);
    s.set(this.samples.subarray(0, n));
    s.sort();
    this.p95 = s[Math.min(n - 1, Math.floor(n * 0.95))];

    this._decide();
  }

  /**
   * Correct a wrong refresh assumption from the frames themselves.
   *
   * Nothing can present faster than the panel scans out, so the short gaps
   * between rAF callbacks in a window are the period. Read off every vsync
   * rather than off presented frames — at any stride above 1 those are a
   * multiple of it — and only acted on when it disagrees by a wide margin, so
   * ordinary timestamp jitter cannot walk the estimate.
   *
   * The two directions are NOT symmetrical. A gap SHORTER than the assumed
   * period is proof, because nothing can beat the panel. A gap longer than it
   * is only evidence if the frame is otherwise healthy: a loaded main thread
   * makes the browser coalesce callbacks, and believing that would halve the
   * target for the wrong reason and then never recover. The upward path exists
   * for one case — the window dragged onto a slower external display, where a
   * stride sized for 120 Hz would be pacing 60 Hz glass to 30.
   *
   * @returns {boolean} true if the estimate moved, which voids this window
   */
  _learnVsync(healthy) {
    const est = this._rawLow[4];
    this._rawLow.fill(Infinity);
    if (!(est > 3 && est < 60)) return false;
    const before = this.refreshHz;
    if (est < this.vsyncMs * 0.72) this.setRefreshHz(1000 / est);
    else if (healthy && est > this.vsyncMs * 1.45) this.setRefreshHz(1000 / est);
    return this.refreshHz !== before;
  }

  _decide() {
    const target = this.frameIntervalMs;
    const clean = this.p95 <= target * 1.08;
    if (this._learnVsync(clean)) return;   // different panel; this window is void
    // One missed vsync in twenty is not a tier change. Each decision owns a
    // fresh, non-overlapping window, so one GC or OS stall cannot be counted
    // again by the next decision and masquerade as sustained pressure.
    const missed = this.p95 > target * 1.20 + 1.0;
    if (this._climbCooldown > 0) this._climbCooldown--;

    if (missed) {
      this._goodStreak = 0;
      if (++this._badStreak < 2) return;
      this._badStreak = 0;
      if (this._paceProbing) this._paceDown(true);          // the probe failed
      else if (this.enabled && this.tierIndex > 0) this._shift(-1);
      else if (this.paceStep === 1) this._paceDown(false);
      return;
    }

    this._badStreak = 0;
    this._goodStreak = clean ? this._goodStreak + 1 : 0;

    if (this._paceProbing) {
      // Two clean windows at full rate is the probe passing. The retry delay
      // resets with it, so a later thermal dip is not punished with the
      // five-minute wait a run of failures had built up.
      if (this._goodStreak >= 2) {
        this._paceProbing = false;
        this._paceRetry = PACE_RETRY;
        this._goodStreak = 0;
      }
      return;
    }

    if (this.paceStep > 1 && clean && --this._paceWait <= 0) {
      this._paceUp();
      return;
    }

    // Climbing needs a clean run behind it. At half rate this is also how the
    // look comes back if _paceDown's restored tier had to be walked down again
    // against the 33 ms budget.
    if (this.enabled && this._goodStreak >= CLIMB_WINDOWS && this._climbCooldown <= 0
        && this.tierIndex < this.maxTierIndex) {
      this._shift(1);
    }
  }

  _shift(dir) {
    // A climb that has to be undone was a bad guess: wait four times as long
    // before guessing again, so a borderline device settles instead of
    // sawtoothing between two tiers for the whole toada.
    if (dir < 0 && this._lastDir > 0) this._climbHold = Math.min(240, this._climbHold * 4);
    this._lastDir = dir;
    this._climbCooldown = this._climbHold;
    this._resetWindow();
    this._setTier(this.tierIndex + dir);
  }

  _setTier(i) {
    const next = Math.max(0, Math.min(TIERS.length - 1, i));
    if (next === this.tierIndex) return;
    this.tierIndex = next;
    this.tier = TIERS[next];
    this.onTierChange?.(this.preset, this.tier);
  }

  _paceDown(fromProbe) {
    this._paceProbing = false;
    if (fromProbe) this._paceRetry = Math.min(PACE_RETRY_MAX, this._paceRetry * 4);
    else this._paceFloor = this.tierIndex;
    this.paceStep = 2;
    this._paceWait = this._paceRetry;
    this._resetWindow();
    /* Halving the rate roughly doubles the frame budget, which means every tier
       we spent on the way down here bought nothing in the end. Hand them back.
       30 fps of the full Bumbódromo is the game this was built to be; 30 fps of
       the phone tier would be paying for the frame rate twice. If it turns out
       not to fit either, the ordinary missed-frame path walks it back down
       from the top, this time against a 33 ms budget. */
    this._setTier(this.enabled ? this.maxTierIndex : this.tierIndex);
    this.onPaceChange?.(this.targetFps, true);
  }

  _paceUp() {
    this.paceStep = 1;
    this._paceProbing = true;
    this._resetWindow();
    // Probe the configuration that actually failed, not the one half rate
    // afforded: arriving back at full rate with the full crowd would fail
    // immediately and tell us nothing about whether the device has recovered.
    this._setTier(this.enabled ? this._paceFloor : this.tierIndex);
    this.onPaceChange?.(this.targetFps, false);
  }

  /** Every sample in the ring was taken under different conditions. Bin them. */
  _resetWindow() {
    this.idx = 0;
    this.filled = 0;
    this._sinceDecision = 0;
    this._badStreak = 0;
    this._goodStreak = 0;
    this._rawLow.fill(Infinity);
    this.frameMs = this.frameIntervalMs;
    this.p95 = this.frameIntervalMs;
    this._lastPresent = 0;
  }

  _restartLadder() {
    this.paceStep = 1;
    this._paceProbing = false;
    this._paceRetry = PACE_RETRY;
    this._paceWait = PACE_RETRY;
    this._paceFloor = this.tierIndex;
    this._climbHold = 4;
    this._climbCooldown = CLIMB_WINDOWS;
    this._lastDir = 0;
    this._resetWindow();
  }

  reset() {
    this.longFrames = 0;
    this.totalFrames = 0;
    this._restartLadder();
  }
}
