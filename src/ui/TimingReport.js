import { clamp, median } from '../core/MathUtils.js';
import { t } from '../core/I18n.js';

const $ = (id) => document.getElementById(id);

/**
 * ============================================================================
 *  TIMING REPORT — post-run hit offset histogram & one-tap calibration
 * ============================================================================
 *
 *  If a player's hit offsets cluster consistently off-centre, that is an
 *  uncalibrated device rather than a skill problem. We compute the median
 *  (robust against panic taps) and offer it as a one-tap audio offset
 *  adjustment on the results screen.
 */
export function drawTimingReport(scoring, settings, game) {
  const box = $('res-timing');
  const h = scoring.deltaHistory;
  const btn = $('res-calib');
  btn.hidden = true;

  if (h.length < 8) { box.hidden = true; return; }
  box.hidden = false;

  const med = median(h);
  const sd = scoring.timingSpreadMs;
  $('res-spread').textContent = `σ ${sd.toFixed(0)} ms`;

  const cv = $('res-hist');
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const W = cv.clientWidth || 320, H = 75;
  cv.width = Math.floor(W * dpr);
  cv.height = Math.floor(H * dpr);
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);

  const RANGE = 185;               // the miss window, i.e. the full playable span
  const BINS = 41;
  const bins = new Int32Array(BINS);
  for (const d of h) {
    const u = clamp((d + RANGE) / (RANGE * 2), 0, 0.9999);
    bins[Math.floor(u * BINS)]++;
  }
  let peak = 1;
  for (const b of bins) if (b > peak) peak = b;

  const style = getComputedStyle(document.body);
  const c1 = style.getPropertyValue('--side-1').trim() || '#ff2d3e';

  // judgement bands behind the bars
  const toX = (ms) => ((ms + RANGE) / (RANGE * 2)) * W;
  // full-width baseline so the ±185 ms axis is legible even when every hit
  // lands inside the middle third
  c.fillStyle = 'rgba(255,255,255,.07)';
  c.fillRect(0, H - 15, W, 1);
  c.fillStyle = 'rgba(255,255,255,.05)';
  c.fillRect(toX(-92), 0, toX(92) - toX(-92), H - 14);
  c.fillStyle = 'rgba(255,243,176,.10)';
  c.fillRect(toX(-48), 0, toX(48) - toX(-48), H - 14);

  // bars
  const bw = W / BINS;
  for (let i = 0; i < BINS; i++) {
    if (!bins[i]) continue;
    const bh = (bins[i] / peak) * (H - 20);
    const centre = (i + 0.5) / BINS * (RANGE * 2) - RANGE;
    const a = Math.abs(centre);
    c.fillStyle = a <= 48 ? '#fff3b0' : a <= 92 ? '#9ff5c6' : '#b9c6ff';
    c.fillRect(i * bw + 0.5, H - 14 - bh, bw - 1, bh);
  }

  // centre line + median marker
  c.fillStyle = 'rgba(255,255,255,.75)';
  c.fillRect(toX(0) - 0.5, 0, 1, H - 12);
  c.fillStyle = c1;
  c.fillRect(toX(clamp(med, -RANGE, RANGE)) - 1, 0, 2, H - 12);

  c.fillStyle = 'rgba(255,255,255,.42)';
  c.font = '9px system-ui, sans-serif';
  c.textAlign = 'left';
  c.fillText(t('timing.early'), 2, H - 3);
  c.textAlign = 'right';
  c.fillText(t('timing.late'), W - 2, H - 3);
  c.textAlign = 'center';
  c.fillText('0', toX(0), H - 3);

  const dir = t(med > 0 ? 'timing.behind' : 'timing.ahead');
  if (Math.abs(med) >= 12) {
    $('res-hint').innerHTML = t('timing.hint', {
      amount: Math.abs(med).toFixed(0),
      direction: dir,
    });
    const next = clamp(Math.round(settings.get('audioOffsetMs') + med), -300, 300);
    btn.hidden = false;
    btn.textContent = t('timing.adjust', { value: `${next > 0 ? '+' : ''}${next}` });
    btn.onclick = () => {
      settings.set('audioOffsetMs', next);
      $('opt-offset').value = next;
      $('opt-offset-val').textContent = `${next > 0 ? '+' : ''}${next} ms`;
      game.applySettings();
      btn.textContent = t('timing.applied');
      btn.disabled = true;
    };
    btn.disabled = false;
  } else {
    $('res-hint').innerHTML = t('timing.centered', { amount: med.toFixed(0) });
  }
}
