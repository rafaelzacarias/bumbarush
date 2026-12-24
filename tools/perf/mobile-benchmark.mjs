#!/usr/bin/env node
/**
 * Mobile performance gate: is this commit materially more expensive than the reference?
 *
 * Both builds run side by side in one browser and take turns drawing the same
 * moment of the same songs, so the answer does not depend on how fast the
 * machine is, what it runs on, or what else it is doing.
 */
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import pw from 'playwright-core';

import { PROTOCOL_VERSION, formatReport, median, pairedSpreadPct, scoreAgainstBaseline } from './score.mjs';
import { findChromium } from '../lib/chromium.mjs';

const { chromium } = pw;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const updateBaseline = process.argv.includes('--update-baseline');
const baselinePath = path.join(root, 'performance/mobile-baseline.json');
const resultDir = path.resolve(root, process.env.PERF_OUTPUT_DIR || '.perf-results');
const rounds = positiveInt(process.env.PERF_ROUNDS, 7);
const framesPerRound = positiveInt(process.env.PERF_FRAMES, 3);
const ticksPerRound = 300;
const cadenceMs = Math.max(0, Number.parseInt(process.env.PERF_CADENCE_MS || '0', 10) || 0);
const viewport = { width: 390, height: 844, dpr: 2 };
const BUILDS = ['reference', 'current'];
const fixtures = [
  { name: 'classic-normal-high', song: 'caprichoso-viva-cultura-popular', difficulty: 'normal', playStyle: 'classic', tier: 'high', dpr: 2, seek: 19.7 },
  { name: 'classic-hard-high', song: 'caprichoso-viva-cultura-popular', difficulty: 'hard', playStyle: 'classic', tier: 'high', dpr: 2, seek: 19.7 },
  { name: 'batucada-hard-high', song: 'garantido-perrecheologia', difficulty: 'hard', playStyle: 'bateria', tier: 'high', dpr: 2, seek: 38.5 },
  { name: 'batucada-hard-medium', song: 'garantido-perrecheologia', difficulty: 'hard', playStyle: 'bateria', tier: 'med', dpr: 1.5, seek: 38.5 },
];
const FRAME_METRIC = {
  'classic-normal-high': 'classicNormalFrameMs',
  'classic-hard-high': 'classicHardFrameMs',
  'batucada-hard-high': 'percussionHighFrameMs',
  'batucada-hard-medium': 'percussionMediumFrameMs',
};

const commitSha = git(['rev-parse', 'HEAD']);
const dirty = git(['status', '--porcelain', '--', 'index.html', 'src', 'public', 'vite.config.js']).length > 0;
const commit = `${commitSha.slice(0, 12)}${dirty ? '-dirty' : ''}`;
const port = positiveInt(process.env.PERF_PORT, 4178);
const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'bumba-perf-'));
const servers = [];
let browser = null;

