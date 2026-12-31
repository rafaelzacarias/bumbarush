import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import zlib from 'node:zlib';

import { clamp, lerp, damp, median, rng } from '../src/core/MathUtils.js';
import { EventBus } from '../src/core/EventBus.js';
import { parseChart, TempoMap } from '../src/charts/ChartLoader.js';
import { WIDE_WINDOWS, Judge, GRADE, WINDOWS } from '../src/game/Judge.js';
import { Scoring, COMBO_STEPS } from '../src/game/Scoring.js';
import { Curinga } from '../src/game/Curinga.js';
import { Highway } from '../src/render/Highway.js';
import { LANE_W, laneX, highwayWidth, noteKeyScale, bendCPU } from '../src/render/layout.js';
import { buildBakedPlaneGeo } from '../src/render/geometry.js';
import { Sparks } from '../src/render/Particles.js';
import { ShockRings } from '../src/render/ShockRings.js';
import { Boi } from '../src/render/Boi.js';
import { MODELS, unpackModel } from '../src/render/toon.js';
import { themeFor } from '../src/render/Themes.js';

test('MathUtils: clamp, lerp, damp, median, and deterministic rng', () => {
  assert.equal(clamp(-5, 0, 10), 0);
  assert.equal(clamp(15, 0, 10), 10);
  assert.equal(clamp(4, 0, 10), 4);
  assert.equal(lerp(10, 20, 0.25), 12.5);
  assert.ok(damp(0, 10, 8, 0.1) > 0 && damp(0, 10, 8, 0.1) < 10);

  const input = [9, 1, 5, 3];
  assert.equal(median([]), 0);
  assert.equal(median([7]), 7);
  assert.equal(median([9, 1, 5]), 5);
  assert.equal(median(input), 4);
  assert.deepEqual(input, [9, 1, 5, 3], 'median must not mutate caller array');

  const r1 = rng(12345);
  const r2 = rng(12345);
  for (let i = 0; i < 10; i++) {
    assert.equal(r1(), r2());
  }
});

test('EventBus: subscribe, emit without allocation, and unsubscribe', () => {
  const bus = new EventBus();
  const seen = [];
  const off = bus.on('hit', (a, b, c) => seen.push([a, b, c]));
  bus.emit('hit', 1, 'perfect', 300);
  assert.deepEqual(seen, [[1, 'perfect', 300]]);
  off();
  bus.emit('hit', 2, 'good', 100);
  assert.equal(seen.length, 1);
});

test('TempoMap and parseChart: beat-to-second resolution, pattern expansion, and deduplication', () => {
  const tm = new TempoMap([
    { beat: 0, bpm: 120 },
    { beat: 4, bpm: 60 },
  ]);
  assert.equal(tm.timeAtBeat(0), 0);
  assert.equal(tm.timeAtBeat(4), 2.0);
  assert.equal(tm.timeAtBeat(6), 4.0);
  assert.ok(Math.abs(tm.beatAtTime(4.0) - 6) < 1e-6);

  const chart = parseChart({
    id: 'test-song',
    title: 'Toada Teste',
    side: 'garantido',
    difficulty: 'hard',
    lanes: 4,
    tempo: [{ beat: 0, bpm: 120 }],
    percKit: ['surdo1', 'caixa'],
    patterns: {
      main: {
        length: 2,
        notes: [
          { b: 0, lane: 0, type: 'tap', s: 0, big: true },
          { b: 1, lane: 2, type: 'swipe', dir: 'R', s: 1 },
        ],
      },
    },
    timeline: [
      { beat: 0, pattern: 'main', repeat: 2 },
    ],
    notes: [
      { b: 0, lane: 0, type: 'tap', s: 0 }, // duplicate at beat 0 lane 0 -> dropped
      { b: 4, lane: 1, type: 'hold', dur: 2, s: 0 },
    ],
    curinga: [{ b: 4, fx: 'galera', mult: 4 }],
    sections: [{ beat: 0, length: 8, energy: 3 }],
    lyrics: [{ time: 1.0, text: 'Boi Garantido' }],
  });

  assert.equal(chart.notes.length, 5);
  assert.equal(chart.notes[0].big, true);
  assert.equal(chart.notes[0].zone, 0);
  assert.equal(chart.notes[1].type, 'swipe');
  assert.equal(chart.notes[1].zone, 1);
  assert.equal(chart.notes[4].type, 'hold');
  assert.equal(chart.notes[4].rollDur, chart.notes[4].dur);
  assert.equal(chart.lyricLines.length, 1);
  assert.equal(chart.curinga.length, 1);
});

