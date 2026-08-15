#!/usr/bin/env node
/**
 * ============================================================================
 *  CHART FROM MIDI — split a transcription into "what you play" and "what plays"
 * ============================================================================
 *
 *  Usage
 *  -----
 *    node tools/chart-from-midi.mjs \
 *      --midi generated_midi/caprichoso/malu-dudu.mid \
 *      --out  public/charts/caprichoso-malududu.json
 *
 *  What the player hits, and why
 *  -----------------------------
 *  The transcription has a whole bateria on it, but handing the player all of
 *  it would be neither playable nor musical. A real marujada splits into hands
 *  and colour: surdo, caixa and repique are the parts a person learns and
 *  performs; agogô and chocalho are timekeeping that runs underneath without
 *  anyone thinking about it.
 *
 *  So the chart is drawn from the surdo / caixa / repique strokes only, thinned
 *  to a playable density. Everything the player is not given — the agogô, the
 *  chocalho, and the hand strokes that lost the density budget — is emitted as
 *  `perc` and played quietly underneath. The groove never has a hole in it, but
 *  the strokes that matter are yours.
 *
 *  The three melodic tracks are never playable. They are the band; you are the
 *  drummer.
 *
 *  Output
 *  ------
 *    notes    playable chart
 *    perc     backing percussion (index into `percKit`)
 *    song     melodic arrangement (r: 0 bass · 1 comp · 2 lead)
 */

import fs from 'node:fs';
import path from 'node:path';

/* ========================================================================== */
/* args                                                                       */
/* ========================================================================== */

const args = {};
for (let i = 2; i < process.argv.length; i++) {
  const a = process.argv[i];
  if (!a.startsWith('--')) continue;
  const next = process.argv[i + 1];
  if (next && !next.startsWith('--')) { args[a.slice(2)] = next; i++; } else args[a.slice(2)] = true;
}
if (!args.midi || !args.out) {
  console.error('usage: chart-from-midi.mjs --midi <file.mid> --out <chart.json> [--diff normal|hard]');
  process.exit(1);
}
if (args.diff && args.diff !== 'normal' && args.diff !== 'hard') {
  console.error(`unknown --diff "${args.diff}" — expected normal or hard`);
  process.exit(1);
}

/* Difficulty is a flag on this tool, not a second tool and not a hand-edited
   copy of the output. Both variants have to come out of the SAME transcription
   of the SAME recording or they drift apart the moment a master is re-cut: the
   hard chart would be describing audio the player is no longer hearing. So the
   passes below read DIFF for their constants, and hard adds two passes of its
   own (chords, and swipes on accents) that normal never runs.

   Everything on the normal path is untouched — a chart built without --diff is
   the chart that shipped, note for note. */
const DIFF = args.diff === 'hard' ? 'hard' : 'normal';
const HARD = DIFF === 'hard';

/* ========================================================================== */
/* standard MIDI file reader                                                  */
/* ========================================================================== */

