/**
 * ============================================================================
 *  CURINGA — the wildcard pads
 * ============================================================================
 *
 *  Two contextual FX the player fires by hand:
 *
 *    APITO  — the mestre's whistle, and the bateria follows it. On cue it does
 *             not blow once: it marks every beat, long and short in turn, for as
 *             long as the multiplier it just banked lasts.
 *    GALERA — the stand answers. On cue it does not shout once: it starts the
 *             torcida chanting HEI-HEI-HEI, one syllable per beat off the
 *             song's own tempo map and running the length of the boost, and
 *             the whole galera jumps in unison behind it. Nobody answers from
 *             the other side — the rival is sitting this toada out and it
 *             stays sitting.
 *  The chart marks *cue beats*. Hit a pad inside its cue window and you bank a
 *  ×2 or ×4 multiplier for the next stretch; the pads glow gold when a cue is
 *  incoming so this is a rhythm decision, not a mash. Firing off-cue still
 *  plays the sound (it should always feel good to hit) but costs a sliver of
 *  Galera and locks the pad briefly, so spamming is strictly worse than timing.
 */

import { HEI_LEAD } from '../audio/takes.js';

export const FX_LIST = ['apito', 'galera'];

const CUE_LEAD = 1.25;       // seconds of "get ready" glow before the cue
const OFFCUE_LOCK = 1.15;    // pad cooldown after a wasted press
const EARLY_GRACE = 0.15;    // a press this much before the window was meant for it: it counts

/**
 * How long a banked multiplier lasts.
 *
 * Ten seconds, not the seven and a half it was: these toadas sit at 90-98 bpm
 * (Yurupari's 75 is the outlier) with sixteen-beat sections, so 7.5 s expired
 * inside a phrase and the chant stopped mid-thought. Sixteen beats at 96 bpm is
 * 10.0 s exactly — the boost now starts and ends on the song's own structure,
 * which is also long enough for the HUD ring to read as a clock draining
 * rather than a blink.
 */
const BOOST_SECONDS = 10;

/**
 * A flourish runs for as long as the multiplier it bought. Both the chant and
 * the whistle are laid on the beat of the recording from the next one until
 * the boost expires, so what the player hears is the length of what they won.
 *
 * The cap is a rail against a corrupt tempo map, not a musical choice: a bad
 * bpm could otherwise schedule thousands of voices from one press. It must
 * therefore sit clear of every real tempo, or it silently truncates the chant
 * instead of guarding anything.
 *
 * Arithmetic: the grid starts on the next whole beat and every beat strictly
 * inside the window gets a voice, so the count is ceil(BOOST_SECONDS * bpm/60).
 *    75 bpm (Yurupari, the slowest shipped)  ->  10 * 75/60  = 12.5 -> 13
 *    98 bpm (the fastest shipped)            ->  10 * 98/60  = 16.3 -> 17
 *   105 bpm (headroom for a faster toada)    ->  10 * 105/60 = 17.5 -> 18
 * So 24 was only 1.3x clear of a chart we could plausibly ship. 32 keeps the
 * ~1.7x margin the old pair had and still only bites at 192 bpm, which is
 * double any toada — i.e. it can only be a broken tempo map, which is the one
 * thing it is here to catch.
 */
const MAX_FLOURISH_BEATS = 32;

/**
 * What the mestre blows, one character per sixteenth of a bar: O a long blow, o a short one.
 * He leads, so there is a blow on every beat. The last bar drives into a final call.
 */
const APITO_CALL = 'O...o...O...o...';
const APITO_CLOSE = 'o.o.o.o.O.......';

/** Whole blows of a real whistle: nothing to clip, and there is air between them for the bateria. */
const APITO_BLOWS = {
  O: { sample: 'apitoLong', gain: 0.26 },
  o: { sample: 'apitoShort', gain: 0.17 },
};
const APITO_ATTACK = 0.008;    // from the first breath to the note, measured on the takes

/** Chant level. Its loudness comes from the gaps: any higher and the limiter holds the whole song down. */
const HEI_GAIN = 0.76;

export class Curinga {
  constructor(audio, scoring, conductor) {
    this.audio = audio;
    this.scoring = scoring;
    this.cond = conductor;
    this.chart = null;
    this.side = 'garantido';
    this.cursor = 0;
    this.lockUntil = { apito: 0, galera: 0 };
    this.boostUntil = 0;
    // Song time the live boost was banked. Kept alongside boostUntil rather
    // than derived from it because a re-bank restarts the clock, so "how far
    // through are we" is only answerable against the span the player actually
    // won — which is not always BOOST_SECONDS behind boostUntil in the past.
    this.boostStart = 0;
    this.boostMult = 1;
    this.cueState = { apito: 0, galera: 0 }; // 0..1 proximity glow
    this.cueHot = { apito: false, galera: false }; // inside the scoring window
    this.chantUntil = 0;  // song time the crowd is chanting until
    this.onFire = null;   // (fx, onCue, mult, cue)
    this._chantSources = [];
    this._whistleSources = [];
  }

