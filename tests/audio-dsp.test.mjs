import test from 'node:test';
import assert from 'node:assert/strict';

import { AudioEngine } from '../src/audio/AudioEngine.js';
import {
  renderSurdo, renderCaixa, renderRepique, renderChocalho, renderApito,
  renderGrito, renderHei, renderCrowd, renderImpact, toBuffer,
} from '../src/audio/dsp.js';

test('drums and cues have repeatable, immediate attacks and silent tails', () => {
  for (const fs of [44100, 48000]) {
    for (const [render, options, peakByMs] of [
      [renderSurdo, { f0: 74, f1: 41, dur: 1.25, tone: 1.05 }, 10],
      [renderSurdo, { f0: 96, f1: 58, dur: 0.95 }, 8],
      [renderCaixa, {}, 3],
      [renderCaixa, { dur: 0.11, bright: 5200, buzz: 0.45 }, 2.5],
      [renderRepique, {}, 2],
      [renderChocalho, {}, 3.8],
      [renderApito, {}, 38],
      [renderGrito, {}, 152],
      [renderGrito, { base: 186, dur: 1.05 }, 57],
      [renderHei, {}, 25],
      [renderImpact, {}, 64],
    ]) {
      const sound = render(fs, options);
      const label = `${render.name} at ${fs} Hz`;
      assert.deepEqual(sound, render(fs, options), label);
      assert.ok(sound.subarray(0, fs / 1000).some(v => Math.abs(v) > 0.005), label);
      let peak = 0, at = 0;
      for (let i = 0; i < sound.length; i++) {
        const level = Math.abs(sound[i]);
        if (!(level <= 0.95)) assert.fail(`${label}: invalid sample ${i}`);
        if (level > peak) { peak = level; at = i; }
      }
      assert.ok(at * 1000 / fs <= peakByMs, `${label}: late peak`);
      assert.ok(Math.abs(sound.at(-1)) < 1e-6, label);
    }
  }
});

test('stereo reflections preserve the mono waveform and peak ceiling', () => {
  const sampleRate = 48000;
  const mono = renderApito(sampleRate);
  const channels = [new Float32Array(mono.length), new Float32Array(mono.length)];
  toBuffer({ sampleRate, createBuffer: () => ({
    getChannelData: i => channels[i],
    copyToChannel: (data, i) => channels[i].set(data),
  }) }, mono, 0.3);
  const [l, r] = channels;
  assert.ok(l.some((v, i) => Math.abs(v - r[i]) > 0.01));
  assert.ok(mono.every((v, i) => Math.abs((l[i] + r[i]) / 2 - v) < 1e-7));
  assert.ok(channels.every(ch => ch.every(v => Math.abs(v) <= 0.550001)));
});

test('crowd loop joins without a spike or fade to silence', () => {
  const loop = renderCrowd(48000);
  const rms = a => Math.sqrt(a.reduce((e, v) => e + v * v, 0) / a.length);
  const level = rms(loop);
  assert.ok(level > 0 && Math.abs(loop.at(-1) - loop[0]) < level);
  assert.ok(rms(loop.subarray(0, 960)) > level * 0.4);
  assert.ok(rms(loop.subarray(-960)) > level * 0.4);
});

test('repeated strokes vary slightly without weakening or detuning the calibration beat and FX', () => {
  const audio = new AudioEngine();
  audio.ready = true;
  audio.buffers = { surdo1: {}, hei: {} };
  audio.ctx = {
    currentTime: 0,
    createBufferSource: () => ({
      playbackRate: { value: 1 },
      connect(node) { this.output = node; },
      start(when) { this.when = when; },
    }),
    createGain: () => ({ gain: {}, connect() {} }),
  };
  const hit = { when: 1, gain: 0.34, rate: 1, pan: 1 };
  const first = audio.play('surdo1', hit);
  const second = audio.play('surdo1', hit);
  assert.notEqual(first.playbackRate.value, second.playbackRate.value);
  assert.equal(second.output.gain.value, hit.gain);
  assert.equal(second.when, first.when);
  const cal = audio.play('surdo1', { when: 1.031, gain: 0.95, pan: 1 });
  assert.equal(cal.playbackRate.value, 1);
  assert.equal(cal.output.gain.value, 0.95);
  assert.equal(audio.play('hei', { stem: 'fx', rate: 1.055 }).playbackRate.value, 1.055);
});