function readMidi(file) {
  const buf = fs.readFileSync(file);
  let p = 0;
  const u16 = () => { const v = buf.readUInt16BE(p); p += 2; return v; };
  const u32 = () => { const v = buf.readUInt32BE(p); p += 4; return v; };
  const tag = () => { const s = buf.toString('latin1', p, p + 4); p += 4; return s; };
  const vlq = () => { let v = 0, b; do { b = buf[p++]; v = (v << 7) | (b & 0x7f); } while (b & 0x80); return v; };

  if (tag() !== 'MThd') throw new Error('not a standard MIDI file');
  const hdr = u32();
  u16();
  const ntrks = u16();
  const division = u16();
  p += hdr - 6;
  if (division & 0x8000) throw new Error('SMPTE division not supported');

  const tempos = [];
  const tracks = [];

  for (let t = 0; t < ntrks; t++) {
    if (tag() !== 'MTrk') throw new Error(`track ${t}: expected MTrk`);
    // Read the length into a local first: `p + u32()` evaluates `p` before the
    // read advances it, which puts the end marker four bytes short.
    const len = u32();
    const end = p + len;
    let tick = 0, running = 0;
    const open = new Map();
    const info = { index: t, name: '', notes: [] };

    while (p < end) {
      tick += vlq();
      let status = buf[p];
      if (status & 0x80) { p++; running = status; } else status = running;

      if (status === 0xff) {
        const meta = buf[p++];
        const mlen = vlq();
        if (meta === 0x51) tempos.push({ tick, us: (buf[p] << 16) | (buf[p + 1] << 8) | buf[p + 2] });
        else if (meta === 0x03) info.name = buf.toString('utf8', p, p + mlen);
        p += mlen;
      } else if (status === 0xf0 || status === 0xf7) {
        p += vlq();
      } else {
        const type = status & 0xf0;
        const ch = status & 0x0f;
        if (type === 0x90 || type === 0x80) {
          const pitch = buf[p++], vel = buf[p++];
          const key = `${ch}:${pitch}`;
          if (type === 0x90 && vel > 0) open.set(key, { tick, vel });
          else {
            const o = open.get(key);
            if (o) { info.notes.push({ pitch, vel: o.vel, tick: o.tick, ticks: tick - o.tick, ch }); open.delete(key); }
          }
        } else if (type === 0xc0 || type === 0xd0) p += 1;
        else p += 2;
      }
    }
    p = end;
    tracks.push(info);
  }

  tempos.sort((a, b) => a.tick - b.tick);
  if (!tempos.length || tempos[0].tick > 0) tempos.unshift({ tick: 0, us: 500000 });
  const map = [];
  let sec = 0;
  for (let i = 0; i < tempos.length; i++) {
    if (i > 0) sec += ((tempos[i].tick - tempos[i - 1].tick) / division) * (tempos[i - 1].us / 1e6);
    map.push({ tick: tempos[i].tick, us: tempos[i].us, sec });
  }
  const toSec = (tk) => {
    let i = map.length - 1;
    while (i > 0 && map[i].tick > tk) i--;
    return map[i].sec + ((tk - map[i].tick) / division) * (map[i].us / 1e6);
  };
  for (const tr of tracks) {
    for (const n of tr.notes) {
      n.t = toSec(n.tick);
      n.dur = toSec(n.tick + n.ticks) - n.t;
    }
    tr.notes.sort((a, b) => a.t - b.t || a.pitch - b.pitch);
  }
  return { tracks, bpm: 60000000 / map[0].us };
}

/* ========================================================================== */
/* the bateria, in game terms                                                 */
/* ========================================================================== */

/* GM percussion the transcriber emits -> this game's sample bank.
   `hand` marks the parts a person actually performs, which is what the chart is
   allowed to draw from. */
const KIT = {
  35: { sample: 'surdo1', hand: true, weight: 1.00, low: true },    // surdo de marcação
  41: { sample: 'surdo2', hand: true, weight: 0.92, low: true },    // surdo resposta
  38: { sample: 'caixa', hand: true, weight: 0.85, low: false },    // caixa
  40: { sample: 'caixaGho', hand: true, weight: 0.55, low: false }, // ghost caixa
  48: { sample: 'repique', hand: true, weight: 0.80, low: false },  // repique
  67: { sample: 'agogo', hand: false, weight: 0.45, low: false },   // agogô — colour
  70: { sample: 'chocalho', hand: false, weight: 0.35, low: false },// chocalho — colour
  65: { sample: 'tamborim', hand: false, weight: 0.50, low: false },
};
const PERC_KIT = ['surdo1', 'surdo2', 'surdo3', 'caixa', 'caixaGho', 'caixaAcc',
  'repique', 'repiqueHi', 'agogo', 'agogoLo', 'chocalho', 'tamborim'];

/* ========================================================================== */
/* build                                                                      */
/* ========================================================================== */

const midi = readMidi(args.midi);
const beatSec = 60 / midi.bpm;
console.log(`midi: ${path.basename(args.midi)} · ${midi.bpm.toFixed(3)} bpm · ${midi.tracks.length} tracks`);

const byName = (want) => midi.tracks.find((t) => t.name.toUpperCase().includes(want));
const bateria = byName('BATERIA');
const baixo = byName('BAIXO');
const metais = byName('METAIS');
const cavaco = byName('CAVACO');
for (const [label, tr] of [['BATERIA', bateria], ['BAIXO', baixo], ['METAIS', metais], ['CAVACO', cavaco]]) {
  console.log(`  ${label.padEnd(8)} ${tr ? `${tr.notes.length} notes` : '(missing)'}`);
}
if (!bateria) throw new Error('no BATERIA track — nothing for the player to hit');

