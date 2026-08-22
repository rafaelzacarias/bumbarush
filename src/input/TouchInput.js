import { clamp } from '../core/MathUtils.js';

/**
 * ============================================================================
 *  TOUCH INPUT — lowest-latency path a browser will give us
 * ============================================================================
 *
 *  Decisions that matter, and why:
 *
 *  • `pointerdown`, never `click` / `touchend`. Click waits ~300 ms on some
 *    configurations and always waits for release. We judge the instant the
 *    finger lands.
 *  • `{ passive: false }` + `touch-action: none` so the browser never holds the
 *    event back to decide whether it is a scroll gesture.
 *  • We stamp every event with `event.timeStamp` (the same clock as
 *    performance.now()), NOT the time our handler runs and definitely not the
 *    next animation frame. Judging on the frame boundary alone would inject up
 *    to 16.7 ms of fake error into every single hit.
 *  • move/up listeners live on `window` so a finger that slides off the pad
 *    still completes its hold or swipe.
 *  • Classic lanes are mapped from the full screen width, so each lane is ~25%
 *    of the display. BATERIA exposes two even larger receivers from the drum
 *    down: the left half is couro and the right half is aro.
 */

const SWIPE_DIST = 26;      // css px before a drag counts as a swipe
const BATERIA_SWIPE_DIST = 12;
const SWIPE_TIME = 260;     // ms window for the gesture
const SWIPE_VERT_BIAS = 1.15;

const KEYMAP_CLASSIC = {
  Digit1: 0, Digit2: 1, Digit3: 2, Digit4: 3,
  Numpad1: 0, Numpad2: 1, Numpad3: 2, Numpad4: 3,
  KeyD: 0, KeyF: 1, KeyJ: 2, KeyK: 3,
};
const KEYMAP_BATERIA = {
  Digit1: 0, Digit2: 0, Digit3: 1, Digit4: 1,
  Numpad1: 0, Numpad2: 0, Numpad3: 1, Numpad4: 1,
  KeyF: 0, KeyJ: 0, KeyD: 1, KeyK: 1,
};
const KEY_IDS = Object.fromEntries(
  Object.keys(KEYMAP_CLASSIC).map((code, index) => [code, -1000 - index]),
);

export class TouchInput {
  constructor(element, lanes = 4) {
    this.el = element;
    this.lanes = lanes;
    this.enabled = false;
    this.style = 'classic';
    this.swipeEnabled = true;
    this.keymap = KEYMAP_CLASSIC;
    this.zoneAt = null;

    /** @type {Map<number, object>} live pointers */
    this.pointers = new Map();
    /** how many fingers are currently down in each lane */
    this.laneHeld = new Int8Array(8);

    this.onDown = null;    // (lane, time, xFrac, pointerId)
    this.onSwipe = null;   // (lane, dir, time, pointerId)
    this.onUp = null;      // (lane, time, pointerId)

    this.stats = { taps: 0, swipes: 0, maxHandlerMs: 0, lastHandlerMs: 0 };

    this._bind();
  }

  setLanes(n) { this.lanes = n; }
  setStyle(style) {
    this.style = style === 'bateria' ? 'bateria' : 'classic';
    this.keymap = this.style === 'bateria' ? KEYMAP_BATERIA : KEYMAP_CLASSIC;
  }
  setZoneMapper(mapper) { this.zoneAt = mapper; }
  setSwipeEnabled(enabled) { this.swipeEnabled = enabled !== false; }

  enable() {
    this.enabled = true;
    this.pointers.clear();
    this.laneHeld.fill(0);
  }

  disable() {
    this.enabled = false;
    this.pointers.clear();
    this.laneHeld.fill(0);
  }

  /** Normalise a DOM timestamp into the performance.now() domain. */
  _stamp(e) {
    const ts = e.timeStamp;
    const now = performance.now();
    // Legacy WebKit hands out epoch-based timestamps for touch events.
    if (typeof ts !== 'number' || !isFinite(ts) || Math.abs(ts - now) > 4000) return now;
    return ts;
  }

  _laneOf(clientX, clientY, time) {
    const w = window.innerWidth || 1;
    const f = clamp(clientX / w, 0, 0.9999);
    if (this.style === 'bateria' && this.zoneAt) {
      return { lane: this.zoneAt(clientX, clientY, time), frac: f };
    }
    return { lane: Math.min(this.lanes - 1, (f * this.lanes) | 0), frac: f };
  }

