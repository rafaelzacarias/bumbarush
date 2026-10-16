import { clamp } from '../core/MathUtils.js';

/**
 * ============================================================================
 *  LYRIC BAR — karaoke line at the foot of the screen
 * ============================================================================
 *
 *  Shows the line being sung with each syllable lighting up as it lands, plus
 *  the next line dimmed underneath so the player can breathe ahead of it.
 *
 *  Performance notes, because this runs inside the 16.67 ms budget:
 *   • The DOM is rebuilt ONLY when the line changes — a handful of times per
 *     song. Per-frame work is toggling one class on one <span>.
 *   • Syllable highlighting is a class swap, not a style write, so it is a
 *     compositor job rather than a style recalculation of the whole bar.
 *   • `pointer-events: none` throughout: the bar sits over the lane touch
 *     strip and must never eat a tap.
 *   • Hidden entirely when a chart has no vocal line, so custom or legacy
 *     charts without lyrics cost nothing at all.
 */
export class LyricBar {
  constructor(root = document) {
    this.el = root.getElementById('lyric-bar');
    this.cur = root.getElementById('lyric-cur');
    this.next = root.getElementById('lyric-next');
    this.lines = [];
    this.cursor = 0;
    this._lineIdx = -1;
    this._sylIdx = -1;
    this._spans = [];
    this._enabled = false;
  }

  setChart(chart) {
    this.lines = chart?.lyricLines || [];
    this._enabled = this.lines.length > 0;
    this.reset();
    this.el.classList.toggle('hidden', !this._enabled);
  }

  reset() {
    this.cursor = 0;
    this._lineIdx = -1;
    this._sylIdx = -1;
    this._lastOpacity = -1;
    this._spans = [];
    this.cur.textContent = '';
    this.next.textContent = '';
    this.el.classList.remove('active');
    this.el.classList.remove('current-only', 'lyric-tight');
  }

  resize() {
    if (this._lineIdx >= 0) this._fitLayout();
  }

  /** @param {number} t song time in seconds */
  update(t) {
    if (!this._enabled) return;
    const lines = this.lines;

    // advance a cursor rather than scanning: lines are sorted and time is monotonic
    while (this.cursor < lines.length - 1 && t >= lines[this.cursor].holdUntil) this.cursor++;
    while (this.cursor > 0 && t < lines[this.cursor - 1].holdUntil) this.cursor--;

    const line = lines[this.cursor];
    // show a line a little before it starts so there is time to read it
    const LEAD = 1.6;
    const visible = line && t >= line.startTime - LEAD && t < line.holdUntil;
    const idx = visible ? this.cursor : -1;

    if (idx !== this._lineIdx) {
      this._lineIdx = idx;
      this._sylIdx = -1;
      this._rebuild(idx);
    }
    if (idx < 0) return;

    // which syllable is sounding now
    const syl = line.syllables;
    let s = this._sylIdx;
    while (s + 1 < syl.length && t >= syl[s + 1].time) s++;
    while (s >= 0 && t < syl[s].time) s--;
    if (s !== this._sylIdx) {
      if (this._sylIdx >= 0 && this._spans[this._sylIdx]) {
        this._spans[this._sylIdx].className = 'ly-done';
      }
      if (s >= 0 && this._spans[s]) this._spans[s].className = 'ly-on';
      this._sylIdx = s;
    }

    // gentle lead-in fade so the line arrives rather than pops
    const lead = Math.round(clamp((t - (line.startTime - LEAD)) / 0.45, 0, 1) * 100) / 100;
    if (lead !== this._lastOpacity) {
      this._lastOpacity = lead;
      this.el.style.opacity = lead.toFixed(2);
    }
  }

  _rebuild(idx) {
    this._spans = [];
    if (idx < 0) {
      this.el.classList.remove('active');
      this.el.classList.remove('current-only', 'lyric-tight');
      this.cur.textContent = '';
      this.next.textContent = '';
      return;
    }
    this.el.classList.add('active');

    const line = this.lines[idx];
    const frag = document.createDocumentFragment();
    for (const s of line.syllables) {
      const span = document.createElement('span');
      span.textContent = s.text;
      frag.appendChild(span);
      this._spans.push(span);
    }
    this.cur.replaceChildren(frag);

    const nxt = this.lines[idx + 1];
    this.next.textContent = nxt ? nxt.syllables.map((s) => s.text).join('') : '';
    this._fitLayout();
  }

  _fitLayout() {
    this.el.classList.remove('current-only', 'lyric-tight');
    let lines = this._currentLineCount();
    if (lines <= 2) return;
    this.el.classList.add('current-only');
    if (lines > 3) {
      this.el.classList.add('lyric-tight');
      lines = this._currentLineCount();
    }
  }

  _currentLineCount() {
    const tops = [];
    for (const span of this._spans) {
      const rect = span.getBoundingClientRect();
      if (!rect.width || !rect.height) continue;
      if (!tops.some((top) => Math.abs(top - rect.top) < 1)) tops.push(rect.top);
    }
    return tops.length;
  }
}