  setChart(chart) {
    this.chart = chart;
    this.side = chart.side;
    this.reset();
  }

  reset() {
    this._stopFlourish('apito');
    this._stopFlourish('galera');
    this.cursor = 0;
    this.boostUntil = 0;
    this.boostStart = 0;
    this.boostMult = 1;
    this.chantUntil = 0;
    for (const k of FX_LIST) { this.lockUntil[k] = 0; this.cueState[k] = 0; this.cueHot[k] = false; }
    if (this.chart) for (const c of this.chart.curinga) c.used = false;
  }

  _stopFlourish(fx) {
    const list = fx === 'apito' ? this._whistleSources : this._chantSources;
    for (let i = 0; i < list.length; i++) {
      try { list[i]?.stop(); } catch { /* already ended */ }
    }
    list.length = 0;
  }

  /** Nearest live cue for this FX, or null. */
  cueFor(fx, songTime) {
    const cues = this.chart?.curinga;
    if (!cues) return null;
    for (let i = this.cursor; i < cues.length; i++) {
      const c = cues[i];
      if (c.time - songTime > CUE_LEAD + 0.5) break;
      if (c.used || c.fx !== fx) continue;
      const early = c.time - songTime;
      if (early <= c.window + EARLY_GRACE && early >= -c.window) return c;
    }
    return null;
  }

  update(songTime) {
    const cues = this.chart?.curinga;
    if (!cues) return;
    while (this.cursor < cues.length && cues[this.cursor].time < songTime - 1.5) this.cursor++;

    for (const k of FX_LIST) { this.cueState[k] = 0; this.cueHot[k] = false; }
    for (let i = this.cursor; i < cues.length; i++) {
      const c = cues[i];
      const dt = c.time - songTime;
      if (dt > CUE_LEAD) break;
      if (c.used) continue;
      if (dt < -c.window) continue;
      const glow = dt > 0 ? 1 - dt / CUE_LEAD : 1;
      if (glow > this.cueState[c.fx]) this.cueState[c.fx] = glow;
      // The approach ramp runs for CUE_LEAD; the window a tap actually scores
      // in is only ±c.window — a fifth as long. The UI has to be able to tell
      // those two apart or the glow is just decoration.
      // A locked pad would refuse the tap, so it must not ask for one.
      if (Math.abs(dt) <= c.window && !this.isLocked(c.fx, songTime)) this.cueHot[c.fx] = true;
    }

    // On hard a slip takes the wildcard too, and its countdown must go with it.
    if (this.boostUntil && (songTime > this.boostUntil || this.scoring.curingaMult === 1)) {
      this.boostUntil = 0;
      this.boostStart = 0;
      this.boostMult = 1;
      this.scoring.clearCuringaMult();
    }
  }

  isLocked(fx, songTime) { return songTime < this.lockUntil[fx]; }

  /**
   * @returns {{onCue:boolean, mult:number}}
   */
  fire(fx, songTime) {
    if (!FX_LIST.includes(fx)) return { onCue: false, mult: 1 };
    if (this.isLocked(fx, songTime)) return { onCue: false, mult: 1, locked: true };

    const cue = this.cueFor(fx, songTime);
    const onCue = !!cue;
    const mult = cue ? cue.mult : 1;
    if (cue) {
      cue.used = true;
      this.boostMult = Math.max(this.boostMult, mult);
      // Re-banking on top of a live boost RESTARTS it rather than extending the
      // old window: the player hit a second cue clean and earned a fresh ten
      // seconds, so the HUD ring goes back to full. The multiplier itself still
      // takes the max above — a ×2 landed under a live ×4 must never demote it.
      this.boostStart = songTime;
      this.boostUntil = songTime + BOOST_SECONDS;
    } else {
      this.lockUntil[fx] = songTime + OFFCUE_LOCK;
    }

    this._playFX(fx, cue, songTime);
    this.scoring.curinga(mult, onCue);
    this.onFire?.(fx, onCue, mult, cue);
    return { onCue, mult };
  }

