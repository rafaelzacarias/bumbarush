import { clamp, median } from '../core/MathUtils.js';

const $ = (id) => document.getElementById(id);

/**
 * ============================================================================
 *  LATENCY CALIBRATION — interactive 12-beat surdo tap calibrator
 * ============================================================================
 *
 *  Schedules 24 beats of surdo + agogô on the WebAudio clock, records pointer
 *  timestamps against the speaker-adjusted beat arrival times, and computes
 *  the median offset.
 */
export function createCalibrationController({ audio, haptics, settings, analytics, getGame, showScreen }) {
  let cal = null;

  function finish() {
    if (!cal || cal.done) return;
    cal.done = true;
    cancelAnimationFrame(cal.raf);
    if (cal.deltas.length >= 4) $('cal-apply').disabled = false;
  }

  function stop() {
    if (!cal) return;
    cancelAnimationFrame(cal.raf);
    $('cal-tap').removeEventListener('pointerdown', cal.handler);
    $('calibrate').removeEventListener('pointerdown', cal.handler);
    cal = null;
  }

  async function start() {
    showScreen('calibrate');
    await audio.resume();

    const period = 0.6;
    const count = 24;
    const startCtx = audio.now + 1.0;
    const perfAtCtx0 = performance.now();
    const beats = [];
    for (let i = 0; i < count; i++) {
      const when = startCtx + i * period;
      audio.play('surdo1', { when, gain: 0.95, pan: 1 });
      if (i % 4 === 0) audio.play('agogo', { when, gain: 0.4, pan: 2 });
      // wall-clock instant the player will HEAR this beat
      beats.push(perfAtCtx0 + (when - audio.now) * 1000 + audio.outputLatency * 1000);
    }

    cal = {
      beats,
      deltas: [],
      raf: 0,
      done: false,
      endsAt: performance.now() + (count * period + 1.4) * 1000,
    };
    $('cal-count').textContent = '0';
    $('cal-avg').textContent = '—';
    $('cal-apply').disabled = true;

    const dot = $('cal-dot');
    const loop = () => {
      if (!cal) return;
      cal.raf = requestAnimationFrame(loop);
      const now = performance.now();
      let nearest = Infinity;
      for (const b of cal.beats) {
        const d = Math.abs(now - b);
        if (d < nearest) nearest = d;
      }
      if (nearest < 60 && !dot.classList.contains('pulse')) {
        dot.classList.add('pulse');
        setTimeout(() => dot.classList.remove('pulse'), 340);
      }
      if (now > cal.endsAt) finish();
    };
    cal.raf = requestAnimationFrame(loop);

    const surface = $('cal-tap');
    cal.handler = (e) => {
      e.preventDefault();
      if (!cal || cal.done) return;
      const t = typeof e.timeStamp === 'number' && Math.abs(e.timeStamp - performance.now()) < 4000
        ? e.timeStamp : performance.now();
      let best = Infinity;
      for (const b of cal.beats) {
        const d = t - b;
        if (Math.abs(d) < Math.abs(best)) best = d;
      }
      if (Math.abs(best) > 280) return;   // clearly not aimed at a beat
      cal.deltas.push(best);
      $('cal-count').textContent = Math.min(12, cal.deltas.length);
      const med = median(cal.deltas);
      $('cal-avg').textContent = `${med > 0 ? '+' : ''}${med.toFixed(0)} ms`;
      haptics.hit(0, false);
      if (cal.deltas.length >= 12) {
        $('cal-apply').disabled = false;
      }
    };
    surface.addEventListener('pointerdown', cal.handler, { passive: false });
    $('calibrate').addEventListener('pointerdown', cal.handler, { passive: false });
  }

  function apply() {
    if (!cal || cal.deltas.length < 4) return;
    const med = median(cal.deltas);
    const next = clamp(Math.round(settings.get('audioOffsetMs') + med), -300, 300);
    settings.set('audioOffsetMs', next);
    analytics.capture('calibration_completed', {
      sample_count: cal.deltas.length,
      measured_offset_ms: Math.round(med),
      applied_offset_ms: next,
    });
    $('opt-offset').value = next;
    $('opt-offset-val').textContent = `${next > 0 ? '+' : ''}${next} ms`;
    getGame()?.applySettings();
    stop();
    showScreen('menu');
  }

  return { start, stop, apply };
}
