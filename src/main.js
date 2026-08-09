import { Game } from './game/Game.js';
import { loadChart } from './charts/ChartLoader.js';
import { audio } from './audio/AudioEngine.js';
import { settings } from './core/Settings.js';
import { haptics } from './game/Haptics.js';
import { bus } from './core/EventBus.js';
import { clamp } from './core/MathUtils.js';
import { installQA } from './dev/qa.js';

const $ = (id) => document.getElementById(id);
const screens = ['loading', 'menu', 'songs', 'options', 'howto', 'calibrate', 'pause', 'results'];

function show(id) {
  for (const s of screens) $(s).classList.toggle('hidden', s !== id);
}
function hideAll() { for (const s of screens) $(s).classList.add('hidden'); }

/* ========================================================================== */
/* boot                                                                       */
/* ========================================================================== */

let game = null;
// `songs` is the generated index (tools/build-songs.mjs), `charts` the parsed
// charts by song id. There is more than one toada per boi now, so nothing here
// is keyed by side any more — the side is just how the menu groups them.
let songs = [];
let charts = {};
let currentSide = 'garantido';
let currentSong = null;

async function boot() {
  const fill = $('load-fill');
  const status = $('load-status');
  const step = (p, text) => {
    fill.style.transform = `scaleX(${clamp(p, 0, 1)})`;
    if (text) status.textContent = text;
  };

  try {
    step(0.04, 'montando o bumbódromo…');
    game = new Game();
    game.applySettings();
    window.__BM__.qa = installQA(game, audio, settings);
    await frame();

    step(0.12, 'afinando os surdos…');
    await audio.init((p, name) => {
      step(0.12 + p * 0.62, `sintetizando ${name}…`);
    });

    step(0.78, 'lendo as partituras…');
    const res = await fetch(new URL('songs.json', document.baseURI).href);
    if (!res.ok) throw new Error(`songs.json: ${res.status}`);
    songs = await res.json();
    for (let i = 0; i < songs.length; i++) {
      const s = songs[i];
      charts[s.id] = await loadChart(new URL(s.chart, document.baseURI).href);
      step(0.78 + ((i + 1) / songs.length) * 0.1, `lendo ${s.title.toLowerCase()}…`);
    }
    for (const el of document.querySelectorAll('[data-song-count]')) {
      const n = songs.filter((s) => s.side === el.dataset.songCount).length;
      el.textContent = n === 1 ? '1 toada' : `${n} toadas`;
    }

    step(0.9, 'aquecendo os shaders…');
    game.setSide('garantido');
    await warmup();

    step(0.96, 'medindo sua GPU…');
    const ms = game.stage.benchmark(20);
    game.perf.calibrate(ms);
    game.applySettings();
    await frame();

    step(1, 'pronto!');
    await wait(180);
    show('menu');
    $('menu-note').textContent = describeDevice();
    armAudioUnlock();

    // Home-screen shortcut lands you straight on your boi's toada list.
    const pre = shortcutSide();
    if (pre) {
      currentSide = pre;
      game.setSide(pre);
      showSongs(pre);
    }
  } catch (err) {
    console.error(err);
    status.innerHTML = `<span style="color:#ff6b6b">falhou: ${err.message}</span>`;
  }
}

/* ========================================================================== */
/* audio unlock                                                               */
/* ========================================================================== */

/**
 * Take the very first touch anywhere in the app as the moment to start audio.
 *
 * iOS only hands a page an audio session from inside a real user gesture, and
 * waiting until the player taps a boi card cuts it fine — that tap has other
 * work to do first. Unlocking on first contact means the context has been
 * running for seconds by the time anyone expects a sound.
 */
function armAudioUnlock() {
  const events = ['pointerdown', 'touchend', 'keydown'];
  const unlock = async () => {
    const running = await audio.resume();
    if (!running) return;                 // keep listening until one takes
    for (const ev of events) document.removeEventListener(ev, unlock);
  };
  for (const ev of events) document.addEventListener(ev, unlock, { passive: true });
}

/** Draw a couple of throwaway frames so shader compilation never lands on beat 1. */
async function warmup() {
  // One chart per side is enough: the point is to compile both themes' shaders,
  // not to touch every toada. Falls back to whatever exists if a boi has none.
  const first = (side) => charts[songs.find((s) => s.side === side)?.id]
    ?? charts[songs[0]?.id];
  const red = first('garantido');
  const blue = first('caprichoso');
  if (!red && !blue) return;

  for (const [side, chart] of [['garantido', red], ['caprichoso', blue], ['garantido', red]]) {
    if (!chart) continue;
    game.setSide(side);
    game.chart = chart;
    game.notes.setChart(chart);
    game.stage.render(0);
    await frame();
  }
}