const songEnd = Math.max(...midi.tracks.flatMap((t) => t.notes.map((n) => n.t + n.dur)), 0);
const toBeat = (t) => t / beatSec;

/* ---- melodic arrangement ------------------------------------------------- */
const ROLE = { BASS: 0, COMP: 1, LEAD: 2 };
const BASS_FLOOR = 33;         // below A1 is cone travel, not pitch
const song = [];
const addSong = (tr, role) => {
  if (!tr) return;
  for (const n of tr.notes) {
    let m = n.pitch;
    if (role === ROLE.BASS) while (m < BASS_FLOOR) m += 12;
    song.push({
      b: +toBeat(n.t).toFixed(4),
      d: +Math.max(0.06, n.dur / beatSec).toFixed(3),
      m,
      v: +(n.vel / 127).toFixed(2),
      r: role,
    });
  }
};
addSong(baixo, ROLE.BASS);
addSong(cavaco, ROLE.COMP);
addSong(metais, ROLE.LEAD);
song.sort((a, b) => a.b - b.b);

/* ---- percussion: split into playable and backing ------------------------- */
const strokes = bateria.notes
  .map((n) => {
    const k = KIT[n.pitch];
    if (!k) return null;
    return { t: n.t, beat: toBeat(n.t), vel: n.vel / 127, ...k };
  })
  .filter(Boolean)
  .map((s, i) => ({ ...s, idx: i }));

// A surdo rings for well over a second, so two strokes closer than about a
// fifth of a second smear into each other instead of sounding like two hits.
// The hand-written Garantido chart never goes below 0.205s; this matches it.
//
// Hard moves the floor to a sixteenth (0.153s at ~98 BPM) minus a little, so
// the run of sixteenths the bateria actually played survives the thinner
// instead of being decimated down to its accents. That is the whole difference
// in density: hard is not inventing notes, it is keeping more of the ones the
// recording already has. The lane floor comes down with it, because a pair of
// hands alternating across two surdos can go faster than one hand on one.
const MIN_GAP = +args.minGap || (HARD ? 0.135 : 0.205);
const MIN_LANE_GAP = HARD ? 0.19 : 0.3;
const TARGET_NPS = +args.nps || (HARD ? 4.2 : 2.7);
const DENSITY_WIN = 6;

/* Score each hand stroke: how hard it was hit, which drum it was, and whether
   it lands somewhere a player would expect to be playing. */
const cands = strokes
  .filter((s) => s.hand && s.beat >= 0)
  .map((s) => {
    const sixteenth = Math.round(s.beat * 4);
    const onBeat = sixteenth % 4 === 0;
    const onEighth = sixteenth % 2 === 0;
    return { ...s, strength: (0.4 + s.vel) * s.weight * (onBeat ? 1.25 : onEighth ? 1.08 : 0.9) };
  })
  .sort((a, b) => b.strength - a.strength);

const budget = Math.ceil(TARGET_NPS * DENSITY_WIN) * 2;
const chosen = [];
const insertAt = (t) => {
  let lo = 0, hi = chosen.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (chosen[m].t < t) lo = m + 1; else hi = m; }
  return lo;
};
for (const c of cands) {
  const i = insertAt(c.t);
  if (chosen[i - 1] && c.t - chosen[i - 1].t < MIN_GAP) continue;
  if (chosen[i] && chosen[i].t - c.t < MIN_GAP) continue;
  let n = 0;
  for (let j = i - 1; j >= 0 && c.t - chosen[j].t < DENSITY_WIN; j--) n++;
  for (let j = i; j < chosen.length && chosen[j].t - c.t < DENSITY_WIN; j++) n++;
  if (n >= budget) continue;
  chosen.splice(i, 0, c);
}
// Candidates are spread copies, so identity comparison against `strokes` would
// silently never match and every stroke would end up in the backing layer too.
const picked = new Set(chosen.map((c) => c.idx));

/* Lanes follow the drum: surdos on the left pair, caixa and repique on the
   right, alternating within each pair so a repeated figure is hand-to-hand. */
const lastAtLane = [-99, -99, -99, -99];
let lowTick = 0, highTick = 0;
for (const c of chosen) {
  let lane = c.low ? lowTick++ % 2 : 2 + (highTick++ % 2);
  if (c.t - lastAtLane[lane] < MIN_LANE_GAP) {
    const alt = c.low ? 1 - lane : 5 - lane;
    if (c.t - lastAtLane[alt] >= MIN_LANE_GAP) lane = alt;
  }
  lastAtLane[lane] = c.t;
  c.lane = lane;
}

