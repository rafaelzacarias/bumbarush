/**
 * ============================================================================
 *  MUSIC DIRECTOR — dynamic stem arrangement, scheduled on the audio clock
 * ============================================================================
 *
 *  Two stems, mixed live:
 *
 *   ▸ MELODIC  — toada bass, pad, agogô bell figure and a formant "vocal" lead.
 *                Always audible. This is the song; it must never stop, because
 *                a rhythm game that goes silent when you fumble feels broken.
 *
 *   ▸ PERCUSSION — the bateria. Support layers (chocalho, tamborim, ghost
 *                surdo) are scheduled here; the LEAD drum line is *not*. That
 *                line is the player's job, played on their taps.
 *
 *  Why the lead line is player-driven: if the backing already played the surdo
 *  you are trying to hit, every hit would flam against it by one output-latency
 *  (20–50 ms) and the game would feel mushy. Taiko solved this decades ago —
 *  you ARE the drummer. Holes left by misses are filled by a quiet ghost layer
 *  only when the chart has nothing within ±70 ms, so the groove never dies but
 *  your mistakes are still audible.
 *
 *  Scheduling uses a lookahead window driven by a setTimeout chain (immune to
 *  rAF throttling) and places every event at an exact AudioContext timestamp.
 */

import { rng } from '../core/MathUtils.js';

/* --------------------------------------------------------------------------
 * Groove library — 16 steps per bar, values are velocities (0 = rest).
 * -------------------------------------------------------------------------- */
