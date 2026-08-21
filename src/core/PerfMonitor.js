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
 *     rate. Only prolonged, severe loss after quality options are exhausted
 *     may halve it; a recoverable 45-55 fps burst remains at full cadence.
 *
 * The p95 remains a useful jank readout, but adaptive decisions use sustained
 * throughput across the whole window: a handful of OS scheduling misses must
 * not turn an otherwise smooth 58 fps run into a deliberate 30. Every decision
 * empties the window because a tier or cadence change makes the old samples a
 * measurement of a different game.
 */

const TIERS = ['low', 'med', 'high'];

/** Presented frames between decisions — ~0.75 s at 60 fps, ~1.5 s at 30. */
const WINDOW = 45;
/** Clean windows in a row before the director spends headroom on quality. */
const CLIMB_WINDOWS = 6;
/** Windows spent at half rate before the full rate is probed again. */
const PACE_RETRY = 20;
const PACE_RETRY_MAX = 320;
/** Throughput floors for quality pressure and the much costlier cadence cut. */
const QUALITY_FLOOR = 0.90;
const PACE_FLOOR = 0.65;
const PACE_BAD_WINDOWS = 8;
/** Panel rates a measurement is allowed to snap onto. */
const REFRESH_STEPS = [24, 30, 48, 50, 60, 72, 75, 90, 100, 120, 144, 165, 240];
const VSYNC_SAMPLES = 128;
const DIAGNOSTIC_BUCKET_MS = 5000;
const DIAGNOSTIC_BUCKETS = 120;
const DIAGNOSTIC_SAMPLES = 768;
const GPU_SAMPLE_STRIDE = 30;

