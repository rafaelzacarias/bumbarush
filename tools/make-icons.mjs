/**
 * Icon generator — draws the app icons from the menus' boi portraits.
 *
 * One face, two bois: Garantido's half on red, Caprichoso's on blue. Rasterised by
 * the Chromium the other tools already rely on (npx playwright-core install chromium).
 *
 *  Run: npm run icons
 */

import { statSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from 'playwright-core';

import { boiHeadSVG, svgURI } from '../src/ui/BoiArt.js';
import { findChromium } from './lib/chromium.mjs';

const OUT = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');

/**
 * `head` is the width of the drawing and `y` where its middle sits, both in icon widths;
 * the satin runs off the bottom edge. Launchers may crop a maskable icon to a circle 80%
 * wide, so its face is smaller.
 * iOS rounds the corners itself and paints transparency black.
 */
const targets = [
  { name: 'favicon-32.png', size: 32, head: 1.06, y: 0.59, corner: 0.20 },
  { name: 'icon-192.png', size: 192, head: 0.94, y: 0.56, corner: 0.22 },
  { name: 'icon-512.png', size: 512, head: 0.94, y: 0.56, corner: 0.22 },
  { name: 'icon-maskable-512.png', size: 512, head: 0.74, y: 0.60, corner: 0 },
  { name: 'apple-touch-icon.png', size: 180, head: 0.94, y: 0.56, corner: 0 },
];

const page = ({ size, head, y, corner }) => {
  const px = (value) => `${(value * size).toFixed(2)}px`;
  const face = (side, clip) => `<img src="${svgURI(boiHeadSVG(side))}" style="width:${px(head)};left:${px(0.5 - head / 2)};top:${px(y)};clip-path:${clip}">`;
  return `<style>
    html, body { margin: 0; background: none }
    main { position: relative; width: ${size}px; height: ${size}px; overflow: hidden; border-radius: ${px(corner)};
      background: linear-gradient(transparent, #080c16ba), linear-gradient(90deg, #cc233b 50%, #1754c0 50%) }
    img { position: absolute; transform: translateY(-50%) }
  </style><main>${face('garantido', 'inset(0 50% 0 0)')}${face('caprichoso', 'inset(0 0 0 50%)')}</main>`;
};

const browser = await pw.chromium.launch({
  executablePath: findChromium(),
  args: process.platform === 'linux' ? ['--no-sandbox'] : [],
});
try {
  const tab = await browser.newPage();
  for (const target of targets) {
    const file = join(OUT, target.name);
    await tab.setContent(page(target));
    await tab.evaluate(() => Promise.all([...document.images].map((image) => image.decode())));
    await tab.locator('main').screenshot({ path: file, omitBackground: true });
    console.log(`wrote ${target.name}  ${target.size}×${target.size}  ${(statSync(file).size / 1024).toFixed(1)} kB`);
  }
} finally {
  await browser.close();
}
