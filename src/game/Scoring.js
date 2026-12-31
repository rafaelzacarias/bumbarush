import { GRADE } from './Judge.js';
import { clamp } from '../core/MathUtils.js';
import { t } from '../core/I18n.js';

/**
 * SCORING + GALERA METER
 *
 *  The Galera (crowd) meter replaces a health bar. It is not just a fail state:
 *  it drives the percussion low-pass, the arrangement intensity, the crowd
 *  animation and the lighting. Letting it fall is audible and visible long
 *  before it is fatal — which is the point. In Parintins you do not lose on
 *  points, you lose the crowd.
 */

const BASE = [305, 205, 105, 0];      // PERFECT / GREAT / GOOD / MISS
const GALERA = [1.35, 0.85, 0.28, -4.2];
const ACC_WEIGHT = [1, 0.68, 0.32, 0];

/**
 * What a stroke the chart never asked for costs. See strayTap() for the whole
 * argument; the short version is that STRAY_POINTS sits between GOOD (105) and
 * GREAT (205) so that a blind extra tap can never pay for itself, and that
 * STRAY_GALERA is lighter than a MISS (-4.2) because an extra stroke over a
 * bateria that is still playing is sloppy, while a missed one is a hole.
 */
const STRAY_POINTS = 180;
const STRAY_GALERA = -2.6;

export const COMBO_STEPS = [
  { at: 0, mult: 1 },
  { at: 10, mult: 2 },
  { at: 25, mult: 3 },
  { at: 50, mult: 4 },
  { at: 100, mult: 6 },
];

/** The marks, best first. `clean` asks for a run without a single miss. */
export const RANKS = [
  { rank: '10.0', acc: 0.97, clean: true, title: 'rank.madeHistory' },
  { rank: '9.9', acc: 0.94, title: 'rank.crowdRoared' },
  { rank: '9.8', acc: 0.88, title: 'rank.solidBeat' },
  { rank: '9.7', acc: 0.78, title: 'rank.heldRhythm' },
  { rank: '9.5', acc: 0.65, title: 'rank.loose' },
  { rank: '9.3', acc: 0.5, title: 'rank.fellApart' },
  { rank: '9.0', acc: 0, title: 'rank.crowdCooled' },
];

export class Scoring {
  constructor() {
    this.gentle = false;      // a slip costs one step of the multiplier, not all of it
    this.noFail = false;      // the crowd can go cold, but the show goes on
    this.reset();
  }

  reset() {
    this.score = 0;
    this.displayScore = 0;
    this.combo = 0;           // hits in a row, whatever the multiplier does
    this.climb = 0;           // where the multiplier stands on COMBO_STEPS
    this.wideTiming = false;  // the wider windows were on at some point of this run
    this.rescued = false;     // the crowd went cold and noFail kept the run alive
    this.maxCombo = 0;
    this.counts = [0, 0, 0, 0];
    this.totalJudged = 0;
    this.strays = 0;          // presses that landed on nothing — NOT a chart note
    this.accSum = 0;
    this.galera = 62;
    this.fever = false;
    this.feverT = 0;
    this.curingaMult = 1;
    this.curingaHits = 0;
    this.holdTicks = 0;
    this.rollTicks = 0;
    this.lastDeltaMs = 0;
    this._deltaBuf = this._deltaBuf || new Float32Array(240);
    this._deltaCount = 0;
    this._deltaHead = 0;
    this.deltaHistory = [];
  }

  get _step() {
    let i = 0;
    while (i + 1 < COMBO_STEPS.length && this.climb >= COMBO_STEPS[i + 1].at) i++;
    return i;
  }

  get comboMult() { return COMBO_STEPS[this._step].mult; }

  /** How far the climb is from this step to the next, 0..1. Full at the top. */
  get stepFrac() {
    const i = this._step, next = COMBO_STEPS[i + 1];
    return next ? (this.climb - COMBO_STEPS[i].at) / (next.at - COMBO_STEPS[i].at) : 1;
  }

  /** Hits left until the next step, 0 at the top. */
  get hitsToNext() {
    const next = COMBO_STEPS[this._step + 1];
    return next ? next.at - this.climb : 0;
  }

