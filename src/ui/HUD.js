import { WINDOWS } from '../game/Judge.js';
import { clamp, lerp } from '../core/MathUtils.js';
import { FX_LIST } from '../game/Curinga.js';
import { locale, t } from '../core/I18n.js';

/**
 * ============================================================================
 *  HUD — HTML for text, Canvas2D for gauges, CSS animations for juice
 * ============================================================================
 *
 *  Text is DOM and is written only when its value changes. The Galera mast, the
 *  multiplier drum and the timing meter are Canvas2D at a capped rate: their
 *  art is painted once into sprites and each draw only places them. Popups and
 *  pops are transform + opacity, so they stay on the compositor.
 */

/** Verdicts on screen at once: more than the densest chart asks for in the life of one. */
const POOL = 12;
const POPUP_DROP = 106;
const POPUP_MS = 460;
const TAU = Math.PI * 2;
const TOP = -Math.PI / 2;

const GOLD = '#ffc21c';
const GOLD_HI = '#fff4cc';
const INK = '#0b1511';
const PAPER = '#f6f2ea';
const PLATE = 'rgba(11,21,17,.86)';
const ALARM = '#ff3046';
const FACE = '"Bungee", system-ui, sans-serif';
const PCT_FONT = `16px ${FACE}`;

/** Crowd level where fever unlocks (Scoring) and where the meter raises the alarm. */
const FEVER_AT = 0.88;
const DANGER_AT = 0.25;

/** Studs round the multiplier: they fill from one step of it to the next. */
const BEADS = 25;
const SOLID = [];

/** Mast sprite, CSS px: the pole's centre line, its width and the crest above it. */
const MAST = { w: 60, cx: 20, pole: 20, crest: 15, top: 34, foot: 42 };

const TICK_COLORS = ['#ffe08a', '#9ff5c6', '#b9c6ff'];

const EMBLEMS = {
  garantido(g, r) {
    g.beginPath();
    g.moveTo(0, r * 0.92);
    g.bezierCurveTo(-r * 1.5, -r * 0.05, -r * 0.85, -r * 1.15, 0, -r * 0.38);
    g.bezierCurveTo(r * 0.85, -r * 1.15, r * 1.5, -r * 0.05, 0, r * 0.92);
    g.closePath();
  },
  caprichoso(g, r) {
    g.beginPath();
    for (let i = 0; i < 10; i++) {
      const a = TOP + (i * Math.PI) / 5, k = i % 2 ? r * 0.44 : r * 1.06;
      g.lineTo(Math.cos(a) * k, Math.sin(a) * k);
    }
    g.closePath();
  },
};

const width = ({ at }, text) => { let w = 0; for (const ch of text) w += at[ch].advance; return w; };

/** Play an element's class animation from the top, without making the page lay itself out for it. */
function replay(el, cls) {
  if (el.classList.contains(cls)) for (const run of el.getAnimations()) run.currentTime = 0;
  else el.classList.add(cls);
}

