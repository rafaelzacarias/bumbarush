/**
 * Vertical gameplay videos for Reels, Shorts and TikTok. What is in them is written in plan.mjs.
 *
 *   node tools/reels/make.mjs                              every video, into .reels/
 *   node tools/reels/make.mjs parece-facil-garantido       only that one
 *   node tools/reels/make.mjs <video> --stills 1.5,8,20    pictures at those seconds instead of the video
 *   --fresh                                                film again after a change to the game
 *
 * Needs ffmpeg on the PATH and Chromium (CHROMIUM_PATH, or npx playwright-core install chromium).
 */
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import pw from 'playwright-core';
import { createServer } from 'vite';
import { findChromium } from '../lib/chromium.mjs';
import { CLIPS, VIDEOS } from './plan.mjs';
import { captureClip, FPS, frameName, HEIGHT, WIDTH } from './capture.mjs';
import { loudnessFilter, mixCuts, rawInput } from './sound.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const OUT = path.join(ROOT, '.reels');
const args = process.argv.slice(2);
const stillsAt = args.includes('--stills') ? args.splice(args.indexOf('--stills'), 2)[1].split(',').map(Number) : null;
const fresh = args.includes('--fresh');
const names = args.filter((arg) => arg !== '--fresh');
for (const name of names) if (!VIDEOS[name]) throw new Error(`No video "${name}". There are: ${Object.keys(VIDEOS).join(', ')}`);

const songs = JSON.parse(fs.readFileSync(path.join(ROOT, 'public/songs.json'), 'utf8'));
/** Seconds per beat of the song in a clip. */
const beatOf = (clip) => {
  const song = songs.find(({ id }) => id === CLIPS[clip].song);
  return 60 / JSON.parse(fs.readFileSync(path.join(ROOT, 'public', song.chart), 'utf8')).tempo[0].bpm;
};

/** Beats become seconds here: every cut gets its place in the video, in its clips and in the song. */
function schedule(video) {
  let start = 0;
  return VIDEOS[video].map((cut, i) => {
    const heard = cut.a || cut.v, beat = beatOf(heard);
    const timed = {
      ...cut, heard, beat, start, length: cut.n * beat,
      heardAt: (cut.aAt ?? cut.at) * beat,
      seenAt: [cut.v, cut.v2].filter(Boolean).map((clip) => ({ clip, at: cut.at * beatOf(clip) })),
      hits: i > 0 && !cut.soft && cut.side !== 'x',
    };
    start += timed.length;
    return timed;
  });
}

/** A clip has to last as long as the longest use any cut makes of it, seen or heard. */
function lengthsOf(cuts) {
  const lengths = {};
  for (const cut of cuts) {
    for (const { clip, at } of [...cut.seenAt, { clip: cut.heard, at: cut.heardAt }]) {
      lengths[clip] = Math.max(lengths[clip] || 0, Math.ceil((at + cut.length) * FPS) + 3);
    }
  }
  return lengths;
}

const folderOf = (clip) => path.join(OUT, 'clips', clip);

/** Films what is missing. A clip is kept until its plan changes or --fresh asks for it again. */
async function film(browser, url, lengths) {
  for (const [name, frames] of Object.entries(lengths)) {
    const folder = folderOf(name), receipt = path.join(folder, 'clip.json'), order = JSON.stringify(CLIPS[name]);
    const kept = !fresh && fs.existsSync(receipt) ? JSON.parse(fs.readFileSync(receipt, 'utf8')) : null;
    if (kept?.order === order && kept.frames >= frames) continue;
    console.log(`filming ${name}: ${frames} frames`);
    fs.rmSync(folder, { recursive: true, force: true });
    fs.mkdirSync(folder, { recursive: true });
    await captureClip(browser, url, CLIPS[name], { spb: beatOf(name), frames, folder });
    fs.writeFileSync(receipt, JSON.stringify({ order, frames }));
  }
}

