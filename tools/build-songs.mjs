#!/usr/bin/env node
/**
 * ============================================================================
 *  BUILD SONGS — master recording in, playable song out
 * ============================================================================
 *
 *  Usage
 *  -----
 *    node tools/build-songs.mjs                 # every song in the manifest
 *    node tools/build-songs.mjs --only <id>     # just one
 *    node tools/build-songs.mjs --force-stems   # re-separate even if cached
 *
 *  The manifest is songs/songs.json and it is the only file anyone edits by
 *  hand. Everything else in the chain is derived, so adding a song is: drop the
 *  master under songs/<boi>/, add four lines to the manifest, run this.
 *
 *  Chain, per song
 *  ---------------
 *    1  demucs     master            -> songs/<boi>/<id>-splits/{drums,nodrums}
 *    2  transcribe stems             -> generated_midi/<boi>/<id>.mid
 *    3  chart      midi              -> public/charts/<id>.json + <id>-hard.json
 *    4  encode     stems             -> public/audio/<id>-{drums,nodrums}.mp3
 *    5  index      all of the above  -> public/songs.json
 *
 *  Step 1 is cached: separation is the slow part and its input never changes,
 *  so it is skipped when the stems are newer than the master.
 *
 *  Step 4 is not the same file as step 1's output. Separation runs at 256k to
 *  give the transcriber clean transients to measure; what ships is 128k, which
 *  halves the download for something that plays under a bateria.
 *
 *  Tempo is the one thing worth watching. A 16th-note grid scores a half or
 *  two-thirds reading of the tempo almost as well as the true one, so the
 *  transcriber prints its runners-up and this script echoes them. If a song
 *  comes out at an odd BPM, put "bpm" in its manifest entry and re-run.
 */

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import { markBars } from './bar-lines.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname), '..');
const MANIFEST = path.join(ROOT, 'songs/songs.json');
const DEMUCS = path.join(ROOT, '.venv-demucs/bin/demucs');

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith('--')) { args[a.slice(2)] = next; i++; } else args[a.slice(2)] = true;
}

const run = (cmd, argv, quiet = false) => {
  const out = execFileSync(cmd, argv, { cwd: ROOT, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  if (!quiet) process.stdout.write(out);
  return out;
};

const newerThan = (a, b) => fs.existsSync(a) && fs.existsSync(b)
  && fs.statSync(a).mtimeMs >= fs.statSync(b).mtimeMs;

const songs = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));
const wanted = args.only ? songs.filter((s) => s.id === args.only) : songs;
if (!wanted.length) {
  console.error(args.only ? `no song with id "${args.only}"` : 'manifest is empty');
  process.exit(1);
}