function finite(value, digits = 2) {
  return Number.isFinite(value) ? +value.toFixed(digits) : null;
}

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
    this.windowFps = 60;
    this.windowLossPct = 0;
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
    this._rawGaps = new Float32Array(VSYNC_SAMPLES);
    this._rawGapCount = 0;
    this._rawGapIndex = 0;
    this._rawSorted = new Float32Array(VSYNC_SAMPLES);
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
    this._paceBadStreak = 0;
    this._goodStreak = 0;
    this._sinceDecision = 0;
    this._climbCooldown = CLIMB_WINDOWS;
    this._climbHold = 4;      // windows to sit still after a shift; grows on failure
    this._lastDir = 0;

    this._snapshotProvider = null;
    this._diagFrameGaps = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._diagWorkTotal = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._diagWorkLogic = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._diagWorkHud = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._diagWorkRender = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._diagGpu = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._diagSorted = new Float32Array(DIAGNOSTIC_SAMPLES);
    this._gpu = {
      supported: false,
      gl: null,
      ext: null,
      active: null,
      pending: [],
      frame: 0,
    };
    this._initDiagnostics();
  }

  _initDiagnostics() {
    this.longTaskSupported = !!globalThis.PerformanceObserver?.supportedEntryTypes?.includes('longtask');
    this._resetDiagnostics();

    if (this.longTaskSupported) {
      try {
        this._longTaskObserver = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            this._ensureDiagnosticClock(performance.now());
            this._diagLongTasks++;
            this._diagLongTaskMs += entry.duration;
            this._diagLongTaskMax = Math.max(this._diagLongTaskMax, entry.duration);
            this._diagTotals.longTasks++;
            this._diagTotals.longTaskMs += entry.duration;
            this._diagTotals.longTaskMax = Math.max(this._diagTotals.longTaskMax, entry.duration);
          }
        });
        this._longTaskObserver.observe({ type: 'longtask', buffered: true });
      } catch {
        this.longTaskSupported = false;
      }
    }

    this._onVisibilityChange = () => this._recordDiagnosticEvent('visibility', {
      state: document.visibilityState,
    });
    this._onPageHide = () => this._recordDiagnosticEvent('pagehide');
    this._onPageShow = (event) => this._recordDiagnosticEvent('pageshow', {
      persisted: !!event.persisted,
    });
    document.addEventListener('visibilitychange', this._onVisibilityChange);
    window.addEventListener('pagehide', this._onPageHide);
    window.addEventListener('pageshow', this._onPageShow);
  }

  _resetDiagnostics() {
    this._diagWallStartedAt = new Date().toISOString();
    this._diagStartedAt = null;
    this._diagLastNow = 0;
    this._diagHistory = [];
    this._diagEvents = [];
    this._diagTotals = {
      rafCallbacks: 0,
      presentedFrames: 0,
      pacedSkips: 0,
      missedVsyncs: 0,
      discontinuities: 0,
      longTasks: 0,
      longTaskMs: 0,
      longTaskMax: 0,
    };
    this._clearGpuQueries();
    this._resetDiagnosticBucket(0);
  }

  _resetDiagnosticBucket(now) {
    this._diagBucketStart = now;
    this._diagRafCallbacks = 0;
    this._diagPresentedFrames = 0;
    this._diagPacedSkips = 0;
    this._diagMissedVsyncs = 0;
    this._diagDiscontinuities = 0;
    this._diagRafGapMax = 0;
    this._diagFrameCount = 0;
    this._diagFrameMisses = 0;
    this._diagWorkCount = 0;
    this._diagGpuCount = 0;
    this._diagLongTasks = 0;
    this._diagLongTaskMs = 0;
    this._diagLongTaskMax = 0;
    this._diagStates = Object.create(null);
  }

  _ensureDiagnosticClock(now) {
    if (this._diagStartedAt !== null) return;
    this._diagStartedAt = now;
    this._diagLastNow = now;
    this._diagBucketStart = now;
  }

  _recordDiagnosticEvent(type, detail = {}) {
    const now = performance.now();
    this._ensureDiagnosticClock(now);
    this._diagEvents.push({
      atSec: finite((now - this._diagStartedAt) / 1000, 3),
      type,
      ...detail,
    });
    if (this._diagEvents.length > 80) this._diagEvents.shift();
  }

  _percentiles(source, count) {
    if (!count) return { samples: 0, p50: null, p95: null, max: null };
    const n = Math.min(count, source.length);
    const sorted = this._diagSorted.subarray(0, n);
    sorted.set(source.subarray(0, n));
    sorted.sort();
    return {
      samples: n,
      p50: finite(sorted[Math.min(n - 1, Math.floor(n * 0.50))]),
      p95: finite(sorted[Math.min(n - 1, Math.floor(n * 0.95))]),
      max: finite(sorted[n - 1]),
    };
  }

  _memorySnapshot() {
    const memory = performance.memory;
    if (!memory) return null;
    const mb = 1024 * 1024;
    return {
      usedMB: finite(memory.usedJSHeapSize / mb, 1),
      totalMB: finite(memory.totalJSHeapSize / mb, 1),
      limitMB: finite(memory.jsHeapSizeLimit / mb, 1),
    };
  }

  _contextSnapshot() {
    if (!this._snapshotProvider) return null;
    try {
      return this._snapshotProvider();
    } catch (error) {
      return { error: error?.message || String(error) };
    }
  }

  _summarizeDiagnosticBucket(end) {
    const durationMs = Math.max(1, end - this._diagBucketStart);
    return {
      startSec: finite((this._diagBucketStart - this._diagStartedAt) / 1000, 3),
      endSec: finite((end - this._diagStartedAt) / 1000, 3),
      durationSec: finite(durationMs / 1000, 3),
      deliveredFps: finite(this._diagPresentedFrames * 1000 / durationMs, 1),
      rafHz: finite(this._diagRafCallbacks * 1000 / durationMs, 1),
      raf: {
        callbacks: this._diagRafCallbacks,
        presented: this._diagPresentedFrames,
        pacedSkips: this._diagPacedSkips,
        missedVsyncs: this._diagMissedVsyncs,
        discontinuities: this._diagDiscontinuities,
        maxGapMs: finite(this._diagRafGapMax),
      },
      frameGapMs: {
        ...this._percentiles(this._diagFrameGaps, this._diagFrameCount),
        missedPct: this._diagFrameCount
          ? finite(this._diagFrameMisses * 100 / this._diagFrameCount, 1)
          : null,
      },
      cpuMs: {
        total: this._percentiles(this._diagWorkTotal, this._diagWorkCount),
        logic: this._percentiles(this._diagWorkLogic, this._diagWorkCount),
        hud: this._percentiles(this._diagWorkHud, this._diagWorkCount),
        renderSubmit: this._percentiles(this._diagWorkRender, this._diagWorkCount),
      },
      gpuMs: this._percentiles(this._diagGpu, this._diagGpuCount),
      longTasks: {
        supported: this.longTaskSupported,
        count: this._diagLongTasks,
        totalMs: finite(this._diagLongTaskMs),
        maxMs: finite(this._diagLongTaskMax),
      },
      states: { ...this._diagStates },
      memory: this._memorySnapshot(),
      context: this._contextSnapshot(),
    };
  }

  _rollDiagnosticBucket(now) {
    this._ensureDiagnosticClock(now);
    if (now - this._diagBucketStart < DIAGNOSTIC_BUCKET_MS) return;
    this._diagHistory.push(this._summarizeDiagnosticBucket(now));
    if (this._diagHistory.length > DIAGNOSTIC_BUCKETS) this._diagHistory.shift();
    this._resetDiagnosticBucket(now);
  }

  _recordRaf(now, rawGap, presented) {
    this._rollDiagnosticBucket(now);
    this._diagLastNow = now;
    this._diagRafCallbacks++;
    this._diagTotals.rafCallbacks++;
    if (presented) {
      this._diagPresentedFrames++;
      this._diagTotals.presentedFrames++;
    } else {
      this._diagPacedSkips++;
      this._diagTotals.pacedSkips++;
    }

    if (rawGap > 0 && rawGap <= 250) {
      this._diagRafGapMax = Math.max(this._diagRafGapMax, rawGap);
      const missed = Math.max(0, Math.round(rawGap / this.vsyncMs) - 1);
      this._diagMissedVsyncs += missed;
      this._diagTotals.missedVsyncs += missed;
    } else if (rawGap > 250) {
      this._diagDiscontinuities++;
      this._diagTotals.discontinuities++;
    }
  }

  setSnapshotProvider(provider) {
    this._snapshotProvider = typeof provider === 'function' ? provider : null;
  }

  attachRenderer(renderer) {
    this._clearGpuQueries();
    const gl = renderer?.getContext?.();
    const ext = gl?.getExtension?.('EXT_disjoint_timer_query_webgl2');
    this._gpu.gl = gl || null;
    this._gpu.ext = ext || null;
    this._gpu.supported = !!(gl && ext && gl.createQuery && gl.beginQuery);
    this._gpu.frame = 0;
    this._recordDiagnosticEvent('gpu-timer', { supported: this._gpu.supported });
  }

  _clearGpuQueries() {
    const gpu = this._gpu;
    if (!gpu?.gl) return;
    if (gpu.active) {
      try { gpu.gl.endQuery(gpu.ext.TIME_ELAPSED_EXT); } catch { /* context changed */ }
      try { gpu.gl.deleteQuery(gpu.active); } catch { /* context changed */ }
      gpu.active = null;
    }
    for (const query of gpu.pending) {
      try { gpu.gl.deleteQuery(query); } catch { /* context changed */ }
    }
    gpu.pending.length = 0;
  }

  _disableGpuTimer(reason) {
    this._clearGpuQueries();
    this._gpu.supported = false;
    this._recordDiagnosticEvent('gpu-timer-disabled', { reason });
  }

  _pollGpuQueries() {
    const gpu = this._gpu;
    if (!gpu.supported || !gpu.pending.length) return;
    try {
      if (gpu.gl.getParameter(gpu.ext.GPU_DISJOINT_EXT)) {
        this._clearGpuQueries();
        return;
      }
      while (gpu.pending.length
          && gpu.gl.getQueryParameter(gpu.pending[0], gpu.gl.QUERY_RESULT_AVAILABLE)) {
        const query = gpu.pending.shift();
        const elapsedNs = gpu.gl.getQueryParameter(query, gpu.gl.QUERY_RESULT);
        gpu.gl.deleteQuery(query);
        const elapsedMs = elapsedNs / 1e6;
        if (Number.isFinite(elapsedMs) && elapsedMs >= 0 && elapsedMs < 1000
            && this._diagGpuCount < this._diagGpu.length) {
          this._diagGpu[this._diagGpuCount++] = elapsedMs;
        }
      }
    } catch (error) {
      this._disableGpuTimer(error?.message || String(error));
    }
  }

  beginGpuFrame() {
    const gpu = this._gpu;
    this._pollGpuQueries();
    if (!gpu.supported || gpu.active || ++gpu.frame % GPU_SAMPLE_STRIDE !== 0) return;
    if (gpu.pending.length >= 4 || gpu.gl.isContextLost?.()) return;
    try {
      const query = gpu.gl.createQuery();
      gpu.gl.beginQuery(gpu.ext.TIME_ELAPSED_EXT, query);
      gpu.active = query;
    } catch (error) {
      this._disableGpuTimer(error?.message || String(error));
    }
  }

  endGpuFrame() {
    const gpu = this._gpu;
    if (!gpu.supported || !gpu.active) return;
    try {
      gpu.gl.endQuery(gpu.ext.TIME_ELAPSED_EXT);
      gpu.pending.push(gpu.active);
      gpu.active = null;
    } catch (error) {
      this._disableGpuTimer(error?.message || String(error));
    }
  }

  recordFrameWork(totalMs, logicMs, hudMs, renderSubmitMs, state = 'unknown') {
    if (!Number.isFinite(totalMs) || totalMs < 0) return;
    const i = this._diagWorkCount;
    if (i < this._diagWorkTotal.length) {
      this._diagWorkTotal[i] = totalMs;
      this._diagWorkLogic[i] = Math.max(0, logicMs || 0);
      this._diagWorkHud[i] = Math.max(0, hudMs || 0);
      this._diagWorkRender[i] = Math.max(0, renderSubmitMs || 0);
      this._diagWorkCount++;
    }
    this._diagStates[state] = (this._diagStates[state] || 0) + 1;
  }

  _environmentSnapshot() {
    const nav = navigator;
    const scr = globalThis.screen;
    const connection = nav.connection || nav.mozConnection || nav.webkitConnection;
    return {
      userAgent: nav.userAgent || null,
      platform: nav.platform || null,
      vendor: nav.vendor || null,
      language: nav.language || null,
      hardwareConcurrency: nav.hardwareConcurrency ?? null,
      deviceMemoryGB: nav.deviceMemory ?? null,
      maxTouchPoints: nav.maxTouchPoints ?? null,
      viewport: {
        width: window.innerWidth,
        height: window.innerHeight,
        devicePixelRatio: finite(window.devicePixelRatio || 1),
      },
      screen: scr ? {
        width: scr.width,
        height: scr.height,
        colorDepth: scr.colorDepth,
        orientation: scr.orientation?.type || null,
      } : null,
      displayMode: matchMedia('(display-mode: standalone)').matches ? 'standalone' : 'browser',
      visibility: document.visibilityState,
      connection: connection ? {
        effectiveType: connection.effectiveType || null,
        downlinkMbps: connection.downlink ?? null,
        rttMs: connection.rtt ?? null,
        saveData: connection.saveData ?? null,
      } : null,
    };
  }

  report(extra = {}) {
    const now = this._diagLastNow || performance.now();
    this._ensureDiagnosticClock(now);
    this._pollGpuQueries();
    const current = this._summarizeDiagnosticBucket(now);
    const buckets = [...this._diagHistory];
    if (current.raf.callbacks || current.cpuMs.total.samples || current.longTasks.count) {
      buckets.push(current);
    }
    return {
      schema: 1,
      generatedAt: new Date().toISOString(),
      sessionStartedAt: this._diagWallStartedAt,
      elapsedSec: finite((now - this._diagStartedAt) / 1000, 3),
      environment: this._environmentSnapshot(),
      support: {
        longTasks: this.longTaskSupported,
        jsHeap: !!performance.memory,
        gpuTimer: this._gpu.supported,
      },
      adaptive: {
        qualityPreference: this._quality,
        tier: this.tier,
        pinned: this.pinned,
        calibrated: this.calibrated,
        benchmarkMs: finite(this.measuredMs),
        refreshHz: finite(this.refreshHz, 1),
        targetFps: finite(this.targetFps, 1),
        paced: this.paced,
        frameIntervalMs: finite(this.frameIntervalMs),
        rollingFps: finite(this.fps, 1),
        rollingP95Ms: finite(this.p95),
        decisionFps: finite(this.windowFps, 1),
        decisionLossPct: finite(this.windowLossPct, 1),
      },
      totals: {
        ...this._diagTotals,
        longTaskMs: finite(this._diagTotals.longTaskMs),
        longTaskMax: finite(this._diagTotals.longTaskMax),
        sampledFrames: this.totalFrames,
        longFrames: this.longFrames,
        jankPct: this.totalFrames ? finite(this.longFrames * 100 / this.totalFrames, 1) : 0,
      },
      events: [...this._diagEvents],
      buckets,
      current: this._contextSnapshot(),
      ...extra,
    };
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
    // Snap to a rate a panel actually runs at. Browser timestamps land a few
    // percent either side of the nominal period, and an exact division would
    // otherwise turn a 120 Hz display into a continuously drifting target.
    for (const stepHz of REFRESH_STEPS) {
      if (Math.abs(hz - stepHz) <= stepHz * 0.05) { hz = stepHz; break; }
    }
    if (hz === this.refreshHz) return;
    const previousHz = this.refreshHz;
    this.refreshHz = hz;
    this.vsyncMs = 1000 / hz;
    this.baseStride = Math.max(1, Math.floor(hz / 60 + 0.06));
    this._resetWindow();
    this._recordDiagnosticEvent('refresh', {
      fromHz: finite(previousHz, 1),
      toHz: finite(hz, 1),
    });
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
    // on all of them. Keep the whole recent distribution: iOS can deliver a
    // late callback followed by several short catch-up timestamps, and those
    // outliers are not evidence that the page receives that faster cadence.
    const raw = this._lastVsync ? now - this._lastVsync : 0;
    this._lastVsync = now;
    if (raw > 3 && raw < 60) {
      this._rawGaps[this._rawGapIndex] = raw;
      this._rawGapIndex = (this._rawGapIndex + 1) % this._rawGaps.length;
      if (this._rawGapCount < this._rawGaps.length) this._rawGapCount++;
    }

    if (!this.pacing || this.baseStride * this.paceStep <= 1) {
      this._lastPresent = now;
      this._recordRaf(now, raw, true);
      return true;
    }
    const since = now - this._lastPresent;
    if (since < 0 || since > 1000 || since >= this.frameIntervalMs - this.vsyncMs * 0.5) {
      this._lastPresent = now;
      this._recordRaf(now, raw, true);
      return true;
    }
    this._recordRaf(now, raw, false);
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
    this._recordDiagnosticEvent('quality', { preference: name, tier: this.tier });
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
    this._recordDiagnosticEvent('tier-forced', { tier: this.tier });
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
    this._recordDiagnosticEvent('calibrated', {
      benchmarkMs: finite(msPerFrame),
      tier: this.tier,
    });
    return this.tier;
  }

  get preset() { return TIER_PRESETS[this.tier]; }
  get latestDiagnostic() { return this._diagHistory[this._diagHistory.length - 1] || null; }
  get diagnosticTotals() { return this._diagTotals; }
  get gpuTimerSupported() { return this._gpu.supported; }

  /** @param {number} dtMs interval since the previous PRESENTED frame, in ms */
  sample(dtMs) {
    // A 250 ms+ gap is not jank, it is a discontinuity: the tab was occluded,
    // the OS descheduled us, or a modal stole the compositor. Folding those
    // into the percentile would make the quality director downgrade a device
    // that is actually fine.
    if (dtMs > 250 || dtMs <= 0) return;

    this.totalFrames++;
    if (dtMs > this.frameIntervalMs * 1.45) this.longFrames++;

    if (this._diagFrameCount < this._diagFrameGaps.length) {
      this._diagFrameGaps[this._diagFrameCount++] = dtMs;
    }
    if (dtMs > this.frameIntervalMs * 1.45) this._diagFrameMisses++;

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
  * Read every rAF callback rather than only presented frames — at any stride
  * above 1 those are a multiple of the callback period. The estimate is the
  * median of a healthy window. This matters on iOS, which can follow one late
  * callback with several short catch-up timestamps: the old five-shortest
  * estimator mistook those outliers for a 90 Hz display even while the page
  * was receiving a sustained 60 callbacks per second.
   *
  * Requiring the presented cadence to be healthy protects both directions. A
  * loaded main thread coalesces callbacks into longer gaps; learning from that
  * pressure would lower the target for the wrong reason and hide the problem.
  * A truly faster display supplies short gaps for most of the window, while a
  * move to a slower display supplies consistently longer ones.
   *
   * @returns {boolean} true if the estimate moved, which voids this window
   */
  _learnVsync(healthy) {
    const n = this._rawGapCount;
    if (!healthy || n < 20) {
      this._rawGapCount = 0;
      this._rawGapIndex = 0;
      return false;
    }
    const sorted = this._rawSorted.subarray(0, n);
    sorted.set(this._rawGaps.subarray(0, n));
    sorted.sort();
    const est = sorted[n >> 1];
    this._rawGapCount = 0;
    this._rawGapIndex = 0;
    if (!(est > 3 && est < 60)) return false;
    const before = this.refreshHz;
    if (est < this.vsyncMs * 0.72) this.setRefreshHz(1000 / est);
    else if (est > this.vsyncMs * 1.45) this.setRefreshHz(1000 / est);
    return this.refreshHz !== before;
  }

  _decide() {
    const target = this.frameIntervalMs;
    let elapsed = 0;
    let missingSlots = 0;
    for (let i = 0; i < this.filled; i++) {
      const dt = this.samples[i];
      elapsed += dt;
      missingSlots += Math.max(0, Math.round(dt / target) - 1);
    }
    this.windowFps = elapsed > 0 ? this.filled * 1000 / elapsed : this.targetFps;
    this.windowLossPct = missingSlots * 100 / Math.max(1, this.filled + missingSlots);

    const targetFps = this.targetFps;
    const clean = this.windowFps >= targetFps * QUALITY_FLOOR;
    if (this._learnVsync(clean)) return;   // different panel; this window is void
    // A percentile answers "did several frames miss?", not "can this device
    // sustain the cadence?" Three ordinary 33 ms callbacks make p95=33 in a
    // 45-frame window even when the other 42 frames arrive at 60 Hz. On iOS
    // that classified a measured 58 fps run as failed and made the pacer itself
    // cut it to 30. Whole-window throughput distinguishes sparse scheduling
    // noise from a renderer that is genuinely delivering 45-50 fps.
    const pressured = this.windowFps < targetFps * QUALITY_FLOOR;
    const cannotHoldCadence = this.windowFps < targetFps * PACE_FLOOR;
    this._paceBadStreak = cannotHoldCadence ? this._paceBadStreak + 1 : 0;
    if (this._climbCooldown > 0) this._climbCooldown--;

    if (this._paceProbing) {
      if (cannotHoldCadence) {
        this._goodStreak = 0;
        if (this._paceBadStreak >= PACE_BAD_WINDOWS) this._paceDown(true);
      } else if (++this._goodStreak >= 2) {
        // A recovered 45-55 fps is still materially smoother than forcing 30.
        // Accept the probe unless full cadence is severely and persistently
        // unavailable; quality adaptation can handle lesser pressure.
        this._paceProbing = false;
        this._paceRetry = PACE_RETRY;
        this._goodStreak = 0;
      }
      return;
    }

    if (pressured) {
      this._goodStreak = 0;
      if (++this._badStreak >= 2) {
        this._badStreak = 0;
        if (this.enabled && this.tierIndex > 0) {
          this._shift(-1);
          return;
        }
      }
      if (cannotHoldCadence && this._paceBadStreak >= PACE_BAD_WINDOWS
          && this.paceStep === 1) this._paceDown(false);
      return;
    }

    this._badStreak = 0;
    this._goodStreak = clean ? this._goodStreak + 1 : 0;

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
    this._recordDiagnosticEvent('tier', { tier: this.tier });
  }

  _paceDown(fromProbe) {
    const triggerFps = this.windowFps;
    const triggerLossPct = this.windowLossPct;
    const triggerP95Ms = this.p95;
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
    this._recordDiagnosticEvent('pace', {
      targetFps: finite(this.targetFps, 1),
      reason: fromProbe ? 'probe-failed' : 'missed-frames',
      triggerFps: finite(triggerFps, 1),
      triggerLossPct: finite(triggerLossPct, 1),
      triggerP95Ms: finite(triggerP95Ms),
    });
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
    this._recordDiagnosticEvent('pace-probe', { targetFps: finite(this.targetFps, 1) });
  }

  /** Every sample in the ring was taken under different conditions. Bin them. */
  _resetWindow() {
    this.idx = 0;
    this.filled = 0;
    this._sinceDecision = 0;
    this._badStreak = 0;
    this._paceBadStreak = 0;
    this._goodStreak = 0;
    this._rawGapCount = 0;
    this._rawGapIndex = 0;
    this.frameMs = this.frameIntervalMs;
    this.p95 = this.frameIntervalMs;
    this.windowFps = this.targetFps;
    this.windowLossPct = 0;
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
    this._lastVsync = 0;
    this._resetDiagnostics();
  }
}
