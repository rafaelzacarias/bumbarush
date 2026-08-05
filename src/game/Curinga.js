/**
 * ============================================================================
 *  CURINGA — the wildcard pads
 * ============================================================================
 *
 *  Three contextual FX the player fires by hand:
 *
 *    APITO  — the pea whistle that calls the bateria. Cuts everything.
 *    GRITO  — "grito de guerra", the torcida shout. Lifts the crowd hardest.
 *    RIFF   — the guitar / charango chop that marks a turnaround.
 *
 *  The chart marks *cue beats*. Hit a pad inside its cue window and you bank a
 *  ×2 or ×4 multiplier for the next stretch; the pads glow gold when a cue is
 *  incoming so this is a rhythm decision, not a mash. Firing off-cue still
 *  plays the sound (it should always feel good to hit) but costs a sliver of
 *  Galera and locks the pad briefly, so spamming is strictly worse than timing.
 */

export const FX_LIST = ['apito', 'grito', 'riff'];

const CUE_LEAD = 1.25;       // seconds of "get ready" glow before the cue
const OFFCUE_LOCK = 1.15;    // pad cooldown after a wasted press
const BOOST_SECONDS = 7.5;   // how long a banked multiplier lasts

export class Curinga {
  constructor(audio, scoring) {
    this.audio = audio;
    this.scoring = scoring;
    this.chart = null;
    this.side = 'garantido';
    this.cursor = 0;
    this.lockUntil = { apito: 0, grito: 0, riff: 0 };
    this.boostUntil = 0;
    this.boostMult = 1;
    this.cueState = { apito: 0, grito: 0, riff: 0 }; // 0..1 proximity glow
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
    for (const k of FX_LIST) { this.lockUntil[k] = 0; this.cueState[k] = 0; }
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

    for (const k of FX_LIST) this.cueState[k] = 0;
    for (let i = this.cursor; i < cues.length; i++) {
      const c = cues[i];
      const dt = c.time - songTime;
      if (dt > CUE_LEAD) break;
      if (c.used) continue;
      if (dt < -c.window) continue;
      const glow = dt > 0 ? 1 - dt / CUE_LEAD : 1;
      if (glow > this.cueState[c.fx]) this.cueState[c.fx] = glow;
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

    this._playFX(fx, onCue, mult);
    this.scoring.curinga(mult, onCue);
    this.onFire?.(fx, onCue, mult, cue);
    return { onCue, mult };
  }

  _playFX(fx, onCue, mult) {
    const a = this.audio;
    const gain = onCue ? 0.95 : 0.62;
    if (fx === 'apito') {
      a.play('apito', { stem: 'fx', gain: gain * 0.9, rate: 0.98 + Math.random() * 0.05 });
      if (onCue) a.play('apito', { stem: 'fx', gain: gain * 0.35, rate: 1.5, when: a.now + 0.13 });
    } else if (fx === 'grito') {
      a.play(this.side === 'garantido' ? 'grito' : 'gritoHi', { stem: 'fx', gain });
      if (onCue) {
        a.play('impact', { stem: 'fx', gain: 0.55, dry: true });
        a.play(this.side === 'garantido' ? 'gritoHi' : 'grito', { stem: 'fx', gain: gain * 0.55, when: a.now + 0.05 });
      }
    } else {
      a.play(this.side === 'garantido' ? 'riffRed' : 'riffBlue', { stem: 'fx', gain: gain * 0.95 });
      if (onCue && mult >= 4) {
        a.play(this.side === 'garantido' ? 'riffBlue' : 'riffRed', { stem: 'fx', gain: 0.4, when: a.now + 0.09, rate: 1.005 });
      }
    }
    if (onCue) a.riser(0.35);
  }

  get boostActive() { return this.boostUntil > 0; }
}