  /** What the multiplier will be there, with the wildcard and the fever of right now. */
  get nextMultiplier() {
    const next = COMBO_STEPS[this._step + 1];
    return next ? (this.multiplier / this.comboMult) * next.mult : 0;
  }

  /** Helped along by an option, so not to be compared with a run that was not. */
  get assisted() { return this.wideTiming || this.rescued; }

  get multiplier() { return this.comboMult * this.curingaMult * (this.fever ? 1.5 : 1); }

  get accuracy() {
    return this.totalJudged ? this.accSum / this.totalJudged : 0;
  }

  /** For the player to read: never rounded up to a mark the run missed. */
  get accuracyPct() { return Math.floor(this.accuracy * 1000 + 1e-6) / 10; }

  /** @returns {number} points awarded */
  judge(grade, deltaMs, big) {
    this.counts[grade]++;
    this.totalJudged++;
    this.accSum += ACC_WEIGHT[grade];
    this.lastDeltaMs = deltaMs;
    if (grade !== GRADE.MISS) {
      const idx = this._deltaHead;
      this._deltaBuf[idx] = deltaMs;
      this._deltaHead = (idx + 1) % 240;
      if (this._deltaCount < 240) {
        this._deltaCount++;
        this.deltaHistory.push(deltaMs);
      } else {
        this.deltaHistory[idx] = deltaMs;
      }
    }

    if (grade === GRADE.MISS) this._slip();
    else {
      this.combo++;
      this.climb++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    }

    const pts = Math.round(BASE[grade] * this.multiplier * (big ? 1.35 : 1));
    this.score += pts;

    const dg = GALERA[grade] * (big ? 1.25 : 1);
    this.galera = clamp(this.galera + dg, 0, 100);
    this._updateFever();
    return pts;
  }

  /**
   * A miss, a stray tap or a hold let go. On hard it takes everything. On normal it takes
   * one step of the multiplier and leaves the wildcard alone: one slip late in a run
   * should not feel like the end of it. Slips in a row still walk it down to ×1.
   */
  _slip() {
    this.combo = 0;
    if (this.gentle) {
      this.climb = COMBO_STEPS[Math.max(0, this._step - 1)].at;
      return;
    }
    this.climb = 0;
    this.curingaMult = 1;
    this.fever = false;
  }

  /**
   * A stroke the chart never asked for: a pad struck with nothing under it, or
   * one struck so far from the note that the Judge refuses to grade it.
   *
   * Playing an extra note has to cost something. While it did not, a lost
   * player could hold a combo together by drumming continuously and letting the
   * assist windows catch whatever happened to line up — the exact opposite of
   * the skill this game is about. A mestre hears the stroke that should not be
   * there long before he notices one that is merely quiet.
   *
   * STRAY_POINTS (180) sits between GOOD (105) and GREAT (205), and is NOT
   * multiplied. Two things follow, and they are the whole design:
   *   • mashing can never pay. The best a blind extra tap can win is one GOOD,
   *     so the tap that lands and the tap that does not are together worth -75.
   *   • it is flat because the slip below ALREADY scales the punishment with how
   *     well the player was doing: at ×6 it costs a step that takes fifty clean
   *     notes to climb again, and on hard all of them. Billing multiplied points
   *     on top would charge the same mistake twice and a three-figure run would
   *     evaporate on one fumbled chord.
   * Measured against a real run the flat cost is deliberately small: eight
   * strays is 1440, about five clean notes — a bad bar, not a ruined chart.
   *
   * STRAY_GALERA (-2.6) is lighter than a MISS (-4.2) because the two are not
   * the same mistake. A missed note is a HOLE in the record: the drum stem
   * shuts and the bateria audibly stops. A stray is an extra stroke over a
   * bateria that is still playing. It is still never free — it takes two
   * PERFECTs (+1.35) to earn back, or six seconds of the idle bleed.
   *
   * Strays stay OUT of counts / totalJudged / accSum on purpose: those are
   * per-chart-note statistics and the results screen prints them against the
   * chart's note count. `strays` is reported separately, as its own mistake.
   *
   * @returns {number} points actually deducted — never more than were held
   */
  strayTap() {
    this.strays++;
    // The score is a scoreboard, not a debt: it must never read negative.
    const lost = Math.min(this.score, STRAY_POINTS);
    this.score -= lost;
    this._slip();
    this.galera = clamp(this.galera + STRAY_GALERA, 0, 100);
    this._updateFever();
    return lost;
  }