test('Scoring: ring buffer wraparound preserves exact 240-sample synchronization', () => {
  const scoring = new Scoring();
  for (let i = 1; i <= 250; i++) {
    scoring.judge(GRADE.PERFECT, i, false);
  }
  assert.equal(scoring.deltaHistory.length, 240);
  // After 250 hits, slots 0..9 were overwritten with 241..250, and slots 10..239 hold 11..240
  assert.equal(scoring.deltaHistory[0], 241);
  assert.equal(scoring.deltaHistory[9], 250);
  assert.equal(scoring.deltaHistory[10], 11);

  const expectedMean = (250 * 251 / 2 - 10 * 11 / 2) / 240;
  assert.ok(Math.abs(scoring.meanOffsetMs - expectedMean) < 1e-3);
  assert.ok(scoring.timingSpreadMs > 0);
});

const played = (hits, options = {}) => {
  const scoring = Object.assign(new Scoring(), options);
  for (let i = 0; i < hits; i++) scoring.judge(GRADE.PERFECT, 0, false);
  return scoring;
};

test('Scoring: the way to the next multiplier is measured inside the current step', () => {
  for (const [i, { at, mult }] of COMBO_STEPS.entries()) {
    const s = played(at), next = COMBO_STEPS[i + 1];
    assert.equal(s.comboMult, mult);
    assert.equal(s.stepFrac, next ? 0 : 1);
    assert.equal(s.hitsToNext, next ? next.at - at : 0);
  }
  const s = played(75);
  assert.equal(s.stepFrac, 0.5);
  s.curinga(2, true);
  assert.equal(s.nextMultiplier, s.multiplier / 4 * 6);
});

test('Scoring: a slip takes one step on normal and everything on hard', () => {
  for (const slip of [(s) => s.judge(GRADE.MISS, 0, false), (s) => s.strayTap(), (s) => s.holdDropped()]) {
    const normal = played(120, { gentle: true }), hard = played(120);
    for (const s of [normal, hard]) { s.curinga(4, true); slip(s); assert.equal(s.combo, 0); }
    assert.deepEqual([normal.comboMult, normal.curingaMult], [4, 4]);
    assert.deepEqual([hard.multiplier, hard.fever], [1, false]);
    for (const mult of [3, 2, 1, 1]) { slip(normal); assert.equal(normal.comboMult, mult); }
    assert.equal(normal.fever, false);
  }
});

test('Scoring: drumming on everything still never pays on normal', () => {
  for (const start of [0, 120]) {
    const s = played(start, { gentle: true });
    s.strayTap();
    for (let i = 0; i < 6; i++) { s.judge(GRADE.GOOD, 120, false); s.strayTap(); }
    const before = s.score = 5000;
    for (let i = 0; i < 40; i++) { s.judge(GRADE.GOOD, 120, false); s.strayTap(); }
    assert.ok(s.score < before);
  }
});

test('Scoring: show mode keeps a cold run alive and marks it only when it had to', () => {
  const s = played(10, { noFail: true });
  s.update(0.016, true);
  assert.equal(s.assisted, false);
  for (let i = 0; i < 40; i++) s.judge(GRADE.MISS, 0, false);
  s.update(0.016, true);
  assert.deepEqual([s.failed, s.assisted], [false, true]);
  s.noFail = false;
  assert.equal(s.failed, true);
  s.reset();
  assert.equal(s.assisted, false);
});

test('Scoring: the next mark asks for exactly what the run lacked', () => {
  const s = new Scoring();
  const run = (accSum, totalJudged, misses) => { Object.assign(s, { accSum, totalJudged }); s.counts[GRADE.MISS] = misses; return [s.rank().rank, s.nextRank()]; };
  assert.deepEqual(run(90, 100, 3), ['9.8', { rank: '9.9', acc: 0.94, misses: 0, clean: false }]);
  assert.deepEqual(run(98, 100, 2), ['9.9', { rank: '10.0', acc: 0, misses: 2, clean: true }]);
  assert.deepEqual(run(95, 100, 0), ['9.9', { rank: '10.0', acc: 0.97, misses: 0, clean: true }]);
  assert.deepEqual(run(97, 100, 0), ['10.0', null]);
  assert.equal(run(93.962, 100, 0)[0], '9.8');
  assert.equal(s.accuracyPct, 93.9);
});

