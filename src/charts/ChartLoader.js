/**
 * ============================================================================
 *  CHART LOADER — JSON → fully resolved, second-accurate note timeline
 * ============================================================================
 *
 *  Supported chart features
 *  ------------------------
 *   • piecewise tempo map (BPM changes mid-song, beat-anchored)
 *   • reusable patterns + a timeline that stamps them with repeats/offsets
 *   • explicit one-off notes
 *   • note types:  tap  |  hold (sustained surdo)  |  swipe (caixa roll, L/R/U)
 *   • `big` accent flag → heavier judge FX, deeper haptic, bigger shake
 *   • curinga cue events with their own hit window
 *   • sections carrying energy + chords, consumed by the music director
 *
 *  Everything is resolved to absolute seconds ONCE, at load. The runtime never
 *  does beat math — it walks a sorted Float array.
 */

const DEFAULT_BPM = 120;

/* ------------------------------------------------------------------------- */
/* tempo map                                                                  */
/* ------------------------------------------------------------------------- */

export class TempoMap {
  /** @param {{beat:number,bpm:number}[]} points */
  constructor(points) {
    const src = (points && points.length ? points.slice() : [{ beat: 0, bpm: DEFAULT_BPM }])
      .map((p) => ({ beat: +p.beat || 0, bpm: +p.bpm || DEFAULT_BPM }))
      .sort((a, b) => a.beat - b.beat);
    if (src[0].beat > 0) src.unshift({ beat: 0, bpm: src[0].bpm });

    this.points = [];
    let time = 0;
    for (let i = 0; i < src.length; i++) {
      const p = src[i];
      if (i > 0) {
        const prev = src[i - 1];
        time += ((p.beat - prev.beat) * 60) / prev.bpm;
      }
      this.points.push({ beat: p.beat, bpm: p.bpm, time });
    }
  }

  timeAtBeat(beat) {
    const pts = this.points;
    let i = pts.length - 1;
    while (i > 0 && pts[i].beat > beat) i--;
    const p = pts[i];
    return p.time + ((beat - p.beat) * 60) / p.bpm;
  }

  beatAtTime(time) {
    const pts = this.points;
    let i = pts.length - 1;
    while (i > 0 && pts[i].time > time) i--;
    const p = pts[i];
    return p.beat + ((time - p.time) * p.bpm) / 60;
  }

  bpmAtBeat(beat) {
    const pts = this.points;
    let i = pts.length - 1;
    while (i > 0 && pts[i].beat > beat) i--;
    return pts[i].bpm;
  }

  secPerBeat(beat) { return 60 / this.bpmAtBeat(beat); }
}

/* ------------------------------------------------------------------------- */
/* loader                                                                     */
/* ------------------------------------------------------------------------- */

const VALID_TYPES = new Set(['tap', 'hold', 'swipe']);
const VALID_DIRS = new Set(['L', 'R', 'U']);
const LOW_SAMPLES = /^surdo/;

function zoneOf(sample, lane, lanes) {
  if (sample) return LOW_SAMPLES.test(sample) ? 0 : 1;
  return lane < lanes / 2 ? 0 : 1;
}

function fail(msg) { throw new Error(`[chart] ${msg}`); }

export async function loadChart(url) {
  const res = await fetch(url, { cache: 'no-cache' });
  if (!res.ok) fail(`could not fetch ${url} (${res.status})`);
  const json = await res.json();
  return parseChart(json, url);
}

/**
 * From a beat of the chart to the beat people dance to, counted from the start of a bar. The two
 * run at the same tempo but not together (see tools/bar-lines.mjs). Between two cues, whose bars
 * are known, the difference slides from one to the other.
 */
function feltBeat(cues) {
  const known = [];
  for (const { b, bar } of [...cues].sort((x, y) => x.b - y.b)) {
    const late = bar % 4, before = known.at(-1)?.late ?? late;
    known.push({ b, late: late + Math.round((before - late) / 4) * 4 });
  }
  return (beat) => {
    if (!known.length) return beat;
    const next = known.findIndex(({ b }) => b > beat);
    if (next <= 0) return beat + 4 - known.at(next).late;       // before the first or, at -1, after the last
    const from = known[next - 1], to = known[next];
    return beat + 4 - from.late - (to.late - from.late) * (beat - from.b) / (to.b - from.b);
  };
}

