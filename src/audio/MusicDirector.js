/**
 * ============================================================================
 *  MUSIC DIRECTOR — section cues on the audio clock
 * ============================================================================
 *
 *  This used to be a band. It carried groove tables for four marujada styles,
 *  a chord parser, a procedural toada melody, a formant vowel synth for the
 *  vocal line, and a scheduler that played the arrangement out of a pitch
 *  transcription of the master.
 *
 *  Measuring that transcription is what ended it. The bass moved by a median
 *  of five semitones between consecutive notes and repeated a pitch three
 *  times in a hundred; a real bass line hammers its root and moves by a tone.
 *  A monophonic harmonic-summation pitch tracker aimed at a full band does not
 *  come back with the song, it comes back with a random walk — and the synth
 *  voices were faithfully playing it, three parts at once, seventeen notes a
 *  second. No amount of tuning the patches was going to fix the input.
 *
 *  The song is now the master recording itself, streamed as two stems by the
 *  AudioEngine and gated by the player's hands. Everything that used to be
 *  generated here has therefore been deleted rather than left switched off
 *  behind a flag: a fallback nobody would ever want to hear is not a fallback.
 *
 *  What remains is the one cue that was never musical — the whoosh across a
 *  section boundary, which is a game sound and stays.
 *
 *  Scheduling still runs off a setTimeout chain (immune to rAF throttling in a
 *  backgrounded tab) and places every event at an exact AudioContext stamp.
 */

const LOOKAHEAD = 0.32;   // seconds of audio scheduled ahead of the clock
const TICK_MS = 28;       // scheduler wake-up interval

export class MusicDirector {
  constructor(audio, conductor) {
    this.audio = audio;
    this.cond = conductor;
    this.chart = null;
    this.side = 'garantido';
    this.step = 0;          // absolute 16th index
    this._secIdx = 0;
    this._timer = 0;
    this.running = false;
  }

  load(chart) {
    this.chart = chart;
    this.side = chart.side;
    this._secIdx = 0;
  }

  start() {
    if (!this.chart) return;
    // Derive the step from the tempo map, not from a fixed step length — with
    // BPM changes a naive division lands in the wrong bar after a seek.
    const beat = this.chart.tempo.beatAtTime(this.cond.rawTime);
    this.step = Math.max(-1, Math.floor(beat * 4) - 1);
    if (!isFinite(this.step)) this.step = -1;
    this._secIdx = 0;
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
    this._timer = setTimeout(this._loop, TICK_MS);
  };

  _sectionAt(beat) {
    const secs = this.chart.sections;
    if (!secs || !secs.length) return null;
    let i = this._secIdx;
    while (i < secs.length - 1 && secs[i + 1].beat <= beat) i++;
    while (i > 0 && secs[i].beat > beat) i--;
    this._secIdx = i;
    return secs[i];
  }

  _scheduleStep(step, songTime) {
    const when = this.cond.ctxTimeOf(songTime);
    if (when < this.audio.now - 0.02) return;

    const beat = step / 4;
    const sec = this._sectionAt(beat);
    if (!sec) return;

    // Only on the downbeat of a section that is actually going somewhere.
    if (beat === sec.beat && sec.energy >= 2) {
      this.audio.play('impact', { when, gain: 0.32, stem: 'fx', dry: true });
    }
  }
}
