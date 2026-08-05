import { GRADE } from './Judge.js';
import { clamp } from '../core/MathUtils.js';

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

export const COMBO_STEPS = [
  { at: 0, mult: 1 },
  { at: 10, mult: 2 },
  { at: 25, mult: 3 },
  { at: 50, mult: 4 },
  { at: 100, mult: 6 },
];

export class Scoring {
  constructor() { this.reset(); }

  reset() {
    this.score = 0;
    this.displayScore = 0;
    this.combo = 0;
    this.maxCombo = 0;
    this.counts = [0, 0, 0, 0];
    this.totalJudged = 0;
    this.accSum = 0;
    this.galera = 62;
    this.fever = false;
    this.feverT = 0;
    this.curingaMult = 1;
    this.curingaHits = 0;
    this.holdTicks = 0;
    this.lastDeltaMs = 0;
    this.deltaHistory = [];
  }

  get comboMult() {
    let m = 1;
    for (const s of COMBO_STEPS) if (this.combo >= s.at) m = s.mult;
    return m;
  }

  get multiplier() { return this.comboMult * this.curingaMult * (this.fever ? 1.5 : 1); }

  get accuracy() {
    return this.totalJudged ? this.accSum / this.totalJudged : 0;
  }

  /** @returns {number} points awarded */
  judge(grade, deltaMs, big) {
    this.counts[grade]++;
    this.totalJudged++;
    this.accSum += ACC_WEIGHT[grade];
    this.lastDeltaMs = deltaMs;
    if (grade !== GRADE.MISS) {
      this.deltaHistory.push(deltaMs);
      if (this.deltaHistory.length > 240) this.deltaHistory.shift();
    }

    if (grade === GRADE.MISS) {
      this.combo = 0;
      this.curingaMult = 1;
      this.fever = false;
    } else {
      this.combo++;
      if (this.combo > this.maxCombo) this.maxCombo = this.combo;
    }

    const pts = Math.round(BASE[grade] * this.multiplier * (big ? 1.35 : 1));
    this.score += pts;

    const dg = GALERA[grade] * (big ? 1.25 : 1);
    this.galera = clamp(this.galera + dg, 0, 100);
    this._updateFever();
    return pts;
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

  holdDropped() {
    this.combo = 0;
    this.curingaMult = 1;
    this.fever = false;
    this.galera = clamp(this.galera - 3.0, 0, 100);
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
    this.fever = this.galera >= 88 && this.combo >= 20;
    if (this.fever && !wasFever) this.feverT = 0;
  }

  /** Slow bleed so parking on a plateau is not a strategy. */
  update(dt, playing) {
    if (playing) this.galera = clamp(this.galera - dt * 0.42, 0, 100);
    if (this.fever) this.feverT += dt;
    // score readout eases toward the real value — reads as "counting up"
    const diff = this.score - this.displayScore;
    this.displayScore += diff * Math.min(1, dt * 14) + (diff > 0 ? Math.min(diff, 1) : 0);
    if (Math.abs(this.score - this.displayScore) < 1) this.displayScore = this.score;
  }

  get galeraNorm() { return this.galera / 100; }
  get failed() { return this.galera <= 0; }

  /** Standard-deviation of hit offsets — the honest "how tight are you" number. */
  get timingSpreadMs() {
    const h = this.deltaHistory;
    if (h.length < 4) return 0;
    let mean = 0;
    for (const v of h) mean += v;
    mean /= h.length;
    let sq = 0;
    for (const v of h) sq += (v - mean) * (v - mean);
    return Math.sqrt(sq / h.length);
  }

  get meanOffsetMs() {
    const h = this.deltaHistory;
    if (!h.length) return 0;
    let m = 0;
    for (const v of h) m += v;
    return m / h.length;
  }

  rank() {
    const acc = this.accuracy;
    const missRate = this.counts[GRADE.MISS] / Math.max(1, this.totalJudged);
    if (acc >= 0.97 && missRate === 0) return { rank: 'SS', title: 'APOTEOSE' };
    if (acc >= 0.94) return { rank: 'S', title: 'ARREPIOU A GALERA' };
    if (acc >= 0.88) return { rank: 'A', title: 'BATUQUE FIRME' };
    if (acc >= 0.78) return { rank: 'B', title: 'SEGUROU O REPIQUE' };
    if (acc >= 0.65) return { rank: 'C', title: 'FALTOU LIGA' };
    if (acc >= 0.5) return { rank: 'D', title: 'DESANDOU' };
    return { rank: 'E', title: 'A GALERA ESFRIOU' };
  }
}
