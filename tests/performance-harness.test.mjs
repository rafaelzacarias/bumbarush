import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const runner = fs.readFileSync(new URL('../tools/perf/mobile-benchmark.mjs', import.meta.url), 'utf8');
const deploy = fs.readFileSync(new URL('../.github/workflows/deploy.yml', import.meta.url), 'utf8');
const workflow = fs.readFileSync(new URL('../.github/workflows/performance.yml', import.meta.url), 'utf8');
const packageJson = JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8'));

test('mobile benchmark retains normal, hard, high, and medium fixture coverage', () => {
  for (const fixture of [
    'classic-normal-high',
    'classic-hard-high',
    'batucada-hard-high',
    'batucada-hard-medium',
  ]) {
    assert.match(runner, new RegExp(`name: '${fixture}'`));
  }
});

test('baseline promotion enforces minimum sampling and source provenance', () => {
  assert.match(runner, /samples < 3 \|\| measuredFrames < 45/);
  assert.match(runner, /PERF_ALLOW_DIRTY_BASELINE/);
  assert.match(runner, /Refusing undersampled baseline/);
});

test('benchmark blocks service workers and writes failure artifacts', () => {
  assert.match(runner, /serviceWorkers: 'block'/);
  assert.match(runner, /-error\.txt/);
  assert.match(runner, /sample-stability/);
  assert.match(runner, /sampleRuns/);
});

test('package scripts expose unit, baseline, gate, and aggregate checks', () => {
  assert.equal(packageJson.scripts.test, 'node --test');
  assert.match(packageJson.scripts['test:perf'], /mobile-benchmark/);
  assert.match(packageJson.scripts['perf:quick'], /PERF_SAMPLES=1 PERF_FRAMES=12 PERF_NO_GATE=1/);
  assert.match(packageJson.scripts['perf:baseline'], /--update-baseline/);
  assert.match(packageJson.scripts.check, /npm test/);
});

test('both CI workflows install Chromium and run the mobile gate', () => {
  for (const contents of [deploy, workflow]) {
    assert.match(contents, /playwright-core install --with-deps chromium/);
    assert.match(contents, /npm run test:perf/);
    assert.match(contents, /actions\/upload-artifact@v4/);
    assert.match(contents, /include-hidden-files: true/);
  }
});