const ranked = chosen.map((c) => c.strength).sort((a, b) => b - a);
const bigCut = ranked[Math.floor(ranked.length * 0.14)] ?? Infinity;

for (let i = 0; i < chosen.length; i++) {
  const c = chosen[i];
  const gap = chosen[i + 1] ? chosen[i + 1].beat - c.beat : 4;
  c.big = c.strength >= bigCut;
  // A surdo ringing into an empty bar is where a sustain belongs. The gap has
  // to cover the sustain plus room to release before the next stroke.
  const holdGap = +args.holdGap || 0.95;
  if (!c.big && c.low && gap >= holdGap) {
    const len = Math.min(3, gap - 0.3);
    if (len >= 0.6) { c.type = 'hold'; c.holdDur = +len.toFixed(2); }
  }
}
/* Rolls come from the recording, not from the chart.
   The player cannot machine-gun a surdo, so the thinned chart never holds three
   strokes a sixteenth apart any more and looking for them there finds nothing.
   The bateria still played the roll though — so find the burst in the source
   strokes and put a single swipe on its downbeat. One gesture, one flourish,
   which is what a roll is to a pair of hands anyway. */
/* Hard hears more of them: three strokes in half a second is already a hand
   moving, and on this difficulty the player has earned the flourish. It also
   lets an ACCENT become a swipe — normal refuses, because a big note is the one
   place a plain confident tap reads best, but a big note sitting on top of a
   genuinely fast burst is a rimshot-into-roll and deserves the gesture. The bar
   for that is higher (ROLL_MIN + 2) so it stays the exception.

   Hard also counts only the HANDS in the burst, and measures the burst in BEATS
   rather than milliseconds. Normal counts every non-surdo stroke, which sweeps
   in the agogô and the chocalho — unbroken timekeeping, so their density is a
   property of the arrangement rather than of this moment, and a fixed-seconds
   window on top of that made the result a coin toss (measured: the same
   threshold turned 40% of one chart into swipes and 1% of another, and pushed a
   75 BPM song BELOW its own normal chart because four strokes will not fit in
   0.46 s at that tempo). Caixa and repique inside three sixteenths is what a
   roll actually is, at any tempo. Normal keeps the old count so its output does
   not move. */
const ROLL_WINDOW = +args.rollWin || (HARD ? beatSec * 0.75 : 0.42);  // s — how long a burst may last
const ROLL_MIN = +args.rollMin || (HARD ? 4 : 5);                    // strokes inside it to count as a roll
let rollDir = 0;
for (const c of chosen) {
  if (c.type) continue;
  if (c.big && !HARD) continue;
  let n = 0;
  for (const s of strokes) {
    if (s.t < c.t - 0.02) continue;
    if (s.t > c.t + ROLL_WINDOW) break;
    if (s.low) continue;
    if (HARD && !s.hand) continue;
    n++;
  }
  if (n < (c.big ? ROLL_MIN + 1 : ROLL_MIN)) continue;
  c.type = 'swipe';
  c.dir = rollDir++ % 2 ? 'R' : 'L';
}

/* ---- HARD ONLY: chords ---------------------------------------------------
   The normal chart is a one-thumb instrument. The thinner keeps a single stroke
   per instant and throws everything simultaneous with it into the backing
   layer, so no matter how thick the bateria gets, the player is always doing
   one thing at a time. Hard hands some of that back: where the RECORDING put a
   surdo underneath a caixa, the player gets both.

   The second note is never invented. It is a stroke the thinner rejected, still
   carrying its own sample and velocity, so a chord sounds like the two drums
   that were really struck together rather than like the same drum twice. It is
   snapped to the kept note's beat rather than its own — up to CHORD_WINDOW of
   drift, which is the difference between a chord and an unplayable flam, and
   which the player never hears as a timing error because the drum stem is what
   is actually sounding underneath.

   The rules are about hands, not about generation:
     \u00b7 the promoted stroke must be the OTHER family. Low + high is one thumb
       each; two lanes of the same pair is one hand crossing itself.
     \u00b7 CHORD_MIN_BEATS between chords. Two beats is four eighths, so this also
       settles "never on consecutive eighths" without a second rule.
     \u00b7 two lanes, three only under a big accent and only rarely, because there
       is no third thumb and the player has to pick the shape up off a strip
       that is already moving.
   Strong strokes on strong beats win the budget, because a chord the player
   cannot hear a reason for is just a tax.

   The window is 90 ms and not the 20 ms "simultaneous" would suggest, because
   the transcription never puts two drums on the same tick: the onset detector
   assigns one drum per detected onset, and a big low drum's transient takes
   30-50 ms longer to develop than a caixa's. Measured across the catalogue, the
   cross-family gap histogram has NOTHING below 30 ms and its mass at 50-120 ms
   — that is one stroke, split by physics, not two. So the window is the lag,
   capped at 60% of a sixteenth so it can never reach across to the next
   subdivision on a fast song. */
