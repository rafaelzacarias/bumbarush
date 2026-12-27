import test from 'node:test';
import assert from 'node:assert/strict';

import { RecordBook } from '../src/core/Records.js';
import { challengeLink, readChallenge, sameRun } from '../src/core/Challenge.js';

const memory = (seed = {}) => {
  const data = { ...seed };
  return { data, getItem: (k) => data[k] ?? null, setItem: (k, v) => { data[k] = v; } };
};
const run = (score, rank, more = {}) => ({ songId: 'garantido-vermelho', difficulty: 'hard', playStyle: 'classic', score, rank, ...more });

test('records: score and mark improve separately, per chart and mode, and survive a reload', () => {
  const store = memory();
  const book = new RecordBook(store);
  assert.deepEqual(book.save(run(5000, '9.7')), { previous: null, isRecord: true });
  assert.equal(book.save(run(4000, '9.9')).isRecord, false);   // cleaner, but fewer points
  assert.equal(book.save(run(5000, '9.5')).isRecord, false);   // a tie is not a record
  assert.equal(book.save(run(6000, '9.8')).isRecord, true);

  const reopened = new RecordBook(store);
  assert.deepEqual(reopened.best(run(0, '')), { score: 6000, rank: '9.9' });
  assert.equal(reopened.best(run(0, '', { playStyle: 'bateria' })), null);
  assert.equal(reopened.best(run(0, '', { difficulty: 'normal' })), null);
});

test('records: a blocked, full or corrupted storage never stops the game', () => {
  const key = 'bumba.records.v1';
  assert.equal(new RecordBook(memory({ [key]: '{oops' })).best(run(0, '')), null);
  assert.equal(new RecordBook(memory({ [key]: '{"garantido-vermelho.hard.classic":{"score":"lots"}}' })).best(run(0, '')), null);
  const full = new RecordBook({ getItem: () => null, setItem: () => { throw new Error('quota'); } });
  assert.equal(full.save(run(10, '9.0')).isRecord, true);
  assert.equal(full.best(run(0, '')).score, 10);
  assert.equal(new RecordBook(null).best(run(0, '')), null);
});

test('challenge: a link opens the same run anywhere the game is served', () => {
  const songs = [{ id: 'garantido-vermelho', charts: { hard: 'h.json' } }, { id: 'caprichoso-tocaia', charts: {} }];
  const dare = { songId: 'garantido-vermelho', difficulty: 'hard', playStyle: 'bateria', score: 27560 };
  for (const base of ['https://bumbarush.com/', 'https://x.github.io/game/index.html?desafio=old&boi=garantido']) {
    const link = new URL(challengeLink(dare, base));
    assert.deepEqual(readChallenge(link.search, songs), dare);
    assert.equal(link.searchParams.get('boi'), null);
  }
  assert.ok(sameRun(dare, { ...dare, score: 1 }));
  assert.ok(!sameRun(dare, { ...dare, playStyle: 'classic' }));
  assert.ok(!sameRun(null, dare));

  for (const bad of ['', '?desafio=', '?desafio=nope.hard.classic.10', '?desafio=caprichoso-tocaia.hard.classic.10',
    '?desafio=garantido-vermelho.insane.classic.10', '?desafio=garantido-vermelho.hard.solo.10',
    '?desafio=garantido-vermelho.hard.classic.0', '?desafio=garantido-vermelho.hard.classic.-5',
    '?desafio=garantido-vermelho.hard.classic.1e9', '?desafio=garantido-vermelho.hard.classic.999999999',
    '?desafio=garantido-vermelho.hard.classic.10.9', '?desafio=garantido-vermelho.hard.classic']) {
    assert.equal(readChallenge(bad, songs), null, bad);
  }
});