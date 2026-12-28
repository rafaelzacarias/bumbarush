/**
 * Renders gameplay frame by frame, picture and sound in one pass.
 *
 * The game runs on an OfflineAudioContext that stops at every video frame, with every other clock it
 * reads moved along with it. No frame is ever dropped, however slow the machine, and the sound is the
 * game's own mix, in step with the picture to about a millisecond.
 */
import fs from 'node:fs';
import path from 'node:path';

export const FPS = 60, RATE = 48000, WIDTH = 1080, HEIGHT = 1920;
const VIEW = 405;           // CSS width of the phone being filmed
const DENSITY = WIDTH / VIEW;
const WARM_UP = 150;        // frames played before the clip, so that the show is in full swing
const RESULTS_WARM_UP = 170;

export async function captureClip(browser, url, clip, { spb, frames, folder }) {
  const warmUp = clip.results ? RESULTS_WARM_UP : WARM_UP;
  const context = await browser.newContext({
    viewport: { width: VIEW, height: VIEW * HEIGHT / WIDTH }, deviceScaleFactor: DENSITY, serviceWorkers: 'block', hasTouch: true,
  });
  try {
    await context.addInitScript(prepare, {
      samples: Math.ceil((warmUp + frames + 3) / FPS * RATE), rate: RATE, song: clip.song, previous: clip.results?.previous,
    });
    const page = await context.newPage();
    page.on('pageerror', (error) => { throw error; });
    await page.route('**/src/ui/HUD.js*', sharpenGauges);
    await page.goto(url);
    await page.waitForSelector('#menu:not(.hidden)', { timeout: 120000 });
    await page.addStyleTag({ content: `#lyric-bar { display: none !important } ${clip.bare ? '#hud { visibility: hidden !important }' : ''}` });
    await page.evaluate(takeOver, { clip, start: clip.from * spb, warmUp, FPS, RATE, DENSITY });

    for (let i = 0; i < warmUp; i++) await page.evaluate('nextFrame()');
    for (let i = 0; i < frames; i++) {
      await page.evaluate('nextFrame()');
      await page.screenshot({ path: path.join(folder, frameName(i)), type: 'jpeg', quality: 96 });
    }
    const sound = await page.evaluate(([from, count]) => soundOf(from, count), [warmUp + 1, frames].map((n) => Math.round(n / FPS * RATE)));
    fs.writeFileSync(path.join(folder, 'sound.f32'), Buffer.from(sound, 'base64'));
  } finally {
    await context.close();
  }
}

export const frameName = (i) => `${String(i).padStart(4, '0')}.jpg`;

/** The HUD draws its gauges at 2x at most, which is soft at this size. */
async function sharpenGauges(route) {
  const cap = 'Math.min(window.devicePixelRatio || 1, 2)';
  const response = await route.fetch(), code = await response.text();
  if (!code.includes(cap)) throw new Error('HUD.js no longer caps its density the way tools/reels expects');
  await route.fulfill({ response, body: code.replace(cap, '4') });
}

/** Before the game loads: the same luck every time, the offline clock, and the record to beat. */
function prepare({ samples, rate, song, previous }) {
  let seed = 11;
  Math.random = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
  window.AudioContext = function OfflineClock() { return new OfflineAudioContext(2, samples, rate); };
  if (previous) localStorage.setItem('bumba.records.v1', JSON.stringify({ [`${song}.hard.classic`]: { score: previous, rank: '9.8' } }));
}

