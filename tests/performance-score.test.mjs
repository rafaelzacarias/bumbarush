import test from 'node:test';
import assert from 'node:assert/strict';

import { median, pairedSpreadPct, scoreAgainstBaseline } from '../tools/perf/score.mjs';

const baseline = {
  protocolVersion: 2,
  commit: 'baseline',
  metrics: {
    classicNormalFrameMs: 510,
    classicHardFrameMs: 520,
    percussionHighFrameMs: 540,
    percussionMediumFrameMs: 320,
    burstFrameMs: 550,
    tickMs: 0.2,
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
  sample.metrics.burstFrameMs *= 1.25;
  const result = scoreAgainstBaseline(sample, baseline);
  assert.equal(result.status, 'fail');
  assert.ok(result.components.find((metric) => metric.key === 'burstFrameMs').status === 'fail');
});

test('resource growth beyond its additive allowance fails', () => {
  const sample = current();
  sample.resources.programs += 2;
  const result = scoreAgainstBaseline(sample, baseline);
  assert.equal(result.status, 'fail');
  assert.ok(result.reasons.some((reason) => reason.startsWith('programs ')));
  assert.equal(result.resources.find((resource) => resource.key === 'programs').ceiling, baseline.resources.programs + 1);
});

test('one slow round does not void a paired measurement, a scattered one does', () => {
  assert.ok(pairedSpreadPct([0.50, 0.51, 0.49, 0.50, 2.40, 0.50, 0.51]) < 5);
  assert.ok(pairedSpreadPct([0.50, 0.80, 0.49, 0.95, 0.60, 0.50, 1.20]) > 20);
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
  assert.throws(() => scoreAgainstBaseline(current(), { ...baseline, protocolVersion: 1 }), /Unsupported/);
  const broken = current();
  broken.metrics.classicNormalFrameMs = 0;
  assert.throws(() => scoreAgainstBaseline(broken, baseline), /positive finite/);
});
