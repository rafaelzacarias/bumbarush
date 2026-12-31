/**
 * ============================================================================
 *  JUDGE — hit windows, note matching, thumb assist
 * ============================================================================
 *
 *  Windows were tuned against the genre, not invented:
 *    Taiko no Tatsujin  ~ ±25 / ±75 ms   (arcade drum, physical feedback)
 *    Beatstar           ~ ±45 / ±90 ms   (mobile, touch, forgiving)
 *    Cytus II           ~ ±50 / ±100 ms
 *
 *  We sit with the mobile crowd: a phone panel is 1–2 frames behind, the touch
 *  digitiser is another 10–20 ms, and thumbs are not drumsticks. A ±25 ms
 *  PERFECT would read as "broken" on a phone even when the player is accurate.
 *
 *  Swipes get a wider window because a gesture takes time to express.
 */

export const GRADE = { PERFECT: 0, GREAT: 1, GOOD: 2, MISS: 3 };
/** Debug/QA only. Everything the player reads comes from PT_LABEL in Game.js. */
export const GRADE_NAME = ['PERFECT', 'GREAT', 'GOOD', 'MISS'];

export const WINDOWS = {
  perfect: 0.048,
  great: 0.092,
  good: 0.138,
  miss: 0.185,       // beyond this the note is simply gone
  swipeBonus: 0.030, // gestures need room to be expressed
  holdRelease: 0.120, // grace when letting a hold go slightly early
};

/** For players who asked for more room: every grade reaches 40% further. */
export const WIDE_WINDOWS = {
  ...WINDOWS,
  perfect: 0.067,
  great: 0.129,
  good: 0.193,
  miss: 0.240,
  holdRelease: 0.168,
};

export class Judge {
  constructor() {
    this.chart = null;
    this.cursor = 0;
    /** @type {Array<object|null>} note currently being held per lane */
    this.activeHolds = [];
    this.assistEnabled = true;
    this.windows = WINDOWS;
    this.zoneMode = false;
    this.swipeMode = true;
  }

  setChart(chart) {
    this.chart = chart;
    this.cursor = 0;
    this.activeHolds = new Array(Math.max(2, chart.lanes)).fill(null);
  }

  reset() {
    if (!this.chart) return;
    this.cursor = 0;
    this.activeHolds.fill(null);
    for (const n of this.chart.notes) {
      n.state = 0;
      n.judgedAt = 0;
      n.grade = -1;
      n.holdScore = 0;
      n.lastTick = 0;
    }
    for (const c of this.chart.curinga) c.used = false;
  }

  /** Advance the scan cursor past everything that can no longer be hit. */
  advance(songTime) {
    const notes = this.chart.notes;
    while (this.cursor < notes.length && notes[this.cursor].time < songTime - this.windows.miss - 0.4) {
      this.cursor++;
    }
  }

  /**
   * Nearest un-judged note for this lane.
   * `xFrac` (0..1 across the screen) enables thumb assist: if the finger landed
   * within 22% of a lane border and that lane has nothing hittable but the
   * neighbour does, we take the neighbour. This kills the single most common
   * mobile complaint — "I hit it and it said miss" — without letting a lazy tap
   * clear two lanes at once.
   */
  findCandidate(lane, time, xFrac = -1) {
    const notes = this.chart.notes;
    const zoneMode = this.zoneMode;
    let best = null;
    let bestAbs = Infinity;

    const scan = (ln, penalty) => {
      for (let i = this.cursor; i < notes.length; i++) {
        const n = notes[i];
        const d = n.time - time;
        if (d > this.windows.miss + this.windows.swipeBonus) break;
        if ((zoneMode ? n.zone : n.lane) !== ln || n.state !== 0) continue;
        const w = n.type === 'swipe' && this.swipeMode ? this.windows.miss + this.windows.swipeBonus : this.windows.miss;
        const abs = Math.abs(d) + penalty;
        if (Math.abs(d) <= w && abs < bestAbs) { bestAbs = abs; best = n; }
      }
    };

    scan(lane, 0);
    if (!best && !zoneMode && this.assistEnabled && xFrac >= 0) {
      const lanes = this.chart.lanes;
      const inLane = xFrac * lanes - lane;      // 0..1 position inside the lane
      if (inLane < 0.22 && lane > 0) scan(lane - 1, 0.020);
      else if (inLane > 0.78 && lane < lanes - 1) scan(lane + 1, 0.020);
    }
    return best;
  }

  gradeFor(delta, isSwipe) {
    const a = Math.abs(delta);
    const b = isSwipe ? this.windows.swipeBonus : 0;
    if (a <= this.windows.perfect + b) return GRADE.PERFECT;
    if (a <= (this.zoneMode ? this.windows.good : this.windows.great) + b) return GRADE.GREAT;
    if (a <= this.windows.good + b) return GRADE.GOOD;
    return GRADE.MISS;
  }

  /** Notes that have aged out without being touched. Returns them via cb. */
  collectMisses(songTime, cb) {
    const notes = this.chart.notes;
    for (let i = this.cursor; i < notes.length; i++) {
      const n = notes[i];
      if (n.time > songTime - this.windows.miss) break;
      if (n.state !== 0) continue;
      const w = n.type === 'swipe' && this.swipeMode ? this.windows.miss + this.windows.swipeBonus : this.windows.miss;
      if (songTime - n.time > w) {
        n.state = 2;
        n.grade = GRADE.MISS;
        n.judgedAt = songTime;
        cb(n);
      }
    }
  }

  /** How far into the future the highway currently has anything to show. */
  nextNoteTime(songTime) {
    const notes = this.chart.notes;
    for (let i = this.cursor; i < notes.length; i++) {
      if (notes[i].time >= songTime) return notes[i].time;
    }
    return Infinity;
  }
}
