import { settings } from '../core/Settings.js';

/**
 * ============================================================================
 *  HAPTICS — the third channel, after picture and sound
 * ============================================================================
 *
 *  Side identity is expressed in the motor, not only on screen:
 *
 *   GARANTIDO / BATUCADA  — long, heavy, low-frequency-feeling pulses. A surdo
 *     baque is a 34 ms slam; a sustained surdo keeps the motor *continuously*
 *     alive by re-arming a slightly-longer-than-the-interval buzz, so the phone
 *     hums for as long as you hold the note.
 *
 *   CAPRICHOSO / MARUJADA — crisp micro-ticks, 8–12 ms, and multi-pulse rolls
 *     for swipes so a caixa roll feels like beads under your fingertip.
 *
 *  Guard rails: every call is throttled. Hammering navigator.vibrate() on
 *  Android is a documented main-thread stall, and a rhythm game issues input
 *  events faster than almost anything else on the web.
 */

const MIN_GAP_MS = 22;

export class Haptics {
  constructor() {
    this.enabled = true;
    this._phoneSupported = typeof navigator !== 'undefined' && typeof navigator.vibrate === 'function';
    this.supported = this._phoneSupported;
    this.side = 'garantido';
    this._last = 0;
    this._holdTimer = 0;
    this._holdCount = 0;
    this._iosSwitch = null;
    this._gamepadActuator = null;
    this.calls = 0;

    if (!this.supported) this._setupIOSFallback();
  }

  /**
   * iOS Safari has no Vibration API. Since 17.4 a `<input type="checkbox" switch>`
   * fires the system haptic when toggled inside a user gesture — which is
   * exactly where all of our taps happen. Best effort, silently inert elsewhere.
   */
  _setupIOSFallback() {
    try {
      const isIOS = /iP(hone|ad|od)/.test(navigator.userAgent) ||
        (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (!isIOS) return;
      const el = document.createElement('input');
      el.type = 'checkbox';
      el.setAttribute('switch', '');
      el.style.cssText = 'position:absolute;opacity:0;pointer-events:none;width:1px;height:1px;left:-9999px';
      document.body.appendChild(el);
      this._iosSwitch = el;
      this.supported = true;
      this._ios = true;
    } catch { /* not supported, fine */ }
  }

  setSide(side) { this.side = side; }
  setGamepadActuator(actuator) {
    this._gamepadActuator = actuator;
    this.supported = this._phoneSupported || !!actuator || !!this._ios;
  }
  setEnabled(on) {
    this.enabled = on;
    if (!on) this.stopHold();
  }

  _fire(pattern) {
    if (!this.enabled || !this.supported || !settings.get('haptics')) return;
    const now = performance.now();
    if (now - this._last < MIN_GAP_MS) return;
    this._last = now;
    this.calls++;
    this._rumble(pattern);
    if (this._ios) {
      try { this._iosSwitch.checked = !this._iosSwitch.checked; this._iosSwitch.dispatchEvent(new Event('change')); } catch { /* noop */ }
      return;
    }
    if (this._phoneSupported) {
      try { navigator.vibrate(pattern); } catch { /* blocked by permissions policy */ }
    }
  }

  _rumble(pattern) {
    const actuator = this._gamepadActuator;
    if (!actuator) return;
    const values = Array.isArray(pattern) ? pattern : [pattern];
    const duration = Math.min(250, values.reduce((sum, value) => sum + value, 0));
    try {
      if (typeof actuator.playEffect === 'function') {
        actuator.playEffect('dual-rumble', {
          duration,
          strongMagnitude: this.side === 'garantido' ? 0.8 : 0.48,
          weakMagnitude: this.side === 'garantido' ? 0.35 : 0.72,
        }).catch?.(() => {});
      } else {
        actuator.pulse?.(0.7, duration);
      }
    } catch { /* optional browser capability */ }
  }

  /* ------------------------------------------------------------------ */
  /* note feedback                                                       */
  /* ------------------------------------------------------------------ */

  /** @param {number} grade 0 perfect 1 great 2 good  @param {boolean} big accent */
  hit(grade, big) {
    if (this.side === 'garantido') {
      if (big) this._fire(grade === 0 ? [34, 8, 16] : [26]);
      else this._fire(grade === 0 ? 20 : 13);
    } else {
      if (big) this._fire([10, 8, 14]);
      else this._fire(grade === 0 ? 10 : 7);
    }
  }

  /** Caixa / repique roll — beads under the fingertip. */
  roll() {
    this._fire(this.side === 'caprichoso' ? [6, 10, 6, 10, 9] : [14, 10, 20]);
  }

  miss() { this._fire([15, 45, 15]); }

  curinga(mult) {
    this._fire(mult >= 4 ? [16, 26, 16, 26, 45] : [14, 24, 32]);
  }

  fever() { this._fire([40, 30, 40, 30, 70]); }

  /* ------------------------------------------------------------------ */
  /* sustained holds                                                     */
  /* ------------------------------------------------------------------ */

  startHold(big) {
    if (!this.enabled || !this.supported || !settings.get('haptics')) return;
    this.stopHold();
    this._holdCount++;
    // Garantido: a continuous hum. Re-arm 85 ms of buzz every 70 ms so the
    // motor never actually stops between calls.
    const dur = this.side === 'garantido' ? (big ? 95 : 78) : 34;
    const gap = this.side === 'garantido' ? 70 : 90;
    const tick = () => {
      if (this._holdCount <= 0) return;
      this._last = 0; // holds bypass the throttle by design
      this._fire(dur);
      this._holdTimer = setTimeout(tick, gap);
    };
    tick();
  }

  stopHold() {
    this._holdCount = Math.max(0, this._holdCount - 1);
    if (this._holdCount > 0) return;
    clearTimeout(this._holdTimer);
    this._holdTimer = 0;
    if (this._phoneSupported && !this._ios) { try { navigator.vibrate(0); } catch { /* noop */ } }
  }

  killAll() {
    this._holdCount = 0;
    clearTimeout(this._holdTimer);
    if (this._phoneSupported && !this._ios) { try { navigator.vibrate(0); } catch { /* noop */ } }
  }
}

export const haptics = new Haptics();
