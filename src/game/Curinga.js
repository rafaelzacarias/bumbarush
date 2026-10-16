/**
 * ============================================================================
 *  CURINGA — the wildcard pads
 * ============================================================================
 *
 *  Two contextual FX the player fires by hand:
 *
 *    APITO  — the pea whistle that calls the bateria. On cue it does not blow
 *             once: it keeps a marching figure going — one long call answered
 *             by two short ones, every two beats — for as long as the
 *             multiplier it just banked lasts.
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

export const FX_LIST = ['apito', 'galera'];

const CUE_LEAD = 1.25;       // seconds of "get ready" glow before the cue
const OFFCUE_LOCK = 1.15;    // pad cooldown after a wasted press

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
 * the whistle are laid on the song's beat grid from the next whole beat until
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
 * The apito's figure, in beats from the start of each cycle: one long call
 * answered by two short ones. A blast on every beat for sixteen beats is not a
 * call, it is a smoke alarm — the gap is what makes it read as rhythm.
 *
 * `dur` matters as much as the spacing. The raw sample runs 0.62 s, which is a
 * whole beat at 96 bpm, so at full length each blast ran into the next and the
 * figure smeared into one continuous tone. Clipped to roughly a third of that
 * (with a release, or the cut clicks) the rhythm survives and there is air
 * between the blasts for the bateria to come through.
 */
const APITO_FIGURE = [
  { beat: 0.0, gain: 1.00, rate: 0.99, dur: 0.26 },
  { beat: 1.0, gain: 0.52, rate: 1.28, dur: 0.15 },
  { beat: 1.5, gain: 0.52, rate: 1.28, dur: 0.15 },
];
const APITO_CYCLE = 2;       // beats per repeat of the figure
const APITO_GAIN = 0.38;     // per blast; a whistle is peaky and this repeats two dozen times
                             // (10 s at 96 bpm = 16 beats = 8 cycles x 3 blasts)

/**
 * Where the recorded shout is actually heard, relative to the file's start.
 *
 * The chant sample opens at roughly half level — the crowd it was cut from
 * never goes silent between shouts — so played into silence it is audible
 * almost immediately, and only its 10 ms entry separates the first sample from
 * the onset. Measured, not guessed: an earlier cut sat at 17 ms and fired five
 * HEIs audibly behind the beat.
 */
const HEI_ATTACK = 0.006;

/**
 * Chant level, against the backing stem's 0.82.
 *
 * This was briefly pushed to 0.72 to make the galera louder, and that made it
 * worse rather than louder: the sample runs 460 ms against a 612 ms beat, so at
 * that level sixteen of them plus their second throat and the slapback tail
 * never cleared each other, and the limiter rode the whole mix down by 3.8 dB
 * to hold them. The gaps filled in and "HEI HEI HEI" turned into one flat
 * roar. Back to the level that reads as separate shouts — loudness here comes
 * from the gaps, not the gain.
 */
