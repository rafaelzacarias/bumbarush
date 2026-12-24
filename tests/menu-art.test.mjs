import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { boiArtCSS } from '../src/ui/BoiArt.js';

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const SET_BY_MAIN = ['--i', '--j0', '--j1', '--j2'];

// Without a fallback, an unknown property fails silently: a masked icon becomes a solid square.
test('menu art: every custom property the stylesheet reads is defined or installed', () => {
  const known = new Set([...`${css}${boiArtCSS()}`.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]).concat(SET_BY_MAIN));
  const read = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]));
  assert.deepEqual([...read].filter((name) => !known.has(name)), []);
});