const G = {
  garantido: {
    chamada: {
      chocalho: [0.5, 0, 0.3, 0, 0.5, 0, 0.3, 0, 0.5, 0, 0.3, 0, 0.5, 0, 0.35, 0.2],
      tamborim: [0, 0, 0, 0, 0.6, 0, 0, 0, 0, 0, 0, 0, 0.55, 0, 0, 0],
      agogo:    [0.7, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0.55, 0, 0, 0, 0, 0],
      ghost:    ['surdo1', [0.9, 0, 0, 0, 0, 0, 0, 0, 0.75, 0, 0, 0, 0, 0, 0, 0]],
    },
    main: {
      chocalho: [0.6, 0.25, 0.4, 0.25, 0.6, 0.25, 0.4, 0.3, 0.6, 0.25, 0.4, 0.25, 0.6, 0.3, 0.45, 0.35],
      tamborim: [0, 0, 0.45, 0, 0.7, 0, 0, 0.4, 0, 0.5, 0, 0, 0.7, 0, 0.45, 0],
      agogo:    [0.65, 0, 0, 0.4, 0, 0, 0.55, 0, 0, 0.4, 0, 0, 0.6, 0, 0, 0.35],
      ghost:    ['surdo1', [1, 0, 0, 0, 0, 0, 0.55, 0, 0.9, 0, 0, 0, 0, 0, 0.5, 0]],
    },
    apoteose: {
      chocalho: [0.75, 0.4, 0.55, 0.4, 0.75, 0.4, 0.55, 0.45, 0.75, 0.4, 0.55, 0.4, 0.8, 0.45, 0.6, 0.5],
      tamborim: [0.5, 0, 0.55, 0.4, 0.8, 0, 0.5, 0.5, 0.5, 0.6, 0, 0.45, 0.85, 0, 0.55, 0.5],
      agogo:    [0.8, 0, 0.45, 0.5, 0, 0.4, 0.7, 0, 0.45, 0.5, 0, 0.4, 0.75, 0, 0.5, 0.45],
      ghost:    ['surdo1', [1, 0, 0, 0.4, 0, 0, 0.7, 0, 1, 0, 0, 0.4, 0, 0, 0.65, 0]],
    },
    quebra: {
      chocalho: [0.35, 0, 0, 0, 0.3, 0, 0, 0, 0.35, 0, 0, 0, 0.3, 0, 0.4, 0.5],
      tamborim: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.6, 0.6, 0.7, 0.8],
      agogo:    [0.5, 0, 0, 0, 0, 0, 0, 0, 0.45, 0, 0, 0, 0, 0, 0, 0],
      ghost:    ['surdo2', [0.6, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0]],
    },
  },
  caprichoso: {
    chamada: {
      chocalho: [0.45, 0.3, 0.45, 0.3, 0.45, 0.3, 0.45, 0.3, 0.45, 0.3, 0.45, 0.3, 0.45, 0.3, 0.5, 0.4],
      tamborim: [0.5, 0, 0.4, 0, 0, 0.5, 0, 0.4, 0.5, 0, 0.4, 0, 0, 0.5, 0, 0.45],
      agogo:    [0.6, 0, 0, 0, 0.45, 0, 0, 0, 0.6, 0, 0, 0, 0.45, 0, 0, 0.4],
      ghost:    ['caixaGho', [0.5, 0, 0.3, 0, 0.5, 0, 0.3, 0, 0.5, 0, 0.3, 0, 0.5, 0, 0.35, 0.35]],
    },
    main: {
      chocalho: [0.55, 0.4, 0.5, 0.4, 0.55, 0.4, 0.5, 0.45, 0.55, 0.4, 0.5, 0.4, 0.6, 0.45, 0.55, 0.5],
      tamborim: [0.6, 0.3, 0.5, 0.35, 0.4, 0.55, 0.3, 0.5, 0.6, 0.3, 0.5, 0.35, 0.45, 0.55, 0.35, 0.55],
      agogo:    [0.7, 0, 0.4, 0, 0.5, 0, 0.45, 0, 0.7, 0, 0.4, 0, 0.5, 0, 0.45, 0.4],
      ghost:    ['caixaGho', [0.55, 0.25, 0.35, 0.3, 0.55, 0.25, 0.35, 0.3, 0.55, 0.25, 0.35, 0.3, 0.55, 0.3, 0.4, 0.45]],
    },
    apoteose: {
      chocalho: [0.7, 0.5, 0.6, 0.5, 0.7, 0.5, 0.6, 0.55, 0.7, 0.5, 0.6, 0.5, 0.75, 0.55, 0.65, 0.6],
      tamborim: [0.75, 0.45, 0.6, 0.5, 0.55, 0.7, 0.45, 0.6, 0.75, 0.45, 0.6, 0.5, 0.6, 0.7, 0.5, 0.7],
      agogo:    [0.8, 0.4, 0.5, 0.45, 0.6, 0.4, 0.55, 0.45, 0.8, 0.4, 0.5, 0.45, 0.6, 0.4, 0.55, 0.5],
      ghost:    ['caixaGho', [0.6, 0.35, 0.45, 0.4, 0.6, 0.35, 0.45, 0.4, 0.6, 0.35, 0.45, 0.4, 0.6, 0.4, 0.5, 0.55]],
    },
    quebra: {
      chocalho: [0.3, 0, 0.25, 0, 0.3, 0, 0.25, 0, 0.3, 0, 0.25, 0, 0.35, 0.4, 0.5, 0.6],
      tamborim: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0.5, 0.55, 0.65, 0.8],
      agogo:    [0.55, 0, 0, 0, 0, 0, 0, 0, 0.5, 0, 0, 0, 0, 0, 0, 0],
      ghost:    ['caixaGho', [0.4, 0, 0, 0, 0.35, 0, 0, 0, 0.4, 0, 0, 0, 0, 0, 0, 0]],
    },

    /* ----------------------------------------------------------------
       The three grooves below are named directly on the Caprichoso lead
       sheet for "Málúù Dúdú". They are stylistic renderings, not
       transcriptions of a specific bateria arrangement.
       ---------------------------------------------------------------- */

    // AFOXÉ (ijexá) — the agogô rides the 3-3-2-3-3-2 bell that defines the
    // rhythm; everything else stays out of its way.
    afoxe: {
      chocalho: [0.5, 0.3, 0.35, 0.3, 0.5, 0.3, 0.35, 0.3, 0.5, 0.3, 0.35, 0.3, 0.5, 0.3, 0.4, 0.35],
      tamborim: [0, 0, 0, 0.3, 0, 0, 0.35, 0, 0, 0, 0, 0.3, 0, 0, 0.35, 0],
      agogo:    [0.95, 0, 0, 0.8, 0, 0, 0.85, 0, 0.9, 0, 0, 0.8, 0, 0, 0.8, 0],
      ghost:    ['caixaGho', [0.45, 0, 0, 0.3, 0, 0, 0.35, 0, 0.45, 0, 0, 0.3, 0, 0, 0.3, 0]],
    },

    // OLODUM (samba-reggae) — surdo answers on 2 and 4, caixa runs continuous
    // sixteenths, and the repique fills the syncopated pickup into the bar.
    olodum: {
      chocalho: [0.6, 0.45, 0.55, 0.45, 0.65, 0.45, 0.55, 0.5, 0.6, 0.45, 0.55, 0.45, 0.7, 0.5, 0.6, 0.55],
      tamborim: [0, 0.4, 0, 0.5, 0.7, 0, 0.4, 0.5, 0, 0.4, 0, 0.5, 0.75, 0, 0.5, 0.6],
      agogo:    [0.7, 0, 0, 0.45, 0, 0, 0.5, 0, 0.7, 0, 0, 0.45, 0, 0, 0.5, 0.4],
      ghost:    ['caixaGho', [0.5, 0.3, 0.4, 0.3, 0.6, 0.3, 0.4, 0.35, 0.5, 0.3, 0.4, 0.3, 0.6, 0.35, 0.45, 0.5]],
    },

    // TUTTI — the whole bateria hitting the same accents. Deliberately sparse
    // between the slams so the unisons land like a wall.
    tutti: {
      chocalho: [0.8, 0, 0, 0.5, 0, 0, 0.7, 0, 0.8, 0, 0, 0.5, 0, 0, 0.75, 0.6],
      tamborim: [0.85, 0, 0, 0.55, 0, 0, 0.75, 0, 0.85, 0, 0, 0.55, 0, 0, 0.8, 0.65],
      agogo:    [0.9, 0, 0, 0.5, 0, 0, 0.7, 0, 0.9, 0, 0, 0.5, 0, 0, 0.75, 0.6],
      ghost:    ['caixaAcc', [0.7, 0, 0, 0.4, 0, 0, 0.55, 0, 0.7, 0, 0, 0.4, 0, 0, 0.6, 0.5]],
    },
  },
};

