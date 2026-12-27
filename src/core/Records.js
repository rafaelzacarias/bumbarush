const KEY = 'bumba.records.v1';

/** Scores only compare on the same chart, played the same way. */
const slot = ({ songId, difficulty, playStyle }) => [
  songId,
  difficulty === 'hard' ? 'hard' : 'normal',
  playStyle === 'bateria' ? 'bateria' : 'classic',
].join('.');

const valid = (r) => Number.isFinite(r?.score) && r.score > 0 && Number.isFinite(parseFloat(r.rank));

/** The player's best score and best mark on every chart, kept on this device. */
export class RecordBook {
  constructor(storage) {
    this._storage = storage;
    this._book = {};
    try { this._book = JSON.parse(storage?.getItem(KEY)) || {}; } catch { /* unreadable or blocked: start empty */ }
  }

  /** @returns {{score:number, rank:string}|null} */
  best(run) {
    const best = this._book[slot(run)];
    return valid(best) ? best : null;
  }

  /**
   * Score and mark are kept apart: a cleaner run can earn fewer points.
   * @returns {{previous:object|null, isRecord:boolean}} isRecord speaks of the score
   */
  save(run) {
    const previous = this.best(run);
    if (!valid(run)) return { previous, isRecord: false };
    const isRecord = run.score > (previous?.score ?? 0);
    const rank = previous && parseFloat(previous.rank) >= parseFloat(run.rank) ? previous.rank : run.rank;
    if (isRecord || rank !== previous?.rank) {
      this._book[slot(run)] = { score: isRecord ? run.score : previous.score, rank };
      try { this._storage?.setItem(KEY, JSON.stringify(this._book)); } catch { /* full or blocked: lasts for this visit */ }
    }
    return { previous, isRecord };
  }
}

function deviceStorage() {
  try { return globalThis.localStorage; } catch { return null; }
}

export const records = new RecordBook(deviceStorage());