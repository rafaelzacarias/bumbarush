import { Game } from './game/Game.js';
import { loadChart } from './charts/ChartLoader.js';
import { audio } from './audio/AudioEngine.js';
import { settings } from './core/Settings.js';
import { haptics } from './game/Haptics.js';
import { bus } from './core/EventBus.js';
import { clamp, median } from './core/MathUtils.js';
import { installQA } from './dev/qa.js';
import { applyTranslations, language, locale, playStyleLabel, setLanguage, t } from './core/I18n.js';
import { records } from './core/Records.js';
import { challengeLink, readChallenge, sameRun } from './core/Challenge.js';
import { shareChallenge, shareResultStory } from './ui/ResultShare.js';
import { drawTimingReport } from './ui/TimingReport.js';
import { createCalibrationController } from './ui/LatencyCalibration.js';
import { createScreenNavigator } from './ui/ScreenNav.js';
import { installBoiArt } from './ui/BoiArt.js';
import { loadModels } from './render/toon.js';
import { MODEL_FILES, TEXTURE_FILES } from './render/manifest.js';
import { analytics } from './core/Analytics.js';

const $ = (id) => document.getElementById(id);
applyTranslations();
installBoiArt();

/** Browsers without atan2() in CSS need the angle of the title's band worked out for them. */
function leanTitleBand() {
  const menu = $('menu');
  const style = getComputedStyle(menu);
  const drop = (parseFloat(style.getPropertyValue('--sa')) - parseFloat(style.getPropertyValue('--sb'))) / 100;
  const { innerWidth: width, innerHeight: height } = window;
  const columns = style.getPropertyValue('--split').trim() === 'columns';
  const angle = columns ? Math.atan2(height, drop * width) : Math.atan2(drop * height, width);
  menu.style.setProperty('--band-lean', `${(-angle).toFixed(4)}rad`);
}
if (!globalThis.CSS?.supports?.('rotate', 'atan2(1vh, 1vw)')) {
  leanTitleBand();
  window.addEventListener('resize', leanTitleBand);
}
$('app-version').textContent = `v${__APP_VERSION__} (${__BUILD_DATE__}) · ${__BUILD_ID__}`;
const screens = ['loading', 'song-loading', 'menu', 'songs', 'options', 'howto', 'calibrate', 'pause', 'challenge', 'results'];

/* ========================================================================== */
/* boot                                                                       */
/* ========================================================================== */

let game = null;

let calibration = null;
const nav = createScreenNavigator({
  screens,
  getGame: () => game,
  onLeaveCalibrate: () => calibration?.stop(),
});
const { show, hideAll } = nav;
calibration = createCalibrationController({
  audio,
  haptics,
  settings,
  analytics,
  getGame: () => game,
  showScreen: show,
});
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
// The dare a link brought in: on offer first, then accepted until it is won.
let offered = null;
let challenge = null;