export function parseChart(json, src = 'inline') {
  if (!json || typeof json !== 'object') fail(`${src}: not an object`);
  const lanes = Math.max(2, Math.min(6, json.lanes | 0 || 4));
  const tempo = new TempoMap(json.tempo);
  // Read early: the playable notes name their drum out of the same bank the
  // backing bateria does, because they came out of the same recording.
  const percKit = Array.isArray(json.percKit) ? json.percKit : [];

  /* ---- expand patterns through the timeline ---- */
  const raw = [];
  const patterns = json.patterns || {};

  const pushNote = (n, beatBase = 0) => {
    const beat = beatBase + (+n.b || 0);
    let type = n.type || 'tap';
    if (!VALID_TYPES.has(type)) type = 'tap';
    let lane = n.lane | 0;
    if (lane < 0 || lane >= lanes) lane = ((lane % lanes) + lanes) % lanes;
    let dir = n.dir;
    if (type === 'swipe' && !VALID_DIRS.has(dir)) dir = lane < lanes / 2 ? 'L' : 'R';
    const durBeats = type === 'hold' ? Math.max(0.25, +n.dur || 1) : 0;
    raw.push({
      beat, lane, type, dir, durBeats, big: !!n.big, seed: raw.length,
      sample: percKit[n.s | 0] || '',
      vel: n.v == null ? 0.85 : Math.max(0, Math.min(1, +n.v || 0)),
    });
  };

  for (const entry of json.timeline || []) {
    const pat = patterns[entry.pattern];
    if (!pat) fail(`${src}: timeline references unknown pattern "${entry.pattern}"`);
    const len = +pat.length || 4;
    const repeat = Math.max(1, entry.repeat | 0 || 1);
    const base = +entry.beat || 0;
    const laneShift = entry.laneShift | 0;
    const mirror = !!entry.mirror;
    for (let r = 0; r < repeat; r++) {
      for (const n of pat.notes || []) {
        const copy = { ...n };
        if (mirror) copy.lane = lanes - 1 - (n.lane | 0);
        if (laneShift) copy.lane = (((copy.lane | 0) + laneShift * r) % lanes + lanes) % lanes;
        if (mirror && copy.dir) copy.dir = copy.dir === 'L' ? 'R' : copy.dir === 'R' ? 'L' : copy.dir;
        pushNote(copy, base + r * len);
      }
    }
  }
  for (const n of json.notes || []) pushNote(n, 0);

  raw.sort((a, b) => a.beat - b.beat || a.lane - b.lane);

  /* ---- resolve to seconds, drop exact duplicates ---- */
  const notes = [];
  let lastKey = '';
  for (let i = 0; i < raw.length; i++) {
    const n = raw[i];
    const key = `${n.beat.toFixed(4)}:${n.lane}`;
    if (key === lastKey) continue; // two notes on the same lane+beat is a charting bug
    lastKey = key;
    const time = tempo.timeAtBeat(n.beat);
    const endBeat = n.beat + n.durBeats;
    notes.push({
      id: notes.length,
      beat: n.beat,
      time,
      lane: n.lane,
      // A swipe is the aro gesture in BATERIA regardless of which sample the
      // source chart used for its Classic lane flourish.
      zone: n.type === 'swipe' ? 1 : zoneOf(n.sample, n.lane, lanes),
      type: n.type,
      dir: n.dir || null,
      big: n.big,
      durBeats: n.durBeats,
      dur: n.durBeats ? tempo.timeAtBeat(endBeat) - time : 0,
      endTime: n.durBeats ? tempo.timeAtBeat(endBeat) : time,
      // The drum the recording actually struck here, and how hard. Empty when
      // the chart predates the transcription, in which case the gameplay layer
      // falls back to the side's kit.
      sample: n.sample,
      vel: n.vel,
      rollDur: 0,
      // runtime state (mutated during play, reset on retry)
      state: 0,          // 0 pending · 1 judged · 2 holding · 3 dropped
      judgedAt: 0,
      grade: -1,
    });
  }

  // BATERIA renders authored sustains as drumrolls and accepts bonus re-strikes,
  // but the originating press must remain held until the tail ends. Swipes
  // remain aro gestures and therefore never own a tail.
  for (const note of notes) if (note.type === 'hold') note.rollDur = note.dur;

  /* ---- vocal line -------------------------------------------------------
     A flat list of pitched syllables, exactly how a lead sheet reads: one
     entry per sung note. `nl` starts a new lyric line; a note with no syllable
     is a melisma and extends the previous one rather than adding a word. */
  const melody = (json.melody || []).map((n, i) => {
    const beat = +n.b || 0;
    const durBeats = Math.max(0.0625, +n.d || 0.5);
    return {
      id: i,
      beat,
      time: tempo.timeAtBeat(beat),
      endTime: tempo.timeAtBeat(beat + durBeats),
      midi: n.m != null ? +n.m : 0,
      durBeats,
      dur: tempo.timeAtBeat(beat + durBeats) - tempo.timeAtBeat(beat),
      syllable: typeof n.s === 'string' ? n.s : '',
      newLine: !!n.nl,
      rest: n.m == null,
    };
  }).sort((a, b) => a.beat - b.beat);

  /* ---- group into displayable lines ---- */
  const lyricLines = [];
  let line = null;
  for (const n of melody) {
    if (!n.syllable) continue;                 // melisma / instrumental
    if (!line || n.newLine) {
      line = { startTime: n.time, endTime: n.endTime, syllables: [] };
      lyricLines.push(line);
    }
    line.syllables.push({ time: n.time, endTime: n.endTime, text: n.syllable });
    line.endTime = Math.max(line.endTime, n.endTime);
  }
  // Hold each line on screen until the next one starts (or a beat past its end)
  // so the singer's last syllable does not vanish the instant it ends.
  for (let i = 0; i < lyricLines.length; i++) {
    const next = lyricLines[i + 1];
    lyricLines[i].holdUntil = next
      ? Math.min(next.startTime, lyricLines[i].endTime + 2.2)
      : lyricLines[i].endTime + 2.2;
  }

  /* Timed lyric files use seconds from the shipped master, not chart beats.
     LRC catalogues usually timestamp lines rather than individual words, so
     divide each line's sounding window across its words. A hand-authored file
     can override that estimate with an explicit `words` array. */
  const timedLyrics = (json.lyrics || []).map((entry) => ({
    time: Math.max(0, +entry.time || 0),
    text: typeof entry.text === 'string' ? entry.text.trim() : '',
    words: Array.isArray(entry.words) ? entry.words : null,
  })).filter((entry) => entry.text).sort((a, b) => a.time - b.time);

  if (timedLyrics.length) {
    lyricLines.length = 0;
    for (let i = 0; i < timedLyrics.length; i++) {
      const entry = timedLyrics[i];
      const nextTime = timedLyrics[i + 1]?.time ?? entry.time + 3.2;
      const tokens = entry.text.match(/\S+\s*/gu) || [];
      const span = Math.min(Math.max(0.7, tokens.length * 0.38), Math.max(0.2, nextTime - entry.time - 0.08));
      const syllables = entry.words?.length
        ? entry.words.map((word, wordIdx) => ({
            time: Math.max(entry.time, +word.time || entry.time),
            endTime: Math.max(entry.time, +(entry.words[wordIdx + 1]?.time ?? nextTime)),
            text: String(word.text || ''),
          })).filter((word) => word.text)
        : tokens.map((text, wordIdx) => ({
            time: entry.time + span * wordIdx / tokens.length,
            endTime: entry.time + span * (wordIdx + 1) / tokens.length,
            text,
          }));
      if (!syllables.length) continue;
      lyricLines.push({
        startTime: entry.time,
        endTime: syllables[syllables.length - 1].endTime,
        holdUntil: Math.min(nextTime, syllables[syllables.length - 1].endTime + 2.2),
        syllables,
      });
    }
  }

  /* ---- curinga cues ---- */
  const curinga = (json.curinga || []).map((c, i) => {
    const beat = +c.b || 0;
    return {
      id: i,
      beat,
      time: tempo.timeAtBeat(beat),
      // where the recording's own bar begins after it (tools/bar-lines.mjs)
      bar: Number.isFinite(c.bar) ? c.bar : Math.ceil(beat),
      // RIFF was removed from the two-pad rail. Old offline charts can still
      // carry it, so degrade that cue to the available APITO instead of
      // rendering a gate the player has no button to consume.
      fx: c.fx === 'galera' ? 'galera' : 'apito',
      mult: c.mult || 2,
      window: c.window != null ? +c.window : 0.20,
      used: false,
    };
  }).sort((a, b) => a.time - b.time);

  /* ---- sections ---- */
  const sections = (json.sections || []).map((s, i) => ({
    index: i,
    beat: +s.beat || 0,
    length: +s.length || 16,
    time: tempo.timeAtBeat(+s.beat || 0),
    endTime: tempo.timeAtBeat((+s.beat || 0) + (+s.length || 16)),
    name: s.name || `sec${i}`,
    energy: s.energy != null ? +s.energy : 1,
    groove: s.groove || 'main',
    chords: s.chords || ['i'],
    // How many beats each entry in `chords` lasts. Transcriptions in 2/4 change
    // chord every 2 quarter notes, not every 4, and forcing them onto a 4-beat
    // grid throws the harmony out of phase with the melody within one bar.
    chordBeats: Math.max(1, +s.chordBeats || 4),
    vocal: s.vocal !== false,
  })).sort((a, b) => a.time - b.time);

  const lastNote = notes.length ? notes[notes.length - 1] : null;
  const lastSection = sections.length ? sections[sections.length - 1] : null;
  const lastVocal = melody.length ? melody[melody.length - 1] : null;
  const duration = Math.max(
    lastNote ? lastNote.endTime : 0,
    lastSection ? lastSection.endTime : 0,
    lastVocal ? lastVocal.endTime : 0,
    json.duration || 0,
  ) + 2.6;

  /* The arrangement and the backing bateria used to be parsed here and played
     by a synth. Both are now the master recording, streamed as two stems, so
     the chart carries neither. percKit survives because a landed note names
     the drum it was struck on. */

  const chart = {
    id: json.id || 'chart',
    // hash of the stems this chart was built against — see Game.play()
    audioV: json.audioV || '',
    title: json.title || 'SEM TÍTULO',
    subtitle: json.subtitle || '',
    vocals: json.vocals || '',
    credits: json.credits || '',
    side: json.side === 'caprichoso' ? 'caprichoso' : 'garantido',
    // Which variant of this toada this file is. Charts written before the hard
    // variants existed carry no field at all, so anything unrecognised is the
    // normal chart — the UI reports this back to the player on the results
    // screen, and a wrong label there devalues the score it sits next to.
    difficulty: json.difficulty === 'hard' ? 'hard' : 'normal',
    lanes,
    leadIn: json.leadIn != null ? +json.leadIn : 2.8,
    offset: (+json.offset || 0) / 1000,
    scrollBase: +json.scrollBase || 1,
    tempo,
    notes,
    melody,
    lyricLines,
    percKit,
    curinga,
    feltBeat: feltBeat((json.curinga || []).filter((c) => Number.isFinite(c.bar))),
    sections,
    duration,
    stats: countStats(notes),
  };

  validate(chart);
  return chart;
}

