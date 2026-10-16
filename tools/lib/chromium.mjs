import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import pw from 'playwright-core';

const { chromium } = pw;

const CANDIDATE_SUFFIXES = [
  'chrome-mac-arm64/Chromium.app/Contents/MacOS/Chromium',
  'chrome-mac/Chromium.app/Contents/MacOS/Chromium',
  'chrome-mac-arm64/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-mac/Google Chrome for Testing.app/Contents/MacOS/Google Chrome for Testing',
  'chrome-linux/chrome',
];

/**
 * Locate a usable Playwright Chromium binary across macOS and Linux caches,
 * honoring an explicit `CHROMIUM_PATH` override first.
 */
export function findChromium(env = process.env) {
  if (env.CHROMIUM_PATH && fs.existsSync(env.CHROMIUM_PATH)) return env.CHROMIUM_PATH;
  try {
    const bundled = chromium.executablePath();
    if (bundled && fs.existsSync(bundled)) return bundled;
  } catch { /* fallback to cache scan */ }
  const roots = [
    path.join(os.homedir(), 'Library/Caches/ms-playwright'),
    path.join(os.homedir(), '.cache/ms-playwright'),
  ];
  for (const cache of roots) {
    if (!fs.existsSync(cache)) continue;
    const versions = fs.readdirSync(cache)
      .filter((name) => /^chromium-\d+$/.test(name))
      .sort((a, b) => Number(b.split('-')[1]) - Number(a.split('-')[1]));
    for (const version of versions) {
      for (const relative of CANDIDATE_SUFFIXES) {
        const candidate = path.join(cache, version, relative);
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }
  throw new Error('Chromium not found. Run: npx playwright-core install chromium');
}
