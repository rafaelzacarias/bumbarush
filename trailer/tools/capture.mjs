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
const clipsFile = path.resolve(toolsDir, process.env.TRAILER_CLIPS_FILE || 'clips.json');
const clips = JSON.parse(fs.readFileSync(clipsFile, 'utf8'));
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
const forcedPlayStyle = process.env.TRAILER_PLAY_STYLE;
const selected = only === 'probe'
  ? [{ ...clips[0], name: 'probe', duration: 2 }]
  : only ? clips.filter((clip) => clip.name === only) : clips;
if (!selected.length) throw new Error(`Unknown CLIP: ${only}`);
if (forcedPlayStyle === 'classic' || forcedPlayStyle === 'bateria') {
  for (const clip of selected) clip.playStyle = forcedPlayStyle;
}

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
  await page.waitForFunction(() => globalThis.__BM__?.charts?.['caprichoso-malu-dudu']
    && globalThis.__BM__?.songs?.length
    && !document.getElementById('menu')?.classList.contains('hidden'));
  await page.bringToFront();
  const cdp = await context.newCDPSession(page);
  await cdp.send('Page.setWebLifecycleState', { state: 'active' });

  await page.evaluate(() => {
    const { settings, game } = globalThis.__BM__;
    settings.set('qualityTier', 'high');
    settings.set('bloom', true);
    settings.set('volume', 0.95);
    game.applySettings();
    game.perf.pacing = false;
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
      const clip = current.getBoundingClientRect();
      if (!clip.width || !clip.height) return;
      ctx.save();
      ctx.beginPath();
      ctx.rect(clip.left, clip.top, clip.width, clip.height);
      ctx.clip();
      for (const span of current.querySelectorAll('span')) {
        const rect = span.getBoundingClientRect();
        if (!rect.width || !rect.height) continue;
        applyTextStyle(span);
        const text = textValue(span);
        ctx.strokeText(text, rect.left, rect.top);
        ctx.fillText(text, rect.left, rect.top);
      }
      ctx.restore();
    };
    const drawNextLyrics = () => {
      const next = document.getElementById('lyric-next');
      if (!next?.textContent) return;
      const rect = next.getBoundingClientRect();
      if (!rect.width || !rect.height || getComputedStyle(next).display === 'none') return;
      applyTextStyle(next);
      const full = textValue(next);
      let text = full;
      if (ctx.measureText(text).width > rect.width) {
        let low = 0;
        let high = full.length;
        while (low < high) {
          const mid = Math.ceil((low + high) * 0.5);
          if (ctx.measureText(`${full.slice(0, mid).trimEnd()}…`).width <= rect.width) low = mid;
          else high = mid - 1;
        }
        text = `${full.slice(0, low).trimEnd()}…`;
      }
      ctx.textAlign = 'center';
      const x = rect.left + rect.width / 2;
      ctx.strokeText(text, x, rect.top);
      ctx.fillText(text, x, rect.top);
      ctx.textAlign = 'left';
    };
    const drawBateriaZones = () => {
      if (document.body.dataset.playStyle !== 'bateria') return;
      const layer = document.querySelector('.bateria-zones');
      const touch = document.getElementById('lane-touch')?.getBoundingClientRect();
      const divider = document.querySelector('.bateria-zone-split')?.getBoundingClientRect();
      if (!layer || !touch?.height || !divider || +getComputedStyle(layer).opacity < 0.01) return;

      const labels = [...layer.querySelectorAll('span')];
      const splitX = divider.left + divider.width * 0.5;
      const paintHalf = (left, right, color) => {
        const wash = ctx.createLinearGradient(0, touch.top, 0, touch.bottom);
        wash.addColorStop(0, 'rgba(0,0,0,0)');
        wash.addColorStop(1, color);
        ctx.save();
        ctx.globalAlpha = 0.13;
        ctx.fillStyle = wash;
        ctx.fillRect(left, touch.top, right - left, touch.height);
        ctx.strokeStyle = color;
        ctx.lineWidth = 1;
        ctx.beginPath(); ctx.moveTo(left, touch.top + 0.5); ctx.lineTo(right, touch.top + 0.5); ctx.stroke();
        ctx.restore();
      };
      paintHalf(0, splitX, getComputedStyle(labels[0]).color);
      paintHalf(splitX, innerWidth, getComputedStyle(labels[1]).color);

      const splitFade = ctx.createLinearGradient(0, touch.top, 0, touch.bottom);
      splitFade.addColorStop(0, 'rgba(255,255,255,.62)');
      splitFade.addColorStop(0.68, 'rgba(255,255,255,.18)');
      splitFade.addColorStop(1, 'rgba(255,255,255,0)');
      ctx.fillStyle = splitFade;
      ctx.fillRect(splitX - 1, touch.top, 2, touch.height);

      labels.forEach((label, index) => {
        const rect = label.getBoundingClientRect();
        const style = getComputedStyle(label);
        const centerY = rect.top + rect.height * 0.5;
        const iconX = rect.left + 15;
        ctx.save();
        ctx.strokeStyle = style.color;
        ctx.fillStyle = index === 0 ? style.color : 'rgba(5,4,10,.70)';
        ctx.lineWidth = 2;
        ctx.shadowColor = style.color;
        ctx.shadowBlur = 9;
        ctx.beginPath(); ctx.arc(iconX, centerY, 10, 0, Math.PI * 2); ctx.fill(); ctx.stroke();
        ctx.shadowColor = 'rgba(0,0,0,.95)';
        ctx.shadowBlur = 10;
        ctx.font = `${style.fontWeight} ${style.fontSize} ${style.fontFamily}`;
        ctx.fillStyle = style.color;
        ctx.textAlign = 'left';
        ctx.textBaseline = 'middle';
        ctx.fillText(textValue(label), rect.left + 34, centerY);
        ctx.restore();
      });
    };
    const drawComposite = () => {
      ctx.setTransform(1, 0, 0, 1, 0, 0);
      ctx.fillStyle = '#05040a';
      ctx.fillRect(0, 0, composite.width, composite.height);
      ctx.drawImage(gl, 0, 0, composite.width, composite.height);
      if (hud.width && hud.height) ctx.drawImage(hud, 0, 0, composite.width, composite.height);
      ctx.scale(scale, scale);
      drawBateriaZones();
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
        playStyle: config.playStyle,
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
        playStyle: bm.game.playStyle,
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