const HEI_GAIN = 0.34;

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
      if (Math.abs(c.time - songTime) <= c.window) return c;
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
      if (Math.abs(dt) <= c.window) this.cueHot[c.fx] = true;
    }

    if (this.boostUntil && songTime > this.boostUntil) {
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

    this._playFX(fx, onCue, mult, songTime);
    this.scoring.curinga(mult, onCue);
    this.onFire?.(fx, onCue, mult, cue);
    return { onCue, mult };
  }

  _playFX(fx, onCue, mult, songTime) {
    const a = this.audio;
    const gain = onCue ? 0.95 : 0.62;
    if (fx === 'apito') {
      if (onCue) {
        // A short chirp acknowledges the press; the figure itself starts on the
        // next beat, and a pad that stays silent until then feels dead.
        a.play('apito', { stem: 'fx', gain: gain * 0.45, rate: 1.5 });
        this._whistle(songTime);
      } else {
        a.play('apito', { stem: 'fx', gain: gain * 0.9, rate: 0.98 + Math.random() * 0.05 });
      }
    } else {
      if (onCue) {
        // The whoosh is the acknowledgement: the chant itself waits for the
        // next beat, and a press that makes no sound until then feels dead.
        a.play('impact', { stem: 'fx', gain: 0.55, dry: true });
        this._chant(songTime);
      } else {
        a.play(this.side === 'garantido' ? 'grito' : 'gritoHi', { stem: 'fx', gain });
      }
    }
    if (onCue) a.riser(0.35);
  }

  /**
   * The beat grid a flourish is scheduled on: from the next whole beat until
   * the multiplier just banked runs out.
   *
   * It starts on the next beat rather than the nearest, because a flourish that
   * begins a hair late reads as the crowd dragging — and it is placed at exact
   * context times off the chart's own tempo map, the same way the backing is,
   * so it lands on the song's grid rather than on the millisecond the thumb
   * came down.
   *
   * @returns {{tempo:object, beat:number, beats:number}|null}
   */
  _flourishGrid(songTime) {
    const tempo = this.chart?.tempo;
    if (!tempo || !this.cond) return null;
    let beat = Math.round(tempo.beatAtTime(songTime));
    if (tempo.timeAtBeat(beat) < songTime + 0.04) beat += 1;
    const until = songTime + BOOST_SECONDS;
    let beats = 0;
    while (beats < MAX_FLOURISH_BEATS && tempo.timeAtBeat(beat + beats) < until) beats++;
    return { tempo, beat, beats: Math.max(1, beats) };
  }

  /**
   * HEI-HEI-HEI, one syllable per beat, for the length of the boost.
   */
  _chant(songTime) {
    this._stopFlourish('galera');
    const grid = this._flourishGrid(songTime);
    if (!grid) return;
    const { tempo, beat, beats } = grid;

    // One recording, two throats: the boi's own side sings it straight and the
    // second voice is pitched off it, rather than keeping a separate sample per
    // side. Caprichoso rides a little brighter than Garantido.
    const lead = this.side === 'garantido' ? 1.0 : 1.055;
    for (let i = 0; i < beats; i++) {
      const when = this.cond.ctxTimeOf(tempo.timeAtBeat(beat + i)) - HEI_ATTACK;
      const s1 = this.audio.play('hei', { stem: 'fx', gain: HEI_GAIN, rate: lead * (0.995 + (i % 3) * 0.008), when });
      // A second throat, quieter, a few milliseconds behind and slightly flat.
      // A stand does not arrive together; sample-locking it sounds like one man
      // with a megaphone.
      const s2 = this.audio.play('hei', { stem: 'fx', gain: HEI_GAIN * 0.45, rate: lead * 0.955, when: when + 0.026 });
      if (s1) this._chantSources.push(s1);
      if (s2) this._chantSources.push(s2);
    }
    this.chantUntil = tempo.timeAtBeat(beat + beats - 1) + 0.3;
  }

  /**
   * The apito's marching figure, repeated for the length of the boost.
   */
  _whistle(songTime) {
    this._stopFlourish('apito');
    const grid = this._flourishGrid(songTime);
    if (!grid) return;
    const { tempo, beat, beats } = grid;

    for (let cycle = 0; cycle < beats; cycle += APITO_CYCLE) {
      for (const hit of APITO_FIGURE) {
        const off = cycle + hit.beat;
        if (off >= beats) break;
        const when = this.cond.ctxTimeOf(tempo.timeAtBeat(beat + off));
        const s = this.audio.play('apito', {
          stem: 'fx',
          gain: APITO_GAIN * hit.gain,
          // a hair of detune per blast: a real whistle is never twice the same
          rate: hit.rate * (0.995 + Math.random() * 0.012),
          duration: hit.dur,
          release: 0.055,
          /* Dry. Clipping the sample to 260 ms did almost nothing on its own,
             because the fx bus feeds a slapback with 0.28 of feedback and the
             tail measured 1165 ms — four times the blast, and long enough to
             still be sounding when the next one lands. A figure only reads as
             rhythm if it stops between hits, so these bypass the delay; the
             single off-cue blast still takes it, where the space flatters it. */
          dry: true,
          when,
        });
        if (s) this._whistleSources.push(s);
      }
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