/* --------------------------------------------------------------------------
 * Harmony
 * -------------------------------------------------------------------------- */
const ROOTS = { c: 0, d: 2, e: 4, f: 5, g: 7, a: 9, b: 11 };
const QUALITY = {
  '':    [0, 4, 7],
  'm':   [0, 3, 7],
  '7':   [0, 4, 7, 10],
  '9':   [0, 4, 7, 10, 14],
  'm7':  [0, 3, 7, 10],
  'm9':  [0, 3, 7, 10, 14],
  '6':   [0, 4, 7, 9],
  'maj7':[0, 4, 7, 11],
  'sus': [0, 5, 7],
  'dim': [0, 3, 6],
};

/** "Am7" → { root: 9, ivals: [0,3,7,10] } */
function parseChord(str) {
  const m = /^([a-gA-G])([#b]?)(.*)$/.exec(String(str).trim());
  if (!m) return { root: 9, ivals: QUALITY.m };
  let root = ROOTS[m[1].toLowerCase()];
  if (m[2] === '#') root += 1;
  if (m[2] === 'b') root -= 1;
  const q = QUALITY[m[3]] || QUALITY[m[3].toLowerCase()] || QUALITY[''];
  return { root: ((root % 12) + 12) % 12, ivals: q };
}

const mtof = (m) => 440 * Math.pow(2, (m - 69) / 12);

/* --------------------------------------------------------------------------
 * Director
 * -------------------------------------------------------------------------- */

const LOOKAHEAD = 0.32;   // seconds of audio scheduled ahead of the clock
const TICK_MS = 28;       // scheduler wake-up interval

export class MusicDirector {
  constructor(audio, conductor) {
    this.audio = audio;
    this.cond = conductor;
    this.chart = null;
    this.side = 'garantido';
    this.step = 0;          // absolute 16th index
    this._timer = 0;
    this.running = false;
    this.intensity = 1;     // 0..1, driven by the Galera meter
    this.scored = false;    // chart carries a written arrangement
    this.percScored = false; // ...and a transcribed bateria
    this._songCursor = 0;
    this._percCursor = 0;
    this._noteTimes = null;
    this._sectionIdx = 0;
    this._melodyCache = new Map();
    this._vocalByStep = new Map();
    this._sectionHasVocal = new Set();
  }

  load(chart) {
    this.chart = chart;
    this.side = chart.side;
    // A chart with a transcribed arrangement brings its own bass, comp and
    // melody. The generator below would be a second band playing the same song
    // from memory, in a slightly different key.
    this.scored = !!(chart.song && chart.song.length);
    // A transcribed bateria replaces the groove tables outright. Those tables
    // are a stylistic guess at what a marujada plays; this is what one played.
    this.percScored = !!(chart.perc && chart.perc.length);
    this._songCursor = 0;
    this._percCursor = 0;
    this._noteTimes = Float64Array.from(chart.notes.map((n) => n.time));
    this._melodyCache.clear();

    /* ---- index the written vocal line by 16th-note step ----
       A charted melody always wins over the procedural generator, but only in
       the sections that actually have one. That way a half-finished vocal
       transcription still sounds like a song: the written phrases sing, and the
       instrumental stretches keep the generated toada line underneath. */
    this._vocalByStep = new Map();
    this._sectionHasVocal = new Set();
    for (const v of chart.melody || []) {
      if (v.rest) continue;
      const step = Math.round(v.beat * 4);
      let list = this._vocalByStep.get(step);
      if (!list) this._vocalByStep.set(step, (list = []));
      list.push(v);
      const sec = this._sectionAtBeat(v.beat);
      if (sec) this._sectionHasVocal.add(sec.index);
    }
  }

  _sectionAtBeat(beat) {
    const secs = this.chart?.sections;
    if (!secs || !secs.length) return null;
    let i = 0;
    while (i < secs.length - 1 && secs[i + 1].beat <= beat) i++;
    return secs[i];
  }

  start() {
    if (!this.chart) return;
    // Derive the step from the tempo map, not from a fixed step length — with
    // BPM changes a naive division lands in the wrong bar after a seek.
    const beat = this.chart.tempo.beatAtTime(this.cond.rawTime);
    this.step = Math.max(-1, Math.floor(beat * 4) - 1);
    if (!isFinite(this.step)) this.step = -1;
    // Rewind the arrangement cursor to wherever the clock actually is, so a
    // retry or a seek does not silently skip the rest of the song.
    const now = this.cond.rawTime;
    const song = this.chart.song || [];
    let lo = 0, hi = song.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (song[m].time < now) lo = m + 1; else hi = m; }
    this._songCursor = lo;
    const perc = this.chart.perc || [];
    lo = 0; hi = perc.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (perc[m].time < now) lo = m + 1; else hi = m; }
    this._percCursor = lo;
    this.running = true;
    this._loop();
  }

  stop() {
    this.running = false;
    clearTimeout(this._timer);
  }

  _loop = () => {
    if (!this.running) return;
    const horizon = this.cond.rawTime + LOOKAHEAD;
    let guard = 0;
    while (guard++ < 64) {
      const next = this.step + 1;
      const t = this.chart.tempo.timeAtBeat(next / 4);
      if (t > horizon) break;
      this.step = next;
      if (t >= -0.05) this._scheduleStep(next, t);
    }
    if (this.scored) this._scheduleSong(horizon);
    if (this.percScored) this._schedulePerc(horizon);
    this._timer = setTimeout(this._loop, TICK_MS);
  };

  /**
   * The bateria the player is not being asked to play.
   *
   * Volume matters here more than anything: loud enough that the groove is
   * continuous, quiet enough that the strokes the chart DID give the player are
   * unmistakably the ones in front. The tool already halved the hand strokes it
   * thinned out; this is the rest of the gap.
   *
   * It also has to leave room. These strokes land on the same bus as the
   * player's, and measured together at 0.34 they reached 0.98 before the
   * arrangement was even added — the mix clipped on nothing you could point at.
   */
  _schedulePerc(horizon) {
    const perc = this.chart.perc;
    const intens = 0.6 + this.intensity * 0.4;
    while (this._percCursor < perc.length) {
      const n = perc[this._percCursor];
      if (n.time > horizon) break;
      this._percCursor++;
      if (n.time < -0.05) continue;
      const when = this.cond.ctxTimeOf(n.time);
      if (when < this.audio.now - 0.02) continue;
      this.audio.play(n.sample, {
        when,
        gain: n.vel * 0.2 * intens,
        pan: n.id % 4,
        rate: 0.98 + (n.id % 5) * 0.01,
      });
    }
  }

  /**
   * Hand the arrangement to the synth, one note at a time, on the audio clock.
   *
   * A plain forward cursor is enough because the list is sorted and the clock
   * only ever moves forward between resets — `start()` re-seeks it. Scheduling
   * against exact context timestamps rather than firing on a frame is what
   * keeps the band in time with the notes the player is hitting.
   */
  _scheduleSong(horizon) {
    const song = this.chart.song;
    const eScale = 0.72 + this.intensity * 0.28;
    while (this._songCursor < song.length) {
      const n = song[this._songCursor];
      if (n.time > horizon) break;
      this._songCursor++;
      if (n.time < -0.05) continue;
      const when = this.cond.ctxTimeOf(n.time);
      if (when < this.audio.now - 0.02) continue;
      this.audio.voice({
        when,
        freq: mtof(n.midi),
        dur: n.dur,
        role: n.role,
        vel: n.vel,
        gain: eScale,
      });
    }
  }

  _sectionAt(beat) {
    const secs = this.chart.sections;
    if (!secs.length) return null;
    let i = 0;
    while (i < secs.length - 1 && secs[i + 1].beat <= beat) i++;
    return secs[i];
  }

  /** true when the chart has a playable note within ±70 ms of `t` */
  _chartedNear(t) {
    const arr = this._noteTimes;
    if (!arr || !arr.length) return false;
    let lo = 0, hi = arr.length - 1;
    while (lo < hi) {
      const mid = (lo + hi) >> 1;
      if (arr[mid] < t) lo = mid + 1; else hi = mid;
    }
    for (let i = Math.max(0, lo - 2); i < Math.min(arr.length, lo + 2); i++) {
      if (Math.abs(arr[i] - t) < 0.07) return true;
    }
    return false;
  }

  _scheduleStep(step, songTime) {
    const when = this.cond.ctxTimeOf(songTime);
    if (when < this.audio.now - 0.02) return;

    const beat = step / 4;
    const sec = this._sectionAt(beat);
    if (!sec) return;

    const sub = ((step % 16) + 16) % 16;
    const bar = Math.floor(step / 16);
    const groove = (G[this.side][sec.groove] || G[this.side].main);
    const energy = Math.max(0, Math.min(3, sec.energy));
    const eScale = 0.45 + energy * 0.2;
    const intens = 0.55 + this.intensity * 0.45;

    /* ---------------- percussion support ----------------
       Skipped entirely when the chart carries a transcribed bateria: these
       tables are a stylistic rendering of what a marujada plays, and running
       them alongside a real one gives you two baterias in different rooms. */
    if (!this.percScored) {
      const choc = groove.chocalho[sub];
      if (choc > 0) {
        this.audio.play('chocalho', {
          when, gain: choc * 0.30 * eScale * intens,
          rate: 0.94 + (step % 3) * 0.045, pan: step % 4,
        });
      }
      const tamb = groove.tamborim[sub];
      if (tamb > 0 && energy >= 1) {
        this.audio.play('tamborim', {
          when, gain: tamb * 0.24 * eScale * intens,
          rate: 0.97 + ((step * 7) % 5) * 0.03, pan: (step + 2) % 4,
        });
      }
      const ago = groove.agogo[sub];
      if (ago > 0) {
        this.audio.play(sub % 8 === 0 ? 'agogo' : 'agogoLo', {
          when, gain: ago * 0.17 * eScale, pan: 3 - (step % 2) * 3,
        });
      }

      /* ---------------- ghost lead (hole filler) ---------------- */
      const [ghostName, ghostPat] = groove.ghost;
      const gv = ghostPat[sub];
      if (gv > 0 && !this._chartedNear(songTime)) {
        this.audio.play(ghostName, {
          when, gain: gv * 0.24 * eScale * intens, rate: 0.99, pan: 1 + (step % 2),
        });
      }
    }

    /* ---------------- melodic stem ----------------
       Only when nobody wrote the part for us. A scored chart plays its own
       bass, comp and melody out of `_scheduleSong`; generating a second set
       over the top would fight it for the same harmonic space. */
    if (this.scored) {
      if (beat === sec.beat && sec.energy >= 2) {
        this.audio.play('impact', { when, gain: 0.32, stem: 'fx', dry: true });
      }
      return;
    }

    const chords = sec.chords;
    const slot = Math.floor((beat - sec.beat) / sec.chordBeats);
    const chord = parseChord(chords[((slot % chords.length) + chords.length) % chords.length]);
    const octave = this.side === 'garantido' ? 3 : 4;

    // bass — root on 1 and 3(&), fifth on the & of 4
    if (sub === 0 || sub === 10) {
      this.audio.tone({
        when, freq: mtof(chord.root + 12 * (octave - 1) + (sub === 10 ? 7 : 0)),
        type: 'sawtooth', dur: sub === 0 ? 0.42 : 0.24, gain: 0.20 * eScale,
        filter: 240 + energy * 160, filterQ: 3.5, attack: 0.008, release: 0.14,
      });
    }
    // pad — every half bar, three voices
    if (sub === 0 || sub === 8) {
      for (let i = 0; i < 3; i++) {
        const iv = chord.ivals[i % chord.ivals.length];
        this.audio.tone({
          when: when + i * 0.004,
          freq: mtof(chord.root + iv + 12 * octave),
          type: 'triangle', dur: 1.05, gain: 0.055 * eScale,
          filter: 1400 + energy * 900, attack: 0.09, release: 0.5, sustain: 0.6,
        });
      }
    }
    // vocal / toada lead
    const written = this._vocalByStep.get(step);
    if (written) {
      for (const v of written) {
        this.audio.tone({
          when,
          freq: mtof(v.midi),
          type: 'sawtooth',
          dur: Math.max(0.12, v.dur * 0.92),
          gain: 0.17 * eScale * (0.75 + this.intensity * 0.25),
          formant: true,
          attack: 0.035,
          release: 0.2,
          sustain: 0.85,
          slideFrom: 0.975,
        });
      }
    } else if (sec.vocal && energy >= 1 && !this._sectionHasVocal.has(sec.index)) {
      const mel = this._melodyFor(sec, bar);
      const note = mel[sub];
      if (note != null) {
        this.audio.tone({
          when,
          freq: mtof(note + 12 * (octave + 1)),
          type: 'sawtooth',
          dur: 0.2 + (energy * 0.05),
          gain: 0.115 * eScale * (0.7 + this.intensity * 0.3),
          formant: true, attack: 0.03, release: 0.24, sustain: 0.8,
          slideFrom: 0.97,
        });
      }
    }
    // section-start whoosh
    if (beat === sec.beat && sec.energy >= 2) {
      this.audio.play('impact', { when, gain: 0.32, stem: 'fx', dry: true });
    }
  }

  /** Deterministic per-section toada line so retries sound identical. */
  _melodyFor(sec, bar) {
    const key = `${sec.index}:${bar % 4}`;
    let mel = this._melodyCache.get(key);
    if (mel) return mel;

    const rand = rng(0xa10 + sec.index * 131 + (bar % 4) * 17);
    const chord = parseChord(sec.chords[(bar % sec.chords.length)]);    const scale = this.side === 'garantido'
      ? [0, 2, 3, 5, 7, 8, 10]     // natural minor — grave, marcial
      : [0, 2, 4, 5, 7, 9, 11];    // major — brilhante
    mel = new Array(16).fill(null);

    const density = sec.energy >= 3 ? 6 : sec.energy >= 2 ? 5 : 3;
    const slots = this.side === 'garantido'
      ? [0, 3, 6, 8, 11, 14, 4, 12]
      : [0, 2, 4, 6, 8, 10, 12, 14];

    let deg = 2 + Math.floor(rand() * 3);
    for (let i = 0; i < density; i++) {
      const s = slots[i % slots.length];
      deg += Math.round((rand() * 2 - 1) * 2.2);
      deg = Math.max(0, Math.min(9, deg));
      const pitch = scale[deg % 7] + 12 * Math.floor(deg / 7);
      mel[s] = chord.root + pitch;
    }
    this._melodyCache.set(key, mel);
    return mel;
  }

  /** 0..1 — how hyped the arrangement is. Driven by the Galera meter. */
  setIntensity(v) { this.intensity = v; }
}
