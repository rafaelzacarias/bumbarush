import { clamp, lerp } from '../core/MathUtils.js';
import { FX_LIST } from '../game/Curinga.js';
import { locale, t } from '../core/I18n.js';

/**
 * ============================================================================
 *  HUD — HTML for text, Canvas2D for gauges, CSS animations for juice
 * ============================================================================
 *
 *  Split on purpose:
 *   • Text (score, combo, song) is DOM. Crisp at any DPI, subpixel-antialiased,
 *     and updated only when the value actually changes — a string write that
 *     does not change the value still costs a style recalc, so we guard them.
 *   • The Galera and multiplier gauges are Canvas2D, redrawn at a capped 30 Hz.
 *     Animating those as DOM would mean per-frame layout on the compositor's
 *     critical path.
 *   • Every popup animation is pure transform+opacity, so it runs entirely on
 *     the compositor and cannot steal time from the WebGL frame.
 */

const POOL = 18;

/**
 * The wildcard's gold, in two steps.
 *
 * The combo arc already borrows a gold while a boost is live, so the boost's
 * own clock has to sit one step brighter or the two rings read as one thick
 * ring. BOOST_HOT is only used for the run-out flash, where it needs to beat
 * the halo it is sitting inside.
 */
const BOOST_GOLD = '#ffd766';
const BOOST_HOT = '#fff4cc';

export class HUD {
  constructor(root = document) {
    this.el = {
      hud: root.getElementById('hud'),
      canvas: root.getElementById('hud-canvas'),
      score: root.getElementById('score-value'),
      scoreLabel: root.getElementById('score-label'),
      songTitle: root.getElementById('song-title'),
      progress: root.getElementById('song-progress-fill'),
      comboStack: root.getElementById('combo-stack'),
      comboNumber: root.getElementById('combo-number'),
      comboWord: root.getElementById('combo-word'),
      flash: root.getElementById('judge-flash'),
      popupLayer: root.getElementById('popup-layer'),
      banner: root.getElementById('curinga-banner'),
      rail: root.getElementById('curinga-rail'),
    };

    this.ctx = this.el.canvas.getContext('2d', { alpha: true, desynchronized: true });
    this.dpr = 1;
    this.w = 1; this.h = 1;

    this._pool = [];
    this._poolIdx = 0;
    for (let i = 0; i < POOL; i++) {
      const d = document.createElement('div');
      d.className = 'popup';
      const inner = document.createElement('i');
      d.appendChild(inner);
      this.el.popupLayer.appendChild(d);
      this._pool.push({ node: d, inner, busy: 0, flip: false });
    }

    this.pads = {};
    for (const btn of this.el.rail.querySelectorAll('.curinga-pad')) {
      this.pads[btn.dataset.fx] = { el: btn, cd: btn.querySelector('.pad-cd'), cue: 0, locked: 0, hot: false, lead: -1, cdVal: -1 };
    }

    this._lastScore = -1;
    this._lastCombo = -1;
    this._lastFever = false;
    this._comboPopFlip = false;
    this._lastProgress = -1;
    this._flash = 0;
    this._flashZero = true;
    this._drawAcc = 0;
    this.drawHz = 30;

    // rolling window of recent hit offsets (ms) for the timing meter
    this._timing = new Float32Array(24);
    this._timingAge = new Float32Array(24).fill(99);
    this._timingHead = 0;
    this.missWindowMs = 185;

    // smoothed gauge values so the needle never snaps
    this._galera = 0.62;
    this._mult = 1;
    this._multPulse = 0;

    // wildcard boost: the drawn remainder (damped) and the halo's own envelope
    this._boost = 0;
    this._boostGlow = 0;

    this.resize();
  }

  show() { this.el.hud.classList.remove('hidden'); this.el.hud.setAttribute('aria-hidden', 'false'); }
  hide() { this.el.hud.classList.add('hidden'); this.el.hud.setAttribute('aria-hidden', 'true'); }

  setSongTitle(t) { this.el.songTitle.textContent = t; }