/** In the page: starts the run, then hands every clock over to nextFrame(). */
async function takeOver({ clip, start, warmUp, FPS, RATE, DENSITY }) {
  const { settings, audio } = window.__BM__;
  for (const [key, value] of Object.entries({ volume: 0.85, qualityTier: 'high', haptics: false, analytics: false })) settings.set(key, value);
  await window.__BM__.start(clip.song, { autoplay: !clip.miss, difficulty: clip.difficulty || 'hard', playStyle: clip.style || 'classic' });
  const { game } = window.__BM__, { scoring } = game, clock = audio.ctx;

  const zero = performance.now();
  let now = zero, frame = 0, id = 1e6, callbacks = [], timers = [], sound = null;
  cancelAnimationFrame(game._rafId);
  game._rafId = 0;
  performance.now = () => now;
  window.requestAnimationFrame = (fn) => { callbacks.push([++id, fn]); return id; };
  window.cancelAnimationFrame = (which) => { callbacks = callbacks.filter(([n]) => n !== which); };
  window.setTimeout = (fn, ms = 0, ...args) => { timers.push({ id: ++id, due: now + ms, run: () => fn(...args) }); return id; };
  window.clearTimeout = (which) => { timers = timers.filter((timer) => timer.id !== which); };

  // Heard as it is played: a file has no speaker latency. Drawn at twice the size and scaled down.
  Object.defineProperty(audio, 'outputLatency', { get: () => 0 });
  Object.defineProperty(window, 'devicePixelRatio', { get: () => DENSITY * 2 });
  game.stage.pixelRatioCap = 9;
  game.stage.resize(true);
  game.perf.pacing = false;
  game.perf.enabled = false;

  game._lastFrame = now;
  game.conductor.resync();
  game.seek(start - warmUp / FPS);
  game.music.stop();
  game.music.start();
  game._startLoop();

  const setScene = () => {
    if (!clip.set) return;
    const { combo, galera, score } = clip.set;
    Object.assign(scoring, { combo, galera, score, displayScore: score, maxCombo: combo });
    game.hype = Math.min(1, galera / 100 * 0.8 + Math.min(1, combo / 50) * 0.35);
  };
  const finish = () => {
    const { score, counts, accuracy, maxCombo } = clip.results;
    const totalJudged = counts.reduce((sum, n) => sum + n, 0);
    game.autoplay = false;
    Object.assign(scoring, { score, counts, totalJudged, accSum: totalJudged * accuracy, maxCombo, galera: 100, curingaHits: 5 });
    game._finish(false);
  };
  setScene();
  audio.openDrums(1, 0.004);

  const born = new Map();
  /** CSS animations run on the wall clock, so each is held and moved by hand. */
  const moveAnimations = () => {
    for (const animation of document.getAnimations()) {
      if (!born.has(animation)) { animation.pause(); born.set(animation, now); }
      const age = now - born.get(animation);
      if (age < (animation.effect?.getComputedTiming().endTime ?? 0)) animation.currentTime = age;
      else try { animation.finish(); } catch { animation.currentTime = age; }
    }
  };

  window.nextFrame = async () => {
    frame++;
    const stopped = clock.suspend(frame / FPS);
    if (sound) clock.resume();
    else sound = clock.startRendering();
    await stopped;
    now = zero + frame * 1000 / FPS;
    for (const timer of timers.filter(({ due }) => due <= now)) {
      timers = timers.filter((other) => other !== timer);
      timer.run();
    }
    const due = callbacks;
    callbacks = [];
    for (const [, fn] of due) fn(now);

    if (frame === warmUp) setScene();
    if (clip.miss) scoring.galera = Math.max(scoring.galera, 7);   // cold, but the run goes on
    if (clip.lift && frame > warmUp) scoring.galera = Math.min(100, scoring.galera + 0.32);
    if (clip.results && frame === 6) finish();
    moveAnimations();
  };

  /** Interleaved stereo, as base64 of 32-bit floats. */
  window.soundOf = async (from, count) => {
    clock.resume();
    const buffer = await sound, left = buffer.getChannelData(0), right = buffer.getChannelData(1);
    const mix = new Float32Array(count * 2);
    for (let i = 0; i < count; i++) { mix[i * 2] = left[from + i] || 0; mix[i * 2 + 1] = right[from + i] || 0; }
    const bytes = new Uint8Array(mix.buffer);
    let text = '';
    for (let i = 0; i < bytes.length; i += 32768) text += String.fromCharCode(...bytes.subarray(i, i + 32768));
    return btoa(text);
  };
}