for (const s of wanted) {
  const src = path.join(ROOT, s.source);
  if (!fs.existsSync(src)) {
    console.error(`\n!! ${s.id}: master not found at ${s.source} — skipping`);
    continue;
  }
  console.log(`\n${'='.repeat(72)}\n${s.id}  ${s.title}\n${'='.repeat(72)}`);

  /* ---- 1. stems ---- */
  // Kept beside the master and named after it, not after the song id: these are
  // an artefact of that exact file, and if the master is ever swapped the stale
  // stems should be obviously stale.
  const stemBase = path.basename(src, path.extname(src)).replace(/-source$/, '');
  const splits = path.join(path.dirname(src), `${stemBase}-splits`);
  const drums = path.join(splits, 'drums.mp3');
  const nodrums = path.join(splits, 'nodrums.mp3');
  if (!args['force-stems'] && newerThan(drums, src) && newerThan(nodrums, src)) {
    console.log('stems: cached');
  } else {
    console.log('stems: separating (demucs)…');
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bm-stems-'));
    run(DEMUCS, ['-d', 'mps', '--two-stems=drums', '--mp3', '--mp3-bitrate', '256',
      '-o', tmp, src], true);
    const base = path.basename(src, path.extname(src));
    const outDir = path.join(tmp, 'htdemucs', base);
    fs.mkdirSync(splits, { recursive: true });
    fs.copyFileSync(path.join(outDir, 'drums.mp3'), drums);
    fs.copyFileSync(path.join(outDir, 'no_drums.mp3'), nodrums);
    fs.rmSync(tmp, { recursive: true, force: true });
    console.log('stems: done');
  }

  /* ---- 2. transcribe ---- */
  const mid = path.join(ROOT, 'generated_midi', s.side, `${s.id}.mid`);
  if (!args['force-midi'] && newerThan(mid, drums) && newerThan(mid, nodrums)) {
    console.log('midi: cached');
  } else {
    const midiArgs = ['tools/midi-from-audio.mjs',
      '--source', s.source,
      '--drums', path.relative(ROOT, drums),
      '--harmony', path.relative(ROOT, nodrums),
      // Separator output is sample-aligned with its master by construction, and
      // measuring the offset anyway locks onto the wrong bar on a drum stem.
      '--aligned',
      '--name', s.title,
      '--out', path.relative(ROOT, mid)];
    if (s.bpm) midiArgs.push('--bpm', String(s.bpm));
    if (s.bpmMin) midiArgs.push('--bpmMin', String(s.bpmMin));
    if (s.bpmMax) midiArgs.push('--bpmMax', String(s.bpmMax));
    const midiLog = run('node', midiArgs, true);
    for (const line of midiLog.split('\n')) {
      if (/tempo:|runners-up|\*\*|bateria:|percussion strokes/.test(line)) console.log(`  ${line.trim()}`);
    }
  }

  /* ---- 3. charts, one per difficulty ---- */
  // Both variants come out of the SAME transcription, so they are built here
  // together rather than by a second run of the pipeline: if hard were built
  // separately it could end up describing a different cut of the master, and
  // the two would disagree about where the song is.
  const chartPath = path.join(ROOT, 'public/charts', `${s.id}.json`);
  const hardPath = path.join(ROOT, 'public/charts', `${s.id}-hard.json`);
  const lyricPath = s.lyrics ? path.resolve(ROOT, s.lyrics) : null;
  const lyrics = lyricPath
    ? JSON.parse(fs.readFileSync(lyricPath, 'utf8'))
    : null;
  if (lyrics && !Array.isArray(lyrics)) {
    throw new Error(`lyrics must be an array: ${path.relative(ROOT, lyricPath)}`);
  }
  fs.mkdirSync(path.dirname(chartPath), { recursive: true });
  for (const [out, diff] of [[chartPath, 'normal'], [hardPath, 'hard']]) {
    // The chart tool preserves the metadata it finds in its own output file, so
    // seed it from the manifest rather than hand-editing the generated chart.
    // The hard file gets the same seed as the normal one — same song, same
    // credits, same scroll speed; only the notes differ.
    const prev = fs.existsSync(out) ? JSON.parse(fs.readFileSync(out, 'utf8')) : {};
    // The vocal line is written by hand and belongs to the SONG, not to a
    // difficulty. Normal is rebuilt first in this loop, so it is the copy to
    // take it from — otherwise a newly added hard chart ships with no lyrics.
    if (!prev.melody && diff !== 'normal' && fs.existsSync(chartPath)) {
      const src = JSON.parse(fs.readFileSync(chartPath, 'utf8'));
      if (src.melody) prev.melody = src.melody;
    }
    fs.writeFileSync(out, JSON.stringify({
      ...prev,
      ...(lyrics ? { lyrics } : {}),
      id: s.id,
      title: s.title,
      subtitle: s.subtitle || '',
      vocals: s.vocals || '',
      credits: s.credits || '',
      side: s.side,
      scrollBase: s.scrollBase || 0.92,
    }));
    const chartLog = run('node', ['tools/chart-from-midi.mjs',
      '--midi', path.relative(ROOT, mid),
      '--out', path.relative(ROOT, out),
      '--diff', diff], true);
    for (const line of chartLog.split('\n')) {
      if (/diff:|play:|voices:|sections/.test(line)) console.log(`  ${line.trim()}`);
    }
  }

  /* ---- 4. shipped audio ---- */
  const audioDir = path.join(ROOT, 'public/audio');
  fs.mkdirSync(audioDir, { recursive: true });
  for (const [from, name] of [[drums, 'drums'], [nodrums, 'nodrums']]) {
    run('ffmpeg', ['-v', 'error', '-y', '-i', from,
      '-c:a', 'libmp3lame', '-b:a', '128k', '-ar', '44100',
      path.join(audioDir, `${s.id}-${name}.mp3`)], true);
  }
  const kb = (p) => (fs.statSync(p).size / 1024 / 1024).toFixed(1);
  console.log(`  audio: ${kb(path.join(audioDir, `${s.id}-drums.mp3`))}MB drums`
    + ` + ${kb(path.join(audioDir, `${s.id}-nodrums.mp3`))}MB backing`);

  /* Stamp the chart with a hash of the audio it was built against.

     The stems keep the same filename when a master is re-cut, and the service
     worker's audio cache is never invalidated — it exists for files assumed
     immutable. Without a stamp a returning player keeps the OLD stems and
     silently pairs them with the NEW chart, which is a song that plays out of
     sync with its own notes. A content hash changes only when the audio does,
     so nothing is re-downloaded for a rebuild that produced identical bytes. */
  const stamp = crypto.createHash('sha1')
    .update(fs.readFileSync(path.join(audioDir, `${s.id}-drums.mp3`)))
    .update(fs.readFileSync(path.join(audioDir, `${s.id}-nodrums.mp3`)))
    .digest('hex').slice(0, 8);
  // Every difficulty of a song plays the same two stems, so they all carry the
  // same stamp. Stamping only the normal chart would leave a player who picked
  // hard pinned to whatever audio the cache happened to be holding.
  for (const out of [chartPath, hardPath]) {
    if (!fs.existsSync(out)) continue;
    const chartJson = JSON.parse(fs.readFileSync(out, 'utf8'));
    if (chartJson.audioV !== stamp) {
      chartJson.audioV = stamp;
      fs.writeFileSync(out, `${JSON.stringify(chartJson)}\n`);
    }
  }
  console.log(`  stamp: ${stamp}`);
  console.log(`  bars: ${[...new Set(markBars(s.id))].join(' ')}`);
}