const CHORD_WINDOW = +args.chordWin || Math.min(0.09, beatSec * 0.15);
const CHORD_MIN_BEATS = 2;     // beats between one chord and the next
const CHORD_LANE_GAP = 0.16;   // s   \u2014 clearance the landing lane needs either side
const TRIPLE_MIN_BEATS = 12;   // beats between three-note accents
let chordCount = 0, tripleCount = 0;

if (HARD) {
  /* What is already committed to each lane, as [start, end] so a hold counts
     for its whole length \u2014 a chord note landing inside a sustain asks the thumb
     to be down and to strike in the same place. */
  const laneBusy = [[], [], [], []];
  for (const c of chosen) {
    laneBusy[c.lane].push([c.t, c.t + (c.type === 'hold' ? c.holdDur * beatSec : 0)]);
  }
  for (const l of laneBusy) l.sort((a, b) => a[0] - b[0]);
  // Returns where the note would slot into the lane, or -1 if it does not fit.
  const laneSlot = (lane, t) => {
    const l = laneBusy[lane];
    let lo = 0, hi = l.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (l[m][0] < t) lo = m + 1; else hi = m; }
    if (l[lo - 1] && t - l[lo - 1][1] < CHORD_LANE_GAP) return -1;
    if (l[lo] && l[lo][0] - t < CHORD_LANE_GAP) return -1;
    return lo;
  };

  /* Pair every stroke the thinner threw away with the kept note it landed on
     top of. The window is 180 ms wide and kept notes are only MIN_GAP (135 ms)
     apart, so TWO of them can be in range — take the NEAREST cross-family one
     rather than the first, or the stroke gets dragged past a note it was
     already sitting on. `cands` is walked in time order so the lower bound only
     ever moves forwards. */
  const pairs = [];
  let k = 0;
  for (const r of [...cands].sort((a, b) => a.t - b.t)) {
    if (picked.has(r.idx)) continue;
    while (k < chosen.length && chosen[k].t < r.t - CHORD_WINDOW) k++;
    let kept = null, best = Infinity;
    for (let j = k; j < chosen.length && chosen[j].t <= r.t + CHORD_WINDOW; j++) {
      if (chosen[j].low === r.low) continue;
      const d = Math.abs(chosen[j].t - r.t);
      if (d < best) { best = d; kept = chosen[j]; }
    }
    if (!kept) continue;
    // Score on the KEPT note's position, since that is where the chord lands.
    const sixteenth = Math.round(kept.beat * 4);
    const grid = sixteenth % 4 === 0 ? 1.25 : sixteenth % 2 === 0 ? 1.05 : 0.85;
    pairs.push({ kept, r, score: r.strength * grid });
  }
  pairs.sort((a, b) => b.score - a.score);

  /* Greedy by score against a spacing floor, the same shape as the density
     thinner above: the loudest, best-placed chords claim their slots first and
     everything within two beats of one is refused. */
  const chordBeats = [];
  const spacedSlot = (beat) => {
    let lo = 0, hi = chordBeats.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (chordBeats[m] < beat) lo = m + 1; else hi = m; }
    if (chordBeats[lo - 1] != null && beat - chordBeats[lo - 1] < CHORD_MIN_BEATS) return -1;
    if (chordBeats[lo] != null && chordBeats[lo] - beat < CHORD_MIN_BEATS) return -1;
    return lo;
  };

  let chordLow = 0, chordHigh = 0, lastTriple = -Infinity;
  // A third voice is only worth the trouble if the stroke under it is a real
  // one, so it has to beat the median of what the player is already being
  // given. bigCut (the top 14%) is the wrong bar here: the thinner takes the
  // strongest strokes first, so almost nothing that strong is ever left over
  // for the chord pass to promote and the accent chord never fired at all.
  //
  // Even at the median it is genuinely rare, and that is the data rather than
  // the rule: across the whole catalogue only 16 kept notes have TWO usable
  // cross-family strokes at all, and only two of those are accents — both of
  // them under a below-median stroke, so both are correctly refused. The branch
  // is live (it fires on exactly those two if the strength gate is removed);
  // it is simply asking for something these recordings almost never contain.
  const midCut = ranked[Math.floor(ranked.length * 0.5)] ?? Infinity;
  const extra = [];
  for (const { kept, r } of pairs) {
    const stack = kept.chord || 0;
    if (stack >= 2) continue;
    // The third note belongs to a big accent and to nothing else, and even
    // there it is rationed: it is the one shape two thumbs cannot roll into.
    if (stack === 1 && !(kept.big && r.strength >= midCut
      && kept.beat - lastTriple >= TRIPLE_MIN_BEATS)) continue;
    const at = stack === 0 ? spacedSlot(kept.beat) : 0;
    if (at < 0) continue;

    // Alternate within the promoted stroke's own pair for the same reason the
    // main assignment does: a repeated figure should come out hand-to-hand.
    let lane = r.low ? chordLow++ % 2 : 2 + (chordHigh++ % 2);
    let slot = lane === kept.chordLane ? -1 : laneSlot(lane, kept.t);
    if (slot < 0) {
      lane = r.low ? 1 - lane : 5 - lane;
      slot = lane === kept.chordLane ? -1 : laneSlot(lane, kept.t);
      if (slot < 0) continue;
    }

    laneBusy[lane].splice(slot, 0, [kept.t, kept.t]);
    // Plain tap on purpose: the chord IS the accent, and flagging it big as
    // well doubles the screen shake on a note the player is already fighting.
    extra.push({ t: kept.t, beat: kept.beat, lane, sample: r.sample, vel: r.vel, idx: r.idx });
    // It is a real note now, so it has to leave the backing layer or the stroke
    // sounds twice: once as a ghost and once under the player's thumb.
    picked.add(r.idx);
    kept.chord = stack + 1;
    kept.chordLane = lane;
    if (stack === 0) chordBeats.splice(at, 0, kept.beat);
    else { lastTriple = kept.beat; tripleCount++; }
    chordCount++;
  }
  chosen.push(...extra);
  chosen.sort((a, b) => a.t - b.t);
}

