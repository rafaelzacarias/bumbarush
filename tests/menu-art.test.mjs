import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

import { bandSVG, boiArtCSS, emblemSVG, ICONS } from '../src/ui/BoiArt.js';
import { nearestAhead, titleCardPlace } from '../src/ui/ScreenNav.js';

const css = fs.readFileSync(new URL('../src/styles.css', import.meta.url), 'utf8');
const SET_BY_MAIN = ['--i', '--j0', '--j1', '--j2'];

// Without a fallback, an unknown property fails silently: a masked icon becomes a solid square.
test('menu art: every custom property the stylesheet reads is defined or installed', () => {
  const known = new Set([...`${css}${boiArtCSS()}`.matchAll(/(--[\w-]+)\s*:/g)].map((match) => match[1]).concat(SET_BY_MAIN));
  const read = new Set([...css.matchAll(/var\((--[\w-]+)\)/g)].map((match) => match[1]));
  assert.deepEqual([...read].filter((name) => !known.has(name)), []);
});

// A dangling reference paints nothing and says nothing.
test('menu ornaments: every gradient, clip and shape it refers to exists exactly once', () => {
  for (const side of ['garantido', 'caprichoso']) {
    for (const svg of [emblemSVG(side), bandSVG(side)]) {
      const ids = [...svg.matchAll(/ id="([^"]+)"/g)].map((match) => match[1]);
      const used = [...svg.matchAll(/(?:url\(|href=")#([^")]+)/g)].map((match) => match[1]);
      assert.equal(new Set(ids).size, ids.length, `${side}: an id is defined twice`);
      assert.deepEqual(used.filter((id) => !ids.includes(id)), [], side);
      assert.doesNotMatch(svg, /undefined|NaN/);
    }
  }
});

test('menu pictures: every file the stylesheet and the page ask for is shipped', () => {
  const page = fs.readFileSync(new URL('../index.html', import.meta.url), 'utf8');
  const files = [...`${css}${page}`.matchAll(/\/models\/([\w-]+\.webp)/g)].map((match) => match[1]);
  assert.ok(files.length > 8);
  for (const file of files) assert.ok(fs.existsSync(new URL(`../public/models/${file}`, import.meta.url)), file);
});

// The road draws the wildcards from ICONS, the pads from the stylesheet: they have to be the same drawing.
test('wildcards: the pad and the cue on the road share one icon', () => {
  for (const [fx, icon] of [['apito', 'whistle'], ['galera', 'crowd']]) {
    const pad = css.match(new RegExp(`data-fx="${fx}"\\] \\.pad-glyph \\{[^}]*?mask: url\\("([^"]+)"`))[1];
    const paths = (svg) => [...svg.matchAll(/ d=["']([^"']+)["']/g)].map((match) => match[1]);
    assert.deepEqual(paths(decodeURIComponent(pad)), paths(ICONS[icon]));
  }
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