  /** Continuous credit while a surdo is being sustained. */
  holdTick(dt, big) {
    this.holdTicks++;
    const pts = Math.round(140 * dt * this.multiplier * (big ? 1.3 : 1));
    this.score += pts;
    this.galera = clamp(this.galera + dt * 1.4, 0, 100);
    this._updateFever();
    return pts;
  }

  bothHands(points) {
    const bonus = Math.round(points * 0.75);
    this.score += bonus;
    this.galera = clamp(this.galera + 0.7, 0, 100);
    this._updateFever();
    return bonus;
  }

  rollTick(big) {
    this.rollTicks++;
    const points = Math.round(70 * this.multiplier * (big ? 1.3 : 1));
    this.score += points;
    this.galera = clamp(this.galera + 0.22, 0, 100);
    this._updateFever();
    return points;
  }

  holdDropped() {
    this._slip();
    this.galera = clamp(this.galera - 3.0, 0, 100);
    this._updateFever();
    this.counts[GRADE.MISS]++;
    this.totalJudged++;
  }

  curinga(mult, onCue) {
    if (onCue) {
      this.curingaHits++;
      this.curingaMult = Math.max(this.curingaMult, mult);
      this.galera = clamp(this.galera + 6, 0, 100);
      this.score += Math.round(500 * mult);
    } else {
      this.galera = clamp(this.galera - 1.2, 0, 100);
    }
    this._updateFever();
  }

  clearCuringaMult() { this.curingaMult = 1; }

  _updateFever() {
    const wasFever = this.fever;
    this.fever = this.galera >= 88 && this.climb >= 20;
    if (this.fever && !wasFever) this.feverT = 0;
  }

  /** Slow bleed so parking on a plateau is not a strategy. */
  update(dt, playing) {
    if (playing) this.galera = clamp(this.galera - dt * 0.42, 0, 100);
    if (playing && this.noFail && this.galera <= 0) this.rescued = true;
    if (this.fever) this.feverT += dt;
    // score readout eases toward the real value — reads as "counting up"
    const diff = this.score - this.displayScore;
    this.displayScore += diff * Math.min(1, dt * 14) + (diff > 0 ? Math.min(diff, 1) : 0);
    if (Math.abs(this.score - this.displayScore) < 1) this.displayScore = this.score;
  }

  get galeraNorm() { return this.galera / 100; }
  get failed() { return this.galera <= 0 && !this.noFail; }

  /** Standard-deviation of hit offsets — the honest "how tight are you" number. */
  get timingSpreadMs() {
    const n = this._deltaCount;
    if (n < 4) return 0;
    const h = this._deltaBuf;
    let mean = 0;
    for (let i = 0; i < n; i++) mean += h[i];
    mean /= n;
    let sq = 0;
    for (let i = 0; i < n; i++) {
      const d = h[i] - mean;
      sq += d * d;
    }
    return Math.sqrt(sq / n);
  }

  get meanOffsetMs() {
    const n = this._deltaCount;
    if (!n) return 0;
    const h = this._deltaBuf;
    let m = 0;
    for (let i = 0; i < n; i++) m += h[i];
    return m / n;
  }

  _earned(mark) { return this.accuracy >= mark.acc && !(mark.clean && this.counts[GRADE.MISS]); }

  rank() {
    const mark = RANKS.find((m) => this._earned(m));
    return { rank: mark.rank, title: t(mark.title) };
  }

  /** The mark above the one earned and what it still asks for, or null at the top. */
  nextRank() {
    const mark = RANKS[RANKS.findIndex((m) => this._earned(m)) - 1];
    if (!mark) return null;
    return { rank: mark.rank, acc: this.accuracy < mark.acc ? mark.acc : 0, misses: mark.clean ? this.counts[GRADE.MISS] : 0, clean: !!mark.clean };
  }
}