export class HUD {
  constructor(root = document) {
    this.el = {
      hud: root.getElementById('hud'),
      canvas: root.getElementById('hud-canvas'),
      top: root.querySelector('.hud-top'),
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

    // Never desynchronized: some Android phones (Adreno 630) then show it without its
    // transparency, a black sheet over the game.
    this.ctx = this.el.canvas.getContext('2d');
    this.dpr = 1;
    this.w = 1; this.h = 1;
    this._geo = null;
    this._art = null;
    this._still = window.matchMedia('(prefers-reduced-motion: reduce)');
    // what the mast and the drum show right now; see _draw
    this._shown = { level: -1, beads: -1, mult: '', next: '', moving: false };

    this._pool = [];
    this._poolIdx = 0;
    for (let i = 0; i < POOL; i++) {
      const d = document.createElement('div');
      d.className = 'popup';
      const inner = document.createElement('i');
      d.appendChild(inner);
      this.el.popupLayer.appendChild(d);
      this._pool.push({ node: d, inner, flip: false, x: 0, y: 0, until: 0 });
    }

    this.pads = {};
    for (const btn of this.el.rail.querySelectorAll('.curinga-pad')) {
      this.pads[btn.dataset.fx] = {
        el: btn, veil: btn.querySelector('.pad-cd'), collar: btn.querySelector('.pad-cue'), name: btn.querySelector('.pad-name'),
        cue: false, locked: false, hot: false, lead: -1, cdVal: -1,
      };
    }

    this._numberLocale = '';
    this._number = null;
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
    this.windows = WINDOWS;

    // smoothed gauge values so the needle never snaps
    this._galera = 0.62;
    this._pct = -1;
    this._pctText = '';
    this._mult = 1;
    this._multText = '×1';
    this._multPulse = 0;

    // wildcard boost: the drawn remainder (damped) and the halo's own envelope
    this._boost = 0;
    this._boostGlow = 0;

    // sprites painted before the face arrived would keep the fallback
    document.fonts?.load(PCT_FONT).then(() => { this._art = null; }, () => {});
    this.resize();
  }

  show() {
    this.el.hud.classList.remove('hidden');
    this.el.hud.setAttribute('aria-hidden', 'false');
    this._layout();
  }
  hide() { this.el.hud.classList.add('hidden'); this.el.hud.setAttribute('aria-hidden', 'true'); }

  setSongTitle(t) { this.el.songTitle.textContent = t; }

  resize() {
    this.dpr = Math.min(window.devicePixelRatio || 1, 2);
    this.w = window.innerWidth;
    this.h = window.innerHeight;
    this._layout();
  }

  /**
   * Places the combo and the gauges around the top bar and the boi. The only
   * layout read in the HUD: it runs on show and resize, never per frame.
   */
  _layout() {
    const bar = this.el.top.getBoundingClientRect();
    if (!bar.width) return;                       // hidden: show() lays out
    const { w, h, dpr } = this;
    const portrait = h >= w;

    // Where the boi's horns end: Stage's lens, and Boi.js shrinking it to 0.72
    // on screens wider than about 2:1.
    const lens = Math.tan((portrait ? clamp(58 + (h / w - 1.6) * 16, 58, 82) : 52) * Math.PI / 360);
    const wide = clamp((w / h - 1.85) / 0.25, 0, 1);
    const boiTop = h * (0.5 - (0.2055 - 0.0335 * wide * wide * (3 - 2 * wide)) / lens);

    let size, r, mx, my, foot, left, tight = false;
    if (portrait) {
      // Under the bar, in the corner: the multiplier, then the combo. The stage stays clear.
      size = clamp(Math.min(h * 0.05, w * 0.1), 26, 42);
      r = clamp(size * 0.54, 17, 23);
      mx = bar.left + r + 8;
      my = bar.bottom + r + 12;
      foot = my + size * 0.42;
      left = mx + r + 14;
    } else {
      // In the gap of the bar, over the horns, with the multiplier beside it.
      const ceil = bar.top - 3;
      foot = Math.max(boiTop - 6, ceil + 31);
      const room = foot - ceil;
      tight = room <= 84;
      size = Math.min(88, (tight ? room : room - 20) / 0.76);
      r = clamp(size * 0.34, 17, 27);
      mx = w / 2 + size * 1.16 + r + 13;
      my = foot - size * 0.37;
      left = w / 2;
    }
    const stack = this.el.comboStack;
    stack.style.setProperty('--combo-x', `${left.toFixed(1)}px`);
    stack.style.setProperty('--combo-y', `${foot.toFixed(1)}px`);
    stack.style.setProperty('--combo-size', `${size.toFixed(1)}px`);
    stack.classList.toggle('corner', portrait);
    stack.classList.toggle('tight', tight);

    // The plate with the way to the next multiplier: under the drum upright, beside it wide.
    const nextSize = Math.round(Math.max(14, r * 0.78)), nextH = nextSize + 9;
    const nextX = portrait ? mx : mx + r * 1.62, nextY = portrait ? my + r * 1.42 + 2 + nextH / 2 : my;

    const mastX = bar.left - 8;
    const mastY = portrait ? Math.max(bar.bottom + h * 0.11, nextY + nextH / 2 + 4) : bar.bottom + 8;
    const mastH = Math.round(Math.max(96, h * (portrait ? 0.585 : 0.70) - mastY));

    const meterW = Math.min(210, w * 0.56);
    const meterY = h * (portrait ? 0.815 + clamp(1.85 - h / w, 0, 0.1) * 0.3 : 0.908);

    // The canvas covers the gauges, not the screen: less to clear and to blend.
    const x1 = Math.min(w, Math.ceil(Math.max(mx + r * 2.2, nextX + nextSize * 6.5, (w + meterW) / 2 + 6)));
    const y0 = Math.max(0, Math.floor(Math.min(my - r * 2.2, mastY)));
    const y1 = Math.min(h, Math.ceil(meterY + 14));
    const canvas = this.el.canvas;
    canvas.style.cssText = `top:${y0}px;width:${x1}px;height:${y1 - y0}px`;
    canvas.width = Math.round(x1 * dpr);
    canvas.height = Math.round((y1 - y0) * dpr);
    this.ctx.setTransform(dpr, 0, 0, dpr, 0, -y0 * dpr);

    this._geo = {
      x1, y0, gaugesEnd: Math.ceil(Math.max(mastY + mastH + 12, my + r * 2.2)),
      mx, my, r, nextX, nextY, nextSize, nextH, nextMid: portrait, mastX, mastY, mastH, meterY, meterW,
      dash: [0.01, (TAU * r) / BEADS - 0.01],
    };
    this._art = null;
    this._needDraw = true;
  }

  /* ------------------------------------------------------------------ */
  /* live values                                                         */
  /* ------------------------------------------------------------------ */

  setScore(v) {
    const s = v | 0;
    if (s === this._lastScore) return;
    this._lastScore = s;
    const lang = locale();
    if (lang !== this._numberLocale) {
      this._numberLocale = lang;
      this._number = new Intl.NumberFormat(lang);
    }
    const formatted = this._number.format(s);
    this.el.score.textContent = formatted;
    const n = formatted.length;
    const size = n >= 10 ? 'tiny' : n >= 8 ? 'compact' : n >= 7 ? 'medium' : 'normal';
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
      stack.classList.remove('on', 'fever', 'pop-a', 'pop-b');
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
    replay(b, 'go');
  }

  /**
   * Callers anchor popups above the drum, where the next note still has to be
   * read. They are dropped onto its near lip, which a note never reaches.
   *
   * @param {string} cls perfect|great|good|miss|curinga
   * @param {number} lateness -1 early, +1 late, 0 no sub-label
   */
  popup(text, cls, x, y, lateness = 0) {
    const p = this._pool[this._poolIdx];
    this._poolIdx = (this._poolIdx + 1) % POOL;
    // The newest verdict replaces the one it would land on.
    const now = performance.now();
    for (const o of this._pool) {
      if (o.until > now && Math.abs(o.x - x) < 60 && Math.abs(o.y - y) < 20) {
        o.until = 0;
        o.node.className = 'popup';
      }
    }
    p.x = x; p.y = y; p.until = now + POPUP_MS;
    p.inner.textContent = text;
    p.inner.dataset.when = lateness ? t(lateness < 0 ? 'timing.early' : 'timing.late') : '';
    p.flip = !p.flip;
    p.node.className = `popup p-${cls} ${p.flip ? 'go-a' : 'go-b'}`;
    p.node.style.transform = `translate3d(${x.toFixed(1)}px, ${(y + POPUP_DROP).toFixed(1)}px, 0)`;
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
    if (hot !== pad.hot) {
      pad.el.classList.toggle('hot', hot);
      pad.name.textContent = t(hot ? 'fx.now' : pad.name.dataset.i18n);
      pad.hot = hot;
    }
    if (locked !== pad.locked) { pad.el.classList.toggle('locked', locked); pad.locked = locked; }
    // The collar closing on the pad IS the countdown: it touches as the cue lands.
    const q = hot ? 1 : Math.round(cueGlow * 50) / 50;
    if (q !== pad.lead) {
      pad.lead = q;
      pad.collar.style.transform = `scale(${(1 + (1 - q) * 0.42).toFixed(2)})`;
      pad.collar.style.opacity = q > 0.02 ? (0.35 + q * 0.65).toFixed(2) : '0';
    }
    const cdQ = Math.round(cooldown * 50) / 50;
    if (cdQ !== pad.cdVal) {
      pad.cdVal = cdQ;
      pad.veil.style.transform = `scaleY(${cdQ.toFixed(2)})`;
    }
  }

  firePad(fx) {
    const pad = this.pads[fx];
    if (!pad) return;
    // an animation that ends at rest is forgotten once it is over: let go of the class with it
    pad.el.onanimationend = (e) => { if (e.target === pad.el) pad.el.classList.remove('fired'); };
    replay(pad.el, 'fired');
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
    if (state.mult !== this._mult) {
      this._multPulse = 1;
      this._mult = state.mult;
      this._multText = `×${state.mult % 1 === 0 ? state.mult : state.mult.toFixed(1)}`;
    }
    this._multPulse = Math.max(0, this._multPulse - dt * 3);

    // One-way damping: a fresh boost snaps the ring full, draining is smoothed.
    const bf = clamp(state.boostFrac, 0, 1);
    if (bf > this._boost) this._boost = bf;
    else this._boost = lerp(this._boost, bf, Math.min(1, dt * 14));
    if (this._boost < 0.004) this._boost = 0;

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
    const geo = this._geo;
    if (!geo) return;
    const { _shown: shown, ctx: c } = this;
    if (!this._art || this._art.key !== state.color1 || this._art.lang !== locale()) {
      this._buildArt(state.color1, state.color2);
      shown.level = -1;
    }

    // The mast and the drum overlap, so they are repainted together, and only when
    // one of them would look different: between hits that is almost never.
    const level = Math.round(clamp(this._galera, 0, 1) * geo.mastH * this.dpr);
    const beads = Math.round(clamp(state.stepFrac, 0, 1) * BEADS);
    if (state.hitsToNext !== this._left || state.nextMult !== this._nextMult) {
      this._left = state.hitsToNext;
      this._nextMult = state.nextMult;
      this._leftText = String(this._left);
      this._nextText = `×${Math.round(this._nextMult * 10) / 10}`;
    }
    const next = this._left ? this._leftText + this._nextText : '';
    const moving = this._galera < DANGER_AT || this._multPulse > 0 || this._boost > 0 || this._boostGlow > 0;
    if (moving || shown.moving || level !== shown.level || beads !== shown.beads || this._multText !== shown.mult || next !== shown.next) {
      shown.level = level; shown.beads = beads; shown.mult = this._multText; shown.next = next; shown.moving = moving;
      c.clearRect(0, geo.y0, geo.x1, geo.gaugesEnd - geo.y0);
      this._drawMast(c, geo, state);
      this._drawMultiplier(c, geo, state, beads);
      if (next) this._drawNext(c, geo);
    }
    c.clearRect(0, geo.meterY - 12, geo.x1, 26);
    this._drawTimingMeter(c, geo, state);
  }

  /** The crowd's life bar: a festival mast that lights chevron by chevron. */
  _drawMast(c, geo, state) {
    const art = this._art, { dpr } = this;
    const g = clamp(this._galera, 0, 1);
    const x = geo.mastX, y = geo.mastY, W = MAST.w, H = geo.mastH;
    const danger = g < DANGER_AT;
    const high = g >= FEVER_AT - 0.005;
    const blink = !danger || this._still.matches ? 1 : 0.5 + 0.5 * Math.sin(state.time * 9);

    if (danger) {
      c.globalAlpha = 0.45 + 0.55 * blink;
      c.drawImage(art.alarm, x - 20, y + H - MAST.foot - 118, 80, 170);
      c.globalAlpha = 1;
    }
    c.drawImage(art.mast, x, y, W, H);

    const lit = danger ? art.low : high ? art.high : art.mid;
    const run = H - MAST.top - MAST.foot;
    const from = MAST.top + run * (1 - g);
    if (danger) c.globalAlpha = 0.55 + 0.45 * blink;
    c.drawImage(lit, 0, from * dpr, W * dpr, (H - from) * dpr, x, y + from, W, H - from);
    if (high) c.drawImage(lit, 0, 0, W * dpr, MAST.top * dpr, x, y, W, MAST.top);
    c.globalAlpha = 1;

    const pct = Math.round(g * 100);
    if (pct !== this._pct) { this._pct = pct; this._pctText = `${pct}%`; }
    this._write(c, high ? art.pctDark : art.pct, this._pctText, x + MAST.cx + 7, y + H - 21);
  }

  /** Under the drum: how many hits to go, and the multiplier they buy. */
  _drawNext(c, { nextX, nextY, nextSize: size, nextH: tall, nextMid }) {
    const { left, goal } = this._art;
    const a = width(left, this._leftText), b = width(goal, this._nextText), gap = size * 0.82, h = size * 0.27;
    const wide = a + gap + b + 12;
    const x0 = Math.max(4, nextMid ? nextX - wide / 2 : nextX), x = x0 + 6, foot = nextY + size * 0.36;
    c.fillStyle = PLATE;
    c.fillRect(x0, nextY - tall / 2, wide, tall);
    c.fillStyle = GOLD;
    c.fillRect(x0, nextY + tall / 2 - 1.5, wide, 1.5);
    this._write(c, left, this._leftText, x + a / 2, foot);
    this._write(c, goal, this._nextText, x + a + gap + b / 2, foot);
    c.beginPath();
    c.moveTo(x + a + gap * 0.28, nextY - h); c.lineTo(x + a + gap * 0.78, nextY); c.lineTo(x + a + gap * 0.28, nextY + h);
    c.fill();
  }

  /** The multiplier: a drum head ringed by studs. */
  _drawMultiplier(c, geo, state, beads) {
    const art = this._art, { r } = geo;
    const boost = this._boost, glow = this._boostGlow;
    const S = art.drumSize;
    // last stretch of the wildcard: the ring and the halo throb together
    const flare = boost > 0 && boost < 0.15 && !this._still.matches ? 0.5 + 0.5 * Math.sin(state.time * 18) : 0;

    c.save();
    c.translate(geo.mx, geo.my);
    const k = 1 + this._multPulse * 0.2;
    c.scale(k, k);

    if (glow > 0.004) {
      c.globalAlpha = Math.min(1, glow * (0.6 + 0.3 * (state.pulse || 0) + 0.4 * flare));
      c.drawImage(art.halo, -r * 2.1, -r * 2.1, r * 4.2, r * 4.2);
      c.globalAlpha = 1;
    }
    c.drawImage(art.drum, -S / 2, -S / 2, S, S);
    if (glow > 0.004) {
      c.globalAlpha = glow;
      c.drawImage(art.drumGold, -S / 2, -S / 2, S, S);
      c.globalAlpha = 1;
    }

    c.lineCap = 'round';
    if (beads > 0) {
      c.setLineDash(geo.dash);
      c.lineWidth = r * 0.17;
      c.strokeStyle = glow > 0.5 ? GOLD_HI : state.color2;
      c.beginPath();
      c.arc(0, 0, r, TOP, TOP + (TAU * (beads - 0.4)) / BEADS);
      c.stroke();
      c.setLineDash(SOLID);
    }

    // How much wildcard is left: a solid band outside the studs.
    if (boost > 0) {
      const rb = r * 1.33;
      c.lineWidth = 3.5 + flare * 1.5;
      c.strokeStyle = flare > 0.5 ? GOLD_HI : GOLD;
      c.beginPath();
      c.arc(0, 0, rb, TOP, TOP + TAU * boost);
      c.stroke();
    }

    const small = this._multText.length > 3;
    const type = glow > 0.5 ? (small ? art.multSmallDark : art.multDark) : (small ? art.multSmall : art.mult);
    this._write(c, type, this._multText, -r * 0.03, r * 0.31);
    c.restore();
  }

  /**
   * Recent hits against the beat, in the dead road under the drums: peripheral
   * vision picks up a drift long before it costs a combo.
   */
  _drawTimingMeter(c, geo, state) {
    let any = false;
    for (let i = 0; i < this._timingAge.length; i++) {
      if (this._timingAge[i] < 2.2) { any = true; break; }
    }
    if (!any) return;

    const barW = geo.meterW, half = barW / 2, mid = this.w / 2, y0 = geo.meterY;
    const { perfect, great, miss } = this.windows, span = miss * 1000;
    const px = (half * perfect) / miss;
    const gx = (half * great) / miss;

    c.globalAlpha = 0.28;
    c.fillStyle = PAPER;
    c.fillRect(mid - half, y0 - 0.75, barW, 1.5);
    c.fillRect(mid - gx, y0 - 3, 1.5, 6);
    c.fillRect(mid + gx - 1.5, y0 - 3, 1.5, 6);
    c.globalAlpha = 0.34;
    c.fillStyle = state.color1;
    c.fillRect(mid - px, y0 - 2.5, px * 2, 5);
    c.globalAlpha = 0.9;
    c.fillStyle = PAPER;
    c.beginPath();
    c.moveTo(mid, y0 - 5); c.lineTo(mid + 4, y0); c.lineTo(mid, y0 + 5); c.lineTo(mid - 4, y0);
    c.fill();

    for (let i = 0; i < this._timing.length; i++) {
      const age = this._timingAge[i];
      if (age >= 2.2) continue;
      const d = clamp(this._timing[i], -span, span);
      const tx = mid + (d / span) * half;
      const a = 1 - age / 2.2;
      const ad = Math.abs(d);
      c.globalAlpha = a * 0.9;
      c.fillStyle = TICK_COLORS[ad <= perfect * 1000 ? 0 : ad <= great * 1000 ? 1 : 2];
      c.fillRect(tx - 1, y0 - 4 - a * 3, 2, 8 + a * 6);
    }
    c.globalAlpha = 1;
  }

  /* ------------------------------------------------------------------ */
  /* gauge art, painted once per side and size                           */
  /* ------------------------------------------------------------------ */

  _sprite(w, h, paint) {
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(w * this.dpr);
    canvas.height = Math.ceil(h * this.dpr);
    const g = canvas.getContext('2d');
    g.scale(this.dpr, this.dpr);
    paint(g, w, h);
    return canvas;
  }

  /**
   * The figures of the gauges, painted once. Setting `font` on a canvas makes the browser
   * bring the styles of the whole page up to date on the spot, too dear for every hit.
   */
  _figures(size, colour) {
    const font = `${size}px ${FACE}`, pad = 2;
    const ruler = this.ctx;
    ruler.font = font;
    const at = {};
    let width = pad;
    for (const ch of '0123456789%×.') {
      const advance = ruler.measureText(ch).width;
      at[ch] = { x: width, advance };
      width += Math.ceil(advance) + pad * 2;
    }
    const rise = Math.ceil(size), height = Math.ceil(size * 1.3);
    const strip = this._sprite(width, height, (g) => {
      g.font = font;
      g.fillStyle = colour;
      for (const ch in at) g.fillText(ch, at[ch].x, rise);
    });
    return { strip, at, pad, rise, height };
  }

  /** Centred on x, standing on y, and on whole pixels: painted figures blur in between. */
  _write(c, { strip, at, pad, rise, height }, text, x, y) {
    const { dpr } = this;
    const snap = (v) => Math.round(v * dpr) / dpr;
    let left = x;
    for (const ch of text) left -= at[ch].advance / 2;
    for (const ch of text) {
      const { x: from, advance } = at[ch], w = Math.ceil(advance) + pad * 2;
      c.drawImage(strip, (from - pad) * dpr, 0, w * dpr, height * dpr, snap(left - pad), snap(y - rise), w, height);
      left += advance;
    }
  }

  _buildArt(c1, c2) {
    const { r, mastH } = this._geo;
    const side = document.body.dataset.side === 'caprichoso' ? 'caprichoso' : 'garantido';
    const ice = side === 'caprichoso';
    const trim = ['#ffe169', '#ffc21c', '#ff9a12'];
    const deep = '#17382a';
    const emblem = EMBLEMS[side];
    const { w: W, cx, pole, crest, top, foot } = MAST;
    const bottom = mastH - foot;
    const metal = (g, y0, y1) => {
      const m = g.createLinearGradient(0, y0, 0, y1);
      m.addColorStop(0, trim[0]); m.addColorStop(0.5, trim[1]); m.addColorStop(1, trim[2]);
      return m;
    };
    const chevrons = (g) => {
      g.beginPath();
      const a = pole / 2 - 3;
      for (let y = bottom - 14; y > top - 8; y -= 12) {
        g.moveTo(cx - a, y + 6); g.lineTo(cx, y); g.lineTo(cx + a, y + 6);
        g.lineTo(cx + a, y + 14); g.lineTo(cx, y + 8); g.lineTo(cx - a, y + 14);
        g.closePath();
      }
    };
    const inPole = (g) => {
      g.beginPath();
      g.rect(cx - pole / 2 + 2, top + 1, pole - 4, bottom - top - 1);
      g.clip();
    };
    const plaque = (g, grow) => {
      const x0 = 2 - grow, x1 = 52 + grow, y0 = bottom + 1 - grow, y1 = bottom + 27 + grow, s = 6;
      g.beginPath();
      g.moveTo(x0 + s, y0); g.lineTo(x1 - s, y0); g.lineTo(x1, y0 + s); g.lineTo(x1, y1 - s);
      g.lineTo(x1 - s, y1); g.lineTo(x0 + s, y1); g.lineTo(x0, y1 - s); g.lineTo(x0, y0 + s);
      g.closePath();
    };
    const label = t('fx.crowd');

    const mast = this._sprite(W, mastH, (g) => {
      // pole
      g.fillStyle = INK;
      g.fillRect(cx - pole / 2 - 2, top - 4, pole + 4, bottom - top + 6);
      g.fillStyle = metal(g, top, bottom);
      g.fillRect(cx - pole / 2 - 0.5, top - 3, pole + 1, bottom - top + 5);
      g.fillStyle = '#0f2219';
      g.fillRect(cx - pole / 2 + 1, top - 1.5, pole - 2, bottom - top + 2);
      g.save(); inPole(g); chevrons(g);
      g.fillStyle = 'rgba(255,243,220,.16)';
      g.fill(); g.restore();
      // the fever mark
      const fy = top + (bottom - top) * (1 - FEVER_AT);
      g.fillStyle = INK;
      g.beginPath(); g.moveTo(cx + 9, fy); g.lineTo(cx + 15, fy - 6); g.lineTo(cx + 21, fy); g.lineTo(cx + 15, fy + 6); g.fill();
      g.fillStyle = GOLD;
      g.beginPath(); g.moveTo(cx + 11, fy); g.lineTo(cx + 15, fy - 4); g.lineTo(cx + 19, fy); g.lineTo(cx + 15, fy + 4); g.fill();
      // crest
      g.translate(cx, crest);
      g.fillStyle = INK; g.beginPath(); g.arc(0, 0, 14.5, 0, TAU); g.fill();
      g.fillStyle = metal(g, -13, 13); g.beginPath(); g.arc(0, 0, 13, 0, TAU); g.fill();
      g.fillStyle = deep; g.beginPath(); g.arc(0, 0, 11, 0, TAU); g.fill();
      emblem(g, 7); g.fillStyle = c1; g.fill();
    });

    const litMast = (from, to, plate, plateEdge, ink) => this._sprite(W, mastH, (g) => {
      const f = g.createLinearGradient(0, bottom, 0, top);
      f.addColorStop(0, from); f.addColorStop(1, to);
      g.save(); inPole(g); chevrons(g); g.fillStyle = f; g.fill();
      g.globalAlpha = 0.35; g.fillStyle = '#fff';
      g.fillRect(cx - pole / 2 + 2, top, 2.5, bottom - top);
      g.restore();
      plaque(g, 1.5); g.fillStyle = INK; g.fill();
      plaque(g, 0); g.fillStyle = plateEdge || metal(g, bottom, bottom + 27); g.fill();
      plaque(g, -1.5); g.fillStyle = plate; g.fill();
      g.font = `8.5px ${FACE}`;
      g.textAlign = 'center';
      g.lineWidth = 2.5; g.lineJoin = 'round'; g.strokeStyle = INK;
      g.strokeText(label.toUpperCase(), cx + 7, bottom + 38);
      g.fillStyle = ink;
      g.fillText(label.toUpperCase(), cx + 7, bottom + 38);
      // crest, shown only while the crowd is at its peak
      g.translate(cx, crest);
      g.fillStyle = GOLD; g.beginPath(); g.arc(0, 0, 13, 0, TAU); g.fill();
      g.fillStyle = GOLD_HI; g.beginPath(); g.arc(0, 0, 11, 0, TAU); g.fill();
      emblem(g, 8); g.fillStyle = c1; g.fill();
    });

    const S = r * 3.2;
    const drum = (rim, skin, studs) => this._sprite(S, S, (g) => {
      g.translate(S / 2, S / 2);
      g.fillStyle = INK; g.globalAlpha = 0.85;
      g.beginPath(); g.arc(0, 0, r * 1.2, 0, TAU); g.fill();
      g.globalAlpha = 1;
      g.fillStyle = rim(g); g.beginPath(); g.arc(0, 0, r * 0.84, 0, TAU); g.fill();
      g.fillStyle = skin(g); g.beginPath(); g.arc(0, 0, r * 0.76, 0, TAU); g.fill();
      g.setLineDash(this._geo.dash);
      g.lineCap = 'round'; g.lineWidth = r * 0.13; g.strokeStyle = studs;
      g.beginPath(); g.arc(0, 0, r, TOP, TOP + TAU * 0.99); g.stroke();
    });
    const radial = (g, inner, outer) => {
      const m = g.createRadialGradient(-r * 0.25, -r * 0.3, 0, 0, 0, r * 0.8);
      m.addColorStop(0, inner); m.addColorStop(1, outer);
      return m;
    };
    const glow = (rgb, a) => (g, w, h) => {
      g.translate(w / 2, h / 2); g.scale(w / 2, h / 2);
      const m = g.createRadialGradient(0, 0, 0.1, 0, 0, 1);
      m.addColorStop(0, `rgba(${rgb},${a})`); m.addColorStop(0.5, `rgba(${rgb},${a * 0.35})`); m.addColorStop(1, `rgba(${rgb},0)`);
      g.fillStyle = m; g.fillRect(-1, -1, 2, 2);
    };

    this._art = {
      key: c1,
      lang: locale(),
      mast,
      high: litMast('#ff9d2a', '#fff0b4', GOLD, GOLD_HI, GOLD),
      mid: litMast(c1, c2, ice ? '#0a2f66' : '#7a0a1a', null, PAPER),
      low: litMast(ALARM, '#fff', ALARM, '#fff', '#ff8d98'),
      alarm: this._sprite(80, 170, glow('255,30,50', 0.75)),
      halo: this._sprite(r * 4.2, r * 4.2, glow('255,196,70', 0.8)),
      drumSize: S,
      drum: drum((g) => metal(g, -r, r), (g) => radial(g, ice ? '#12509e' : '#a11426', ice ? '#041433' : '#2c040b'), 'rgba(255,255,255,.26)'),
      drumGold: drum(() => GOLD_HI, (g) => radial(g, '#ffe9a0', GOLD), 'rgba(255,206,77,.4)'),
      left: this._figures(this._geo.nextSize, PAPER),
      goal: this._figures(this._geo.nextSize, GOLD),
      pct: this._figures(16, PAPER),
      pctDark: this._figures(16, INK),
      mult: this._figures(+(r * 0.92).toFixed(1), PAPER),
      multDark: this._figures(+(r * 0.92).toFixed(1), INK),
      multSmall: this._figures(+(r * 0.66).toFixed(1), PAPER),
      multSmallDark: this._figures(+(r * 0.66).toFixed(1), INK),
    };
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