const frame = () => new Promise((r) => requestAnimationFrame(() => r()));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

function describeDevice() {
  const bits = [];
  const p = game.perf;
  bits.push(p.calibrated ? `tier ${p.tier} (${p.measuredMs.toFixed(1)}ms/f)` : `tier ${p.tier}`);
  if (p.pinned) bits.push('fixa');
  if (navigator.hardwareConcurrency) bits.push(`${navigator.hardwareConcurrency} núcleos`);
  bits.push(haptics.supported ? 'haptics ok' : 'sem haptics');
  bits.push(`latência ${(audio.outputLatency * 1000).toFixed(0)}ms`);
  return bits.join(' · ');
}

/* ========================================================================== */
/* menu                                                                       */
/* ========================================================================== */

for (const card of document.querySelectorAll('.side-card')) {
  card.addEventListener('pointerdown', () => {
    const side = card.dataset.side;
    currentSide = side;
    game.setSide(side);
  });
  card.addEventListener('click', () => {
    currentSide = card.dataset.side;
    game.setSide(currentSide);
    showSongs(currentSide);
  });
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/** Build the toada list for one boi. */
function showSongs(side) {
  const list = $('song-list');
  const mine = songs.filter((s) => s.side === side);
  $('songs-boi').textContent = side === 'caprichoso' ? 'CAPRICHOSO' : 'GARANTIDO';
  $('songs-band').textContent = mine.length
    ? 'Escolha a toada.'
    : 'Nenhuma toada instalada para este boi.';
  $('songs-note').textContent = '';
  list.replaceChildren();

  mine.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'song-card';
    b.dataset.song = s.id;
    const meta = [`${s.bpm} bpm`, fmtTime(s.duration), `${s.notes} notas`].join(' · ');
    b.innerHTML = `<span class="song-idx">${i + 1}</span>`
      + '<span class="song-main">'
      + `<span class="song-name"></span>`
      + `<span class="song-sub"></span>`
      + `<span class="song-meta">${meta}</span>`
      + '</span>';
    // Titles and credits come from a manifest a human types into, so they go in
    // as text rather than as markup.
    b.querySelector('.song-name').textContent = s.title;
    b.querySelector('.song-sub').textContent = s.credits || s.subtitle || '';
    b.addEventListener('click', () => launch(s.id));
    list.appendChild(b);
  });
  show('songs');
}

async function launch(id) {
  const chart = charts[id];
  if (!chart) return;
  currentSong = id;
  currentSide = chart.side;
  game.setSide(chart.side);
  const running = await audio.resume();
  if (!running) {
    $('songs-note').innerHTML = '<span style="color:#ff6b6b">o navegador bloqueou o áudio — toque na tela e tente de novo</span>';
    return;
  }
  hideAll();
  try {
    await game.play(chart);
  } catch (err) {
    // Almost always the song stems failing to fetch. There is no synthesised
    // fallback any more, so say so and stay on the list rather than starting
    // a silent game.
    console.error(err);
    showSongs(currentSide);
    $('songs-note').innerHTML = '<span style="color:#ff6b6b">não consegui carregar o áudio da toada — verifique a conexão e tente de novo</span>';
  }
}

$('btn-songs-back').addEventListener('click', () => show('menu'));

$('btn-options').addEventListener('click', () => show('options'));
$('btn-howto').addEventListener('click', () => show('howto'));
$('btn-calibrate').addEventListener('click', () => startCalibration());
for (const b of document.querySelectorAll('[data-close-sheet]')) {
  b.addEventListener('click', () => {
    stopCalibration();
    show(game && game.state === 'paused' ? 'pause' : 'menu');
  });
}

/* ========================================================================== */
/* options                                                                    */
/* ========================================================================== */

function bindRange(id, key, fmt, apply) {
  const el = $(id);
  const label = $(`${id}-val`);
  el.value = settings.get(key);
  label.textContent = fmt(settings.get(key));
  el.addEventListener('input', () => {
    const v = parseFloat(el.value);
    settings.set(key, v);
    label.textContent = fmt(v);
    apply?.(v);
  });
}
function bindToggle(id, key, apply) {
  const el = $(id);
  el.checked = !!settings.get(key);
  el.addEventListener('change', () => {
    settings.set(key, el.checked);
    apply?.(el.checked);
  });
}

function bindSelect(id, key, apply) {
  const el = $(id);
  el.value = settings.get(key);
  el.addEventListener('change', () => {
    settings.set(key, el.value);
    apply?.(el.value);
  });
}