let notes = chosen.filter((c) => !c.drop).map((c) => {
  const o = { b: +c.beat.toFixed(4), lane: c.lane };
  if (c.type === 'hold') { o.type = 'hold'; o.dur = c.holdDur; }
  if (c.type === 'swipe') { o.type = 'swipe'; o.dir = c.dir; }
  if (c.big) o.big = true;
  /* The drum this stroke actually was, and how hard it was actually struck.
     Without these the player's hands are the one part of the bateria that is
     not the recording: the stroke was lifted out of the drum stem and then
     replayed as whatever generic drum its lane happened to map to. The lane is
     a place to put your thumb; this is the sound that belongs there. */
  o.s = PERC_KIT.indexOf(c.sample);
  o.v = +c.vel.toFixed(2);
  return o;
});

/* Everything the player was not given still plays, quietly. The colour parts
   always; the hand strokes that lost the density budget as ghost notes. */
const perc = strokes
  .filter((s) => !picked.has(s.idx) && s.beat >= -0.25)
  .map((s) => ({
    b: +s.beat.toFixed(4),
    s: PERC_KIT.indexOf(s.sample),
    v: +(s.vel * (s.hand ? 0.5 : 0.85)).toFixed(2),
  }))
  .filter((s) => s.s >= 0);

/* ---- sections from how busy the arrangement is --------------------------- */
const SECTION_BEATS = 16;
const totalBeats = Math.ceil(toBeat(songEnd));
const secCount = Math.max(1, Math.floor(totalBeats / SECTION_BEATS));
const weight = [];
for (let s = 0; s < secCount; s++) {
  const lo = s * SECTION_BEATS, hi = lo + SECTION_BEATS;
  let w = 0;
  for (const n of song) if (n.b >= lo && n.b < hi) w += n.v;
  for (const n of perc) if (n.b >= lo && n.b < hi) w += n.v * 0.6;
  weight.push(w);
}
const sorted = [...weight].sort((a, b) => a - b);
const qAt = (p) => sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * p))];
const [q1, q2, q3] = [qAt(0.3), qAt(0.6), qAt(0.85)];
const LABEL = ['RESPIRO', 'GROOVE', 'BATUQUE', 'TUTTI'];
const GROOVE = ['chamada', 'main', 'olodum', 'tutti'];

