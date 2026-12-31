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
  const W = cv.clientWidth || 320, H = cv.clientHeight || 84;
  cv.width = Math.floor(W * dpr);
  cv.height = Math.floor(H * dpr);
  const c = cv.getContext('2d');
  c.setTransform(dpr, 0, 0, dpr, 0, 0);
  c.clearRect(0, 0, W, H);

  const { windows } = game.judge;
  const RANGE = windows.miss * 1000, PERFECT = windows.perfect * 1000, GREAT = windows.great * 1000;
  const BINS = 37;
  const bins = new Int32Array(BINS);
  for (const d of h) {
    const u = clamp((d + RANGE) / (RANGE * 2), 0, 0.9999);
    bins[Math.floor(u * BINS)]++;
  }
  let peak = 1;
  for (const b of bins) if (b > peak) peak = b;

  const toX = (ms) => ((ms + RANGE) / (RANGE * 2)) * W;
  const floor = H - 17, bw = W / BINS;

  // The judgement windows, as lit steps of a stage behind the bars.
  for (const [ms, fill] of [[RANGE, 'rgba(174,188,255,.09)'], [GREAT, 'rgba(111,227,164,.12)'], [PERFECT, 'rgba(255,206,77,.17)']]) {
    c.fillStyle = fill;
    c.fillRect(toX(-ms), 0, toX(ms) - toX(-ms), floor);
  }
  for (let i = 0; i < BINS; i++) {
    const centre = Math.abs((i + 0.5) / BINS * (RANGE * 2) - RANGE);
    c.fillStyle = centre <= PERFECT ? '#ffce4d' : centre <= GREAT ? '#6fe3a4' : '#aebcff';
    const bh = bins[i] ? Math.max(3, (bins[i] / peak) * (floor - 14)) : 1;
    c.globalAlpha = bins[i] ? 1 : 0.4;
    c.fillRect(i * bw + 0.75, floor - bh, bw - 1.5, bh);
  }
  c.globalAlpha = 1;

  // Where the beat is, and where the player's hits centre.
  c.fillStyle = 'rgba(255,255,255,.8)';
  c.fillRect(toX(0) - 0.75, 0, 1.5, floor);
  const mx = toX(clamp(med, -RANGE, RANGE));
  c.fillStyle = '#fff';
  c.strokeStyle = '#07060b';
  c.lineWidth = 2;
  c.beginPath();
  c.moveTo(mx, 1); c.lineTo(mx + 6, 7); c.lineTo(mx, 13); c.lineTo(mx - 6, 7);
  c.closePath();
  c.stroke();
  c.fill();

  c.fillStyle = 'rgba(246,242,234,.8)';
  c.font = '10px "Bungee", system-ui, sans-serif';
  c.textBaseline = 'alphabetic';
  c.textAlign = 'left';
  c.fillText(t('timing.early'), 1, H - 3);
  c.textAlign = 'right';
  c.fillText(t('timing.late'), W - 1, H - 3);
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
