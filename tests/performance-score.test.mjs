import test from 'node:test';
import assert from 'node:assert/strict';

import { median, scoreAgainstBaseline, validateProfileMatch } from '../tools/perf/score.mjs';

const baseline = {
  protocolVersion: 1,
  commit: 'baseline',
  profile: { rendererClass: 'swiftshader', angle: 'swiftshader', viewport: { width: 390, height: 844, dpr: 2 } },
  metrics: {
    classicNormalFrameCalibrationRatio: 51,
    classicHardFrameCalibrationRatio: 52,
    percussionHighFrameCalibrationRatio: 54,
    percussionMediumFrameCalibrationRatio: 32,
    burstFrameCalibrationRatio: 55,
    tickCalibrationRatio: 0.8,
    bundleBytes: 600_000,
  },
  resources: {
    drawCalls: 26,
    triangles: 52_000,
    programs: 18,
    textures: 14,
    geometries: 20,
    domNodes: 180,
  },
};

const current = () => structuredClone({
  ...baseline,
  commit: 'current',
  invariants: [{ name: 'context', pass: true }],
});

test('median rejects empty data and handles odd/even samples', () => {
  assert.equal(median([]), null);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median([9, 1, 5, 3]), 4);
});

test('baseline-equivalent measurements score exactly 100', () => {
  const result = scoreAgainstBaseline(current(), baseline);
  assert.equal(result.score, 100);
  assert.equal(result.status, 'pass');
  assert.deepEqual(result.reasons, []);
});

test('a broad ten percent regression is rejected by the aggregate score', () => {
  const sample = current();
  for (const key of Object.keys(sample.metrics)) sample.metrics[key] *= 1.1;
  const result = scoreAgainstBaseline(sample, baseline);
  assert.ok(result.score < 92);
  assert.equal(result.status, 'fail');
});

test('one severe metric regression fails even when the aggregate remains high', () => {
  const sample = current();
  sample.metrics.burstFrameCalibrationRatio *= 1.25;
  const result = scoreAgainstBaseline(sample, baseline);
  assert.equal(result.status, 'fail');
  assert.ok(result.components.find((metric) => metric.key === 'burstFrameCalibrationRatio').status === 'fail');
});

test('resource growth beyond its additive allowance fails', () => {
  const sample = current();
  sample.resources.programs += 2;
  const result = scoreAgainstBaseline(sample, baseline);
  assert.equal(result.status, 'fail');
  assert.ok(result.reasons.some((reason) => reason.startsWith('programs ')));
  assert.equal(result.resources.find((resource) => resource.key === 'programs').ceiling, baseline.resources.programs + 1);
});

test('profile matching rejects a different viewport or renderer', () => {
  const sample = current();
  assert.doesNotThrow(() => validateProfileMatch(sample, baseline));
  sample.profile.viewport.width = 412;
  assert.throws(() => validateProfileMatch(sample, baseline), /profile mismatch/i);
});

test('advisory cadence does not affect the score', () => {
  const sample = current();
  sample.cadence = { p95Ms: 9999, jankPct: 100, scored: false };
  const result = scoreAgainstBaseline(sample, baseline);
  assert.equal(result.score, 100);
  assert.equal(result.status, 'pass');
});

test('failed correctness invariants always fail the gate', () => {
  const sample = current();
  sample.invariants = [{ name: 'context', pass: false, message: 'WebGL context lost' }];
  const result = scoreAgainstBaseline(sample, baseline);
  assert.equal(result.status, 'fail');
  assert.ok(result.reasons.includes('WebGL context lost'));
});

test('invalid or incompatible baselines are rejected', () => {
  assert.throws(() => scoreAgainstBaseline(current(), { ...baseline, protocolVersion: 2 }), /Unsupported/);
  const broken = current();
  broken.metrics.classicNormalFrameCalibrationRatio = 0;
  assert.throws(() => scoreAgainstBaseline(broken, baseline), /positive finite/);
});
