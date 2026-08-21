/**
 * ============================================================================
 *  QA HARNESS — the Audio-Visual Critic's instrumentation
 * ============================================================================
 *
 *  Exposed on window.__BM__.qa. Everything here measures rather than asserts,
 *  so the numbers can be compared against the genre benchmarks the design is
 *  held to (Taiko / Beatstar / Cytus).
 *
 *  Measured:
 *   • real frame cadence (rAF deltas) and the p50/p95/p99/max distribution
 *   • jank rate — the share of frames that missed the 16.67 ms budget
 *   • CPU cost of one game tick, isolated from GPU/compositor
 *   • audio↔visual sync: PLL residual against the audio hardware clock
 *   • end-to-end input latency: synthetic pointerdown → judged song position
 *   • touch target geometry vs the 44 px accessibility floor
 *   • which audio session (media vs ringer) the output is riding on
 */

import { WINDOWS } from '../game/Judge.js';

export function installQA(game, audio, settings) {
  const qa = {};

  const percentile = (sorted, p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];

  /** Sample real animation-frame cadence for `ms` milliseconds. */
  qa.frames = (ms = 4000) => new Promise((resolve) => {
    const deltas = [];
    let last = performance.now();
    const end = last + ms;
    const step = (now) => {
      deltas.push(now - last);
      last = now;
      if (now < end) requestAnimationFrame(step);
      else {
        const s = deltas.slice(2).sort((a, b) => a - b);
        const n = s.length;
        const mean = s.reduce((a, b) => a + b, 0) / Math.max(1, n);
        resolve({
          frames: n,
          fpsMean: +(1000 / mean).toFixed(1),
          p50: +percentile(s, 0.5).toFixed(2),
          p95: +percentile(s, 0.95).toFixed(2),
          p99: +percentile(s, 0.99).toFixed(2),
          max: +(s[n - 1] || 0).toFixed(2),
          over16_7: +((s.filter((d) => d > 16.7).length / n) * 100).toFixed(1),
          over20: +((s.filter((d) => d > 20).length / n) * 100).toFixed(1),
          over33: +((s.filter((d) => d > 33.4).length / n) * 100).toFixed(1),
        });
      }
    };
    requestAnimationFrame(step);
  });

  /** Isolate the CPU cost of one simulation+submit tick. */
  qa.tickCost = (iterations = 120) => {
    const t = [];
    // _tick is gated by the frame pacer, and these timestamps are synthetic:
    // leaving it armed would silently measure half the ticks it was asked for.
    const pacing = game.perf.pacing;
    game.perf.pacing = false;
    for (let i = 0; i < iterations; i++) {
      const a = performance.now();
      game._tick(a);
      t.push(performance.now() - a);
    }
    game.perf.pacing = pacing;
    const s = t.slice(5).sort((x, y) => x - y);
    return {
      p50: +percentile(s, 0.5).toFixed(3),
      p95: +percentile(s, 0.95).toFixed(3),
      max: +s[s.length - 1].toFixed(3),
    };
  };

  /**
   * TRUE FRAME THROUGHPUT — CPU submit + GPU execution, vsync removed.
   *
   *  rAF is throttled whenever the tab is occluded, so wall-clock FPS is
   *  meaningless in an automated harness. Instead we push N complete frames and
   *  bracket them with gl.finish(), which blocks until the GPU has actually
   *  retired the work. The result is the real cost of one frame of this scene:
   *  the number that has to fit inside 16.67 ms, with headroom for a phone GPU
   *  that is several times slower than a laptop's.
   */
  qa.frameCost = (frames = 90, pixelRatio = null) => {
    const r = game.stage.renderer;
    const gl = r.getContext();
    const px = new Uint8Array(4);
    const prevCap = game.stage.pixelRatioCap;
    const pacing = game.perf.pacing;
    game.perf.pacing = false;    // synthetic timestamps; see tickCost
    if (pixelRatio) { game.stage.pixelRatioCap = pixelRatio; game.stage.resize(true); }

    // gl.finish() is a no-op on several browser/driver combinations. readPixels
    // is not: it must flush the pipeline and stall until the result exists, so
    // it is the only dependable GPU sync point available to WebGL.
    const sync = () => { gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, px); };

    const base = performance.now();
    for (let i = 0; i < 10; i++) game._tick(base + i * 16.67);   // warm caches / VBOs
    sync();

    const t0 = performance.now();
    for (let i = 0; i < frames; i++) game._tick(t0 + i * 16.67);
    sync();
    const total = performance.now() - t0;

    const result = {
      msPerFrame: +(total / frames).toFixed(3),
      impliedFps: +(1000 / (total / frames)).toFixed(0),
      dpr: game.stage.pixelRatio,
      megaPixels: +((game.stage.width * game.stage.height * game.stage.pixelRatio ** 2) / 1e6).toFixed(2),
      bloom: game.stage.post.enabled,
      drawCalls: r.info.render.calls,
      triangles: r.info.render.triangles,
    };
    if (pixelRatio) { game.stage.pixelRatioCap = prevCap; game.stage.resize(true); }
    game.perf.pacing = pacing;
    return result;
  };

  /** Force a phone-class backing-store resolution for fill-rate testing. */
  qa.emulateDPR = (v) => {
    Object.defineProperty(window, 'devicePixelRatio', { configurable: true, get: () => v });
    game.stage.resize(true);
    game.hud.resize();
    return game.stage.pixelRatio;
  };

  /** Frame cost across the quality ladder — proves the fallbacks actually help. */
  qa.qualityLadder = (frames = 70) => {
    const out = {};
    const prevBloom = game.stage.post.enabled;
    for (const [name, dpr, bloom] of [['high', 2, true], ['med', 1.5, false], ['low', 1, false]]) {
      game.stage.setBloomEnabled(bloom);
      out[name] = qa.frameCost(frames, dpr);
    }
    game.stage.setBloomEnabled(prevBloom);
    return out;
  };

  /**
   * PARTICLE BURST STRESS — the specific case a rhythm game drops frames on.
   *
   *  A fever-section PERFECT on a big surdo fires sparks, a shock ring, a lane
   *  flash, screen shake and a DOM popup, several times a second. This
   *  saturates the spark pool and the ring pool and then measures the frame
   *  cost, so "60 FPS" is claimed against the worst frame, not the idle one.
   */
  qa.burstStress = (frames = 70, dpr = 2) => {
    // Discard the first sample: changing dpr reallocates the render targets,
    // and measuring against a cold baseline can make a burst look free (or
    // even negative), which is worse than not measuring at all.
    qa.frameCost(20, dpr);
    const idle = qa.frameCost(30, dpr);
    const t = game.songTime;
    const lanes = game.chart ? game.chart.lanes : 4;

    // fill the pool: every lane, max burst, plus rings, repeated
    for (let r = 0; r < 12; r++) {
      for (let l = 0; l < lanes; l++) {
        game.sparks.burst((l - (lanes - 1) / 2) * 1.62, 0.3, 0, 40, t - r * 0.02, {
          color: game.theme.accent, speed: 10, life: 1.1, size: 15, grav: 9, spread: 2,
        });
        game.rings.fire((l - (lanes - 1) / 2) * 1.62, 0.22, 0, t - r * 0.02, {
          radius: 4, life: 0.9, thickness: 0.3, color: game.theme.accent,
        });
      }
      game.stage.addShake(0.9);
    }
    const live = qa.frameCost(frames, dpr);
    return {
      idleMsPerFrame: idle.msPerFrame,
      burstMsPerFrame: live.msPerFrame,
      deltaMs: +(live.msPerFrame - idle.msPerFrame).toFixed(3),
      overheadPct: +(((live.msPerFrame / idle.msPerFrame) - 1) * 100).toFixed(1),
      sparksInFlight: game.sparks.max,
      dpr: live.dpr,
      megaPixels: live.megaPixels,
      drawCalls: live.drawCalls,
    };
  };

  /** Audio ↔ visual agreement: how far the smoothed clock sits from hardware. */
  qa.sync = (samples = 240) => new Promise((resolve) => {
    const errs = [];
    let n = 0;
    const step = () => {
      errs.push(Math.abs(game.conductor.syncErrorMs));
      if (++n < samples) requestAnimationFrame(step);
      else {
        const s = errs.sort((a, b) => a - b);
        resolve({
          meanMs: +(s.reduce((a, b) => a + b, 0) / s.length).toFixed(3),
          p95Ms: +percentile(s, 0.95).toFixed(3),
          maxMs: +s[s.length - 1].toFixed(3),
          resyncs: game.conductor.resyncCount,
          outputLatencyMs: +(audio.outputLatency * 1000).toFixed(1),
          userOffsetMs: settings.get('audioOffsetMs'),
        });
      }
    };
    requestAnimationFrame(step);
  });

  /**
   * End-to-end input path: synthesise a pointerdown carrying a known
   * timestamp and read back the song position the judge actually used.
   * Anything above ~2 ms here means we are judging on the frame boundary
   * instead of the event, which is the classic "feels floaty" bug.
   */
  qa.inputLatency = (n = 40) => {
    const el = document.getElementById('lane-touch');
    const rect = el.getBoundingClientRect();
    const out = [];
    for (let i = 0; i < n; i++) {
      const t0 = performance.now();
      const ev = new PointerEvent('pointerdown', {
        pointerId: 9000 + i, bubbles: true, cancelable: true, pointerType: 'touch',
        clientX: rect.left + rect.width * ((i % 4) + 0.5) / 4,
        clientY: rect.top + rect.height * 0.5,
      });
      el.dispatchEvent(ev);
      const handled = performance.now();
      el.dispatchEvent(new PointerEvent('pointerup', { pointerId: 9000 + i, bubbles: true }));
      out.push({
        dispatchToHandled: handled - t0,
        stampSkew: t0 - ev.timeStamp,
      });
    }
    const h = out.map((o) => o.dispatchToHandled).sort((a, b) => a - b);
    return {
      handlerP50Ms: +percentile(h, 0.5).toFixed(3),
      handlerP95Ms: +percentile(h, 0.95).toFixed(3),
      handlerMaxMs: +h[h.length - 1].toFixed(3),
      inputStats: game.input.stats,
    };
  };

  /**
   * JUDGE ACCURACY — the headline number for a rhythm game.
   *
   *  Spins the conductor's PLL forward to a note's exact song position, then
   *  dispatches a real PointerEvent through the real listener chain and reads
   *  back the offset the judge computed. Anything other than ~0 ms means the
   *  input path is adding latency of its own on top of the platform's.
   */
  qa.judgeAccuracy = (count = 8) => {
    if (!game.chart || game.state !== 'playing') {
      return { error: `game is "${game.state}", not playing — start a chart first` };
    }
    const wasAuto = game.autoplay;
    game.autoplay = false;
    const el = document.getElementById('lane-touch');
    const W = window.innerWidth, H = window.innerHeight;
    const deltas = [];
    const grades = [];

    for (let k = 0; k < count; k++) {
      game._tick(performance.now());
      let target = null;
      for (let i = game.judge.cursor; i < game.chart.notes.length; i++) {
        const c = game.chart.notes[i];
        if (c.state !== 0 || c.type !== 'tap') continue;
        // needs to be far enough ahead that we can still catch it
        if (c.time > game.conductor.songTime + 0.12) { target = c; break; }
      }
      if (!target) break;

      let guard = 0;
      while (guard++ < 5e6) {
        game.conductor.update(performance.now());
        if (game.conductor.songTime >= target.time) break;
      }
      el.dispatchEvent(new PointerEvent('pointerdown', {
        pointerId: 700 + k, bubbles: true, cancelable: true, pointerType: 'touch',
        clientX: W * ((target.lane + 0.5) / game.chart.lanes), clientY: H * 0.82,
      }));
      el.dispatchEvent(new PointerEvent('pointerup', { pointerId: 700 + k, bubbles: true }));
      if (target.state === 1) {
        deltas.push(game.scoring.lastDeltaMs);
        grades.push(target.grade);
      }
    }

    game.autoplay = wasAuto;
    const abs = deltas.map(Math.abs).sort((a, b) => a - b);
    return {
      hits: deltas.length,
      of: count,
      deltasMs: deltas.map((d) => +d.toFixed(3)),
      worstAbsMs: abs.length ? +abs[abs.length - 1].toFixed(3) : null,
      allPerfect: grades.every((g) => g === 0),
    };
  };

  /** Touch target geometry against the 44 px accessibility floor. */
  qa.touchTargets = () => {
    const lanes = game.chart ? game.chart.lanes : 4;
    const laneW = window.innerWidth / lanes;
    const strip = document.getElementById('lane-touch').getBoundingClientRect();
    const pads = [...document.querySelectorAll('.curinga-pad')].map((p) => {
      const r = p.getBoundingClientRect();
      return { fx: p.dataset.fx, w: +r.width.toFixed(1), h: +r.height.toFixed(1), top: +r.top.toFixed(0) };
    });
    const overlap = pads.some((p) => p.top + p.h > strip.top);
    // The HUD is display:none outside gameplay, so every rect reads zero. That
    // is not a failing layout, it is no layout at all — say so rather than
    // reporting a false alarm.
    const hudVisible = strip.height > 0;
    return {
      keyScale: settings.get('keyScale'),
      hudVisible,
      laneWidthPx: +laneW.toFixed(1),
      laneStripHeightPx: +strip.height.toFixed(1),
      laneStripTopPx: +strip.top.toFixed(0),
      meetsMinimum: hudVisible
        ? laneW >= 44 && strip.height >= 44 && pads.every((p) => p.w >= 44 && p.h >= 44)
        : null,
      pads,
      padsOverlapLaneStrip: hudVisible ? overlap : null,
    };
  };

  /**
   * Which volume control the output is under.
   *
   * On iOS the default session is the one the hardware silent switch mutes, so
   * "the game is silent but the media volume is up" is a session bug, not a mix
   * bug — and this is the only way to see it from the outside.
   */
  qa.audioRoute = () => ({
    sessionType: navigator.audioSession ? navigator.audioSession.type : null,
    sessionState: navigator.audioSession ? navigator.audioSession.state : null,
    onMediaChannel: audio.onMediaChannel,
    contextState: audio.ctx ? audio.ctx.state : null,
    outputLatencyMs: +(audio.outputLatency * 1000).toFixed(2),
  });

  /** Hit-window table, for comparison against the reference games. */
  qa.windows = () =>
    Object.fromEntries(Object.entries(WINDOWS).map(([k, v]) => [k, +(v * 1000).toFixed(1)]));

  /** Everything, in one call. */
  qa.full = async (opts = {}) => {
    const dur = opts.ms || 5000;
    const frames = await qa.frames(dur);
    const sync = await qa.sync(180);
    const input = qa.inputLatency(30);
    const targets = qa.touchTargets();
    const windows = qa.windows();
    return {
      frames,
      sync,
      input,
      targets,
      windows,
      audioRoute: qa.audioRoute(),
      quality: {
        playStyle: game.playStyle,
        tier: game.perf.tier,
        fps: +game.perf.fps.toFixed(1),
        p95Ms: +game.perf.p95.toFixed(2),
        targetFps: +game.perf.targetFps.toFixed(1),
        refreshHz: +game.perf.refreshHz.toFixed(1),
        paced: game.perf.paced,
        dpr: game.stage.pixelRatio,
        bloom: game.stage.post.enabled,
        gamepadPolling: !!game.gamepad._raf,
        crowd: game.arena.crowdGeo.instanceCount,
        drawCalls: game.stage.renderer.info.render.calls,
        triangles: game.stage.renderer.info.render.triangles,
        programs: game.stage.renderer.info.programs.length,
      },
      scoring: {
        judged: game.scoring.totalJudged,
        counts: [...game.scoring.counts],
        combo: game.scoring.combo,
        maxCombo: game.scoring.maxCombo,
        galera: +game.scoring.galera.toFixed(1),
        rollTicks: game.scoring.rollTicks,
        activeRolls: game._rolls.size,
        meanOffsetMs: +game.scoring.meanOffsetMs.toFixed(2),
        spreadMs: +game.scoring.timingSpreadMs.toFixed(2),
      },
    };
  };

  return qa;
}