bindRange('opt-offset', 'audioOffsetMs', (v) => `${v > 0 ? '+' : ''}${v} ms`, () => game.applySettings());
bindRange('opt-speed', 'scrollSpeed', (v) => `${v.toFixed(2)}×`, () => game.applySettings());
bindRange('opt-vol', 'volume', (v) => `${Math.round(v * 100)}%`, (v) => audio.setVolume(v));
bindRange('opt-keys', 'keyScale', (v) => `${Math.round(v * 100)}%`, () => game.applySettings());
bindToggle('opt-haptics', 'haptics', (v) => haptics.setEnabled(v));
bindToggle('opt-shake', 'shake', (v) => { game.stage.shakeEnabled = v; });
bindToggle('opt-bloom', 'bloom', () => game.applySettings());
bindToggle('opt-assist', 'assist', (v) => { game.judge.assistEnabled = v; });
bindSelect('opt-quality', 'qualityTier', (v) => {
  game.perf.setQuality(v);
  game.applySettings();          // bloom rides the tier too
  $('menu-note').textContent = describeDevice();
});
bindToggle('opt-debug', 'debug', (v) => $('debug').classList.toggle('hidden', !v));

/* ========================================================================== */
/* pause                                                                      */
/* ========================================================================== */

$('btn-pause').addEventListener('click', () => {
  if (!game || game.state !== 'playing') return;
  game.pause();
  show('pause');
});
$('btn-resume').addEventListener('click', async () => {
  hideAll();
  await game.resume();
});
$('btn-restart').addEventListener('click', async () => {
  hideAll();
  game.stop();
  await game.play(charts[currentSong]);
});
$('btn-quit').addEventListener('click', () => {
  game.stop();
  show('menu');
});

/* ========================================================================== */
/* results                                                                    */
/* ========================================================================== */

bus.on('game:finish', ({ failed, scoring, chart }) => {
  const r = scoring.rank();
  $('res-rank').textContent = failed ? 'F' : r.rank;
  $('res-title').textContent = failed ? 'A GALERA ESFRIOU' : r.title;
  $('res-song').innerHTML = chart
    ? `<b>${chart.title}</b>${chart.credits ? `<span>${chart.credits}</span>` : ''}`
    : '';
  $('res-score').textContent = scoring.score.toLocaleString('pt-BR');
  $('res-perfect').textContent = scoring.counts[0];
  $('res-great').textContent = scoring.counts[1];
  $('res-good').textContent = scoring.counts[2];
  $('res-miss').textContent = scoring.counts[3];
  $('res-combo').textContent = scoring.maxCombo;
  $('res-acc').textContent = `${(scoring.accuracy * 100).toFixed(1)}%`;
  $('res-galera').textContent = `${Math.round(scoring.galera)}%`;
  $('res-curinga').textContent = scoring.curingaHits;
  drawTimingReport(scoring);
  setTimeout(() => show('results'), failed ? 250 : 900);
});

/**
 * TIMING REPORT — a histogram of every hit offset in the run.
 *
 *  The useful part is not the picture, it is the conclusion drawn from it: if a
 *  player's offsets cluster consistently off-centre, that is not a skill
 *  problem, it is an uncalibrated device. We measure the median (robust against
 *  the handful of panic taps every run contains) and offer it as a one-tap
 *  correction — real play is a far better calibration source than a menu that
 *  makes you tap along to a metronome for 12 beats.
 */
function drawTimingReport(scoring) {
  const box = $('res-timing');
  const h = scoring.deltaHistory;
  const btn = $('res-calib');
  btn.hidden = true;

  if (h.length < 8) { box.hidden = true; return; }
  box.hidden = false;

  const med = medianOf(h);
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
    const t = clamp((d + RANGE) / (RANGE * 2), 0, 0.9999);
    bins[Math.floor(t * BINS)]++;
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
  c.fillText('CEDO', 2, H - 3);
  c.textAlign = 'right';
  c.fillText('TARDE', W - 2, H - 3);
  c.textAlign = 'center';
  c.fillText('0', toX(0), H - 3);

  const dir = med > 0 ? 'atrasado' : 'adiantado';
  if (Math.abs(med) >= 12) {
    $('res-hint').innerHTML =
      `Você bate <b>${Math.abs(med).toFixed(0)} ms ${dir}</b> na média. ` +
      `Isso normalmente é o aparelho, não você.`;
    const next = clamp(Math.round(settings.get('audioOffsetMs') + med), -300, 300);
    btn.hidden = false;
    btn.textContent = `AJUSTAR OFFSET P/ ${next > 0 ? '+' : ''}${next} ms`;
    btn.onclick = () => {
      settings.set('audioOffsetMs', next);
      $('opt-offset').value = next;
      $('opt-offset-val').textContent = `${next > 0 ? '+' : ''}${next} ms`;
      game.applySettings();
      btn.textContent = 'OFFSET APLICADO ✓';
      btn.disabled = true;
    };
    btn.disabled = false;
  } else {
    $('res-hint').innerHTML = `Tempo centrado (mediana <b>${med.toFixed(0)} ms</b>). Tá no ponto.`;
  }
}