async function boot() {
  const fill = $('load-fill');
  const status = $('load-status');
  const step = (p, text) => {
    fill.style.transform = `scaleX(${clamp(p, 0, 1)})`;
    $('loading').style.setProperty('--p', p);   // the bois light up as the show gets ready
    if (text) status.textContent = text;
  };

  try {
    step(0.04, t('loading.arena'));
    await loadModels(MODEL_FILES, TEXTURE_FILES);
    game = new Game();
    nav.bindGamepad(game);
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
    offered = readChallenge(location.search, songs);
    if (offered) {
      analytics.capture('challenge_opened', runProperties(offered));
      showChallenge();
    } else if (pre) {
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
  if (offered) showChallenge();
  analytics.capture('language_changed', { language: event.detail.language });
});
syncLanguageControl();

document.querySelector('.sister-game')?.addEventListener('click', () => {
  analytics.capture('sister_game_clicked', { destination_game: 'motocar' });
});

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

/** Fill one card's row of chips. Text only: the icons come from the stylesheet. */
function fillMeta(el, s) {
  if (!el) return;
  const chip = (kind, text) => {
    const c = document.createElement('span');
    c.className = `chip chip-${kind}`;
    c.textContent = text;
    return c;
  };
  el.replaceChildren(
    chip('tempo', `${s.bpm} bpm`),
    chip('clock', fmtTime(s.duration)),
    chip('notes', t('meta.notes', { count: noteCount(s) })),
  );
  if (shownDiff() !== 'hard') return;
  // A toada without a hard chart plays its normal one, and its card has to say so.
  el.append(diffOf(s) === 'hard' ? chip('hard', t('meta.hard')) : chip('nohard', t('meta.normalOnly')));
}

/** What this player has already done on the chart that would load. */
function fillBest(el, s) {
  const best = records.best({ songId: s.id, difficulty: diffOf(s), playStyle: shownStyle() });
  el.hidden = !best;
  if (!best) return;
  const part = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  el.replaceChildren(part('b', best.rank), best.score.toLocaleString(locale()), part('small', t('record.label')));
}

/** Re-label the list in place for the difficulty and mode now chosen. */
function relabelCards() {
  for (const card of document.querySelectorAll('#song-list .song-card')) {
    const s = songById(card.dataset.song);
    if (!s) continue;
    fillMeta(card.querySelector('.song-meta'), s);
    fillBest(card.querySelector('.song-best'), s);
  }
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
  relabelCards();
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
  // Seeing the note count jump from 482 to 831 is the only honest preview of
  // what the choice actually costs.
  relabelCards();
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
    b.style.setProperty('--i', Math.min(i, 7));
    b.innerHTML = `<span class="song-idx">${i + 1}</span>`
      + '<span class="song-main"><span class="song-name"></span><span class="song-vocals"></span>'
      + '<span class="song-sub"></span><span class="song-meta"></span><span class="song-best"></span></span>';
    // Titles and credits come from a manifest a human types into, so they go in
    // as text rather than as markup.
    b.querySelector('.song-name').textContent = s.title;
    b.querySelector('.song-vocals').textContent = s.vocals ? t('songs.voice', { names: s.vocals }) : '';
    b.querySelector('.song-sub').textContent = s.credits
      ? t('songs.composition', { names: s.credits })
      : s.subtitle || '';
    fillMeta(b.querySelector('.song-meta'), s);
    fillBest(b.querySelector('.song-best'), s);
    b.addEventListener('click', () => launch(s.id));
    list.appendChild(b);
  });
  show('songs');
  list.scrollTop = 0;
  markListEdges();
}

/** The list fades at whichever edge still hides toadas. */
function markListEdges() {
  const list = $('song-list');
  list.classList.toggle('more-above', list.scrollTop > 4);
  list.classList.toggle('more-below', list.scrollHeight - list.clientHeight - list.scrollTop > 4);
}
$('song-list').addEventListener('scroll', markListEdges, { passive: true });
window.addEventListener('resize', markListEdges);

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
  $('song-load-title').textContent = song.title;
  $('song-load-boi').textContent = song.side === 'caprichoso' ? 'CAPRICHOSO' : 'GARANTIDO';
  $('song-load-diff').textContent = t(diffOf(song) === 'hard' ? 'difficulty.hard' : 'difficulty.normal');
  $('song-load-style').textContent = playStyleLabel(shownStyle(), song.side);
  $('song-loading').querySelector('.song-load-goal')?.remove();
  if (sameRun(challenge, { songId: song.id, difficulty: diffOf(song), playStyle: shownStyle() })) {
    $('song-load-style').after(goalChip(challenge));
  }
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
    $('song-list').replaceChildren();   // rebuilt on every visit; no reason to carry it through a run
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

/* ========================================================================== */
/* challenge                                                                  */
/* ========================================================================== */

const runProperties = ({ songId, difficulty, playStyle }) => ({ song_id: songId, difficulty, play_style: playStyle });

const goalChip = ({ score }) => Object.assign(document.createElement('span'), {
  className: 'song-load-goal', textContent: t('challenge.goal', { score: score.toLocaleString(locale()) }),
});

