/**
 * ============================================================================
 *  CURINGA — the wildcard pads
 * ============================================================================
 *
 *  Three contextual FX the player fires by hand:
 *
 *    APITO  — the pea whistle that calls the bateria. Cuts everything.
 *    GALERA — the stand answers. On cue it does not shout once: it starts the
 *             torcida chanting HEI-HEI-HEI-HEI-HEI, one syllable per beat off
 *             the song's own tempo map, and the whole galera jumps in unison
 *             behind it. Nobody answers from the other side — the rival is
 *             sitting this toada out and it stays sitting.
 *    RIFF   — the guitar / charango chop that marks a turnaround.
 *
 *  The chart marks *cue beats*. Hit a pad inside its cue window and you bank a
 *  ×2 or ×4 multiplier for the next stretch; the pads glow gold when a cue is
 *  incoming so this is a rhythm decision, not a mash. Firing off-cue still
 *  plays the sound (it should always feel good to hit) but costs a sliver of
 *  Galera and locks the pad briefly, so spamming is strictly worse than timing.
 */

export const FX_LIST = ['apito', 'galera', 'riff'];

const CUE_LEAD = 1.25;       // seconds of "get ready" glow before the cue
const OFFCUE_LOCK = 1.15;    // pad cooldown after a wasted press
const BOOST_SECONDS = 7.5;   // how long a banked multiplier lasts
const CHANT_BEATS = 5;       // HEI HEI HEI HEI HEI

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
 * It is a crowd answering the song from the terraces, not a vocal booth in
 * front of it, so it stays clearly under the record — and it is a peaky,
 * close-mic'd shout, which reads far louder than its numbers suggest.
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
    this.lockUntil = { apito: 0, galera: 0, riff: 0 };
    this.boostUntil = 0;
    this.boostMult = 1;
    this.cueState = { apito: 0, galera: 0, riff: 0 }; // 0..1 proximity glow
    this.cueHot = { apito: false, galera: false, riff: false }; // inside the scoring window
    this.chantUntil = 0;  // song time the crowd is chanting until
    this.onFire = null;   // (fx, onCue, mult, cue)
  }

  setChart(chart) {
    this.chart = chart;
    this.side = chart.side;
    this.reset();
  }

  reset() {
    this.cursor = 0;
    this.boostUntil = 0;
    this.boostMult = 1;
    this.chantUntil = 0;
    for (const k of FX_LIST) { this.lockUntil[k] = 0; this.cueState[k] = 0; this.cueHot[k] = false; }
    if (this.chart) for (const c of this.chart.curinga) c.used = false;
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
      a.play('apito', { stem: 'fx', gain: gain * 0.9, rate: 0.98 + Math.random() * 0.05 });
      if (onCue) a.play('apito', { stem: 'fx', gain: gain * 0.35, rate: 1.5, when: a.now + 0.13 });
    } else if (fx === 'galera') {
      if (onCue) {
        // The whoosh is the acknowledgement: the chant itself waits for the
        // next beat, and a press that makes no sound until then feels dead.
        a.play('impact', { stem: 'fx', gain: 0.55, dry: true });
        this._chant(songTime);
      } else {
        a.play(this.side === 'garantido' ? 'grito' : 'gritoHi', { stem: 'fx', gain });
      }
    } else {
      a.play(this.side === 'garantido' ? 'riffRed' : 'riffBlue', { stem: 'fx', gain: gain * 0.95 });
      if (onCue && mult >= 4) {
        a.play(this.side === 'garantido' ? 'riffBlue' : 'riffRed', { stem: 'fx', gain: 0.4, when: a.now + 0.09, rate: 1.005 });
      }
    }
    if (onCue) a.riser(0.35);
  }

  /**
   * HEI-HEI-HEI-HEI-HEI, one syllable per beat.
   *
   * Scheduled off the chart's own tempo map and placed at exact context times,
   * the same way the backing is: the crowd is answering the song, so it lands
   * on the song's grid rather than on the millisecond the thumb came down.
   *
   * It starts on the nearest beat, or the next one if that beat has already
   * gone — a chant that begins a hair late reads as the crowd dragging, and a
   * whole beat of silence reads as a bug.
   */
  _chant(songTime) {
    const tempo = this.chart?.tempo;
    if (!tempo || !this.cond) return;

    let beat = Math.round(tempo.beatAtTime(songTime));
    if (tempo.timeAtBeat(beat) < songTime + 0.04) beat += 1;

    // One recording, two throats: the boi's own side sings it straight and the
    // second voice is pitched off it, rather than keeping a separate sample per
    // side. Caprichoso rides a little brighter than Garantido.
    const lead = this.side === 'garantido' ? 1.0 : 1.055;
    for (let i = 0; i < CHANT_BEATS; i++) {
      const when = this.cond.ctxTimeOf(tempo.timeAtBeat(beat + i)) - HEI_ATTACK;
      this.audio.play('hei', { stem: 'fx', gain: HEI_GAIN, rate: lead * (0.995 + (i % 3) * 0.008), when });
      // A second throat, quieter, a few milliseconds behind and slightly flat.
      // A stand does not arrive together; sample-locking it sounds like one man
      // with a megaphone.
      this.audio.play('hei', { stem: 'fx', gain: HEI_GAIN * 0.45, rate: lead * 0.955, when: when + 0.026 });
    }
    this.chantUntil = tempo.timeAtBeat(beat + CHANT_BEATS - 1) + 0.3;
  }

  get boostActive() { return this.boostUntil > 0; }
}
