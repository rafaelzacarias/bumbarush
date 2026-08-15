import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from 'playwright-core';

const { chromium } = pw;
const toolsDir = path.dirname(fileURLToPath(import.meta.url));
const workDir = path.resolve(process.env.TRAILER_WORK_DIR || path.join(toolsDir, 'work'));
const outputDir = path.join(workDir, 'raw');
const baseURL = process.env.TRAILER_URL || 'http://127.0.0.1:4173/';
const clips = JSON.parse(fs.readFileSync(path.join(toolsDir, 'clips.json'), 'utf8'));
fs.mkdirSync(outputDir, { recursive: true });

function findChromium() {
  if (process.env.CHROMIUM_PATH && fs.existsSync(process.env.CHROMIUM_PATH)) {
    return process.env.CHROMIUM_PATH;
  }

  const bundled = chromium.executablePath();
  if (bundled && fs.existsSync(bundled)) return bundled;

  const cache = path.join(os.homedir(), 'Library', 'Caches', 'ms-playwright');
  if (fs.existsSync(cache)) {
    const versions = fs.readdirSync(cache)
      .filter((name) => name.startsWith('chromium-'))
      .sort().reverse();
    for (const version of versions) {
      for (const platform of ['chrome-mac-arm64', 'chrome-mac']) {
        const candidate = path.join(cache, version, platform, 'Chromium.app', 'Contents', 'MacOS', 'Chromium');
        if (fs.existsSync(candidate)) return candidate;
      }
    }
  }

  throw new Error('Chromium not found. Set CHROMIUM_PATH or run: npx playwright install chromium');
}

const only = process.env.CLIP;
const selected = only === 'probe'
  ? [{ ...clips[0], name: 'probe', duration: 2 }]
  : only ? clips.filter((clip) => clip.name === only) : clips;
if (!selected.length) throw new Error(`Unknown CLIP: ${only}`);

const browser = await chromium.launch({
  headless: false,
  executablePath: findChromium(),
  args: [
    '--autoplay-policy=no-user-gesture-required',
    '--use-angle=metal',
    '--enable-gpu',
    '--disable-background-timer-throttling',
    '--disable-backgrounding-occluded-windows',
    '--disable-renderer-backgrounding',
    '--window-position=80,40',
    '--window-size=580,1020',
  ],
});