async function openTable(browser, url) {
  const page = await browser.newPage({ viewport: { width: WIDTH, height: HEIGHT } });
  page.on('pageerror', (error) => { throw error; });
  await page.goto(`${url}tools/reels/page.html`);
  await page.waitForFunction('window.draw');
  return page;
}

/** @returns {Promise<Buffer>} the JPEG of one frame of the video */
async function drawFrame(table, cuts, index) {
  const cut = cuts.find(({ start, length }) => index < Math.round((start + length) * FPS)) || cuts.at(-1);
  const frame = index - Math.round(cut.start * FPS);
  const pictures = cut.seenAt.map(({ clip, at }) => `/.reels/clips/${clip}/${frameName(Math.round(at * FPS) + frame)}`);
  const jpeg = await table.evaluate((shot) => window.draw(shot), { cut, frame, seconds: index / FPS - cut.start, pictures });
  return Buffer.from(jpeg, 'base64');
}

async function encode(name, table, cuts) {
  const sound = path.join(OUT, `${name}.f32`), file = path.join(OUT, `${name}.mp4`);
  fs.writeFileSync(sound, Buffer.from(mixCuts(cuts, (clip) => path.join(folderOf(clip), 'sound.f32')).buffer));
  const ffmpeg = spawn('ffmpeg', [
    '-v', 'error', '-y', '-f', 'image2pipe', '-c:v', 'mjpeg', '-framerate', String(FPS), '-i', '-', ...rawInput(sound),
    '-vf', 'scale=in_range=pc:out_range=tv:in_color_matrix=bt601:out_color_matrix=bt709,format=yuv420p', '-af', loudnessFilter(sound), '-ar', '48000',
    '-c:v', 'libx264', '-preset', 'slow', '-crf', '17', '-maxrate', '20M', '-bufsize', '30M', '-profile:v', 'high', '-g', String(FPS),
    '-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709', '-c:a', 'aac', '-b:a', '256k', '-movflags', '+faststart', '-shortest', file,
  ], { stdio: ['pipe', 'inherit', 'inherit'] });
  const closed = once(ffmpeg, 'close');
  const { start, length } = cuts.at(-1), total = Math.round((start + length) * FPS);
  for (let i = 0; i < total; i++) if (!ffmpeg.stdin.write(await drawFrame(table, cuts, i))) await once(ffmpeg.stdin, 'drain');
  ffmpeg.stdin.end();
  const [code] = await closed;
  if (code) throw new Error(`ffmpeg stopped with ${code}`);
  fs.rmSync(sound);
  console.log(`${path.relative(ROOT, file)} ${(total / FPS).toFixed(1)}s`);
}

const server = await createServer({
  root: ROOT, configFile: path.join(ROOT, 'vite.config.js'), logLevel: 'error', cacheDir: path.join(os.tmpdir(), `bumba-reels-${process.pid}`),
  server: { host: '127.0.0.1', port: 0, strictPort: false, hmr: false, watch: null },
});
let browser;
try {
  await server.listen();
  const url = `http://127.0.0.1:${server.httpServer.address().port}/`;
  browser = await pw.chromium.launch({
    executablePath: findChromium(), args: ['--ignore-gpu-blocklist', '--enable-unsafe-swiftshader', '--mute-audio', '--force-color-profile=srgb', '--autoplay-policy=no-user-gesture-required'],
  });
  for (const name of names.length ? names : Object.keys(VIDEOS)) {
    const cuts = schedule(name);
    await film(browser, url, lengthsOf(cuts));
    const table = await openTable(browser, url);
    if (stillsAt) for (const at of stillsAt) fs.writeFileSync(path.join(OUT, `${name}-${at}s.jpg`), await drawFrame(table, cuts, Math.round(at * FPS)));
    else await encode(name, table, cuts);
    await table.close();
  }
} finally {
  await browser?.close();
  await server.close();
}
