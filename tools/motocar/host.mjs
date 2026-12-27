/**
 * Runs Motocar Parintins' own model builders in a headless browser, so both games
 * share one set of models. Nothing is written to that repository.
 *
 *   MOTOCAR_DIR   its checkout (default: ../parintins-motocar-3d next to this repo)
 *   CHROMIUM_PATH browser to use when Playwright's own is not installed
 */
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import pw from 'playwright-core';
import { findChromium } from '../lib/chromium.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
export const MOTOCAR_DIR = path.resolve(process.env.MOTOCAR_DIR || path.join(here, '../../../parintins-motocar-3d'));

/** fn(page): inside page.evaluate, `await import('/src/gfx/boi.ts')` and `await import('/@id/three')` just work. */
export async function withMotocar(fn, { width = 1024, height = 768 } = {}) {
  const { createServer } = await import(pathToFileURL(path.join(MOTOCAR_DIR, 'node_modules/vite/dist/node/index.js')).href);
  const server = await createServer({
    root: MOTOCAR_DIR, configFile: false, logLevel: 'error', cacheDir: path.join(os.tmpdir(), `motocar-bake-${process.pid}`),
    server: { host: '127.0.0.1', port: 0, hmr: false },
    plugins: [{
      name: 'bake-page',
      configureServer: (s) => { s.middlewares.use('/bake.html', (_q, r) => { r.setHeader('Content-Type', 'text/html'); r.end('<!doctype html><body style="margin:0;background:#000"></body>'); }); },
    }],
  });
  await server.listen();
  const { port } = server.httpServer.address();
  const browser = await pw.chromium.launch({ executablePath: findChromium(), args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--mute-audio'] });
  try {
    const page = await browser.newPage({ viewport: { width, height } });
    page.on('pageerror', (e) => console.error('page:', e.message));
    page.on('console', (m) => { if (m.type() === 'error') console.error('page:', m.text().slice(0, 600)); });
    await page.goto(`http://127.0.0.1:${port}/bake.html`);
    return await fn(page, `http://127.0.0.1:${port}`);
  } finally {
    await browser.close();
    await server.close();
  }
}