/* ---- 5. index every song that actually built ---- */
/* Shape of an entry, which the menu and the loader are both written against:

     notes / chart   the NORMAL chart, unchanged from before difficulties
                     existed. Anything that has not learned about hard yet
                     keeps working by reading only these two.
     charts          every difficulty that exists, keyed by name.
     notesByDiff     the count for each, so the song list can show what it is
                     asking for without fetching a 30 kB chart per row.

   A difficulty whose file is missing is simply absent from both maps rather
   than present-and-null: a song that failed to build hard should read as a song
   with no hard chart, not as one with a broken one. */
const DIFFS = ['normal', 'hard'];
const chartFile = (id, diff) => (diff === 'normal' ? `charts/${id}.json` : `charts/${id}-${diff}.json`);

const index = [];
for (const s of songs) {
  const chartPath = path.join(ROOT, 'public/charts', `${s.id}.json`);
  const drum = path.join(ROOT, 'public/audio', `${s.id}-drums.mp3`);
  const back = path.join(ROOT, 'public/audio', `${s.id}-nodrums.mp3`);
  if (!fs.existsSync(chartPath) || !fs.existsSync(drum) || !fs.existsSync(back)) {
    console.log(`\n(index) skipping ${s.id} — not built yet`);
    continue;
  }
  const c = JSON.parse(fs.readFileSync(chartPath, 'utf8'));
  const charts = {};
  const notesByDiff = {};
  for (const diff of DIFFS) {
    const rel = chartFile(s.id, diff);
    const abs = path.join(ROOT, 'public', rel);
    if (!fs.existsSync(abs)) continue;
    charts[diff] = rel;
    notesByDiff[diff] = JSON.parse(fs.readFileSync(abs, 'utf8')).notes.length;
  }
  index.push({
    id: s.id,
    side: s.side,
    title: c.title,
    subtitle: c.subtitle,
    vocals: c.vocals,
    credits: c.credits,
    bpm: +c.tempo[0].bpm.toFixed(1),
    duration: c.duration,
    notes: c.notes.length,
    chart: `charts/${s.id}.json`,
    charts,
    notesByDiff,
    audio: {
      drums: `audio/${s.id}-drums.mp3?v=${c.audioV || ''}`,
      backing: `audio/${s.id}-nodrums.mp3?v=${c.audioV || ''}`,
    },
  });
}
fs.writeFileSync(path.join(ROOT, 'public/songs.json'), `${JSON.stringify(index, null, 2)}\n`);
console.log(`\nwrote public/songs.json — ${index.length} songs`);
for (const s of index) {
  console.log(`  ${s.side.padEnd(11)} ${s.title.padEnd(22)} ${String(s.bpm).padStart(6)} bpm`
    + ` · ${String(Math.round(s.duration)).padStart(4)}s`
    + ` · ${DIFFS.filter((d) => s.notesByDiff[d] != null)
      .map((d) => `${d} ${String(s.notesByDiff[d]).padStart(4)}`).join(' / ')}`);
}