test('Judge: hit windows, thumb assist, and miss collection', () => {
  const chart = parseChart({
    id: 'judge-test',
    lanes: 4,
    tempo: [{ beat: 0, bpm: 60 }],
    notes: [
      { b: 1, lane: 1, type: 'tap' },
      { b: 2, lane: 2, type: 'swipe', dir: 'R' },
    ],
  });
  const judge = new Judge();
  judge.setChart(chart);

  assert.equal(judge.gradeFor(0.02, false), GRADE.PERFECT);
  assert.equal(judge.gradeFor(0.07, false), GRADE.GREAT);
  assert.equal(judge.gradeFor(0.12, false), GRADE.GOOD);
  assert.equal(judge.gradeFor(0.20, false), GRADE.MISS);

  // Thumb assist near boundary of lane 0 -> lane 1
  const assisted = judge.findCandidate(0, 1.0, 0.23);
  assert.equal(assisted?.id, 0);

  judge.windows = WIDE_WINDOWS;
  assert.equal(judge.gradeFor(0.06, false), GRADE.PERFECT);
  assert.equal(judge.gradeFor(0.15, false), GRADE.GOOD);
  assert.equal(judge.gradeFor(0.20, false), GRADE.MISS);
  judge.windows = WINDOWS;

  const misses = [];
  judge.collectMisses(1.0 + WINDOWS.miss + 0.05, (n) => misses.push(n.id));
  assert.deepEqual(misses, [0]);
});

test('Curinga: cue matching, off-cue lock, and flourish voice cancellation on reset', () => {
  const stopped = [];
  const fakeAudio = {
    play: () => ({ stop: () => stopped.push(true) }),
    riser: () => {},
  };
  const scoring = new Scoring();
  const cond = { ctxTimeOf: (t) => t + 10 };
  const chart = parseChart({
    id: 'curinga-test',
    tempo: [{ beat: 0, bpm: 96 }],
    curinga: [{ b: 4, fx: 'galera', mult: 4, window: 0.2 }],
  });
  const curinga = new Curinga(fakeAudio, scoring, cond);
  curinga.setChart(chart);
  const cueTime = chart.curinga[0].time;
  curinga.update(cueTime);
  assert.equal(curinga.cueHot.galera, true);

  const res = curinga.fire('galera', cueTime);
  assert.equal(res.onCue, true);
  assert.equal(res.mult, 4);
  assert.ok(curinga.boostFrac(cueTime + 2) > 0.7);

  curinga.reset();
  assert.ok(stopped.length > 0, 'reset must stop scheduled flourish sources');
});

/** What a press schedules, in beats from the bar of the recording after the cue. */
function flourish(fx, hitAt, bar = 49.81, bpm = 96) {
  const played = [];
  const fakeAudio = { play: (name, o) => { played.push({ name, ...o }); return { stop() {} }; }, riser: () => {} };
  const curinga = new Curinga(fakeAudio, new Scoring(), { ctxTimeOf: (t) => t });
  curinga.setChart(parseChart({ id: 'flourish-test', tempo: [{ beat: 0, bpm }], curinga: [{ b: 47, bar, fx, mult: 2, window: 0.2 }] }));
  curinga.fire(fx, hitAt * 60 / bpm);
  return played.filter(({ when }) => when !== undefined).map(({ name, when }) => ({ name, at: Math.round((when * bpm / 60 - bar) * 5) / 5 + 0 }));
}

test('Curinga: a press just before the window counts, an earlier or a late one does not', () => {
  const quiet = { play: () => null, riser() {} };
  for (const [at, onCue] of [[9.5, false], [9.66, true], [10, true], [10.19, true], [10.22, false]]) {
    const curinga = new Curinga(quiet, new Scoring(), { ctxTimeOf: (t) => t });
    curinga.setChart(parseChart({ id: 'c', side: 'garantido', tempo: [{ b: 0, bpm: 60 }], sections: [{ b: 0, name: 'a' }], notes: [{ b: 1, lane: 0 }], curinga: [{ b: 10, fx: 'apito', mult: 2, bar: 12 }] }));
    assert.equal(curinga.fire('apito', at).onCue, onCue, String(at));
  }
});

test('Curinga: a pad never asks for a press it would refuse, nor counts down a lost boost', () => {
  const scoring = new Scoring(), curinga = new Curinga({ play: () => null, riser() {} }, scoring, { ctxTimeOf: (t) => t });
  curinga.setChart(parseChart({ id: 'c', side: 'garantido', tempo: [{ b: 0, bpm: 60 }], sections: [{ b: 0, name: 'a' }], notes: [{ b: 1, lane: 0 }], curinga: [{ b: 10, fx: 'apito', mult: 2, bar: 12 }, { b: 20, fx: 'apito', mult: 4, bar: 22 }] }));
  curinga.fire('apito', 9.5);
  curinga.update(10);
  assert.equal(curinga.cueHot.apito, false);

  curinga.update(20);
  assert.equal(curinga.cueHot.apito, true);
  curinga.fire('apito', 20);
  curinga.update(21);
  assert.equal(curinga.boostActive, true);
  scoring.strayTap();
  curinga.update(21.1);
  assert.equal(curinga.boostActive, false);
});