  resize() {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = window.innerWidth, h = window.innerHeight;
    this.dpr = dpr; this.w = w; this.h = h;
    this.el.canvas.width = Math.floor(w * dpr);
    this.el.canvas.height = Math.floor(h * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    this._needDraw = true;
  }

  /* ------------------------------------------------------------------ */
  /* live values                                                         */
  /* ------------------------------------------------------------------ */

  setScore(v) {
    const s = v | 0;
    if (s === this._lastScore) return;
    this._lastScore = s;
    const formatted = s.toLocaleString(locale());
    this.el.score.textContent = formatted;
    const size = formatted.length >= 7
      ? 'compact'
      : formatted.length >= 6 ? 'medium' : 'normal';
    if (this.el.score.dataset.size !== size) this.el.score.dataset.size = size;
  }

  setCombo(n, fever) {
    const fv = !!fever;
    if (n === this._lastCombo && fv === this._lastFever) return;
    const prev = this._lastCombo;
    this._lastCombo = n;
    this._lastFever = fv;
    const stack = this.el.comboStack;
    if (n < 2) {
      stack.classList.remove('on');
      return;
    }
    this.el.comboNumber.textContent = n;
    stack.classList.add('on');
    stack.classList.toggle('fever', fv);
    if (n > prev) {
      this._comboPopFlip = !this._comboPopFlip;
      stack.classList.remove('pop-a', 'pop-b');
      stack.classList.add(this._comboPopFlip ? 'pop-a' : 'pop-b');
    }
  }

  setProgress(p) {
    const q = Math.round(clamp(p, 0, 1) * 200) / 200;
    if (q === this._lastProgress) return;
    this._lastProgress = q;
    this.el.progress.style.transform = `scaleX(${q})`;
  }

  flash(strength, colorClass) {
    this._flash = Math.min(1, this._flash + strength);
    if (colorClass) this.el.flash.dataset.k = colorClass;
  }

  banner(text) {
    const b = this.el.banner;
    b.textContent = text;
    b.classList.remove('go');
    void b.offsetWidth;
    b.classList.add('go');
  }

  /**
   * @param {string} cls perfect|great|good|miss|curinga
   * @param {number} lateness -1 early, +1 late, 0 no sub-label
   */
  popup(text, cls, x, y, lateness = 0) {
    const p = this._pool[this._poolIdx];
    this._poolIdx = (this._poolIdx + 1) % POOL;
    p.inner.textContent = text;
    if (lateness) {
      const u = document.createElement('u');
      u.textContent = t(lateness < 0 ? 'timing.early' : 'timing.late');
      p.inner.appendChild(u);
    }
    p.flip = !p.flip;
    p.node.className = `popup p-${cls} ${p.flip ? 'go-a' : 'go-b'}`;
    p.node.style.transform = `translate3d(${x.toFixed(1)}px, ${y.toFixed(1)}px, 0)`;
  }

  /** Feed the peripheral timing meter. `d` is signed ms (negative = early). */
  pushTiming(d) {
    const i = this._timingHead;
    this._timingHead = (i + 1) % this._timing.length;
    this._timing[i] = d;
    this._timingAge[i] = 0;
  }

  /**
   * @param {number} cueGlow  0..1 approach ramp, 1 at the cue beat
   * @param {boolean} hot       true only while a tap would actually score
   */
  setPad(fx, cueGlow, locked, cooldown, hot = false) {
    const pad = this.pads[fx];
    if (!pad) return;
    const on = cueGlow > 0.02;
    if (on !== pad.cue) { pad.el.classList.toggle('cue', on); pad.cue = on; }
    if (hot !== pad.hot) { pad.el.classList.toggle('hot', hot); pad.hot = hot; }
    if (locked !== pad.locked) { pad.el.classList.toggle('locked', locked); pad.locked = locked; }
    // The collar's position IS the countdown, so unlike the classes above it has
    // to be written continuously. Quantised to 2% steps: below that nothing is
    // visible on a phone and every write costs a style recalc.
    const q = Math.round(cueGlow * 50) / 50;
    if (q !== pad.lead) { pad.el.style.setProperty('--cue', q); pad.lead = q; }
    const cdQ = Math.round(cooldown * 100) / 100;
    if (cdQ !== pad.cdVal) {
      pad.cdVal = cdQ;
      pad.cd.style.transform = `scaleX(${cdQ.toFixed(2)})`;
    }
  }

  firePad(fx) {
    const pad = this.pads[fx];
    if (!pad) return;
    pad.el.classList.remove('fired');
    void pad.el.offsetWidth;
    pad.el.classList.add('fired');
  }

  /* ------------------------------------------------------------------ */
  /* per-frame                                                           */
  /* ------------------------------------------------------------------ */

  update(dt, state) {
    // flash decays every frame (opacity only — compositor job)
    if (this._flash > 0.001) {
      this._flash = Math.max(0, this._flash - dt * 4.2);
      this.el.flash.style.opacity = this._flash.toFixed(3);
      this._flashZero = false;
    } else if (!this._flashZero) {
      this._flash = 0;
      this.el.flash.style.opacity = '0';
      this._flashZero = true;
    }

    this._galera = lerp(this._galera, state.galera, Math.min(1, dt * 9));
    if (state.mult !== this._mult) { this._multPulse = 1; this._mult = state.mult; }
    this._multPulse = Math.max(0, this._multPulse - dt * 3);

    /* Wildcard boost. The raw fraction arrives every frame but _draw is capped
       at 30 Hz, so the sweep is damped here or it steps visibly on a phone.
       The damping has to be one-way: a fresh bank jumps the value from ~0 to 1
       and a lerp would spend half a second CRAWLING the ring up, which reads as
       "filling" — the opposite of what just happened. Any upward jump therefore
       snaps. Downward is the boost draining, and that is what wants smoothing.
       `?? 0` because Game.js may not be feeding boostFrac yet; the ring then
       simply never appears, which is safe. */
    const bf = clamp(state.boostFrac ?? 0, 0, 1);
    if (bf > this._boost) this._boost = bf;
    else this._boost = lerp(this._boost, bf, Math.min(1, dt * 14));
    // A lerp only ever approaches zero, and this ring is required to vanish.
    if (this._boost < 0.004) this._boost = 0;

    // The halo lights instantly with the pad and fades out over ~0.45 s, so the
    // readout cools down instead of blinking off the frame the boost expires.
    this._boostGlow = state.boost ? 1 : Math.max(0, this._boostGlow - dt * 2.2);

    for (let i = 0; i < this._timingAge.length; i++) {
      if (this._timingAge[i] < 99) this._timingAge[i] += dt;
    }

    /* Both the tolerance and the carry-over matter once the draw rate and the
       frame rate are the same number, which is exactly what happens when the
       pacer halves the loop to 30. An exact >= against a dt landing a
       microsecond short beats against the cadence and drops the gauges to 15,
       and zeroing the accumulator rather than paying the step down throws the
       remainder away, which does the same thing to a 20 Hz HUD on a 30 fps
       frame. Both read as the meter stuttering while the game does not. */
    this._drawAcc += dt;
    const step = 1 / this.drawHz;
    if (this._drawAcc + 0.0015 >= step || this._needDraw) {
      this._drawAcc = this._needDraw ? 0 : Math.min(Math.max(0, this._drawAcc - step), step);
      this._needDraw = false;
      this._draw(state);
    }
  }

  _draw(state) {
    const c = this.ctx;
    const W = this.w, H = this.h;
    c.clearRect(0, 0, W, H);

    /* ---------------- GALERA meter (left rail) ---------------- */
    const safeT = 74;
    const barX = 15;
    const barTop = safeT + 34;
    const barBot = H * 0.60;
    const barH = Math.max(90, barBot - barTop);
    const barW = 7;
    const g = clamp(this._galera, 0, 1);

    c.save();
    c.globalAlpha = 0.9;
    // track
    c.fillStyle = 'rgba(255,255,255,0.10)';
    this._roundRect(c, barX, barTop, barW, barH, barW / 2);
    c.fill();

    // fill
    const fh = barH * g;
    const grad = c.createLinearGradient(0, barTop + barH, 0, barTop);
    grad.addColorStop(0, state.color2);
    grad.addColorStop(0.55, state.color1);
    grad.addColorStop(1, g > 0.86 ? '#ffe08a' : state.color1);
    c.fillStyle = grad;
    this._roundRect(c, barX, barTop + barH - fh, barW, fh, barW / 2);
    c.fill();

    // hot cap + danger pulse
    if (g > 0.02) {
      c.shadowColor = state.color1;
      c.shadowBlur = 14 + state.pulse * 16;
      c.fillStyle = g > 0.86 ? '#fff2c0' : '#ffffff';
      c.fillRect(barX - 1.5, barTop + barH - fh - 1.5, barW + 3, 3);
      c.shadowBlur = 0;
    }
    if (g < 0.25) {
      c.globalAlpha = 0.35 + 0.35 * Math.sin(state.time * 8);
      c.strokeStyle = '#ff4455';
      c.lineWidth = 2;
      this._roundRect(c, barX - 3, barTop - 3, barW + 6, barH + 6, (barW + 6) / 2);
      c.stroke();
      c.globalAlpha = 0.9;
    }

    // label
    c.restore();
    c.save();
    c.translate(barX + barW / 2 + 12, barTop + barH + 16);
    c.fillStyle = 'rgba(255,255,255,.45)';
    c.font = '700 8px system-ui, sans-serif';
    c.textAlign = 'left';
    c.letterSpacing = '2px';
    c.fillText('GALERA', -13, 0);
    c.fillStyle = g > 0.86 ? '#ffe08a' : 'rgba(255,255,255,.8)';
    c.font = '700 12px system-ui, sans-serif';
    c.fillText(`${Math.round(g * 100)}%`, -13, 14);
    c.restore();

    /* ---------------- multiplier ring (bottom-left) ---------------- */
    const mx = barX + 20;
    const my = H * 0.60 + 74;
    const r = 22 + this._multPulse * 4;
    const mult = state.mult;
    const frac = clamp(state.comboFrac, 0, 1);
    const boost = this._boost;      // damped remainder of the wildcard, 0 = none live
    const glow = this._boostGlow;   // halo envelope; outlives `boost` by ~0.45 s
    const lit = glow > 0.004;

    c.save();
    c.translate(mx, my);

    /* The halo. A wildcard is the biggest thing that happens to this readout and
       the only tell used to be a colour swap on a 4 px arc, which nobody sees
       with their eyes forty units up the highway. It breathes on state.pulse —
       the same beat envelope the rest of the frame is already animating off, so
       it swells WITH the bateria — over a faster tremor that keeps it alive
       between beats. One gradient and one fill: the cheapest bloom Canvas2D
       has, and the galera bar above already builds a gradient per draw at this
       same capped 30 Hz, so it costs what the HUD already spends. */
    if (lit) {
      const breathe = clamp(0.52 + 0.22 * Math.sin(state.time * 7.4) + 0.34 * (state.pulse || 0), 0, 1);
      // The run-out flash drives the halo too, so the whole readout throbs when
      // the clock is nearly out, not just the ring that is measuring it.
      const flare = boost > 0 && boost < 0.15 ? 0.5 + 0.5 * Math.sin(state.time * 18) : 0;
      const halo = glow * (breathe + flare * 0.55);
      const hr = r * 1.95;
      const hg = c.createRadialGradient(0, 0, r * 0.1, 0, 0, hr);
      hg.addColorStop(0, `rgba(255,214,110,${(0.30 * halo).toFixed(3)})`);
      hg.addColorStop(0.55, `rgba(255,186,58,${(0.11 * halo).toFixed(3)})`);
      hg.addColorStop(1, 'rgba(255,170,40,0)');
      c.fillStyle = hg;
      c.beginPath(); c.arc(0, 0, hr, 0, Math.PI * 2); c.fill();
    }

    c.lineWidth = 4;
    c.strokeStyle = 'rgba(255,255,255,.12)';
    c.beginPath(); c.arc(0, 0, r, 0, Math.PI * 2); c.stroke();

    c.strokeStyle = state.boost ? '#ffce4d' : state.color1;
    c.lineCap = 'round';
    c.shadowColor = state.boost ? '#ffce4d' : state.color1;
    c.shadowBlur = 10 + this._multPulse * 20 + glow * 12;
    c.beginPath();
    c.arc(0, 0, r, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * frac);
    c.stroke();
    c.shadowBlur = 0;

    /* The boost's own clock: drawn OVER the combo arc and 6 px outside it, so
       the pair read as two different facts at a glance — the inner ring is how
       far your combo has come, the outer one is how much wildcard is left.
       Full circle the instant the pad fires, sweeping clockwise from 12 like
       the arc under it. r + 6 with a 3 px stroke is as wide as this can go and
       stay on canvas: the readout sits 35 px in from the left edge and r itself
       grows 4 px whenever the multiplier changes. */
    if (boost > 0) {
      const rb = r + 6;
      // Last ~15% — 1.5 s of a 10 s boost, two bars at 96 bpm. Enough warning
      // to spend the multiplier, not so much that it nags.
      const flash = boost < 0.15 ? 0.5 + 0.5 * Math.sin(state.time * 18) : 0;

      // The track is the one part with no arc to run out of, so it is faded by
      // hand over the last eighth; the sweep itself just shrinks to nothing.
      c.globalAlpha = Math.min(1, boost * 8);
      c.lineWidth = 2.5;
      c.strokeStyle = 'rgba(255,215,102,0.18)';
      c.beginPath(); c.arc(0, 0, rb, 0, Math.PI * 2); c.stroke();
      c.globalAlpha = 1;

      c.lineCap = 'round';
      c.lineWidth = 3 + flash * 1.5;
      c.strokeStyle = flash > 0.5 ? BOOST_HOT : BOOST_GOLD;
      c.shadowColor = BOOST_GOLD;
      c.shadowBlur = 7 + flash * 15;
      c.beginPath();
      c.arc(0, 0, rb, -Math.PI / 2, -Math.PI / 2 + Math.PI * 2 * boost);
      c.stroke();
      c.shadowBlur = 0;
    }

    if (lit) {
      // Gold and lit from inside, so the number itself says "boosted" even in
      // the frames where the rings are behind a burst of particles.
      c.fillStyle = '#fff7db';
      c.shadowColor = 'rgba(255,206,77,0.9)';
      c.shadowBlur = 6 + 12 * glow;
    } else {
      c.fillStyle = '#fff';
    }
    c.textAlign = 'center';
    c.textBaseline = 'middle';
    c.font = `800 ${17 + this._multPulse * 5}px system-ui, sans-serif`;
    c.fillText(`×${mult % 1 === 0 ? mult : mult.toFixed(1)}`, 0, 1);
    c.restore();

    /* ---------------- fever ring ---------------- */
    if (state.fever) {
      c.save();
      c.globalAlpha = 0.16 + 0.1 * Math.sin(state.time * 9);
      c.strokeStyle = '#ffce4d';
      c.lineWidth = 3;
      c.strokeRect(2, 2, W - 4, H - 4);
      c.restore();
    }

    /* ---------------- timing meter ----------------
       Sits just under the judgment line, in the dead road area the highway
       shader deliberately darkens. Peripheral vision picks up the drift long
       before the player could consciously read a number, which is the whole
       point: it teaches you that you are creeping late before it costs a combo. */
    this._drawTimingMeter(c, W, H, state);
  }

  _drawTimingMeter(c, W, H, state) {
    const barW = Math.min(210, W * 0.56);
    const x0 = (W - barW) / 2;
    const y0 = H * 0.815;
    const half = barW / 2;

    let any = false;
    for (let i = 0; i < this._timingAge.length; i++) {
      if (this._timingAge[i] < 2.2) { any = true; break; }
    }
    if (!any) return;

    c.save();
    // track
    c.globalAlpha = 0.30;
    c.fillStyle = 'rgba(255,255,255,0.16)';
    c.fillRect(x0, y0, barW, 1.5);
    // window guides: PERFECT band, then GREAT band
    const px = (half * 48) / this.missWindowMs;
    const gx = (half * 92) / this.missWindowMs;
    c.fillStyle = 'rgba(255,255,255,0.10)';
    c.fillRect(x0 + half - gx, y0 - 3, gx * 2, 7);
    c.fillStyle = state.color1;
    c.globalAlpha = 0.22;
    c.fillRect(x0 + half - px, y0 - 4, px * 2, 9);
    // centre line
    c.globalAlpha = 0.75;
    c.fillStyle = '#fff';
    c.fillRect(x0 + half - 0.75, y0 - 6, 1.5, 13);

    // ticks
    for (let i = 0; i < this._timing.length; i++) {
      const age = this._timingAge[i];
      if (age >= 2.2) continue;
      const d = clamp(this._timing[i], -this.missWindowMs, this.missWindowMs);
      const tx = x0 + half + (d / this.missWindowMs) * half;
      const a = clamp(1 - age / 2.2, 0, 1);
      const ad = Math.abs(d);
      c.globalAlpha = a * 0.9;
      c.fillStyle = ad <= 48 ? '#fff3b0' : ad <= 92 ? '#9ff5c6' : '#b9c6ff';
      c.fillRect(tx - 1, y0 - 5 - a * 2, 2, 11 + a * 4);
    }
    c.restore();
  }

  _roundRect(c, x, y, w, h, r) {
    const rr = Math.min(r, w / 2, h / 2);
    c.beginPath();
    c.moveTo(x + rr, y);
    c.arcTo(x + w, y, x + w, y + h, rr);
    c.arcTo(x + w, y + h, x, y + h, rr);
    c.arcTo(x, y + h, x, y, rr);
    c.arcTo(x, y, x + w, y, rr);
    c.closePath();
  }

  reset() {
    this._lastScore = -1;
    this._lastCombo = -1;
    this._lastFever = false;
    this._lastProgress = -1;
    this._flash = 0;
    this._flashZero = false;
    this._galera = 0.62;
    this._boost = 0;
    this._boostGlow = 0;
    this._timingAge.fill(99);
    this.el.comboStack.classList.remove('on', 'fever', 'pop-a', 'pop-b');
    for (const fx of FX_LIST) this.setPad(fx, 0, false, 0, false);
  }
}