const sections = weight.map((w, s) => {
  const energy = w >= q3 ? 3 : w >= q2 ? 2 : w >= q1 ? 1 : 0;
  return {
    beat: s * SECTION_BEATS,
    length: SECTION_BEATS,
    name: `${String(s + 1).padStart(2, '0')} · ${LABEL[energy]}`,
    energy,
    groove: GROOVE[energy],
    vocal: false,
  };
});

/* Curinga cues land on the way into a section worth celebrating.
   This used to walk a fixed stride and drop any section that was not busy
   enough, which can come back completely empty: "Até o Tucupi de Amor" put all
   of its loud sections on indices the stride never visited and shipped with a
   dead wildcard rail for the whole song. Rank the sections instead and space
   the winners out, so a quiet song still gets its share, just fewer.

   MIN_CURINGA is a floor, not a target: a song with four wildcards in four
   minutes leaves the rail idle for most of the run, and the pads are the only
   mechanic the player chooses the timing of. One in five sections is the
   preferred spacing, but a short or sectionally-poor song still has to clear
   the floor — so if the ideal gap cannot seat that many, relax it a step at a
   time rather than shipping under. */
const curinga = [];
const FX = ['apito', 'riff', 'galera'];
const MIN_CURINGA = 5;
const curingaBudget = Math.max(MIN_CURINGA, Math.round(secCount / 5));
const rankedSecs = sections
  .map((sec, i) => ({ i, sec }))
  .filter((x) => x.i >= 2)
  .sort((a, b) => b.sec.energy - a.sec.energy || weight[b.i] - weight[a.i]);

let chosenSecs = [];
for (let gap = 3; gap >= 1; gap--) {
  chosenSecs = [];
  for (const { i, sec } of rankedSecs) {
    if (chosenSecs.length >= curingaBudget) break;
    if (chosenSecs.some((t) => Math.abs(t.i - i) < gap)) continue;
    chosenSecs.push({ i, sec });
  }
  if (chosenSecs.length >= curingaBudget) break;
}
if (chosenSecs.length < MIN_CURINGA) {
  console.warn(`  ! only ${chosenSecs.length} curinga slots for ${MIN_CURINGA} wanted — ${secCount} sections is too few`);
}
chosenSecs.sort((a, b) => a.i - b.i);
chosenSecs.forEach(({ sec }, n) => {
  curinga.push({ b: sec.beat - 1, fx: FX[n % 3], mult: sec.energy >= 3 ? 4 : 2 });
});

/* A wildcard has to be reachable. The pads sit off to the side of the lane
   strip, so a cue landing on top of a note asks for the same thumb in two
   places and the player pays for the wildcard with a dropped combo — which is
   a reason to ignore the pads however loudly they are advertised.

   So clear the lanes around every cue. The bateria does not go quiet where the
   notes went: the drums are a streamed stem and keep playing regardless, and
   the gate only shuts on a MISS, so a stretch with nothing to miss holds it
   open. All that is removed is the demand on the player, which leaves the bar
   reading as a break — exactly the place a wildcard belongs anyway. */
const CUE_CLEAR = args.cueClear != null ? +args.cueClear : 0.75;   // beats each side
const clearedFrom = notes.length;
notes = notes.filter((n) => !curinga.some((c) => {
  const end = n.b + (n.type === 'hold' ? n.dur : 0);   // a hold has to clear it too
  return n.b <= c.b + CUE_CLEAR && end >= c.b - CUE_CLEAR;
}));