test('Curinga: the apito marks every beat of the recording, not of the chart', () => {
  const blows = flourish('apito', 47);
  assert.deepEqual(blows[0], { name: 'apitoLong', at: -2 }, 'hit before the bar, it joins part way');
  assert.deepEqual(blows.filter(({ at }) => at >= 0).slice(0, 4), [
    { name: 'apitoLong', at: 0 }, { name: 'apitoShort', at: 1 }, { name: 'apitoLong', at: 2 }, { name: 'apitoShort', at: 3 },
  ]);
  for (const hitAt of [46.85, 47, 47.2]) {
    const last = flourish('apito', hitAt).at(-1);
    assert.ok(last.name === 'apitoLong' && last.at % 4 === 2 && last.at + 49.81 < hitAt + 16, 'it ends on the final call, inside the boost');
  }
});

test('Curinga: the HEI lands on every beat of the recording', () => {
  const lead = flourish('galera', 47).map(({ at }) => at);
  assert.equal(lead.length, 16);
  lead.forEach((at, i) => assert.ok(at <= i - 2 && at > i - 2.3, `HEI ${i} at ${at}: its breath comes just before the beat`));
});

test('parseChart: the arena dances to the bars of the recording and follows them when they drift', () => {
  const chart = (curinga) => parseChart({ id: 'felt-test', tempo: [{ beat: 0, bpm: 96 }], curinga });
  const cue = (b, bar) => ({ b, bar, fx: 'apito' });
  const near = (a, b) => assert.ok(Math.abs(a - b) < 1e-9, `${a} is not ${b}`);
  const steady = chart([cue(47, 49.8), cue(95, 97.8)]);
  for (const beat of [0, 49.8, 60, 97.8, 200]) near((steady.feltBeat(beat) - (beat - 49.8)) % 4, 0);
  assert.ok(steady.feltBeat(0) >= 0);
  // 3.9 to 0.1 is a drift of 0.2 across the bar line, not of 3.8 back
  const drifting = chart([cue(40, 43.9), cue(80, 80.1)]);
  near(drifting.feltBeat(60) - drifting.feltBeat(50), 10 - 0.05);
  assert.equal(chart([{ b: 47, fx: 'apito' }]).feltBeat(12.5), 12.5);
});

test('layout and geometry: buildBakedPlaneGeo expands quads with matching indices and attributes', () => {
  assert.equal(laneX(0, 4), -1.5 * LANE_W);
  assert.equal(laneX(3, 4), 1.5 * LANE_W);
  assert.ok(highwayWidth(4) > 4 * LANE_W);
  assert.equal(noteKeyScale(1), 1);
  assert.ok(noteKeyScale(1.5) > 1);
  const bent = bendCPU(0, 0, -40, 3.0, 0.5, 10);
  assert.equal(bent.z, -40);

  const aVal = new Float32Array(3 * 4);
  for (let i = 0; i < 3; i++) {
    for (let c = 0; c < 4; c++) aVal[i * 4 + c] = i + 1;
  }
  const { geo, vPerInst, iPerInst } = buildBakedPlaneGeo({
    rotateX: true,
    count: 3,
    attributes: {
      aVal: { array: aVal, size: 1, dynamic: true },
    },
  });
  assert.equal(vPerInst, 4);
  assert.equal(iPerInst, 6);
  assert.equal(geo.instanceCount, 3);
  assert.equal(geo.attributes.position.count, 12);
  assert.equal(geo.index.count, 18);
  assert.equal(geo.attributes.aVal.array[0], 1);
  assert.equal(geo.attributes.aVal.array[11], 3);
});

test('buildBakedPlaneGeo: writes to a dynamic array reach the attribute that is uploaded', () => {
  const state = new Float32Array(4);
  const { geo } = buildBakedPlaneGeo({ count: 1, attributes: { aState: { array: state, size: 1, dynamic: true } } });
  state[2] = 7;
  assert.equal(geo.attributes.aState.array[2], 7);
});