/** A friend's dare, before anything plays. Accepting is also the tap that lets the browser make sound. */
function showChallenge() {
  const song = songById(offered.songId);
  const el = $('challenge');
  currentSide = song.side;
  game.setSide(song.side);
  el.innerHTML = '<div class="sheet-card"><h3 data-i18n="challenge.title"></h3>'
    + '<p class="dare-line" data-i18n="challenge.dare"></p><p class="dare-score"></p><p class="dare-song"></p>'
    + '<p class="song-load-meta"><span></span><span></span><span></span></p>'
    + '<button class="solid-btn" id="btn-accept" data-first data-i18n="challenge.accept"></button>'
    + '<button class="ghost-btn" id="btn-decline" data-i18n="challenge.decline"></button></div>';
  applyTranslations(el);
  el.querySelector('.dare-score').textContent = offered.score.toLocaleString(locale());
  el.querySelector('.dare-song').textContent = song.title;
  const how = [song.side === 'caprichoso' ? 'CAPRICHOSO' : 'GARANTIDO', t(`difficulty.${offered.difficulty}`), playStyleLabel(offered.playStyle, song.side)];
  el.querySelectorAll('.song-load-meta span').forEach((chip, i) => { chip.textContent = how[i]; });
  $('btn-accept').addEventListener('click', () => {
    challenge = offered;
    closeChallenge();
    analytics.capture('challenge_accepted', runProperties(challenge));
    settings.set('difficulty', challenge.difficulty);
    settings.set('playStyle', challenge.playStyle);
    launch(challenge.songId);
  });
  $('btn-decline').addEventListener('click', () => {
    closeChallenge();
    show('menu');
  });
  show('challenge');
}

/** Answered either way: a reload must not ask again. */
function closeChallenge() {
  offered = null;
  $('challenge').replaceChildren();
  history.replaceState(null, '', location.pathname);
}

$('btn-songs-back').addEventListener('click', () => show('menu'));

