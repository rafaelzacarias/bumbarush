/**
 * ============================================================================
 *  MELODY / LYRIC AUTHORING TOOL
 * ============================================================================
 *
 *  Turns a compact, lead-sheet-shaped text file into the `melody` array a
 *  chart expects. Typing raw JSON for a few hundred sung syllables is
 *  miserable; this is meant to be typed straight off a cifra while listening.
 *
 *  ---- FORMAT ---------------------------------------------------------------
 *
 *    # anything after a hash is a comment
 *    @88                      start a new lyric LINE at beat 88
 *    D4/8:Cou  E4/8:ro~       note / duration : syllable  ( ~ = trailing space )
 *    F4/4:de~  r/8            r = rest (advances the beat, sings nothing)
 *    A4/4:_                   _ = melisma (holds the previous syllable)
 *    G4/4.:o                  trailing dot = dotted (×1.5)
 *
 *  Syllables butt together so they form words: `Cou` `ro~` `de~` renders as
 *  "Couro de ". Use ~ only where a real space belongs.
 *
 *  NOTE   letter + optional # or b + octave, middle C = C4
 *  DUR    1=whole 2=half 4=quarter 8=eighth 16=sixteenth, optionally dotted
 *  The beat auto-advances by each duration, so you only ever type @ at the
 *  start of a line of lyrics.
 *
 *  ---- USAGE ----------------------------------------------------------------
 *
 *    node tools/melody.mjs songs/caprichoso/vocal.txt
 *        → prints the JSON melody array to stdout
 *
 *    node tools/melody.mjs songs/caprichoso/vocal.txt --into \
 *         public/charts/caprichoso-malududu.json
 *        → writes it straight into that chart's "melody" field
 *
 *  Durations are in BEATS of the chart's own grid (quarter notes), so a song
 *  notated in 2/4 still uses /4 for a quarter — the chart's tempo map does the
 *  rest.
 */

import { readFileSync, writeFileSync } from 'node:fs';

const PITCH = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };

function parseNote(tok) {
  if (/^r$/i.test(tok)) return null;                       // rest
  const m = /^([a-gA-G])([#b]?)(-?\d)$/.exec(tok);
  if (!m) throw new Error(`bad note "${tok}" (expected e.g. D4, F#4, Bb3)`);
  let semi = PITCH[m[1].toLowerCase()];
  if (m[2] === '#') semi += 1;
  if (m[2] === 'b') semi -= 1;
  // MIDI: C4 = 60 (middle C)
  return semi + (parseInt(m[3], 10) + 1) * 12;
}

function parseDur(tok) {
  const m = /^(\d+)(\.?)$/.exec(tok);
  if (!m) throw new Error(`bad duration "${tok}" (expected 1,2,4,8,16 with optional .)`);
  const base = 4 / parseInt(m[1], 10);          // in quarter-note beats
  return m[2] ? base * 1.5 : base;
}

export function compile(src) {
  const out = [];
  let beat = 0;
  let pendingNewLine = false;
  let lineNo = 0;

  for (const rawLine of src.split('\n')) {
    lineNo++;
    // A '#' only starts a comment at the beginning of a token — otherwise it
    // would swallow the sharp in note names like C#5.
    const line = rawLine.replace(/(^|\s)#.*$/, '$1').trim();
    if (!line) continue;

    for (const tok of line.split(/\s+/)) {
      if (!tok) continue;

      if (tok.startsWith('@')) {
        const b = parseFloat(tok.slice(1));
        if (!isFinite(b)) throw new Error(`line ${lineNo}: bad beat "${tok}"`);
        beat = b;
        pendingNewLine = true;
        continue;
      }

      const [head, ...rest] = tok.split(':');
      // '~' is the explicit space marker: whitespace cannot survive the token
      // split, but syllables need to be able to end a word.
      const syllable = rest.join(':').replace(/~/g, ' ');
      const [noteTok, durTok = '4'] = head.split('/');

      let midi, dur;
      try {
        midi = parseNote(noteTok);
        dur = parseDur(durTok);
      } catch (e) {
        throw new Error(`line ${lineNo}: ${e.message}`);
      }

      if (midi === null) { beat += dur; continue; }        // rest

      const entry = { b: +beat.toFixed(4), m: midi, d: +dur.toFixed(4) };
      if (syllable && syllable.trim() !== '_') entry.s = syllable;
      if (pendingNewLine && entry.s) { entry.nl = true; pendingNewLine = false; }
      out.push(entry);
      beat += dur;
    }
  }
  return out;
}

/* -------------------------------------------------------------------------- */

const [, , input, ...flags] = process.argv;
if (!input) {
  console.error('usage: node tools/melody.mjs <vocal.txt> [--into <chart.json>]');
  process.exit(1);
}

let melody;
try {
  melody = compile(readFileSync(input, 'utf8'));
} catch (e) {
  console.error(`✗ ${e.message}`);
  process.exit(1);
}

const intoIdx = flags.indexOf('--into');
if (intoIdx >= 0) {
  const target = flags[intoIdx + 1];
  if (!target) { console.error('✗ --into needs a chart path'); process.exit(1); }
  const chart = JSON.parse(readFileSync(target, 'utf8'));
  chart.melody = melody;
  writeFileSync(target, `${JSON.stringify(chart, null, 2)}\n`);
  const lines = melody.filter((n) => n.nl).length;
  const sung = melody.filter((n) => n.s).length;
  console.log(`✓ ${melody.length} notes · ${sung} syllables · ${lines} lyric lines → ${target}`);
} else {
  console.log(JSON.stringify(melody, null, 2));
}
