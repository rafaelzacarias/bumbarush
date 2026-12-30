/**
 * Finds where the bars of the recording really fall at each wildcard cue.
 *
 *   node tools/bar-lines.mjs [song id...]      writes `bar` into the cues of every chart
 *
 * A chart's beats are counted from the start of the file, not from the music: its tempo is
 * right and its beats are up to half a beat away from the drums. The notes do not mind, as each
 * was placed where it was heard. Whatever is played ON the beat does, the apito above all.
 *
 * The beat is where the drums strike, followed from end to end because some recordings were
 * played without a click and drift. The bar is where the chords change.
 */
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const PUBLIC = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../public');
const RATE = 22050, HOP = 64, BINS = 48;
const STEP = 4, WINDOW = 18;    // the beat is taken every STEP beats, from the WINDOW beats around it
const SLIDE = 2;                // bins it may move in one step: a drummer drifts, he does not jump

function decode(file) {
  const raw = execFileSync('ffmpeg', ['-v', 'error', '-i', file, '-ac', '1', '-ar', String(RATE), '-f', 'f32le', '-'], { maxBuffer: 1 << 29 });
  return new Float32Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length));
}

/** How hard something is struck in each hop of the recording. */
function strikes(sound) {
  const level = new Float32Array(Math.floor(sound.length / HOP));
  for (let i = 0; i < level.length; i++) {
    let sum = 0;
    for (let j = 0; j < HOP; j++) sum += sound[i * HOP + j] ** 2;
    level[i] = Math.sqrt(sum / HOP);
  }
  return level.map((v, i) => (i < 5 ? 0 : Math.max(0, v - (level[i - 1] + level[i - 2] + level[i - 3] + level[i - 4] + level[i - 5]) / 5)));
}

/**
 * How far into each chart beat the drums really strike, in beats and never jumping: of all the
 * ways to go from the first window to the last in small slides, the one that meets the most strikes.
 */
function followBeat(hits, beat) {
  const windows = Math.max(1, Math.floor((hits.length * HOP / RATE / beat - WINDOW) / STEP));
  const struck = Array.from({ length: windows }, (_, w) => {
    const bins = new Float64Array(BINS), at = (b) => Math.round(b * beat * RATE / HOP);
    for (let i = at(w * STEP); i < at(w * STEP + WINDOW); i++) bins[Math.floor(((i + 0.5) * HOP / RATE / beat % 1) * BINS)] += hits[i] || 0;
    const smooth = bins.map((v, i) => bins[(i + BINS - 1) % BINS] + 2 * v + bins[(i + 1) % BINS]);
    const most = Math.max(...smooth) || 1;
    return smooth.map((v) => v / most);
  });
  let score = struck[0];
  const came = [];
  for (let w = 1; w < windows; w++) {
    const next = new Float64Array(BINS), from = new Int8Array(BINS);
    for (let i = 0; i < BINS; i++) {
      let best = -1;
      for (let d = -SLIDE; d <= SLIDE; d++) {
        const kept = score[(i + d + BINS) % BINS] - Math.abs(d) * 0.05;
        if (kept > best) { best = kept; from[i] = d; }
      }
      next[i] = best + struck[w][i];
    }
    came.push(from);
    score = next;
  }
  const path = [score.indexOf(Math.max(...score))];
  for (let w = windows - 2; w >= 0; w--) path.unshift(path[0] + came[w][((path[0] % BINS) + BINS) % BINS]);
  return (b) => (path[Math.min(windows - 1, Math.max(0, Math.round((b - WINDOW / 2) / STEP)))] + 0.5) / BINS;
}

const NOTES = Array.from({ length: 36 }, (_, i) => ({ pitch: (i + 45) % 12, hz: 440 * 2 ** ((i + 45 - 69) / 12) }));

/** Which notes sound in a stretch, as twelve numbers. */
function harmony(sound, from, length) {
  const chroma = new Float64Array(12);
  for (const { pitch, hz } of NOTES) {
    const k = 2 * Math.cos(2 * Math.PI * hz / RATE);
    let a = 0, b = 0;
    for (let i = from; i < from + length && i < sound.length; i++) [a, b] = [sound[i] + k * a - b, a];
    chroma[pitch] += Math.sqrt(Math.max(0, a * a + b * b - k * a * b));
  }
  const size = Math.hypot(...chroma) || 1;
  return chroma.map((v) => v / size);
}

/** Which of the four beats opens the bar: the one the harmony moves on. */
function barOpens(backing, beat, into) {
  const count = Math.floor(backing.length / RATE / beat) - 2;
  const beats = Array.from({ length: count }, (_, i) => harmony(backing, Math.max(0, Math.round(((i + into(i)) * beat + 0.03) * RATE)), Math.round((beat - 0.05) * RATE)));
  const change = [0, 0, 0, 0];
  for (let i = 2; i < count - 1; i++) {
    const before = beats[i - 1].map((v, n) => v + beats[i - 2][n]), after = beats[i].map((v, n) => v + beats[i + 1][n]);
    const alike = before.reduce((sum, v, n) => sum + v * after[n], 0) / (Math.hypot(...before) * Math.hypot(...after) || 1);
    change[i % 4] += 1 - alike;
  }
  return change.indexOf(Math.max(...change));
}

/** Adds `bar` to every cue: the chart beat, fractions included, of the first bar of the recording after it. */
export function markBars(id) {
  const files = [`${id}.json`, `${id}-hard.json`].map((name) => path.join(PUBLIC, 'charts', name)).filter((file) => fs.existsSync(file));
  const hits = strikes(decode(path.join(PUBLIC, 'audio', `${id}-drums.mp3`)));
  const backing = decode(path.join(PUBLIC, 'audio', `${id}-nodrums.mp3`));
  const report = [];
  let into = null, open = 0;
  for (const file of files) {
    const chart = JSON.parse(fs.readFileSync(file, 'utf8')), beat = 60 / chart.tempo[0].bpm;
    if (!into) {
      into = followBeat(hits, beat);
      open = barOpens(backing, beat, into);
    }
    for (const cue of chart.curinga || []) {
      let bar = Math.floor(cue.b / 4) * 4 + open - 4;
      while (bar + into(bar) < cue.b) bar += 4;
      cue.bar = +(bar + into(bar)).toFixed(3);
      report.push(cue.bar);
    }
    fs.writeFileSync(file, `${JSON.stringify(chart)}\n`);
  }
  return report;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const asked = process.argv.slice(2), songs = JSON.parse(fs.readFileSync(path.join(PUBLIC, 'songs.json'), 'utf8'));
  for (const { id } of songs) if (!asked.length || asked.includes(id)) console.log(id.padEnd(34), [...new Set(markBars(id))].join('  '));
}