  _bind() {
    const opts = { passive: false, capture: false };

    this._down = (e) => {
      const t0 = performance.now();
      if (!this.enabled) return;
      e.preventDefault();

      const time = this._stamp(e);
      const { lane, frac } = this._laneOf(e.clientX, e.clientY, time);
      if (lane < 0) return;
      this.pointers.set(e.pointerId, {
        lane, startX: e.clientX, startY: e.clientY,
        x: e.clientX, y: e.clientY,
        t: time, swiped: false, frac,
      });
      this.laneHeld[lane]++;
      this.stats.taps++;
      this.onDown?.(lane, time, frac, e.pointerId);

      const dt = performance.now() - t0;
      this.stats.lastHandlerMs = dt;
      if (dt > this.stats.maxHandlerMs) this.stats.maxHandlerMs = dt;
    };

    this._move = (e) => {
      if (!this.enabled) return;
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      if (this.style === 'bateria' && !this.swipeEnabled) return;
      p.x = e.clientX; p.y = e.clientY;
      if (p.swiped) return;

      const dx = e.clientX - p.startX;
      const dy = e.clientY - p.startY;
      const time = this._stamp(e);
      if (time - p.t > SWIPE_TIME) return;

      const adx = Math.abs(dx), ady = Math.abs(dy) * SWIPE_VERT_BIAS;
      const swipeDist = this.style === 'bateria' ? BATERIA_SWIPE_DIST : SWIPE_DIST;
      if (adx < swipeDist && ady < swipeDist) return;
      if (this.style === 'bateria' && p.lane !== 1) return;

      p.swiped = true;
      const dir = ady > adx ? (dy < 0 ? 'U' : 'D') : (dx < 0 ? 'L' : 'R');
      this.stats.swipes++;
      this.onSwipe?.(p.lane, dir, time, e.pointerId);
    };

    this._up = (e) => {
      const p = this.pointers.get(e.pointerId);
      if (!p) return;
      this.pointers.delete(e.pointerId);
      if (this.laneHeld[p.lane] > 0) this.laneHeld[p.lane]--;
      if (!this.enabled) return;
      this.onUp?.(p.lane, this._stamp(e), e.pointerId);
    };

    this.el.addEventListener('pointerdown', this._down, opts);
    window.addEventListener('pointermove', this._move, opts);
    window.addEventListener('pointerup', this._up, opts);
    window.addEventListener('pointercancel', this._up, opts);
    // Belt and braces: some Android WebViews still surface a synthetic
    // touchstart that scrolls if we do not eat it.
    this.el.addEventListener('touchstart', (e) => { if (this.enabled) e.preventDefault(); }, opts);
    this.el.addEventListener('contextmenu', (e) => e.preventDefault());

    this._key = (e) => {
      if (!this.enabled || e.repeat) return;
      const lane = this.keymap[e.code];
      if (lane == null || lane >= this.lanes) return;
      e.preventDefault();
      const time = this._stamp(e);
      const id = KEY_IDS[e.code];
      if (this.pointers.has(id)) return;
      this.pointers.set(id, { lane, startX: 0, startY: 0, x: 0, y: 0, t: time, swiped: false, frac: (lane + 0.5) / this.lanes });
      this.laneHeld[lane]++;
      this.onDown?.(lane, time, (lane + 0.5) / this.lanes, id);
      if (e.shiftKey) this.onSwipe?.(lane, 'L', time, id);
      if (e.altKey) this.onSwipe?.(lane, 'R', time, id);
    };
    this._keyUp = (e) => {
      const id = KEY_IDS[e.code];
      if (id == null) return;
      const p = this.pointers.get(id);
      if (!p) return;
      this.pointers.delete(id);
      if (this.laneHeld[p.lane] > 0) this.laneHeld[p.lane]--;
      if (this.enabled) this.onUp?.(p.lane, this._stamp(e), id);
    };
    window.addEventListener('keydown', this._key);
    window.addEventListener('keyup', this._keyUp);
  }

  /** Emit an artificial hold-release for every finger (used on pause). */
  releaseAll(time = performance.now()) {
    for (const [id, p] of this.pointers) {
      this.onUp?.(p.lane, time, id);
    }
    this.pointers.clear();
    this.laneHeld.fill(0);
  }

  dispose() {
    this.el.removeEventListener('pointerdown', this._down);
    window.removeEventListener('pointermove', this._move);
    window.removeEventListener('pointerup', this._up);
    window.removeEventListener('pointercancel', this._up);
    window.removeEventListener('keydown', this._key);
    window.removeEventListener('keyup', this._keyUp);
  }
}