function countStats(notes) {
  let tap = 0, hold = 0, swipe = 0, big = 0;
  for (const n of notes) {
    if (n.type === 'tap') tap++;
    else if (n.type === 'hold') hold++;
    else if (n.type === 'swipe') swipe++;
    if (n.big) big++;
  }
  return { total: notes.length, tap, hold, swipe, big };
}

/**
 * Charting sanity pass. A physically impossible chart is worse than a boring
 * one — this catches overlapping holds and sub-40 ms same-lane stacks that no
 * thumb on earth can hit, before a player ever sees them.
 */
function validate(chart) {
  const warnings = [];
  const lastPerLane = new Array(chart.lanes).fill(-Infinity);
  const holdEndPerLane = new Array(chart.lanes).fill(-Infinity);

  for (const n of chart.notes) {
    if (n.time - lastPerLane[n.lane] < 0.055) {
      warnings.push(`lane ${n.lane} @ beat ${n.beat.toFixed(2)}: notes ${((n.time - lastPerLane[n.lane]) * 1000) | 0}ms apart`);
    }
    if (n.time < holdEndPerLane[n.lane] - 0.02) {
      warnings.push(`lane ${n.lane} @ beat ${n.beat.toFixed(2)}: note lands inside an active hold`);
    }
    lastPerLane[n.lane] = n.time;
    if (n.type === 'hold') holdEndPerLane[n.lane] = n.endTime;
  }
  if (warnings.length && import.meta.env?.DEV) {
    console.warn(`[chart:${chart.id}] ${warnings.length} playability warnings`, warnings.slice(0, 8));
  }
  chart.warnings = warnings;
}