$('btn-options').addEventListener('click', () => show('options'));
$('btn-howto').addEventListener('click', () => show('howto'));
$('btn-calibrate').addEventListener('click', () => calibration.start());
$('cal-apply').addEventListener('click', () => calibration.apply());
for (const b of document.querySelectorAll('[data-close-sheet]')) {
  b.addEventListener('click', () => {
    calibration.stop();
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
bindToggle('opt-wide', 'wideTiming', () => game.applySettings());
bindToggle('opt-nofail', 'noFail', () => game.applySettings());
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

/** What the next mark up asks for. */
function nextMark(next) {
  if (!next) return '';
  const { rank, acc, misses, clean } = next;
  const need = { rank, acc: Math.round(acc * 100), count: misses };
  if (!acc) return t(misses === 1 ? 'results.nextOneMiss' : 'results.nextMisses', need);
  return t(clean ? 'results.nextClean' : 'results.next', need);
}

/** Under the score: the record it set or missed, and how the dare went. */
function markResult(run, failed, assisted) {
  const points = (n) => n.toLocaleString(locale());
  const mark = (text, won) => $('res-marks').append(Object.assign(document.createElement(won ? 'b' : 'span'), { textContent: text }));
  $('res-marks').replaceChildren();
  if (game.autoplay) return;
  if (assisted) { mark(t('results.assisted')); return; }

  const { previous, isRecord } = failed ? { previous: records.best(run), isRecord: false } : records.save(run);
  if (isRecord) mark([t('record.new'), previous && t('record.gain', { points: points(run.score - previous.score) })].filter(Boolean).join(' '), true);
  else if (previous) mark(t('record.best', { score: points(previous.score) }));

  if (!sameRun(challenge, run)) return;
  const won = !failed && run.score >= challenge.score;
  if (won) mark(t('challenge.won'), true);
  else if (run.score < challenge.score) mark(t('challenge.lost', { points: points(challenge.score - run.score) }));
  else mark(t('challenge.open', { score: points(challenge.score) }));
  analytics.capture('challenge_finished', { ...runProperties(run), won });
  if (won) challenge = null;
}

bus.on('game:finish', ({ failed, scoring, chart, perf }) => {
  analytics.completeRun({ failed, scoring, chart, perf });
  const r = scoring.rank();
  const title = failed ? t('results.failed') : scoring.rescued ? t('results.showOver') : r.title;
  const run = chart && {
    songId: chart.id,
    difficulty: chart.difficulty === 'hard' ? 'hard' : 'normal',
    playStyle: game.playStyle,
    score: scoring.score,
    rank: r.rank,
  };
  const { assisted } = scoring;
  const daring = !!run && !failed && !assisted && run.score > 0;
  if (run) markResult(run, failed, assisted);
  lastShareResult = chart ? {
    side: chart.side,
    failed,
    assisted,
    rank: failed ? '9.0' : r.rank,
    title,
    score: scoring.score,
    songTitle: chart.title,
    vocals: chart.vocals || '',
    credits: chart.credits || '',
    difficulty: chart.difficulty,
    playStyle: game.playStyle,
    accuracy: scoring.accuracyPct,
    maxCombo: scoring.maxCombo,
    link: daring ? challengeLink(run, document.baseURI) : '',
  } : null;
  $('btn-share-result').disabled = !lastShareResult;
  $('btn-challenge').hidden = !daring;
  $('share-result-status').textContent = '';
  $('share-result-label').textContent = t('share.button');
  $('res-rank').textContent = failed ? '9.0' : r.rank;
  $('res-title').textContent = title;
  $('res-next').textContent = failed ? '' : nextMark(scoring.nextRank());
  const credit = (tag, text) => Object.assign(document.createElement(tag), { textContent: text });
  $('res-song').replaceChildren();
  if (chart) $('res-song').append(credit('b', chart.title));
  if (chart?.vocals) $('res-song').append(credit('span', t('songs.voice', { names: chart.vocals })));
  if (chart?.credits) $('res-song').append(credit('span', t('songs.composition', { names: chart.credits })));
  const cold = failed || (r.rank === '9.0' && !scoring.rescued);
  $('results').classList.toggle('cold', cold);
  $('results').classList.toggle('perfect', !cold && r.rank === '10.0');
  $('res-actions').dataset.cheer = cold ? t('results.cheer') : '';
  // Where each judgement ends along the bar under the tiles.
  const judged = Math.max(1, scoring.counts.reduce((sum, count) => sum + count, 0));
  let end = 0;
  scoring.counts.slice(0, 3).forEach((count, i) => {
    end += (count / judged) * 100;
    $('res-grid').style.setProperty(`--j${i}`, `${end.toFixed(1)}%`);
  });
  $('res-score').textContent = scoring.score.toLocaleString(locale());
  $('res-perfect').textContent = scoring.counts[0];
  $('res-great').textContent = scoring.counts[1];
  $('res-good').textContent = scoring.counts[2];
  $('res-miss').textContent = scoring.counts[3];
  $('res-combo').textContent = scoring.maxCombo;
  $('res-acc').textContent = `${scoring.accuracyPct.toFixed(1)}%`;
  $('res-galera').textContent = `${Math.round(scoring.galera)}%`;
  $('res-curinga').textContent = scoring.curingaHits;
  // Taps that hit nothing. Owned by Scoring; read defensively so this row shows
  // an honest 0 rather than "undefined" against a build that does not count it.
  $('res-stray').textContent = String(scoring.strays ?? 0);
  // Which chart was played. A score is only comparable against another score at
  // the same difficulty, so the number above never appears without this label.
  $('res-diff').textContent = t(chart?.difficulty === 'hard' ? 'difficulty.hard' : 'difficulty.normal');
  $('res-style').textContent = playStyleLabel(game.playStyle, chart?.side || game.side);
  setTimeout(() => {
    show('results');
    $('results').scrollTop = 0;
    drawTimingReport(scoring, settings, game);   // needs the canvas laid out to draw at its real width
  }, failed ? 250 : game.finaleMs);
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

$('btn-challenge').addEventListener('click', async () => {
  const status = $('share-result-status');
  status.textContent = '';
  try {
    const action = await shareChallenge(lastShareResult);
    analytics.capture('challenge_shared', { song_id: currentChart?.id || null, play_style: lastShareResult.playStyle, action });
    if (action !== 'cancelled') status.textContent = t(action === 'shared' ? 'challenge.sent' : 'challenge.copied');
  } catch {
    status.textContent = lastShareResult.link;   // nowhere to send or copy it: at least show it
  }
});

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