  _playFX(fx, cue, songTime) {
    const a = this.audio;
    const onCue = !!cue;
    const gain = onCue ? 0.95 : 0.62;
    if (fx === 'apito') {
      if (onCue) {
        // A short chirp acknowledges the press; the figure itself starts on the
        // next beat, and a pad that stays silent until then feels dead.
        a.play('apitoShort', { stem: 'fx', gain: gain * 0.25, dry: true });
        this._whistle(songTime, cue);
      } else {
        a.play('apitoLong', { stem: 'fx', gain: gain * 0.7 });
      }
    } else {
      if (onCue) {
        // The whoosh is the acknowledgement: the chant itself waits for the
        // next beat, and a press that makes no sound until then feels dead.
        a.play('impact', { stem: 'fx', gain: 0.55, dry: true });
        this._chant(songTime, cue);
      } else {
        a.play(this.side === 'garantido' ? 'grito' : 'gritoHi', { stem: 'fx', gain });
      }
    }
    if (onCue) a.riser(0.35);
  }

  /**
   * The beats a flourish is scheduled on: from the next one until the multiplier just banked runs
   * out, counted from the bar of the recording that follows the cue.
   *
   * They are the beats people hear, not the chart's, which can be half a beat away from the drums.
   * It starts on the next beat rather than the nearest, because a flourish that begins a hair late
   * reads as the crowd dragging, and it is placed at exact context times like the backing.
   *
   * @returns {{first:number, end:number, when:(beat:number)=>number}|null} end is exclusive
   */
  _flourish(songTime, cue) {
    const tempo = this.chart?.tempo;
    if (!tempo || !this.cond) return null;
    const first = Math.ceil(tempo.beatAtTime(songTime + 0.04) - cue.bar);
    const end = Math.min(tempo.beatAtTime(songTime + BOOST_SECONDS) - cue.bar, first + MAX_FLOURISH_BEATS);
    return { first, end, when: (beat) => this.cond.ctxTimeOf(tempo.timeAtBeat(cue.bar + beat)) };
  }

  /**
   * HEI-HEI-HEI, one syllable per beat, for the length of the boost.
   */
  _chant(songTime, cue) {
    this._stopFlourish('galera');
    const flourish = this._flourish(songTime, cue);
    if (!flourish) return;
    const { first, end } = flourish;

    // One stand for both bois. Caprichoso's rides a little brighter than Garantido's.
    const rate = this.side === 'garantido' ? 1 : 1.03;
    for (let beat = first; beat < end; beat++) {
      const s = this.audio.play('hei', {
        stem: 'fx',
        gain: HEI_GAIN,
        rate,
        dry: true,       // the recording has its own arena, and an echo on top blurs the word
        when: flourish.when(beat) - HEI_LEAD / rate,
      });
      if (s) this._chantSources.push(s);
    }
    this.chantUntil = this.chart.tempo.timeAtBeat(cue.bar + Math.ceil(end) - 1) + 0.3;
  }

  /** The apito marking the beat, for the length of the boost. */
  _whistle(songTime, cue) {
    this._stopFlourish('apito');
    const flourish = this._flourish(songTime, cue);
    if (!flourish) return;
    const lastBar = Math.floor((flourish.end - 2) / 4) * 4;     // the last one the final call fits in

    for (let step = flourish.first * 4; step < (lastBar + 4) * 4; step++) {
      const phrase = step < lastBar * 4 ? APITO_CALL : APITO_CLOSE;
      const blow = APITO_BLOWS[phrase[((step % 16) + 16) % 16]];
      if (!blow) continue;
      const s = this.audio.play(blow.sample, {
        stem: 'fx',
        gain: blow.gain * (0.92 + Math.random() * 0.16),
        dry: true,       // past the slapback, whose tail would fill the gaps that make this a rhythm
        when: flourish.when(step / 4) - APITO_ATTACK,
      });
      if (s) this._whistleSources.push(s);
    }
  }

  get boostActive() { return this.boostUntil > 0; }

  /**
   * How much of the live boost is left, 1 at the instant it is banked falling
   * linearly to 0 as it expires, and exactly 0 when nothing is running.
   *
   * Measured against the span actually won (boostStart..boostUntil) rather than
   * a hardcoded BOOST_SECONDS, so a re-bank reads as a full ring the frame it
   * lands. Clamped because the HUD samples this a frame or two after update()
   * has decided the boost is over, and a negative sweep would draw backwards.
   *
   * @param {number} songTime
   * @returns {number} 0..1
   */
  boostFrac(songTime) {
    if (!this.boostUntil) return 0;
    const span = this.boostUntil - this.boostStart;
    if (!(span > 0)) return 0;
    return Math.max(0, Math.min(1, (this.boostUntil - songTime) / span));
  }
}