try {
  const context = await browser.newContext({
    viewport: { width: 540, height: 960 },
    deviceScaleFactor: 2,
  });
  const page = await context.newPage();
  const chunkSets = new Map();

  await page.exposeFunction('__saveTrailerChunk', (name, index, base64) => {
    if (!chunkSets.has(name)) chunkSets.set(name, new Map());
    chunkSets.get(name).set(index, Buffer.from(base64, 'base64'));
  });
  page.on('console', (message) => {
    if (message.type() === 'error') console.error('[browser]', message.text());
  });
  page.on('pageerror', (error) => console.error('[page]', error.message));

  await page.goto(baseURL, { waitUntil: 'domcontentloaded' });
  await page.waitForFunction(() => globalThis.__BM__?.charts?.['caprichoso-malu-dudu']);
  await page.bringToFront();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });

  await page.evaluate(() => {
    const { settings, game } = globalThis.__BM__;
    settings.set('qualityTier', 'high');
    settings.set('bloom', true);
    settings.set('volume', 0.95);
    game.applySettings();
  });

  // The game is split across WebGL, a HUD canvas, and DOM karaoke. Build one
  // recording canvas immediately after every real game render so all layers
  // remain synchronized in the captured stream.
  await page.evaluate(() => {
    const game = globalThis.__BM__.game;
    const gl = document.getElementById('gl');
    const hud = document.getElementById('hud-canvas');
    const composite = document.createElement('canvas');
    composite.width = gl.width;
    composite.height = gl.height;
    const ctx = composite.getContext('2d', { alpha: false });
    const scale = composite.width / innerWidth;

    const textValue = (element) => {
      const value = element.textContent || '';
      return getComputedStyle(element).textTransform === 'uppercase' ? value.toUpperCase() : value;
    };
    const applyTextStyle = (element) => {
      const style = getComputedStyle(element);
      ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
      ctx.fillStyle = style.color;
      ctx.textBaseline = 'top';
      ctx.shadowColor = 'rgba(0,0,0,.95)';
      ctx.shadowBlur = 10;
      ctx.lineJoin = 'round';
      ctx.strokeStyle = 'rgba(0,0,0,.84)';
      ctx.lineWidth = 3;
    };
    const drawCurrentLyrics = () => {
      const current = document.getElementById('lyric-cur');
      if (!current?.textContent) return;
      for (const span of current.querySelectorAll('span')) {
        const rect = span.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        applyTextStyle(span);
        const text = textValue(span);
        ctx.strokeText(text, rect.left, rect.top);
        ctx.fillText(text, rect.left, rect.top);
      }
    };
    const drawNextLyrics = () => {
      const next = document.getElementById('lyric-next');
      if (!next?.textContent) return;
      const rect = next.getBoundingClientRect();
      applyTextStyle(next);
      const words = textValue(next).split(/\s+/);
      const lines = [];
      let line = '';
      for (const word of words) {
        const candidate = line ? `${line} ${word}` : word;
        if (line && ctx.measureText(candidate).width > rect.width) {
          lines.push(line);
          line = word;
        } else {
          line = candidate;
        }
      }
      if (line) lines.push(line);
      const style = getComputedStyle(next);
      const lineHeight = parseFloat(style.lineHeight) || parseFloat(style.fontSize) * 1.2;
      ctx.textAlign = 'center';
      lines.forEach((value, index) => {
        const x = rect.left + rect.width / 2;
        const y = rect.top + index * lineHeight;
        ctx.strokeText(value, x, y);
        ctx.fillText(value, x, y);
      });
      ctx.textAlign = 'left';
    };
    const drawComposite = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#05040a';
      ctx.fillRect(0, 0, composite.width, composite.height);
      ctx.drawImage(gl, 0, 0, composite.width, composite.height);
      if (hud.width && hud.height) ctx.drawImage(hud, 0, 0, composite.width, composite.height);
      ctx.scale(scale, scale);
      drawCurrentLyrics();
      drawNextLyrics();
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    const render = game.stage.render.bind(game.stage);
    game.stage.render = (...args) => {
      render(...args);
      drawComposite();
    };
    globalThis.__TRAILER_CANVAS__ = composite;
  });

  for (const clip of selected) {
    console.log(`CAPTURE ${clip.name}`);
    chunkSets.delete(clip.name);
    await page.evaluate(async (config) => {
      const bm = globalThis.__BM__;
      await bm.start(config.song, {
        autoplay: true,
        seek: config.seek,
        difficulty: config.difficulty,
      });
      const game = bm.game;
      game.scoring.combo = config.combo;
      game.scoring.maxCombo = config.combo;
      game.scoring.galera = config.galera;
      game.scoring.score = config.combo * 1240;
      game.scoring.displayScore = game.scoring.score;
      game.scoring._updateFever();
      if (config.chant) game.curinga.chantUntil = game.songTime + config.duration + 2;
      game.hype = Math.min(1, config.galera / 100);
      bm.audio.openDrums(1, 0.01);
    }, clip);
    await page.waitForTimeout(500);

    const info = await page.evaluate(async (config) => {
      const bm = globalThis.__BM__;
      const canvas = globalThis.__TRAILER_CANVAS__;
      const audioDest = bm.audio.ctx.createMediaStreamDestination();
      bm.audio.master.connect(audioDest);
      const videoStream = canvas.captureStream(60);
      const stream = new MediaStream([
        ...videoStream.getVideoTracks(),
        ...audioDest.stream.getAudioTracks(),
      ]);
      const recorder = new MediaRecorder(stream, {
        mimeType: 'video/webm;codecs=vp9,opus',
        videoBitsPerSecond: 18_000_000,
        audioBitsPerSecond: 192_000,
      });
      let chunkIndex = 0;
      const writes = [];
      recorder.ondataavailable = (event) => {
        if (!event.data.size) return;
        const index = chunkIndex++;
        writes.push(event.data.arrayBuffer().then(async (buffer) => {
          const bytes = new Uint8Array(buffer);
          let binary = '';
          for (let offset = 0; offset < bytes.length; offset += 0x8000) {
            binary += String.fromCharCode(...bytes.subarray(offset, offset + 0x8000));
          }
          await globalThis.__saveTrailerChunk(config.name, index, btoa(binary));
        }));
      };
      const stopped = new Promise((resolve) => { recorder.onstop = resolve; });
      recorder.start();
      await new Promise((resolve) => setTimeout(resolve, config.duration * 1000));
      recorder.stop();
      await stopped;
      await Promise.all(writes);
      bm.audio.master.disconnect(audioDest);
      for (const track of stream.getTracks()) track.stop();
      return {
        width: canvas.width,
        height: canvas.height,
        chunks: chunkIndex,
        fps: bm.game.perf.fps,
        longFrames: bm.game.perf.longFrames,
      };
    }, clip);

    const chunks = [...(chunkSets.get(clip.name) || new Map()).entries()]
      .sort((a, b) => a[0] - b[0])
      .map(([, bytes]) => bytes);
    if (!chunks.length) throw new Error(`No media chunks for ${clip.name}`);
    const output = path.join(outputDir, `${clip.name}.webm`);
    fs.writeFileSync(output, Buffer.concat(chunks));
    console.log(JSON.stringify({ ...info, output, bytes: fs.statSync(output).size }));
  }

  await context.close();
} finally {
  await browser.close();
}
