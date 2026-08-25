#!/usr/bin/env node
import { spawn, execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import pw from 'playwright-core';

import { PROTOCOL_VERSION, formatReport, median, scoreAgainstBaseline, validateProfileMatch } from './score.mjs';

const { chromium } = pw;
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const args = new Set(process.argv.slice(2));
const updateBaseline = args.has('--update-baseline');
const baselinePath = path.join(root, 'performance/mobile-baseline.json');
const resultDir = path.resolve(root, process.env.PERF_OUTPUT_DIR || '.perf-results');
const samples = positiveInt(process.env.PERF_SAMPLES, 3);
const measuredFrames = positiveInt(process.env.PERF_FRAMES, 45);
const cadenceMs = Math.max(0, Number.parseInt(process.env.PERF_CADENCE_MS || '0', 10) || 0);
const viewport = { width: 390, height: 844, dpr: 2 };
const fixtures = [
  { name: 'classic-normal-high', song: 'caprichoso-viva-cultura-popular', difficulty: 'normal', playStyle: 'classic', tier: 'high', dpr: 2, seek: 19.7 },
  { name: 'classic-hard-high', song: 'caprichoso-viva-cultura-popular', difficulty: 'hard', playStyle: 'classic', tier: 'high', dpr: 2, seek: 19.7 },
  { name: 'batucada-hard-high', song: 'garantido-perrecheologia', difficulty: 'hard', playStyle: 'bateria', tier: 'high', dpr: 2, seek: 38.5 },
  { name: 'batucada-hard-medium', song: 'garantido-perrecheologia', difficulty: 'hard', playStyle: 'bateria', tier: 'med', dpr: 1.5, seek: 38.5 },
];

const commitSha = git(['rev-parse', 'HEAD']);
const workingTreeDirty = git(['status', '--porcelain']).trim().length > 0;
const dirty = git(['status', '--porcelain', '--', 'index.html', 'src', 'public', 'vite.config.js']).trim().length > 0;
const commit = `${commitSha.slice(0, 12)}${dirty ? '-dirty' : ''}`;
const port = positiveInt(process.env.PERF_PORT, 4178);
const baseURL = process.env.PERF_URL || `http://127.0.0.1:${port}/`;

fs.mkdirSync(resultDir, { recursive: true });
let server = null;
let browser = null;

try {
  if (updateBaseline && (samples < 3 || measuredFrames < 45)) {
    throw new Error(`Refusing undersampled baseline: ${samples} samples x ${measuredFrames} frames; require at least 3 x 45`);
  }
  if (updateBaseline && dirty && process.env.PERF_ALLOW_DIRTY_BASELINE !== '1') {
    throw new Error('Refusing to establish a baseline with uncommitted app-source changes. Commit them first or explicitly set PERF_ALLOW_DIRTY_BASELINE=1.');
  }
  if (!fs.existsSync(path.join(root, 'dist/index.html'))) {
    throw new Error('dist/index.html is missing. Run npm run build before the benchmark.');
  }
  if (!process.env.PERF_URL) {
    server = await startServer(port);
  } else {
    await waitForServer(baseURL);
  }

  const executablePath = findChromium();
  const angle = process.env.PERF_ANGLE || 'swiftshader';
  try {
    browser = await chromium.launch({
      headless: process.env.PERF_HEADED !== '1',
      executablePath,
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

  const context = await browser.newContext({
    viewport: { width: viewport.width, height: viewport.height },
    deviceScaleFactor: viewport.dpr,
    hasTouch: true,
    isMobile: true,
    serviceWorkers: 'block',
  });

  const runs = [];
  for (const fixture of fixtures) {
    for (let sample = 0; sample < samples; sample++) {
      process.stdout.write(`PERF ${fixture.name} sample ${sample + 1}/${samples}\n`);
      runs.push(await measureFixture(context, fixture, sample));
    }
  }
  await context.close();

  const bundle = measureBundle();
  const aggregate = aggregateRuns(runs, bundle);
  const profile = {
    viewport,
    platform: process.platform,
    arch: process.arch,
    browser: await browser.version(),
    angle,
    rendererClass: classifyRenderer(runs[0]?.renderer?.gpu?.renderer),
  };
  const invariants = collectInvariants(runs);
  const current = {
    protocolVersion: PROTOCOL_VERSION,
    commit,
    commitSha,
    dirty,
    workingTreeDirty,
    generatedAt: new Date().toISOString(),
    profile,
    samples,
    measuredFrames,
    metrics: aggregate.metrics,
    resources: aggregate.resources,
    fixtures: aggregate.fixtures,
    sampleRuns: runs.map(summarizeRun),
    cadence: aggregate.cadence,
    bundle,
    invariants,
  };

  if (updateBaseline && invariants.some((invariant) => !invariant.pass)) {
    throw new Error(`Refusing to establish a failing baseline: ${invariants.filter((item) => !item.pass).map((item) => item.message).join('; ')}`);
  }
  let baseline;
  if (updateBaseline) {
    baseline = structuredClone(current);
    baseline.baselineScore = 100;
    fs.mkdirSync(path.dirname(baselinePath), { recursive: true });
    fs.writeFileSync(baselinePath, `${JSON.stringify(baseline, null, 2)}\n`);
    process.stdout.write(`Updated baseline: ${path.relative(root, baselinePath)}\n`);
  } else {
    baseline = JSON.parse(fs.readFileSync(baselinePath, 'utf8'));
  }

  validateProfileMatch(current, baseline);
  const comparison = scoreAgainstBaseline(current, baseline);
  const markdown = formatReport(comparison, current, baseline);
  const report = { ...current, comparison };
  const jsonPath = path.join(resultDir, `${commit}.json`);
  const markdownPath = path.join(resultDir, `${commit}.md`);
  fs.writeFileSync(jsonPath, `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(markdownPath, markdown);
  fs.writeFileSync(path.join(resultDir, 'latest.json'), `${JSON.stringify(report, null, 2)}\n`);
  fs.writeFileSync(path.join(resultDir, 'latest.md'), markdown);
  if (process.env.GITHUB_STEP_SUMMARY) fs.appendFileSync(process.env.GITHUB_STEP_SUMMARY, markdown);

  process.stdout.write(markdown);
  process.stdout.write(`JSON: ${path.relative(root, jsonPath)}\n`);
  if (!updateBaseline && process.env.PERF_NO_GATE !== '1' && comparison.status === 'fail') process.exitCode = 1;
} catch (error) {
  const failure = `PERF HARNESS FAILED: ${error?.stack || error}`;
  console.error(failure);
  fs.mkdirSync(resultDir, { recursive: true });
  fs.writeFileSync(path.join(resultDir, `${commit}-error.txt`), `${failure}\n`);
  process.exitCode = 1;
} finally {
  await browser?.close().catch(() => {});
  if (server) server.kill('SIGTERM');
}

async function measureFixture(context, fixture, sample) {
  const page = await context.newPage();
  const errors = [];
  page.on('pageerror', (error) => errors.push(`page: ${error.message}`));
  page.on('console', (message) => {
    if (message.type() === 'error') errors.push(`console: ${message.text()}`);
  });

  try {
    const runURL = new URL(baseURL);
    runURL.searchParams.set('perf', `${fixture.name}-${sample}-${Date.now()}`);
    await page.goto(runURL.href, { waitUntil: 'domcontentloaded', timeout: 60_000 });
    await page.waitForFunction((song) => globalThis.__BM__?.charts?.[song]
      && globalThis.__BM__?.songs?.length === 20
      && !document.getElementById('menu')?.classList.contains('hidden'), fixture.song, { timeout: 60_000 });
    const cdp = await context.newCDPSession(page);
    await cdp.send('Page.setWebLifecycleState', { state: 'active' });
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
        difficulty: config.difficulty,
        playStyle: config.playStyle,
        autoplay: true,
        seek: config.seek,
      });
    }, fixture);
    await page.waitForFunction(() => globalThis.__BM__.game?.state === 'playing', null, { timeout: 60_000 });
    const cadence = cadenceMs > 0
      ? await page.evaluate((duration) => globalThis.__BM__.qa.frames(duration), cadenceMs)
      : null;

    const measurements = await page.evaluate(({ config, measuredFrames, sample }) => {
      const bm = globalThis.__BM__;
      const game = bm.game;
      const qa = bm.qa;
      cancelAnimationFrame(game._rafId);
      game._rafId = 0;
      game.perf.pacing = false;

      const renderables = [
        game.arena.group,
        game.arenaFloor.mesh,
        game.ribbons.group,
        game.highway.mesh,
        game.dust.points,
        game.curingaGate.mesh,
        game.notes.group,
        game.rings.mesh,
        game.sparks.points,
      ].filter(Boolean);
      const visibility = renderables.map((object) => object.visible);
      const setVisible = (visible) => renderables.forEach((object) => { object.visible = visible; });
      const cpuCalibration = () => {
        const values = [];
        let sink = 0x12345678;
        for (let run = 0; run < 5; run++) {
          const start = performance.now();
          for (let index = 0; index < 8_000_000; index++) {
            sink = Math.imul(sink ^ index, 1664525) + 1013904223 | 0;
          }
          values.push(performance.now() - start);
        }
        globalThis.__PERF_CALIBRATION_SINK__ = sink;
        values.sort((a, b) => a - b);
        return values[2];
      };

      qa.frameCost(15, config.dpr);
      const calibrationMs = cpuCalibration();
      const before = game._performanceSnapshot();
      setVisible(false);
      qa.frameCost(8, config.dpr);
      const empty = qa.frameCost(measuredFrames, config.dpr);
      visibility.forEach((visible, index) => { renderables[index].visible = visible; });
      qa.frameCost(8, config.dpr);
      const full = qa.frameCost(measuredFrames, config.dpr);
      const tick = qa.tickCost(100);
      const burst = qa.burstStress(measuredFrames, config.dpr);
      visibility.forEach((visible, index) => { renderables[index].visible = visible; });
      const after = game._performanceSnapshot();

      return {
        fixture: config,
        full,
        empty,
        tick,
        calibrationMs,
        burst,
        actualTier: game.perf.tier,
        before,
        after,
      };
    }, { config: fixture, measuredFrames, sample });

    return { ...measurements, cadence, errors, renderer: measurements.after.renderer };
  } finally {
    await page.close();
  }
}

function aggregateRuns(runs, bundle) {
  const grouped = new Map();
  for (const run of runs) {
    const values = grouped.get(run.fixture.name) || [];
    values.push(run);
    grouped.set(run.fixture.name, values);
  }
  const fixtureReports = [];
  for (const fixture of fixtures) {
    const values = grouped.get(fixture.name) || [];
    fixtureReports.push({
      name: fixture.name,
      song: fixture.song,
      difficulty: fixture.difficulty,
      playStyle: fixture.playStyle,
      tier: fixture.tier,
      frameMs: median(values.map((run) => run.full.msPerFrame)),
      emptyFrameMs: median(values.map((run) => run.empty.msPerFrame)),
      frameRatio: median(values.map((run) => run.full.msPerFrame / run.empty.msPerFrame)),
      tickP95Ms: median(values.map((run) => run.tick.p95)),
      cpuCalibrationMs: median(values.map((run) => run.calibrationMs)),
      tickCalibrationRatio: median(values.map((run) => run.tick.p95 / run.calibrationMs)),
      burstIdleMs: median(values.map((run) => run.burst.idleMsPerFrame)),
      burstMs: median(values.map((run) => run.burst.burstMsPerFrame)),
      burstOverheadRatio: median(values.map((run) => run.burst.burstMsPerFrame / run.burst.idleMsPerFrame)),
      frameCalibrationSamples: values.map((run) => +(run.full.msPerFrame / run.calibrationMs).toFixed(4)),
      burstCalibrationSamples: values.map((run) => +(run.burst.burstMsPerFrame / run.calibrationMs).toFixed(4)),
      frameCalibrationSpreadPct: +spreadPct(values.map((run) => run.full.msPerFrame / run.calibrationMs)).toFixed(2),
      burstCalibrationSpreadPct: +spreadPct(values.map((run) => run.burst.burstMsPerFrame / run.calibrationMs)).toFixed(2),
      cadenceP95Ms: median(values.map((run) => run.cadence?.p95).filter(Number.isFinite)),
      cadenceJankPct: median(values.map((run) => run.cadence?.over20).filter(Number.isFinite)),
    });
  }
  const fixtureByName = Object.fromEntries(fixtureReports.map((fixture) => [fixture.name, fixture]));
  const resources = {};
  for (const key of ['calls', 'triangles', 'programs', 'textures', 'geometries']) {
    resources[key === 'calls' ? 'drawCalls' : key] = Math.max(...runs.map((run) => run.after.renderer[key] ?? 0));
  }
  resources.domNodes = Math.max(...runs.map((run) => run.after.runtime.domNodes));
  return {
    metrics: {
      classicNormalFrameCalibrationRatio: ratio(fixtureByName['classic-normal-high']),
      classicHardFrameCalibrationRatio: ratio(fixtureByName['classic-hard-high']),
      percussionHighFrameCalibrationRatio: ratio(fixtureByName['batucada-hard-high']),
      percussionMediumFrameCalibrationRatio: ratio(fixtureByName['batucada-hard-medium']),
      burstFrameCalibrationRatio: +median(fixtureReports.map((fixture) => fixture.burstMs / fixture.cpuCalibrationMs)).toFixed(4),
      tickCalibrationRatio: +median(fixtureReports.map((fixture) => fixture.tickCalibrationRatio)).toFixed(4),
      bundleBytes: bundle.rawBytes,
    },
    resources,
    fixtures: fixtureReports,
    cadence: {
      p95Ms: finiteOrNull(median(fixtureReports.map((fixture) => fixture.cadenceP95Ms).filter(Number.isFinite)), 2),
      jankPct: finiteOrNull(median(fixtureReports.map((fixture) => fixture.cadenceJankPct).filter(Number.isFinite)), 1),
      scored: false,
      collected: cadenceMs > 0,
    },
  };
}

function collectInvariants(runs) {
  const invariants = [];
  const add = (name, pass, message) => invariants.push({ name, pass, message });
  add('browser-errors', runs.every((run) => run.errors.length === 0), runs.flatMap((run) => run.errors).join('; ') || 'No browser errors');
  add('context-live', runs.every((run) => !run.after.renderer.contextLost), 'WebGL context remained available');
  add('viewport', runs.every((run) => run.after.renderer.cssWidth === viewport.width
    && run.after.renderer.cssHeight === viewport.height), `Renderer remained ${viewport.width}x${viewport.height} CSS pixels`);
  add('pixel-ratio', runs.every((run) => run.full.dpr === run.fixture.dpr), 'Measured at each fixture DPR');
  add('fixture-mode', runs.every((run) => run.after.game.playStyle === run.fixture.playStyle
    && run.after.game.difficulty === run.fixture.difficulty
    && run.actualTier === run.fixture.tier
    && run.after.renderer.bloom === (run.fixture.tier === 'high')), 'Fixture mode, difficulty, and quality matched');
  add('resource-stability', runs.every((run) => ['geometries', 'textures', 'programs'].every((key) =>
    run.before.renderer[key] === run.after.renderer[key])), 'Renderer resource counts stayed stable during each sample');
  add('finite-measurements', runs.every((run) => [run.full.msPerFrame, run.empty.msPerFrame,
    run.tick.p95, run.calibrationMs, run.burst.burstMsPerFrame].every((value) => Number.isFinite(value) && value > 0)),
  'All synchronized measurements were positive and finite');
  const grouped = groupRuns(runs);
  add('sample-stability', [...grouped.values()].every((values) => {
    const frameSpread = spreadPct(values.map((run) => run.full.msPerFrame / run.calibrationMs));
    const burstSpread = spreadPct(values.map((run) => run.burst.burstMsPerFrame / run.calibrationMs));
    return frameSpread <= 20 && burstSpread <= 20;
  }), 'Normalized frame samples stayed within 20% of each other');
  return invariants;
}

function measureBundle() {
  const files = [];
  for (const relative of ['index.html', ...listFiles(path.join(root, 'dist/assets')).map((file) => path.relative(path.join(root, 'dist'), file))]) {
    if (!/\.(?:html|js|css)$/.test(relative)) continue;
    const absolute = path.join(root, 'dist', relative);
    const data = fs.readFileSync(absolute);
    files.push({ file: relative, bytes: data.length, gzipBytes: gzipSync(data).length });
  }
  return {
    rawBytes: files.reduce((sum, file) => sum + file.bytes, 0),
    gzipBytes: files.reduce((sum, file) => sum + file.gzipBytes, 0),
    files,
  };
}

function ratio(fixture) {
  return +(fixture.frameMs / fixture.cpuCalibrationMs).toFixed(4);
}

function summarizeRun(run) {
  return {
    fixture: run.fixture.name,
    tier: run.fixture.tier,
    actualTier: run.actualTier,
    frameMs: run.full.msPerFrame,
    emptyFrameMs: run.empty.msPerFrame,
    burstMs: run.burst.burstMsPerFrame,
    tickP95Ms: run.tick.p95,
    cpuCalibrationMs: +run.calibrationMs.toFixed(3),
    frameCalibrationRatio: +(run.full.msPerFrame / run.calibrationMs).toFixed(4),
    burstCalibrationRatio: +(run.burst.burstMsPerFrame / run.calibrationMs).toFixed(4),
    errors: run.errors,
  };
}

function groupRuns(runs) {
  const grouped = new Map();
  for (const run of runs) {
    const values = grouped.get(run.fixture.name) || [];
    values.push(run);
    grouped.set(run.fixture.name, values);
  }
  return grouped;
}

function spreadPct(values) {
  const finite = values.filter((value) => Number.isFinite(value) && value > 0);
  if (finite.length < 2) return 0;
  return ((Math.max(...finite) / Math.min(...finite)) - 1) * 100;
}

function finiteOrNull(value, digits) {
  return Number.isFinite(value) ? +value.toFixed(digits) : null;
}

function listFiles(directory) {
  if (!fs.existsSync(directory)) return [];
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const absolute = path.join(directory, entry.name);
    return entry.isDirectory() ? listFiles(absolute) : [absolute];
  });
}

async function startServer(port) {
  const vite = path.join(root, 'node_modules/.bin/vite');
  const child = spawn(vite, ['preview', '--host', '127.0.0.1', '--port', String(port), '--strictPort'], {
    cwd: root,
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  child.stdout.on('data', (chunk) => { output += chunk; });
  child.stderr.on('data', (chunk) => { output += chunk; });
  child.unref();
  try {
    await waitForServer(`http://127.0.0.1:${port}/`, child);
  } catch (error) {
    child.kill('SIGTERM');
    throw new Error(`${error.message}\n${output}`);
  }
  return child;
}

async function waitForServer(url, child = null) {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (child?.exitCode != null) throw new Error(`Preview server exited with ${child.exitCode}`);
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch { /* still starting */ }
    await new Promise((resolve) => setTimeout(resolve, 100));
  }
  throw new Error(`Timed out waiting for ${url}`);
}

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) return process.env.CHROMIUM_PATH;
  const bundled = chromium.executablePath();
  if (bundled && fs.existsSync(bundled)) return bundled;
  const roots = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
  ];
  for (const cache of roots) {
    if (!fs.existsSync(cache)) continue;
    const versions = fs.readdirSync(cache).filter((name) => name.startsWith('chromium-')).sort().reverse();
    for (const version of versions) {
      for (const relative of [
        'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
        'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
        'chrome-linux/chrome',
      ]) {
        const candidate = path.join(cache, version, relative);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  throw new Error('Chromium not found. Run: npx playwright-core install chromium');
}

function classifyRenderer(renderer = '') {
  if (/swiftshader/i.test(renderer)) return 'swiftshader';
  if (/apple|metal/i.test(renderer)) return 'metal';
  return String(renderer || 'unknown').replace(/\s+/g, ' ').slice(0, 80);
}

function git(arguments_) {
  return execFileSync('git', arguments_, { cwd: root, encoding: 'utf8' }).trim();
}

function positiveInt(value, fallback) {
  const parsed = Number.parseInt(value, 10);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