/* ---- emit ---- */
const prev = fs.existsSync(args.out) ? JSON.parse(fs.readFileSync(args.out, 'utf8')) : {};
const chart = {
  id: prev.id || 'chart',
  title: prev.title || 'SEM TÍTULO',
  subtitle: prev.subtitle || '',
  vocals: prev.vocals || '',
  credits: prev.credits || '',
  side: prev.side || 'caprichoso',
  // Which variant this file is. The index in public/songs.json points at both,
  // so anything that has a chart in its hands can tell which one it got.
  difficulty: DIFF,
  lanes: 4,
  leadIn: +(beatSec * 5.5).toFixed(3),
  offset: 0,
  _notes: [
    'GENERATED by tools/chart-from-midi.mjs from a transcription of the master.',
    'Do not hand-edit — re-run the tool.',
    `Tempo ${midi.bpm.toFixed(3)} BPM comes from the master recording.`,
    'notes = surdo/caixa/repique strokes, thinned to a playable density.',
    '        s/v are the drum and the velocity from the recording: the player',
    '        performs these, so a hit plays the stroke that was really there.',
    'The backing music is NOT in here — it is the master recording itself,',
    'streamed from public/audio/<side>-nodrums.mp3. This tool used to emit a',
    'pitch transcription of it (bass/comp/lead) for the synth to replay, but',
    'measured against a real bass line that data was a random walk: median jump',
    'of 4-7 semitones between notes, 3% repeated pitches. It is not written any',
    'more, and nothing reads it.',
    'The full bateria is likewise streamed; percKit only names the drums so a',
    'landed note can reinforce itself with the matching sample.',
    // Only on hard, so the normal chart's block stays exactly as it shipped.
    ...(HARD ? [
      'HARD variant (--diff hard): the density thinner keeps strokes down to a',
      '        sixteenth instead of a fifth of a second, rolls turn into swipes',
      '        on a lower bar, and strokes the thinner rejected are promoted to',
      '        a second lane on the same beat when the recording struck the',
      '        other drum family with them. Nothing here is invented — hard is',
      '        the same performance with less of it thrown away.',
    ] : []),
  ],
  tempo: [{ beat: 0, bpm: +midi.bpm.toFixed(3) }],
  scrollBase: prev.scrollBase || 0.92,
  duration: +songEnd.toFixed(3),
  sections,
  curinga,
  percKit: PERC_KIT,
  notes,
};
// Vocal timing is authored separately from the percussion transcription, so
// it is the one part of the chart this tool cannot rebuild. Carry both the
// timed-line format and legacy pitched melody across every chart regeneration.
if (prev.lyrics) chart.lyrics = prev.lyrics;
if (prev.melody) chart.melody = prev.melody;

fs.mkdirSync(path.dirname(args.out), { recursive: true });
fs.writeFileSync(args.out, `${JSON.stringify(chart)}\n`);

const typeCount = notes.reduce((a, n) => { a[n.type || 'tap'] = (a[n.type || 'tap'] || 0) + 1; return a; }, {});
const roleCount = song.reduce((a, n) => { a[['bass', 'comp', 'lead'][n.r]] = (a[['bass', 'comp', 'lead'][n.r]] || 0) + 1; return a; }, {});
const percCount = perc.reduce((a, n) => { a[PERC_KIT[n.s]] = (a[PERC_KIT[n.s]] || 0) + 1; return a; }, {});
console.log(`\nwrote ${args.out}  (${(fs.statSync(args.out).size / 1024).toFixed(0)} kB)`);
console.log(`  diff:  ${DIFF}${HARD ? `  · ${chordCount} chord notes (${tripleCount} of them a third voice on an accent)` : ''}`);
console.log(`  play:  ${notes.length} notes ${JSON.stringify(typeCount)} big ${notes.filter((n) => n.big).length} · ${(notes.length / songEnd).toFixed(2)}/s`);
console.log(`  voices:${JSON.stringify(notes.reduce((a, n) => { a[PERC_KIT[n.s]] = (a[PERC_KIT[n.s]] || 0) + 1; return a; }, {}))}`);
console.log(`  perc:  ${perc.length} backing strokes ${JSON.stringify(percCount)}`);
console.log(`  song:  ${song.length} notes ${JSON.stringify(roleCount)}`);
console.log(`  ${sections.length} sections · ${curinga.length} curingas · ${songEnd.toFixed(1)}s`);
console.log(`  cleared ${clearedFrom - notes.length} notes from ±${CUE_CLEAR} beat around the cues`);
