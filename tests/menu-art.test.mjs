import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { boiArtCSS } from '../src/ui/BoiArt.js';
import { nearestAhead, titleCardPlace } from '../src/ui/ScreenNav.js';

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const SET_BY_MAIN = ['--i', '--j0', '--j1', '--j2'];

// Without a fallback, an unknown property fails silently: a masked icon becomes a solid square.
test('menu art: every custom property the stylesheet reads is defined or installed', () => {
  const known = new Set([...`${css}${boiArtCSS()}`.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]).concat(SET_BY_MAIN));
  const read = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]));
  assert.deepEqual([...read].filter((name) => !known.has(name)), []);
});

// The cards' boxes are the same rectangle, so only the half each one shows can tell them apart.
test('title focus: one press crosses the split, and the dock leads to the nearer card', () => {
  for (const [width, height, columns, across, back] of [[390, 844, false, 'down', 'up'], [844, 390, true, 'right', 'left']]) {
    const box = { left: 0, top: 0, width, height };
    const cards = [titleCardPlace(box, false, columns), titleCardPlace(box, true, columns)];
    const dock = [0.18, 0.46, 0.9].map((x) => ({ x: columns ? 267 + 310 * x : width * x, y: height - 50 }));
    const places = [...cards, ...dock];
    assert.equal(nearestAhead(cards[0], places, across), 1);
    assert.equal(nearestAhead(cards[1], places, back), 0);
    assert.equal(nearestAhead(dock[0], places, 'up'), columns ? 0 : 1);
    assert.equal(nearestAhead(dock[2], places, 'up'), 1);
  }
});