test('Sparks: spawns land in the uploaded buffers and only live slots are drawn', () => {
  const sparks = new Sparks(themeFor('garantido'), 40);
  sparks.burst(1, 2, 3, 10, 5, { life: 1 });
  const from = sparks.geo.attributes.aFrom;
  assert.equal(from.array[3], 5, 'spawn time is in the array three.js uploads');
  sparks.update(5, 0, 0);
  assert.deepEqual([sparks.geo.drawRange.start, sparks.geo.drawRange.count], [0, 60]);
  sparks.update(8, 0, 0);
  assert.equal(sparks.geo.drawRange.count, 0, 'nothing is submitted once every particle is dead');

  // two spawns between uploads, then a wrap: no slot may be left behind on the CPU
  sparks.burst(0, 0, 0, 30, 9, { life: 1 });
  from.clearUpdateRanges();
  sparks.update(9, 0, 0);
  sparks.burst(0, 0, 0, 20, 9.1, { life: 1 });
  sparks.update(9.1, 0, 0);
  assert.deepEqual(from.updateRanges, [
    { start: 0, count: 480 }, { start: 480, count: 160 }, { start: 0, count: 160 },
  ]);
  assert.deepEqual([sparks.geo.drawRange.start, sparks.geo.drawRange.count], [0, 240]);
});

test('Sparks: a particle scheduled for later is kept until its own time is over', () => {
  const sparks = new Sparks(themeFor('caprichoso'), 200);
  sparks.firework(0, 20, -90, 10);
  sparks.update(10.2, 0, 0);
  const waiting = sparks.used;
  assert.ok(waiting > 20, 'the shell waits for the comet');
  sparks.update(14, 0, 0);
  assert.equal(sparks.used, 0);
});

test('ShockRings: live rings stay packed and a full pool recycles the one closest to its end', () => {
  const rings = new ShockRings(themeFor('garantido'), 3);
  rings.fire(1, 0, 0, 0, { life: 0.5 });
  rings.fire(2, 0, 0, 0, { life: 2 });
  rings.fire(3, 0, 0, 0, { life: 3 });
  const xs = () => [...rings.geo.attributes.aPlace.array].filter((_, i) => i % 4 === 0).slice(0, rings.geo.instanceCount);
  rings.update(0.1, 0, 0);
  assert.deepEqual(xs(), [1, 2, 3]);
  rings.fire(4, 0, 0, 0.2, { life: 1 });
  rings.update(0.2, 0, 0);
  assert.deepEqual(xs(), [4, 2, 3]);
  rings.update(1.5, 0, 0);
  assert.deepEqual(xs(), [3, 2]);
  rings.update(9, 0, 0);
  assert.equal(rings.geo.instanceCount, 0);
});

// Quantised by the bake and moved by the vertex shader: one bad normal or rig weight is a hole nobody reports.
test('Boi: every vertex is a real point with a unit normal', () => {
  for (const side of ['garantido', 'caprichoso']) {
    const file = zlib.gunzipSync(fs.readFileSync(new URL(`../public/models/boi-${side}.bin`, import.meta.url)));
    MODELS[`boi-${side}`] = unpackModel(new Uint8Array(file).buffer);
  }
  const boi = new Boi(themeFor('garantido'));
  for (const side of ['garantido', 'caprichoso']) {
    boi.setTheme(themeFor(side));
    const { geometry } = boi.mesh, { position, normal } = geometry.attributes;
    assert.equal(geometry, MODELS[`boi-${side}`]);
    assert.ok(position.count > 0 && geometry.index.array.every((i) => i < position.count));
    assert.ok(position.array.every(Number.isFinite));
    assert.ok(position.array.every((v) => Math.abs(v) < 32767), 'a vertex was clamped to the edge of the i16 range');
    // each of the three i8 components is off by at most half a step of 1/127
    for (let i = 0; i < normal.count; i++) {
      assert.ok(Math.abs(Math.hypot(normal.getX(i), normal.getY(i), normal.getZ(i)) - 1) < 7e-3, `${side} vertex ${i}`);
    }
  }
});

test('only a well timed stroke lights the drum, and losing the combo puts the road out', () => {
  const road = new Highway({ key: 'garantido' }, 4);
  const at = (t, dt = 1 / 60) => road.update(dt, t, 0, 12, 0, 0, 0, 0, 0, 0, 0);
  const { uLaneOn, uReach } = road.uniforms;
  at(1);
  road.flashLane(0, 1, 1);
  road.flashLane(1, 1);
  at(1.05);
  assert.deepEqual(uLaneOn.value.toArray(), [1, 0, 0, 0]);
  at(2);
  assert.equal(uLaneOn.value.x, 0);

  road.setCombo(10); at(3, 5);
  const low = uReach.value;
  road.setCombo(50); at(4, 5);
  assert.ok(low > 0 && uReach.value > low * 4);
  road.setCombo(0); at(5, 1);
  assert.ok(uReach.value < 0);
});