import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { installBoiArt } from '../src/ui/BoiArt.js';

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const SET_BY_MAIN = ['--i', '--j0', '--j1', '--j2'];

// Without a fallback, an unknown property fails silently: a masked icon becomes a solid square.
test('menu art: every custom property the stylesheet reads is defined or installed', () => {
  const known = new Set([...css.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]).concat(SET_BY_MAIN));
  installBoiArt({ style: { setProperty: (name) => known.add(name) } });
  const read = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]));
  assert.deepEqual([...read].filter((name) => !known.has(name)), []);
});