function medianOf(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

$('btn-again').addEventListener('click', async () => {
  hideAll();
  game.stop();
  await game.play(charts[currentSong]);
});
$('btn-menu').addEventListener('click', () => {
  game.stop();
  show('menu');
});

/* ========================================================================== */
/* latency calibration                                                        */
/* ========================================================================== */

let cal = null;

async function startCalibration() {
  show('calibrate');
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

  cal = { beats, deltas: [], raf: 0, done: false, endsAt: performance.now() + (count * period + 1.4) * 1000 };
  $('cal-count').textContent = '0';
  $('cal-avg').textContent = '—';
  $('cal-apply').disabled = true;

  const dot = $('cal-dot');
  const loop = () => {
    if (!cal) return;
    cal.raf = requestAnimationFrame(loop);
    const now = performance.now();
    let nearest = Infinity;
    for (const b of cal.beats) { const d = Math.abs(now - b); if (d < nearest) nearest = d; }
    if (nearest < 60 && !dot.classList.contains('pulse')) {
      dot.classList.add('pulse');
      setTimeout(() => dot.classList.remove('pulse'), 340);
    }
    if (now > cal.endsAt) finishCalibration();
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

function median(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

function finishCalibration() {
  if (!cal || cal.done) return;
  cal.done = true;
  cancelAnimationFrame(cal.raf);
  if (cal.deltas.length >= 4) $('cal-apply').disabled = false;
}

function stopCalibration() {
  if (!cal) return;
  cancelAnimationFrame(cal.raf);
  $('cal-tap').removeEventListener('pointerdown', cal.handler);
  $('calibrate').removeEventListener('pointerdown', cal.handler);
  cal = null;
}

$('cal-apply').addEventListener('click', () => {
  if (!cal || cal.deltas.length < 4) return;
  const med = median(cal.deltas);
  const next = clamp(Math.round(settings.get('audioOffsetMs') + med), -300, 300);
  settings.set('audioOffsetMs', next);
  $('opt-offset').value = next;
  $('opt-offset-val').textContent = `${next > 0 ? '+' : ''}${next} ms`;
  game.applySettings();
  stopCalibration();
  show('menu');
});

/* ========================================================================== */

window.addEventListener('error', (e) => console.error('[bm]', e.error || e.message));
document.addEventListener('gesturestart', (e) => e.preventDefault());
document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });

// Offline play. Registered in production only — a service worker sitting in
// front of Vite's dev server fights HMR and caches modules you are editing.
if ('serviceWorker' in navigator && import.meta.env.PROD) {
  window.addEventListener('load', () => {
    navigator.serviceWorker.register(new URL('sw.js', document.baseURI).href, { scope: './' })
      .catch(() => { /* offline support is a bonus, never a hard requirement */ });
  });
}

// Deep links from the manifest shortcuts: ?boi=garantido | caprichoso
function shortcutSide() {
  const v = new URLSearchParams(location.search).get('boi');
  return v === 'garantido' || v === 'caprichoso' ? v : null;
}

// Exposed for the automated QA harness. Declared before boot() so the harness
// can be attached during construction.
window.__BM__ = {
  get game() { return game; },
  get charts() { return charts; },
  get songs() { return songs; },
  settings,
  audio,
  haptics,
  bus,
  qa: null,
  /**
   * @param {string} which a song id, or a side (picks that boi's first toada)
   */
  async start(which = 'garantido', opts = {}) {
    const song = charts[which] ? which : songs.find((s) => s.side === which)?.id;
    const chart = charts[song];
    if (!chart) throw new Error(`no song "${which}"`);
    currentSong = song;
    currentSide = chart.side;
    game.setSide(chart.side);
    hideAll();
    await audio.resume();
    await game.play(chart);
    game.autoplay = !!opts.autoplay;
    if (opts.seek) game.seek(opts.seek);
    return true;
  },
  setAutoplay(v) { if (game) game.autoplay = !!v; },
};

boot();