fs.mkdirSync(resultDir, { recursive: true });
try {
  if (updateBaseline && (rounds < 5 || framesPerRound < 3)) {
    throw new Error(`Refusing undersampled baseline: ${rounds} rounds x ${framesPerRound} frames; require at least 5 x 3`);
  }
  if (updateBaseline && dirty) {
    throw new Error('Refusing to promote uncommitted app-source changes: the reference is a commit other machines have to be able to check out. Commit and push it first.');
  }
  if (!fs.existsSync(path.join(root, 'dist/index.html'))) {
    throw new Error('dist/index.html is missing. Run npm run build before the benchmark.');
  }
  const baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  if (baseline.protocolVersion !== PROTOCOL_VERSION) {
    throw new Error(`Unsupported performance baseline protocol: ${baseline.protocolVersion ?? 'missing'}`);
  }

  const dist = { reference: buildReference(baseline.commitSha), current: path.join(root, 'dist') };
  const url = {
    reference: await startServer(dist.reference, port + 1),
    current: process.env.PERF_URL || await startServer(dist.current, port),
  };
  browser = await launch();
  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.dpr,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });

  const runs = [];
  for (const fixture of fixtures) {
    const run = await measureFixture(context, url, fixture);
    runs.push(run);
    process.stdout.write(`PERF ${fixture.name}: ${run.reference.frame.toFixed(1)} -> ${run.current.frame.toFixed(1)} ms/frame, burst ${run.reference.burst.toFixed(1)} -> ${run.current.burst.toFixed(1)}, tick ${run.reference.tick.toFixed(3)} -> ${run.current.tick.toFixed(3)}\n`);
  }

  const profile = {
    viewport,
    platform: process.platform,
    arch: process.arch,
    browser: browser.version(),
    rendererClass: classifyRenderer(runs[0].snapshots.current.after.renderer.gpu?.renderer),
  };
  const invariants = collectInvariants(runs);
  const reference = { protocolVersion: PROTOCOL_VERSION, commit: baseline.commit, ...aggregate(runs, 'reference', dist.reference) };
  const current = {
    protocolVersion: PROTOCOL_VERSION,
    commit,
    commitSha,
    dirty,
    generatedAt: new Date().toISOString(),
    profile,
    rounds,
    framesPerRound,
    ...aggregate(runs, 'current', dist.current),
    invariants,
  };
  const comparison = scoreAgainstBaseline(current, reference);

  if (updateBaseline) {
    const broken = invariants.filter((invariant) => !invariant.pass);
    if (broken.length) throw new Error(`Refusing to promote a failing run: ${broken.map((item) => item.message).join('; ')}`);
    const promoted = { ...current, replaces: { commit: baseline.commit, scoreAgainstIt: comparison.score } };
    delete promoted.invariants;
    delete promoted.dirty;
    fs.writeFileSync(baselinePath, `${JSON.stringify(promoted, null, 2)}\n`);
    process.stdout.write(`Promoted ${commit} to reference (${comparison.score} against ${baseline.commit}). Push it before CI needs it.\n`);
  }

  const markdown = formatReport(comparison, { ...current, fixtures: runs }, reference);
  const report = `${JSON.stringify({ ...current, reference, sampleRuns: runs, comparison }, null, 2)}\n`;
  for (const name of [commit, 'latest']) {
    fs.writeFileSync(path.join(resultDir, `${name}.json`), report);
    fs.writeFileSync(path.join(resultDir, `${name}.md`), markdown);
  }
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);
  process.stdout.write(markdown);
  if (!updateBaseline && process.env.PERF_NO_GATE !== '1' && comparison.status === 'fail') process.exitCode = 1;
} catch (error) {
  const failure = `PERF HARNESS FAILED: ${error?.stack || error}`;
  console.error(failure);
  fs.writeFileSync(path.join(resultDir, `${commit}-error.txt`), `${failure}\n`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  for (const server of servers) server.kill('SIGTERM');
  fs.rmSync(scratch, { recursive: true, force: true });
}

async function measureFixture(context, url, fixture) {
  const pages = {};
  const errors = [];
  try {
    const run = { name: fixture.name, tier: fixture.tier, errors, snapshots: {}, rounds: { frame: [], burst: [], tick: [] } };
    for (const build of BUILDS) {
      const page = pages[build] = await context.newPage();
      page.on('pageerror', (error) => errors.push(`${build}: ${error.message}`));
      page.on('console', (message) => {
        if (message.type() === 'error') errors.push(`${build}: ${message.text()}`);
      });
      run.snapshots[build] = { before: await prepare(page, url[build], fixture) };
    }

    for (const metric of Object.keys(run.rounds)) {
      const count = metric === 'tick' ? ticksPerRound : framesPerRound;
      for (let round = 0; round < rounds; round++) {
        const pair = {};
        // Swap who goes first, so a machine that slows down favours neither build.
        for (const build of round % 2 ? [...BUILDS].reverse() : BUILDS) {
          pair[build] = await pages[build].evaluate(([metric, count]) => globalThis.__PERF__[metric](count), [metric, count]);
        }
        run.rounds[metric].push(pair);
      }
    }

    run.spreadPct = {};
    for (const build of BUILDS) {
      run.snapshots[build].after = await pages[build].evaluate(() => globalThis.__PERF__.snapshot());
      run[build] = {};
      for (const [metric, pairs] of Object.entries(run.rounds)) run[build][metric] = median(pairs.map((pair) => pair[build]));
    }
    for (const [metric, pairs] of Object.entries(run.rounds)) {
      run.spreadPct[metric] = pairedSpreadPct(pairs.map((pair) => pair.current / pair.reference));
    }
    if (cadenceMs > 0) {
      const page = pages.cadence = await context.newPage();
      await startSong(page, url.current, fixture);
      run.cadence = await page.evaluate((duration) => globalThis.__BM__.qa.frames(duration), cadenceMs);
    }
    return run;
  } finally {
    for (const page of Object.values(pages)) await page.close();
  }
}

async function startSong(page, url, fixture) {
  page.setDefaultTimeout(120_000);
  await page.goto(url, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction((song) => globalThis.__BM__?.charts?.[song]
    && globalThis.__BM__?.songs?.length === 20
    && !document.getElementById('menu')?.classList.contains('hidden'), fixture.song);
  await page.bringToFront();
  await page.evaluate(async (config) => {
    const bm = globalThis.__BM__;
    bm.settings.set('qualityTier', config.tier);
    bm.settings.set('bloom', config.tier === 'high');
    bm.settings.set('volume', 0);
    bm.settings.set('shake', false);
    bm.settings.set('analytics', false);
    bm.game.applySettings();
    bm.game.perf.pacing = false;
    await bm.start(config.song, {
      difficulty: config.difficulty, playStyle: config.playStyle, autoplay: true, seek: config.seek,
    });
  }, fixture);
  await page.waitForFunction(() => globalThis.__BM__.game?.state === 'playing');
}

async function prepare(page, url, fixture) {
  await startSong(page, url, fixture);
  // Runs inside both builds, so it may only lean on what the reference has too.
  return page.evaluate((config) => {
    const { game, audio } = globalThis.__BM__;
    cancelAnimationFrame(game._rafId);
    game._rafId = 0;
    game.music.stop();
    game.perf.pacing = false;
    // The audio clock runs in real time; setting it by hand gives both builds the same song moments.
    game.conductor.running = false;
    const latency = audio.outputLatency + game.conductor.offsetSec;
    let song = config.seek;
    let clock = performance.now();
    const step = (count, seconds = 1 / 60) => {
      while (count-- > 0) {
        song += seconds;
        clock += 1000 / 60;
        game.conductor._t = song + latency;
        game._tick(clock);
      }
    };
    const gl = game.stage.renderer.getContext();
    const pixel = new Uint8Array(4);
    // readPixels has to wait for the GPU; finish() is a no-op on several drivers.
    const sync = () => gl.readPixels(0, 0, 1, 1, gl.RGBA, gl.UNSIGNED_BYTE, pixel);
    // One frozen moment, drawn over and over: rounds then differ by noise alone, not by who had a hit on screen.
    const frame = (count) => {
      step(1, 0);
      sync();
      const start = performance.now();
      step(count, 0);
      sync();
      return (performance.now() - start) / count;
    };
    globalThis.__PERF__ = {
      frame,
      burst(count) {
        const lanes = game.chart.lanes;
        for (let wave = 0; wave < 12; wave++) {
          for (let lane = 0; lane < lanes; lane++) {
            const x = (lane - (lanes - 1) / 2) * 1.62;
            const at = game.songTime - wave * 0.02;
            game.sparks.burst(x, 0.3, 0, 40, at, { color: game.theme.accent, speed: 10, life: 1.1, size: 15, grav: 9, spread: 2 });
            game.rings.fire(x, 0.22, 0, at, { radius: 4, life: 0.9, thickness: 0.3, color: game.theme.accent });
          }
        }
        return frame(count);
      },
      // Drawing is left out: it would queue a hundred software frames nobody times.
      tick(count) {
        const { stage } = game;
        stage.render = () => {};
        const start = performance.now();
        step(count);
        const ms = (performance.now() - start) / count;
        delete stage.render;
        return ms;
      },
      snapshot: () => ({ ...game._performanceSnapshot(), tier: game.perf.tier }),
    };
    step(3);
    frame(1);
    return globalThis.__PERF__.snapshot();
  }, fixture);
}

function aggregate(runs, build, dist) {
  const metrics = {};
  for (const run of runs) metrics[FRAME_METRIC[run.name]] = round(run[build].frame);
  metrics.burstFrameMs = round(median(runs.map((run) => run[build].burst)));
  metrics.tickMs = round(median(runs.map((run) => run[build].tick)));
  const bundle = measureBundle(dist);
  metrics.bundleBytes = bundle.rawBytes;

  const after = runs.map((run) => run.snapshots[build].after);
  const resources = { domNodes: Math.max(...after.map((snapshot) => snapshot.runtime.domNodes)) };
  for (const [key, source] of [['drawCalls', 'calls'], ['triangles', 'triangles'], ['programs', 'programs'], ['textures', 'textures'], ['geometries', 'geometries']]) {
    resources[key] = Math.max(...after.map((snapshot) => snapshot.renderer[source] ?? 0));
  }
  return { metrics, resources, bundle };
}

function collectInvariants(runs) {
  const invariants = [];
  const add = (name, pass, message) => invariants.push({ name, pass, message });
  const errors = runs.flatMap((run) => run.errors);
  const views = runs.flatMap((run) => BUILDS.map((build) => ({ fixture: fixtures.find((item) => item.name === run.name), ...run.snapshots[build] })));
  add('browser-errors', errors.length === 0, errors.join('; ') || 'No browser errors');
  add('context-live', views.every((view) => !view.after.renderer.contextLost), 'WebGL context remained available');
  add('viewport', views.every((view) => view.after.renderer.cssWidth === viewport.width
    && view.after.renderer.cssHeight === viewport.height), `Renderer remained ${viewport.width}x${viewport.height} CSS pixels`);
  add('pixel-ratio', views.every((view) => view.after.renderer.pixelRatio === view.fixture.dpr), 'Measured at each fixture DPR');
  add('fixture-mode', views.every((view) => view.after.game.playStyle === view.fixture.playStyle
    && view.after.game.difficulty === view.fixture.difficulty
    && view.after.tier === view.fixture.tier
    && view.after.renderer.bloom === (view.fixture.tier === 'high')), 'Fixture mode, difficulty, and quality matched');
  add('resource-stability', views.every((view) => ['geometries', 'textures', 'programs'].every((key) =>
    view.before.renderer[key] === view.after.renderer[key])), 'Renderer resource counts stayed stable during each sample');
  add('finite-measurements', runs.every((run) => Object.values(run.rounds).flat().every((pair) =>
    BUILDS.every((build) => Number.isFinite(pair[build]) && pair[build] > 0))), 'All synchronized measurements were positive and finite');
  add('sample-stability', runs.every((run) => run.spreadPct.frame <= 20 && run.spreadPct.burst <= 20),
    'Paired frame rounds stayed within 20% of each other');
  return invariants;
}

/** Check the reference commit out next to this one and build it with the same tools. */
function buildReference(sha) {
  try {
    git(['cat-file', '-e', `${sha}^{commit}`]);
  } catch {
    git(['fetch', '--quiet', '--depth=1', 'origin', sha]);   // CI clones are one commit deep
  }
  const tree = path.join(scratch, 'source');
  const dist = path.join(scratch, 'dist');
  git(['worktree', 'add', '--quiet', '--detach', tree, sha]);
  try {
    const lock = (directory) => fs.readFileSync(path.join(directory, 'package-lock.json'), 'utf8');
    if (lock(tree) === lock(root)) fs.symlinkSync(path.join(root, 'node_modules'), path.join(tree, 'node_modules'));
    else execFileSync('npm', ['ci', '--no-audit', '--no-fund'], { cwd: tree, stdio: 'ignore' });
    execFileSync(path.join(root, 'node_modules/.bin/vite'), ['build', '--outDir', dist, '--emptyOutDir', '--logLevel', 'error'], { cwd: tree, stdio: 'inherit' });
  } finally {
    git(['worktree', 'remove', '--force', tree]);
  }
  return dist;
}

async function launch() {
  const angle = process.env.PERF_ANGLE || 'swiftshader';
  try {
    return await chromium.launch({
      headless: process.env.PERF_HEADED !== '1',
      executablePath: findChromium(),
      args: [
        '--autoplay-policy=no-user-gesture-required',
        `--use-angle=${angle}`,
        '--enable-gpu',
        '--disable-background-timer-throttling',
        '--disable-backgrounding-occluded-windows',
        '--disable-renderer-backgrounding',
        '--window-position=2400,1200',
        '--window-size=430,900',
        ...(process.platform === 'linux' ? ['--no-sandbox'] : []),
      ],
    });
  } catch (error) {
    throw new Error(`Could not launch Chromium with ANGLE=${angle}. Run "npx playwright-core install --with-deps chromium"; Linux also needs SwiftShader/Vulkan libraries. ${error.message}`);
  }
}

function measureBundle(dist) {
  const files = [];
  for (const file of ['index.html', ...fs.readdirSync(path.join(dist, 'assets')).map((name) => `assets/${name}`)]) {
    if (!/\.(?:html|js|css)$/.test(file)) continue;
    const data = fs.readFileSync(path.join(dist, file));
    files.push({ file, bytes: data.length, gzipBytes: gzipSync(data).length });
  }
  return {
    rawBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    gzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
    files,
  };
}

async function startServer(dist, port) {
  const url = `http://127.0.0.1:${port}/`;
  const server = spawn(path.join(root, 'node_modules/.bin/vite'), ['preview', '--outDir', dist, '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root, stdio: ['ignore', 'pipe', 'pipe'],
  });
  servers.push(server);
  let output = '';
  server.stdout.on('data', (chunk) => { output += chunk; });
  server.stderr.on('data', (chunk) => { output += chunk; });
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline && server.exitCode == null) {
    try {
      if ((await fetch(url)).ok) return url;
    } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Preview server did not start on ${url}\n${output}`);
}

function classifyRenderer(renderer = '') {
  if (/swiftshader/i.test(renderer)) return 'swiftshader';
  if (/apple|metal/i.test(renderer)) return 'metal';
  return String(renderer || 'unknown').replace(/\s+/g, ' ').slice(0, 80);
}

function git(args) {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim();
}

function round(value) { return +value.toFixed(4); }

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
