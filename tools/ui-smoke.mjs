import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import pw from 'playwright-core';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const output = path.resolve(root, process.env.UI_OUTPUT_DIR || '.perf-results/ui');
const baseURL = process.env.UI_URL || 'http://localhost:5184';
const before = process.env.UI_BEFORE === '1';
const cache = path.join(os.homedir(), 'Library/Caches/ms-playwright');
const installed = fs.existsSync(cache) ? fs.readdirSync(cache)
  .filter((name) => /^chromium-\d+$/.test(name))
  .sort((left, right) => Number(right.split('-')[1]) - Number(left.split('-')[1])) : [];
const executablePath = process.env.CHROMIUM_PATH || installed.flatMap((name) => [
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
].map((suffix) => path.join(cache, name, suffix))).find((file) => fs.existsSync(file));
const browser = await pw.chromium.launch({
  executablePath,
  headless: process.env.UI_HEADLESS === '1',
  args: ['--autoplay-policy=no-user-gesture-required', '--window-position=2400,1200',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const scenarios = [
  { name: 'phone-batucada', width: 390, height: 844, side: 'garantido', style: 'bateria' },
  { name: 'phone-classic', width: 390, height: 844, side: 'caprichoso', style: 'classic' },
  { name: 'small-phone', width: 320, height: 568, side: 'caprichoso', style: 'bateria' },
  { name: 'landscape', width: 844, height: 390, side: 'garantido', style: 'classic' },
  { name: 'desktop', width: 1440, height: 900, side: 'caprichoso', style: 'classic' },
];
fs.mkdirSync(output, { recursive: true });
const reports = [];
try {
  for (const scenario of scenarios) {
    const context = await browser.newContext({
      viewport: { width: scenario.width, height: scenario.height },
      deviceScaleFactor: 2,
      isMobile: scenario.width < 1000,
      hasTouch: true,
      serviceWorkers: 'block',
    });
    if (before) {
      const css = execFileSync('git', ['show', `${process.env.UI_BASE_REF || 'HEAD'}:src/styles.css`], { cwd: root, encoding: 'utf8' });
      await context.route('**/src/styles.css', (route) => route.fulfill({ contentType: 'text/css', body: css }));
    }
    const page = await context.newPage();
    const errors = [];
    page.on('pageerror', (error) => errors.push(error.message));
    page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
    await page.goto(baseURL);
    const song = scenario.side === 'garantido' ? 'garantido-perrecheologia' : 'caprichoso-viva-cultura-popular';
    await page.waitForFunction((id) => window.__BM__?.charts?.[id]
      && !document.querySelector('#menu').classList.contains('hidden'), song);
    await page.evaluate(async ({ song, scenario }) => {
      const bm = window.__BM__;
      bm.settings.set('volume', 0);
      bm.settings.set('shake', false);
      bm.settings.set('qualityTier', 'high');
      await bm.start(song, { autoplay: true, seek: 38.5, difficulty: 'hard', playStyle: scenario.style });
    }, { song, scenario });
    await page.waitForFunction(() => window.__BM__.game.state === 'playing');
    await page.locator('#btn-pause').click();
    await page.locator('#pause').waitFor({ state: 'visible' });
    assert.equal(await page.evaluate(() => window.__BM__.game.state), 'paused');
    await page.screenshot({ path: path.join(output, `${scenario.name}-pause.png`) });
    await page.locator('#pause .solid-btn').click();
    await page.waitForFunction(() => window.__BM__.game.state === 'playing');
    const report = await page.evaluate((scenario) => {
      const game = window.__BM__.game;
      cancelAnimationFrame(game._rafId);
      game._rafId = 0;
      game.setSide(scenario.side);
      game.perf.pacing = false;
      game._tick(performance.now());
      game.hud.setScore(1234567);
      game.hud.setCombo(128, false);
      game.hud.setProgress(.42);
      game.hud.setPad('apito', 1, false, 0, true);
      game.hud.setPad('galera', 0, false, .4, false);
      game.hud.el.banner.classList.remove('go');
      for (const animation of document.getAnimations()) {
        if (animation.effect?.getTiming().iterations !== Infinity) animation.finish();
      }
      const rect = (selector) => document.querySelector(selector).getBoundingClientRect().toJSON();
      const score = document.querySelector('.score-value');
      const pad = document.querySelector('.curinga-pad.hot');
      game.stage.render(game.songTime);
      const gl = game.stage.renderer.getContext();
      const pixels = new Uint8Array(gl.drawingBufferWidth * gl.drawingBufferHeight * 4);
      gl.readPixels(0, 0, gl.drawingBufferWidth, gl.drawingBufferHeight, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
      let lit = 0;
      for (let index = 0; index < pixels.length; index += 4) {
        if (Math.max(pixels[index], pixels[index + 1], pixels[index + 2]) > 32) lit++;
      }
      return {
        name: scenario.name,
        title: rect('.hud-song'), bar: rect('.hud-top'), pause: rect('.hud-pause'), rail: rect('.curinga-rail'),
        scoreFits: score.scrollWidth <= score.clientWidth,
        padBackground: getComputedStyle(pad).backgroundColor,
        padAnimation: getComputedStyle(pad).animationName,
        litFraction: lit / (pixels.length / 4),
        side: game.side,
        draws: game.stage.renderer.info.render.calls,
        contextLost: gl.isContextLost(),
      };
    }, scenario);
    assert.ok(report.litFraction > .15, `${scenario.name}: blank scene`);
    assert.equal(report.side, scenario.side);
    assert.equal(report.contextLost, false);
    if (!before) {
      assert.equal(report.bar.height, 48);
      assert.equal(report.scoreFits, true, `${scenario.name}: score clipped`);
      assert.ok(report.title.right <= report.pause.left, `${scenario.name}: title overlaps pause`);
      assert.ok(report.pause.bottom <= report.rail.top, `${scenario.name}: pause overlaps rail`);
      assert.equal(report.padBackground, 'rgb(255, 206, 77)');
      assert.equal(report.padAnimation, 'none');
    }
    await page.screenshot({ path: path.join(output, `${scenario.name}.png`) });
    await page.emulateMedia({ reducedMotion: 'reduce' });
    await page.evaluate(() => window.__BM__.game.hud.firePad('apito'));
    if (!before) assert.equal(await page.locator('.curinga-pad.fired').evaluate((pad) => getComputedStyle(pad).animationName), 'none');
    assert.deepEqual(errors, []);
    reports.push(report);
    console.log(JSON.stringify(report));
    await context.close();
  }
  fs.writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(reports, null, 2)}\n`);
} finally {
  await browser.close();
}