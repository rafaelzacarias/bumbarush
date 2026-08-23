import { Game } from './game/Game.js';
import { loadChart } from './charts/ChartLoader.js';
import { audio } from './audio/AudioEngine.js';
import { settings } from './core/Settings.js';
import { haptics } from './game/Haptics.js';
import { bus } from './core/EventBus.js';
import { clamp } from './core/MathUtils.js';
import { installQA } from './dev/qa.js';
import { applyTranslations, language, locale, playStyleLabel, setLanguage, t } from './core/I18n.js';
import { shareResultStory } from './ui/ResultShare.js';
import { analytics } from './core/Analytics.js';

const $ = (id) => document.getElementById(id);
applyTranslations();
$('app-version').textContent = `v${__APP_VERSION__} (${__BUILD_DATE__}) · ${__BUILD_ID__}`;
const screens = ['loading', 'song-loading', 'menu', 'songs', 'options', 'howto', 'calibrate', 'pause', 'results'];

function show(id) {
  for (const s of screens) $(s).classList.toggle('hidden', s !== id);
  requestAnimationFrame(() => focusFirstControl(id));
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
// Hard charts are deliberately NOT part of the boot load. Most runs never ask
// for one, they are roughly twice the size of the normal chart, and boot is
// already the slowest thing this app does on the phones it is played on.
// Fetched on launch instead and kept here for the rest of the session, so a
// retry — or a second run of the same toada — never pays for it twice.
const hardCharts = {};
let currentSide = 'garantido';
// The chart the current run was actually started with, difficulty included.
// RECOMEÇAR and DE NOVO replay THIS object rather than looking the song up
// again, so a run can never change difficulty out from under the player.
let currentChart = null;
let lastShareResult = null;

async function boot() {
  const fill = $('load-fill');
  const status = $('load-status');
  const step = (p, text) => {
    fill.style.transform = `scaleX(${clamp(p, 0, 1)})`;
    if (text) status.textContent = text;
  };

  try {
    step(0.04, t('loading.arena'));
    game = new Game();
    setupGamepadNavigation();
    game.applySettings();
    window.__BM__.qa = installQA(game, audio, settings);
    await frame();

    step(0.12, t('loading.tuning'));
    await audio.init((p, name) => {
      step(0.12 + p * 0.62, t('loading.synth', { name }));
    });

    step(0.78, t('loading.charts'));
    const res = await fetch(new URL('songs.json', document.baseURI).href);
    if (!res.ok) throw new Error(`songs.json: ${res.status}`);
    songs = await res.json();
    for (let i = 0; i < songs.length; i++) {
      const s = songs[i];
      // `s.chart` is the NORMAL chart and stays the one loaded up front: the
      // menu needs every toada's metadata before the player has picked one,
      // and this is also what warmup() compiles the shaders against.
      charts[s.id] = await loadChart(new URL(s.chart, document.baseURI).href);
      step(0.78 + ((i + 1) / songs.length) * 0.1, t('loading.song', { title: s.title.toLowerCase() }));
    }
    step(0.9, t('loading.shaders'));
    game.setSide('garantido');
    await warmup();

    step(0.96, t('loading.gpu'));
    const hz = await measureRefresh();
    if (hz) game.perf.setRefreshHz(hz);
    const ms = game.stage.benchmark(20);
    game.perf.calibrate(ms);
    game.applySettings();
    await frame();

    step(1, t('loading.ready'));
    const gameLoadedProperties = {
      song_count: songs.length,
      quality_tier: game.perf.tier,
      benchmark_ms: +ms.toFixed(1),
      haptics_supported: haptics.supported,
      audio_latency_ms: Math.round(audio.outputLatency * 1000),
    };
    void analytics.init().then((ready) => {
      if (ready) setTimeout(() => analytics.capture('game_loaded', gameLoadedProperties), 1000);
    });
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
    status.style.color = '#ff6b6b';
    status.textContent = t('loading.failed', { message: err.message });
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

  const chart = red || blue;
  if (chart) {
    for (const style of ['bateria', 'classic']) {
      game.highway.setStyle(style);
      game.notes.setStyle(style);
      game.notes.setChart(chart);
      game.stage.render(0);
      await frame();
    }
  }
}

const frame = () => new Promise((r) => requestAnimationFrame(r));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

/**
 * Measure the panel's refresh period, in Hz.
 *
 * The pacer counts in whole vsyncs, so it has to know how long one is: a 120 Hz
 * phone told it was 60 would aim at 120 fps, miss, and only reach 60 by the
 * long road through the tier ladder. Measured here because the loading screen
 * is the one moment the page is idle enough for rAF deltas to be the panel and
 * nothing else. Median rather than mean — a single descheduled callback would
 * otherwise halve the answer — and 0 if the read was too noisy to use, which
 * leaves the pacer on its 60 Hz assumption and its runtime correction.
 */
async function measureRefresh(samples = 14) {
  let prev = await frame();
  const dts = [];
  for (let i = 0; i < samples; i++) {
    const now = await frame();
    const dt = now - prev;
    prev = now;
    if (dt > 1 && dt < 60) dts.push(dt);
  }
  if (dts.length < 5) return 0;
  dts.sort((a, b) => a - b);
  return 1000 / dts[dts.length >> 1];
}

function describeDevice() {
  const bits = [];
  const p = game.perf;
  const tier = t(`tier.${p.tier}`);
  const quality = t('device.quality', { tier });
  bits.push(p.calibrated ? `${quality} (${p.measuredMs.toFixed(1)}ms)` : quality);
  if (p.pinned) bits.push(t('device.fixed'));
  if (navigator.hardwareConcurrency) bits.push(t('device.cores', { count: navigator.hardwareConcurrency }));
  bits.push(t(haptics.supported ? 'device.vibrationOk' : 'device.noVibration'));
  bits.push(t('device.latency', { value: (audio.outputLatency * 1000).toFixed(0) }));
  return bits.join(' · ');
}

/* ========================================================================== */
/* gamepad menu navigation                                                    */
/* ========================================================================== */

const focusableSelector = 'button:not([disabled]):not([hidden]), input:not([disabled]):not([hidden]), select:not([disabled]):not([hidden])';

function controlsFor(screenId = visibleScreen()) {
  const screen = screenId ? $(screenId) : null;
  if (!screen) return [];
  return [...screen.querySelectorAll(focusableSelector)].filter((el) => {
    const style = getComputedStyle(el);
    const rect = el.getBoundingClientRect();
    return style.display !== 'none' && style.visibility !== 'hidden' && rect.width > 0 && rect.height > 0;
  });
}

function visibleScreen() {
  return screens.find((id) => !$(id).classList.contains('hidden')) || null;
}

function focusFirstControl(screenId = visibleScreen()) {
  const controls = controlsFor(screenId);
  if (controls.length && !controls.includes(document.activeElement)) controls[0].focus({ preventScroll: true });
}

function moveGamepadFocus(direction) {
  const controls = controlsFor();
  if (!controls.length) return;
  const current = controls.includes(document.activeElement) ? document.activeElement : controls[0];
  if (current !== document.activeElement) {
    current.focus({ preventScroll: true });
    return;
  }

  const from = current.getBoundingClientRect();
  const fx = from.left + from.width / 2;
  const fy = from.top + from.height / 2;
  const vertical = direction === 'up' || direction === 'down';
  const sign = direction === 'up' || direction === 'left' ? -1 : 1;
  let best = null;
  let bestScore = Infinity;
  for (const candidate of controls) {
    if (candidate === current) continue;
    const rect = candidate.getBoundingClientRect();
    const dx = rect.left + rect.width / 2 - fx;
    const dy = rect.top + rect.height / 2 - fy;
    const primary = vertical ? dy : dx;
    if (primary * sign <= 1) continue;
    const cross = vertical ? dx : dy;
    const score = Math.abs(primary) + Math.abs(cross) * 2.5;
    if (score < bestScore) {
      best = candidate;
      bestScore = score;
    }
  }
  if (!best) {
    const index = controls.indexOf(current);
    best = controls[(index + sign + controls.length) % controls.length];
  }
  best.focus({ preventScroll: false });
}

function gamepadBack() {
  const screen = visibleScreen();
  if (screen === 'songs') show('menu');
  else if (screen === 'options' || screen === 'howto' || screen === 'calibrate') {
    stopCalibration();
    show(game?.state === 'paused' ? 'pause' : 'menu');
  } else if (screen === 'pause') $('btn-resume').click();
  else if (screen === 'results') $('btn-menu').click();
}

function setupGamepadNavigation() {
  let connectedGamepad = null;
  const renderGamepadStatus = () => {
    const status = $('gamepad-status');
    status.textContent = connectedGamepad
      ? t('gamepad.connected', {
        name: connectedGamepad.id,
        standard: connectedGamepad.mapping === 'standard' ? t('gamepad.standard') : '',
      })
      : t('gamepad.connect');
  };
  game.gamepad.onConnectionChange = (info) => {
    connectedGamepad = info;
    renderGamepadStatus();
  };
  window.addEventListener('bm:language', renderGamepadStatus);
  game.gamepad.onMenuAction = (action) => {
    document.body.classList.add('gamepad-active');
    if (action === 'options') {
      if (game.state === 'playing') {
        game.pause();
        show('pause');
      } else if (visibleScreen() === 'pause') {
        $('btn-resume').click();
      } else if (visibleScreen() === 'options' || visibleScreen() === 'howto' || visibleScreen() === 'calibrate') {
        gamepadBack();
      }
      return;
    }
    if (action === 'back') {
      gamepadBack();
      return;
    }
    if (action === 'confirm') {
      const controls = controlsFor();
      if (!controls.includes(document.activeElement)) focusFirstControl();
      else document.activeElement.click();
      return;
    }
    moveGamepadFocus(action);
  };
}

const keyboardNavigationKeys = new Set(['Tab', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight']);
window.addEventListener('keydown', (event) => {
  if (keyboardNavigationKeys.has(event.key)) document.body.classList.add('keyboard-active');
});
window.addEventListener('pointerdown', () => {
  document.body.classList.remove('keyboard-active', 'gamepad-active');
}, { passive: true });

/* ========================================================================== */
/* menu                                                                       */
/* ========================================================================== */

const langBtns = [...document.querySelectorAll('#lang-seg [data-lang]')];

function syncLanguageControl() {
  const selected = language();
  for (const button of langBtns) {
    button.setAttribute('aria-pressed', button.dataset.lang === selected ? 'true' : 'false');
  }
}

for (const button of langBtns) {
  button.addEventListener('click', () => setLanguage(button.dataset.lang));
  button.addEventListener('keydown', (event) => {
    if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
    event.preventDefault();
    const step = event.key === 'ArrowRight' ? 1 : -1;
    const next = langBtns[(langBtns.indexOf(button) + step + langBtns.length) % langBtns.length];
    next?.focus();
    if (next) setLanguage(next.dataset.lang);
  });
}

window.addEventListener('bm:language', (event) => {
  syncLanguageControl();
  syncPlayStyle();
  if (game) $('menu-note').textContent = describeDevice();
  if (!$('songs').classList.contains('hidden')) showSongs(currentSide);
  analytics.capture('language_changed', { language: event.detail.language });
});
syncLanguageControl();

for (const card of document.querySelectorAll('.side-card')) {
  card.addEventListener('pointerdown', () => {
    const side = card.dataset.side;
    currentSide = side;
    game.setSide(side);
  });
  card.addEventListener('click', () => {
    currentSide = card.dataset.side;
    game.setSide(currentSide);
    analytics.capture('boi_selected', { side: currentSide });
    showSongs(currentSide);
  });
}

const fmtTime = (s) => `${Math.floor(s / 60)}:${String(Math.round(s % 60)).padStart(2, '0')}`;

/* ========================================================================== */
/* difficulty                                                                 */
/* ========================================================================== */

/**
 * NORMAL vs DIFÍCIL, chosen on the song list rather than in the options sheet.
 *
 * Two rules hold the whole feature together:
 *
 *  1. "hard" is always resolved AGAINST A SONG, never taken on its own. The
 *     manifest's `charts.hard` is the only source of truth about whether a hard
 *     chart exists, and it is generated per toada — a newly added song arrives
 *     normal-only. A song without one plays its normal chart instead of
 *     failing to launch, so the setting is a wish, not a guarantee.
 *  2. The manifest's legacy `chart`/`notes` fields keep meaning NORMAL, so
 *     everything that predates this (boot, warmup, the QA harness) is correct
 *     without knowing difficulty exists.
 */
const hasHard = (s) => !!(s && s.charts && s.charts.hard);
const wantsHard = () => settings.get('difficulty') === 'hard';
const songById = (id) => songs.find((s) => s.id === id) || null;
/** The difficulty this particular toada would actually be played at right now. */
const diffOf = (s) => (wantsHard() && hasHard(s) ? 'hard' : 'normal');
/** Is the hard half of the control on offer for the boi being listed? */
const hardOffered = (side) => songs.some((s) => s.side === side && hasHard(s));
/** What the control is showing — hard collapses to normal if this boi has none. */
const shownDiff = (side = currentSide) => (wantsHard() && hardOffered(side) ? 'hard' : 'normal');
const shownStyle = () => settings.get('playStyle') === 'bateria' ? 'bateria' : 'classic';

/** Note count for the chart that would actually load, falling back to the manifest's. */
function noteCount(s) {
  const n = s.notesByDiff ? s.notesByDiff[diffOf(s)] : null;
  return Number.isFinite(n) ? n : s.notes;
}

/**
 * Paint one card's meta line. Built with textContent + a child element rather
 * than innerHTML: the numbers are ours, but the line is rebuilt on every
 * difficulty change and markup assembly in a hot path is how injection bugs
 * get introduced later.
 */
function fillMeta(el, s) {
  if (!el) return;
  el.textContent = [`${s.bpm} bpm`, fmtTime(s.duration), t('meta.notes', { count: noteCount(s) })].join(' · ');
  if (shownDiff() !== 'hard') return;
  const hard = diffOf(s) === 'hard';
  const tag = document.createElement('b');
  tag.className = hard ? 'meta-hard' : 'meta-nohard';
  // Saying so on the card is the whole point of the fallback: the player asked
  // for hard, and this row is the one place we can admit it is not on offer.
  tag.textContent = t(hard ? 'meta.hard' : 'meta.normalOnly');
  el.appendChild(tag);
}

const diffBtns = [...document.querySelectorAll('#diff-seg [data-diff]')];
for (const b of diffBtns) {
  b.addEventListener('click', () => setDifficulty(b.dataset.diff));
  // Enter/Space come free with a real button; left/right are what a segmented
  // control is expected to answer to, and they move the selection with focus.
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const next = diffBtns[(diffBtns.indexOf(b) + step + diffBtns.length) % diffBtns.length];
    if (!next || next.disabled) return;
    next.focus();
    setDifficulty(next.dataset.diff);
  });
}

const styleBtns = [...document.querySelectorAll('#style-seg [data-style]')];
for (const b of styleBtns) {
  b.addEventListener('click', () => setPlayStyle(b.dataset.style));
  b.addEventListener('keydown', (e) => {
    if (e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') return;
    e.preventDefault();
    const step = e.key === 'ArrowRight' ? 1 : -1;
    const next = styleBtns[(styleBtns.indexOf(b) + step + styleBtns.length) % styleBtns.length];
    next?.focus();
    if (next) setPlayStyle(next.dataset.style);
  });
}

function setPlayStyle(style) {
  if (style !== 'classic' && style !== 'bateria') return;
  settings.set('playStyle', style);
  analytics.capture('play_style_changed', { play_style: style, side: currentSide });
  syncPlayStyle();
}

function syncPlayStyle() {
  const style = shownStyle();
  for (const b of styleBtns) {
    b.setAttribute('aria-pressed', b.dataset.style === style ? 'true' : 'false');
    b.textContent = playStyleLabel(b.dataset.style, currentSide);
  }
  $('how-band-mode').textContent = playStyleLabel('bateria', currentSide);
}
syncPlayStyle();

function setDifficulty(d) {
  if (d !== 'normal' && d !== 'hard') return;
  settings.set('difficulty', d);
  analytics.capture('difficulty_changed', { difficulty: d, side: currentSide });
  syncDifficulty();
  // Re-label the list in place. Seeing the note count jump from 482 to 831 is
  // the only honest preview of what the choice actually costs.
  for (const card of document.querySelectorAll('#song-list .song-card')) {
    const s = songById(card.dataset.song);
    if (s) fillMeta(card.querySelector('.song-meta'), s);
  }
}

/** Reflect the setting into the control, and grey out a choice this boi cannot make. */
function syncDifficulty(side = currentSide) {
  const offered = hardOffered(side);
  const shown = shownDiff(side);
  for (const b of diffBtns) {
    b.setAttribute('aria-pressed', b.dataset.diff === shown ? 'true' : 'false');
    if (b.dataset.diff === 'hard') b.disabled = !offered;
  }
  $('diff-note').textContent = offered ? '' : t('difficulty.none');
}

/**
 * Resolve — and cache — the chart object for a song at the chosen difficulty.
 * Only the failure is left to the caller: the boot path owns fetch errors for
 * normal charts, and launch() owns them for hard ones.
 */
async function chartFor(id) {
  const s = songById(id);
  if (diffOf(s) !== 'hard') return charts[id];
  if (!hardCharts[id]) {
    // Assigned only after it resolves, so a failed fetch leaves nothing behind
    // to be served as a cache hit on the next attempt.
    hardCharts[id] = await loadChart(new URL(s.charts.hard, document.baseURI).href);
  }
  return hardCharts[id];
}

/* ========================================================================== */
/* song list                                                                  */
/* ========================================================================== */

/** Build the toada list for one boi. */
const toadaCollator = new Intl.Collator('pt-BR', { sensitivity: 'base', numeric: true });

function showSongs(side) {
  const list = $('song-list');
  const mine = songs
    .filter((s) => s.side === side)
    .sort((a, b) => toadaCollator.compare(a.title, b.title));
  $('songs-boi').textContent = side === 'caprichoso' ? 'CAPRICHOSO' : 'GARANTIDO';
  $('songs-band').textContent = mine.length
    ? t('songs.choose')
    : t('songs.empty');
  setSongsNote();
  syncDifficulty(side);
  syncPlayStyle();
  list.replaceChildren();

  mine.forEach((s, i) => {
    const b = document.createElement('button');
    b.className = 'song-card';
    b.dataset.song = s.id;
    b.innerHTML = `<span class="song-idx">${i + 1}</span>`
      + '<span class="song-main">'
      + `<span class="song-name"></span>`
      + `<span class="song-vocals"></span>`
      + `<span class="song-sub"></span>`
      + `<span class="song-meta"></span>`
      + '</span>';
    // Titles and credits come from a manifest a human types into, so they go in
    // as text rather than as markup.
    b.querySelector('.song-name').textContent = s.title;
    b.querySelector('.song-vocals').textContent = s.vocals ? t('songs.voice', { names: s.vocals }) : '';
    b.querySelector('.song-sub').textContent = s.credits
      ? t('songs.composition', { names: s.credits })
      : s.subtitle || '';
    fillMeta(b.querySelector('.song-meta'), s);
    b.addEventListener('click', () => launch(s.id));
    list.appendChild(b);
  });
  show('songs');
}

function setSongsNote(text = '', error = false) {
  const note = $('songs-note');
  note.textContent = text;
  note.style.color = error ? '#ff6b6b' : '';
}

let launchInFlight = false;
let songLoadProgress = 0;

function updateSongLoading(value, key = null, reset = false) {
  songLoadProgress = reset ? value : Math.max(songLoadProgress, value);
  const progress = clamp(songLoadProgress, 0, 1);
  const percent = Math.round(progress * 100);
  $('song-load-fill').style.transform = `scaleX(${progress})`;
  $('song-load-count').textContent = `${String(percent).padStart(2, '0')}%`;
  const bar = $('song-loading').querySelector('[role="progressbar"]');
  bar.setAttribute('aria-valuenow', String(percent));
  if (key) $('song-load-status').textContent = t(key);
}

function beginSongLoading(song) {
  game.setSide(song.side);
  $('song-load-emblem').textContent = song.side === 'caprichoso' ? '★' : '♥';
  $('song-load-title').textContent = song.title;
  $('song-load-boi').textContent = song.side === 'caprichoso' ? 'CAPRICHOSO' : 'GARANTIDO';
  $('song-load-diff').textContent = t(diffOf(song) === 'hard' ? 'difficulty.hard' : 'difficulty.normal');
  $('song-load-style').textContent = playStyleLabel(shownStyle(), song.side);
  updateSongLoading(0.04, 'songLoading.chart', true);
  show('song-loading');
}

function songLoadKey(phase) {
  if (phase === 'ready') return 'songLoading.ready';
  if (phase === 'decode') return 'songLoading.decode';
  if (phase === 'audio') return 'songLoading.audio';
  return 'songLoading.chart';
}

async function launch(id) {
  const song = songById(id);
  if (!song || !charts[id] || launchInFlight) return;
  analytics.capture('song_selected', {
    song_id: song.id,
    side: song.side,
    difficulty: diffOf(song),
    play_style: shownStyle(),
    hard_chart_cached: !!hardCharts[id],
  });
  launchInFlight = true;
  beginSongLoading(song);
  await frame();

  let chart;
  try {
    chart = await chartFor(id);
    updateSongLoading(0.2, 'songLoading.audio');
  } catch (err) {
    // Only a hard chart can land here — the normal ones were fetched at boot.
    // Same treatment as a failed audio load: say what happened and stay on the
    // list, rather than silently starting the difficulty they did not choose.
    console.error(err);
    analytics.capture('chart_load_failed', {
      song_id: song.id,
      side: song.side,
      difficulty: diffOf(song),
    });
    showSongs(currentSide);
    setSongsNote(t('songs.hardLoadError'), true);
    launchInFlight = false;
    return;
  }
  if (!chart) {
    launchInFlight = false;
    return;
  }

  currentChart = chart;
  currentSide = chart.side;
  game.setSide(chart.side);
  const running = await audio.resume();
  if (!running) {
    analytics.capture('audio_unlock_failed', { song_id: song.id, side: song.side });
    showSongs(currentSide);
    setSongsNote(t('songs.audioBlocked'), true);
    launchInFlight = false;
    return;
  }
  try {
    await game.play(chart, (progress, phase) => {
      updateSongLoading(0.2 + progress * 0.8, songLoadKey(phase));
    });
    await frame();
    hideAll();
  } catch (err) {
    // Almost always the song stems failing to fetch. There is no synthesised
    // fallback any more, so say so and stay on the list rather than starting
    // a silent game.
    console.error(err);
    analytics.capture('audio_load_failed', {
      song_id: song.id,
      side: song.side,
      difficulty: chart.difficulty,
    });
    showSongs(currentSide);
    setSongsNote(t('songs.audioLoadError'), true);
  } finally {
    launchInFlight = false;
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
bindToggle('opt-analytics', 'analytics', (v) => analytics.setEnabled(v));

function performanceReport() {
  if (!game) return null;
  return game.perf.report({
    app: {
      name: 'Bumbá Rush',
      version: __APP_VERSION__,
      buildDate: __BUILD_DATE__,
      buildId: __BUILD_ID__,
      language: language(),
    },
    settings: {
      quality: settings.get('qualityTier'),
      bloom: settings.get('bloom'),
      screenShake: settings.get('shake'),
      haptics: settings.get('haptics'),
      difficulty: settings.get('difficulty'),
      playStyle: settings.get('playStyle'),
    },
  });
}

function setPerformanceReportStatus(key) {
  const button = $('btn-perf-report');
  button.textContent = t(key);
  clearTimeout(button._statusTimer);
  button._statusTimer = setTimeout(() => {
    button.textContent = t('options.performanceReport');
  }, 2400);
}

async function exportPerformanceReport() {
  const report = performanceReport();
  if (!report) return;
  const json = JSON.stringify(report, null, 2);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const filename = `bumba-rush-performance-${stamp}.json`;
  const file = new File([json], filename, { type: 'application/json' });

  try {
    if (navigator.canShare?.({ files: [file] })) {
      await navigator.share({ files: [file] });
      setPerformanceReportStatus('options.performanceShared');
      return;
    }
    const url = URL.createObjectURL(file);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = filename;
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
    setPerformanceReportStatus('options.performanceDownloaded');
  } catch (error) {
    if (error?.name === 'AbortError') return;
    console.error('[perf-report]', error);
    setPerformanceReportStatus('options.performanceFailed');
  }
}

$('btn-perf-report').addEventListener('click', () => void exportPerformanceReport());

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
  if (!currentChart) return;
  analytics.abandonRun('restart', currentChart);
  hideAll();
  game.stop();
  await game.play(currentChart);
});
$('btn-quit').addEventListener('click', () => {
  analytics.abandonRun('quit_to_menu', currentChart);
  game.stop();
  show('menu');
});

/* ========================================================================== */
/* results                                                                    */
/* ========================================================================== */

bus.on('game:start', (chart) => analytics.beginRun(chart));

bus.on('game:finish', ({ failed, scoring, chart, perf }) => {
  analytics.completeRun({ failed, scoring, chart, perf });
  const r = scoring.rank();
  lastShareResult = chart ? {
    side: chart.side,
    failed,
    rank: failed ? '9.0' : r.rank,
    title: failed ? t('results.failed') : r.title,
    score: scoring.score,
    songTitle: chart.title,
    vocals: chart.vocals || '',
    credits: chart.credits || '',
    difficulty: chart.difficulty,
    playStyle: game.playStyle,
    accuracy: scoring.accuracy * 100,
    maxCombo: scoring.maxCombo,
    perfect: scoring.counts[0],
    great: scoring.counts[1],
    good: scoring.counts[2],
    miss: scoring.counts[3],
    galera: scoring.galera,
    curingas: scoring.curingaHits,
    strays: scoring.strays ?? 0,
  } : null;
  $('btn-share-result').disabled = !lastShareResult;
  $('share-result-status').textContent = '';
  $('share-result-label').textContent = t('share.button');
  $('res-rank').textContent = failed ? '9.0' : r.rank;
  $('res-title').textContent = failed ? t('results.failed') : r.title;
  $('res-song').innerHTML = chart
    ? `<b>${chart.title}</b>`
      + (chart.vocals ? `<span>${t('songs.voice', { names: chart.vocals })}</span>` : '')
      + (chart.credits ? `<span>${t('songs.composition', { names: chart.credits })}</span>` : '')
    : '';
  $('res-score').textContent = scoring.score.toLocaleString(locale());
  $('res-perfect').textContent = scoring.counts[0];
  $('res-great').textContent = scoring.counts[1];
  $('res-good').textContent = scoring.counts[2];
  $('res-miss').textContent = scoring.counts[3];
  $('res-combo').textContent = scoring.maxCombo;
  $('res-acc').textContent = `${(scoring.accuracy * 100).toFixed(1)}%`;
  $('res-galera').textContent = `${Math.round(scoring.galera)}%`;
  $('res-curinga').textContent = scoring.curingaHits;
  // Taps that hit nothing. Owned by Scoring; read defensively so this row shows
  // an honest 0 rather than "undefined" against a build that does not count it.
  $('res-stray').textContent = String(scoring.strays ?? 0);
  // Which chart was played. A score is only comparable against another score at
  // the same difficulty, so the number above never appears without this label.
  $('res-diff').textContent = t(chart?.difficulty === 'hard' ? 'difficulty.hard' : 'difficulty.normal');
  $('res-style').textContent = playStyleLabel(game.playStyle, chart?.side || game.side);
  drawTimingReport(scoring);
  setTimeout(() => show('results'), failed ? 250 : 900);
});

$('btn-share-result').addEventListener('click', async () => {
  if (!lastShareResult) return;
  analytics.capture('share_requested', {
    song_id: currentChart?.id || null,
    side: lastShareResult.side,
    difficulty: lastShareResult.difficulty,
    play_style: lastShareResult.playStyle,
    rank: lastShareResult.rank,
  });
  const button = $('btn-share-result');
  const label = $('share-result-label');
  const status = $('share-result-status');
  button.disabled = true;
  label.textContent = t('share.creating');
  status.textContent = '';

  try {
    const result = await shareResultStory(lastShareResult);
    analytics.capture('share_completed', {
      song_id: currentChart?.id || null,
      side: lastShareResult.side,
      play_style: lastShareResult.playStyle,
      action: result.action,
    });
    if (result.action === 'cancelled') return;
    status.textContent = t(result.action === 'shared' ? 'share.shared' : 'share.downloaded');
  } catch (error) {
    console.error('[share]', error);
    analytics.capture('share_failed', {
      song_id: currentChart?.id || null,
      side: lastShareResult.side,
      play_style: lastShareResult.playStyle,
    });
    status.textContent = t('share.failed');
  } finally {
    label.textContent = t('share.button');
    button.disabled = false;
  }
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

function medianOf(arr) {
  const a = arr.slice().sort((x, y) => x - y);
  const m = a.length >> 1;
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}

$('btn-again').addEventListener('click', async () => {
  if (!currentChart) return;
  hideAll();
  game.stop();
  await game.play(currentChart);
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
  analytics.capture('calibration_completed', {
    sample_count: cal.deltas.length,
    measured_offset_ms: Math.round(med),
    applied_offset_ms: next,
  });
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
  performanceReport,
  /**
   * @param {string} which a song id, or a side (picks that boi's first toada)
  * @param {{autoplay?:boolean, seek?:number, difficulty?:'normal'|'hard', playStyle?:'classic'|'bateria'}} opts
   */
  async start(which = 'garantido', opts = {}) {
    const song = charts[which] ? which : songs.find((s) => s.side === which)?.id;
    if (!charts[song]) throw new Error(`no song "${which}"`);
    // Lets the harness drive a hard run without going through the menu. It goes
    // through Settings on purpose, so the control and the run agree afterwards.
    if (opts.difficulty) {
      settings.set('difficulty', opts.difficulty === 'hard' ? 'hard' : 'normal');
      syncDifficulty();
    }
    if (opts.playStyle) {
      settings.set('playStyle', opts.playStyle === 'bateria' ? 'bateria' : 'classic');
      syncPlayStyle();
    }
    const chart = await chartFor(song);
    if (!chart) throw new Error(`no chart for "${which}"`);
    currentChart = chart;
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
