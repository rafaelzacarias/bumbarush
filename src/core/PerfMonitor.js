/**
 * Rolling frame-time monitor + adaptive quality director.
 *
 * Goal: hold a locked 60 FPS (16.67 ms). We watch a 90-frame window and use the
 * 95th percentile (not the mean) because a rhythm game is judged by its worst
 * frames, not its average ones.
 */

const TIERS = ['low', 'med', 'high'];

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
  constructor(onTierChange) {
    this.onTierChange = onTierChange;
    this.samples = new Float32Array(90);
    this.idx = 0;
    this.filled = 0;
    this._sorted = new Float32Array(90);

    this.fps = 60;
    this.frameMs = 16.6;
    this.p95 = 16.6;
    this.longFrames = 0;   // frames > 33ms since start (jank counter)
    this.totalFrames = 0;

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
    this._cooldown = 0;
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

  /**
   * Pin the renderer to a tier, or hand it back to the director.
   *
   * A pin is not a ceiling: it switches the adaptive shifting off entirely. A
   * player who asks for ALTA and then watches it quietly settle back to média
   * has been overruled, not helped — and on a phone that is exactly what would
   * happen, because the device profile scores every iPhone into the bottom
   * tier no matter how well it actually renders.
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
    this._badStreak = 0;
    this._goodStreak = 0;
    this.onTierChange?.(this.preset, this.tier);
    return this.tier;
  }

  forceTier(name) {
    const i = TIERS.indexOf(name);
    if (i < 0) return;
    this.tierIndex = i;
    this.maxTierIndex = i;
    this.tier = TIERS[i];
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
    this.onTierChange?.(this.preset, this.tier);
    return this.tier;
  }

  get preset() { return TIER_PRESETS[this.tier]; }

  /** @param {number} dtMs raw frame delta in ms */
  sample(dtMs) {
    // A 250 ms+ gap is not jank, it is a discontinuity: the tab was occluded,
    // the OS descheduled us, or a modal stole the compositor. Folding those
    // into the percentile would make the quality director downgrade a device
    // that is actually fine.
    if (dtMs > 250 || dtMs <= 0) return;

    this.totalFrames++;
    if (dtMs > 33.4) this.longFrames++;

    this.samples[this.idx] = dtMs;
    this.idx = (this.idx + 1) % this.samples.length;
    if (this.filled < this.samples.length) this.filled++;

    // Cheap smoothed readouts every frame.
    this.frameMs += (dtMs - this.frameMs) * 0.08;
    this.fps = 1000 / Math.max(this.frameMs, 0.001);

    // Percentile + tier decisions once per window, not per frame.
    if (this.idx !== 0 || this.filled < this.samples.length) return;

    const n = this.filled;
    const s = this._sorted.subarray(0, n);
    s.set(this.samples.subarray(0, n));
    s.sort();
    this.p95 = s[Math.min(n - 1, Math.floor(n * 0.95))];

    if (this._cooldown > 0) { this._cooldown--; return; }
    if (!this.enabled) return;

    if (this.p95 > 19.5) {
      this._badStreak++;
      this._goodStreak = 0;
      if (this._badStreak >= 2 && this.tierIndex > 0) this._shift(-1);
    } else if (this.p95 < 13.0) {
      this._goodStreak++;
      this._badStreak = 0;
      if (this._goodStreak >= 6 && this.tierIndex < this.maxTierIndex) this._shift(1);
    } else {
      this._badStreak = 0;
      this._goodStreak = 0;
    }
  }

  _shift(dir) {
    this.tierIndex = Math.max(0, Math.min(TIERS.length - 1, this.tierIndex + dir));
    this.tier = TIERS[this.tierIndex];
    this._badStreak = 0;
    this._goodStreak = 0;
    this._cooldown = 3; // ~270 frames of hysteresis
    this.onTierChange?.(this.preset, this.tier);
  }

  reset() {
    this.filled = 0;
    this.idx = 0;
    this.longFrames = 0;
    this.totalFrames = 0;
    this._badStreak = this._goodStreak = 0;
  }
}
