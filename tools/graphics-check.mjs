import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import pw from 'playwright-core';
import { findChromium } from './lib/chromium.mjs';

const output = path.resolve(process.env.GRAPHICS_OUTPUT || '.perf-results/graphics');
const urls = process.env.GRAPHICS_REFERENCE_URL
  ? { before: process.env.GRAPHICS_REFERENCE_URL, after: process.env.GRAPHICS_URL || 'http://localhost:5184' }
  : { after: process.env.GRAPHICS_URL || 'http://localhost:5184' };
const executablePath = findChromium();
const browser = await pw.chromium.launch({
  executablePath, headless: process.env.GRAPHICS_HEADLESS === '1',
  args: ['--autoplay-policy=no-user-gesture-required', '--window-position=2400,1200',
    ...(process.platform === 'darwin' ? ['--use-angle=metal'] : [])],
});
const fixtures = [
  ...['garantido', 'caprichoso'].flatMap((side) => ['classic', 'bateria'].map((style) => ({
    name: `${side}-${style}`, side, style, width: 390, height: 844, tier: 'high',
  }))),
  ...['med', 'low'].map((tier) => ({ name: `mobile-${tier}`, side: 'garantido', style: 'bateria', width: 390, height: 844, tier })),
  { name: 'small-phone', side: 'caprichoso', style: 'classic', width: 320, height: 568, tier: 'low' },
  { name: 'landscape', side: 'garantido', style: 'bateria', width: 844, height: 390, tier: 'high' },
  ...['garantido', 'caprichoso'].map((side) => ({ name: `desktop-${side}`, side, style: 'classic', width: 1440, height: 900, tier: 'high' })),
];
const selected = process.env.GRAPHICS_FIXTURE ? fixtures.filter((fixture) => fixture.name === process.env.GRAPHICS_FIXTURE) : fixtures;
assert.ok(selected.length, 'Unknown GRAPHICS_FIXTURE');
fs.mkdirSync(output, { recursive: true });
const reports = {};
try {
  for (const [version, url] of Object.entries(urls)) {
    const versionOutput = path.join(output, version);
    fs.mkdirSync(versionOutput, { recursive: true });
    reports[version] = [];
    for (const fixture of selected) {
      const context = await browser.newContext({
        viewport: { width: fixture.width, height: fixture.height }, deviceScaleFactor: 2,
        isMobile: fixture.width < 1000, hasTouch: true, serviceWorkers: 'block',
      });
      const page = await context.newPage();
      const errors = [];
      page.on('pageerror', (error) => errors.push(error.message));
      page.on('console', (message) => { if (message.type() === 'error') errors.push(message.text()); });
      await page.goto(url);
      const song = fixture.side === 'garantido' ? 'garantido-perrecheologia' : 'caprichoso-viva-cultura-popular';
      await page.waitForFunction((id) => window.__BM__?.charts?.[id]
        && !document.querySelector('#menu').classList.contains('hidden'), song);
      await page.evaluate(async ({ fixture, song }) => {
        const bm = window.__BM__;
        bm.settings.set('volume', 0);
        bm.settings.set('shake', false);
        bm.settings.set('qualityTier', fixture.tier);
        bm.settings.set('bloom', fixture.tier === 'high');
        await bm.start(song, { autoplay: false, seek: 38.5, difficulty: 'hard', playStyle: fixture.style });
        const game = bm.game;
        cancelAnimationFrame(game._rafId);
        game._rafId = 0;
        game.music.stop();
        game.conductor.running = false;
        game.conductor._t = 38.5 + bm.audio.outputLatency + game.conductor.offsetSec;
        game.state = 'countdown';
        game.perf.pacing = false;
        game.scoring.galera = 88;
        game.scoring.combo = 32;
        game.setSide(fixture.side);
        game._lastFrame = 0;
        for (let frame = 1; frame <= 120; frame++) game._tick(frame * 1000 / 60);
        game.hud.setScore(234567);
        game.hud.setCombo(32, false);
        game.hud.el.banner.classList.remove('go');
        for (const animation of document.getAnimations()) {
          if (animation.effect?.getTiming().iterations !== Infinity) animation.finish();
        }
      }, { fixture, song });
      for (const state of ['rest', 'hit', 'chant']) {
        const result = await page.evaluate(({ fixture, state }) => {
          const game = window.__BM__.game;
          const time = 38.5;
          const beat = game.chart.tempo.beatAtTime(time);
          const chant = state === 'chant';
          const hit = state !== 'rest';
          const uniforms = game.highway.uniforms;
          uniforms.uLaneHit.value.setScalar(hit ? .8 : 0);
          uniforms.uLaneHitAmp.value.setScalar(hit ? 1 : 0);
          uniforms.uLaneHitT.value.setScalar(hit ? time - .08 : -999);
          if (uniforms.uLaneOn) {
            uniforms.uLaneOn.value.setScalar(hit ? 1 : 0);
            uniforms.uReach.value = hit ? 92 : -9;
            uniforms.uHeat.value = hit ? 1 : 0;
            uniforms.uWave.value = chant ? 30 : -99;
          }
          game.arena.update(time, chant ? 1 : .85, chant ? .8 : .1, beat, chant ? 1 : 0);
          game.ribbons.update(time, chant ? 1 : .85, chant ? .8 : .1, beat, chant ? 1 : 0);
          game.stage.post.compMat.uniforms.uBloom.value = chant ? .6 : .48;
          const renderer = game.stage.renderer;
          const gl = renderer.getContext();
          const width = gl.drawingBufferWidth;
          const height = gl.drawingBufferHeight;
          const sample = () => {
            game.stage.render(time);
            const pixels = new Uint8Array(width * height * 4);
            gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
            return pixels;
          };
          const visible = sample();
          const luminance = (pixels, index) => pixels[index] * .2126 + pixels[index + 1] * .7152 + pixels[index + 2] * .0722;
          let lit = 0;
          let clipped = 0;
          for (let index = 0; index < visible.length; index += 4) {
            const peak = Math.max(visible[index], visible[index + 1], visible[index + 2]);
            if (peak > 32) lit++;
            if (peak > 250) clipped++;
          }
          const percentile = (values, fraction) => values.sort((left, right) => left - right)[Math.floor((values.length - 1) * fraction)];
          const roll = (at) => {
            game.notes.update(at, game.scrollUnits, game.pulse, game.curveAmp, game.curveTwist);
            uniforms.uScroll.value = at * game.scrollUnits;
            if (uniforms.uBeat) uniforms.uBeat.value = game.chart.feltBeat(game.chart.tempo.beatAtTime(at)) % 4;
          };
          // Only notes still on their way: one being struck covers its drum, which is as light as it is.
          // And the middle of two seconds of them: a note on the downbeat lies right on its zebra.
          const camera = game.stage.camera;
          const drums = camera.position.clone().set(0, 0, uniforms.uJudgeZ.value - 1.5).project(camera).y;
          const road = Math.ceil((drums + 1) / 2 * height) * width * 4;
          const contrasts = [];
          for (let moment = 0; moment < 15; moment++) {
            roll(time + moment * .137);
            const withNotes = sample();
            game.notes.group.visible = false;
            const withoutNotes = sample();
            game.notes.group.visible = true;
            const notes = [];
            const underneath = [];
            for (let index = road; index < withNotes.length; index += 4) {
              const light = luminance(withNotes, index);
              const background = luminance(withoutNotes, index);
              if (light > background + 35) { notes.push(light); underneath.push(background); }
            }
            if (notes.length) contrasts.push((percentile(notes, .9) + 5) / (percentile(underneath, .9) + 5));
          }
          roll(time);
          if (!contrasts.length) throw new Error('No visible notes in graphics fixture');
          const noteContrast = percentile(contrasts, .5);
          game.notes.update(time + 1 / 30, game.scrollUnits, game.pulse, game.curveAmp, game.curveTwist);
          const moving = sample();
          let changed = 0;
          for (let index = 0; index < visible.length; index += 4) {
            if (Math.abs(moving[index] - visible[index]) + Math.abs(moving[index + 1] - visible[index + 1]) + Math.abs(moving[index + 2] - visible[index + 2]) > 30) changed++;
          }
          game.notes.update(time, game.scrollUnits, game.pulse, game.curveAmp, game.curveTwist);
          game.stage.render(time);
          return {
            name: fixture.name, state, tier: game.perf.tier, side: game.side, style: game.chart.playStyle,
            width, height, litFraction: lit / (visible.length / 4), clippedFraction: clipped / (visible.length / 4),
            noteContrast, movingPixels: changed,
            draws: renderer.info.render.calls, triangles: renderer.info.render.triangles,
            textures: renderer.info.memory.textures, geometries: renderer.info.memory.geometries,
            programs: renderer.info.programs.length, contextLost: gl.isContextLost(),
            camera: game.stage.camera.projectionMatrix.elements.slice(),
          };
        }, { fixture, state });
        assert.equal(result.contextLost, false);
        assert.equal(result.side, fixture.side);
        assert.equal(result.style, fixture.style);
        assert.equal(result.tier, fixture.tier);
        assert.ok(result.litFraction > .15, 'Scene must be visible');
        assert.ok(result.clippedFraction < .01, `Highlights must not clip: ${(result.clippedFraction * 100).toFixed(2)}%`);
        assert.ok(result.noteContrast > 2.5, `Notes must separate from the road: ${result.noteContrast.toFixed(2)}`);
        assert.ok(result.movingPixels > 20, 'Notes must move');
        assert.deepEqual(errors, []);
        if (version === 'after' && reports.before) {
          const before = reports.before.find((item) => item.name === result.name && item.state === result.state);
          for (const key of ['draws', 'triangles', 'textures', 'geometries', 'programs', 'width', 'height', 'camera']) {
            assert.deepEqual(result[key], before[key], `${result.name}/${state}: ${key} changed`);
          }
        }
        await page.screenshot({ path: path.join(versionOutput, `${fixture.name}-${state}.png`) });
        reports[version].push(result);
        console.log(`${version} ${fixture.name}/${state}: ${result.draws} draws, ${result.triangles} triangles, contrast ${result.noteContrast.toFixed(2)}, motion ${result.movingPixels}px`);
      }
      const moved = await page.evaluate(() => {
        const game = window.__BM__.game;
        const { stage, arena } = game;
        const gl = stage.renderer.getContext();
        const width = gl.drawingBufferWidth, height = gl.drawingBufferHeight;
        const shown = stage.scene.children.filter((child) => child.visible);
        const parts = arena.group.children.filter((child) => child.visible);
        for (const child of shown) child.visible = child === arena.group;
        for (const part of parts) part.visible = part === arena.crowd;
        // The clock and the lamps hold still: whatever changes now is dancing.
        const sample = (beat) => {
          arena._crowd.update(38.5, 1, beat, 1);
          stage.render(38.5);
          const pixels = new Uint8Array(width * height * 4);
          gl.readPixels(0, 0, width, height, gl.RGBA, gl.UNSIGNED_BYTE, pixels);
          return pixels;
        };
        const on = sample(8.1), off = sample(8.7);
        for (const child of shown) child.visible = true;
        for (const part of parts) part.visible = true;
        const halves = [0, 0];
        for (let index = 0; index < on.length; index += 4) {
          const x = (index / 4) % width;
          if (Math.abs(x - width / 2) < width * .06) continue;
          if (Math.abs(on[index] - off[index]) + Math.abs(on[index + 1] - off[index + 1]) + Math.abs(on[index + 2] - off[index + 2]) > 24) halves[x < width / 2 ? 0 : 1]++;
        }
        return game.side === 'garantido' ? { home: halves[0], rival: halves[1] } : { home: halves[1], rival: halves[0] };
      });
      if (version === 'after') {
        assert.ok(moved.home > 500, `${fixture.name}: the home crowd must dance`);
        assert.equal(moved.rival, 0, `${fixture.name}: the rival crowd must stay still`);
      }
      console.log(`${version} ${fixture.name}/crowd: home ${moved.home}px moved, rival ${moved.rival}px`);
      await context.close();
    }
  }
  fs.writeFileSync(path.join(output, 'report.json'), `${JSON.stringify(reports, null, 2)}\n`);
} finally {
  await browser.close();
}