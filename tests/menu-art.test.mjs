import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { boiArtCSS } from '../src/ui/BoiArt.js';
import { nearestAhead } from '../src/ui/ScreenNav.js';

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const SET_BY_MAIN = ['--j0', '--j1', '--j2'];

// Without a fallback, an unknown property fails silently: a masked icon becomes a solid square.
test('menu art: every custom property the stylesheet reads is defined or installed', () => {
  const known = new Set([...`${css}${boiArtCSS()}`.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]).concat(SET_BY_MAIN));
  const read = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]));
  assert.deepEqual([...read].filter((name) => !known.has(name)), []);
});

test('title focus: one press switches cards, and the dock leads to the nearer card', () => {
  for (const columns of [false, true]) {
    const cards = columns ? [{ x: 216, y: 190 }, { x: 628, y: 190 }] : [{ x: 195, y: 271 }, { x: 195, y: 604 }];
    const dock = columns ? [{ x: 250, y: 352 }, { x: 630, y: 352 }] : [{ x: 70, y: 806 }, { x: 352, y: 806 }];
    const places = [...cards, ...dock];
    assert.equal(nearestAhead(cards[0], places, columns ? 'right' : 'down'), 1);
    assert.equal(nearestAhead(cards[1], places, columns ? 'left' : 'up'), 0);
    assert.equal(nearestAhead(dock[0], places, 'up'), columns ? 0 : 1);
    assert.equal(nearestAhead(dock[1], places, 'up'), 1);
  }
});
