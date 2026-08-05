import * as THREE from 'three';

import { Stage } from '../render/Stage.js';
import { Highway } from '../render/Highway.js';
import { Notes, NS } from '../render/Notes.js';
import { Sparks, AmbientDust } from '../render/Particles.js';
import { ShockRings } from '../render/ShockRings.js';
import { Arena } from '../render/Arena.js';
import { themeFor } from '../render/Themes.js';
import { laneX, JUDGE_Z, BASE_SCROLL } from '../render/layout.js';

import { audio } from '../audio/AudioEngine.js';
import { Conductor } from '../audio/Conductor.js';
import { MusicDirector } from '../audio/MusicDirector.js';

import { Judge, GRADE, GRADE_NAME, WINDOWS } from './Judge.js';
import { Scoring } from './Scoring.js';
import { Curinga, FX_LIST } from './Curinga.js';
import { haptics } from './Haptics.js';

import { TouchInput } from '../input/TouchInput.js';
import { HUD } from '../ui/HUD.js';
import { LyricBar } from '../ui/LyricBar.js';

import { PerfMonitor } from '../core/PerfMonitor.js';
import { settings } from '../core/Settings.js';
import { clamp, damp, lerp } from '../core/MathUtils.js';
import { bus } from '../core/EventBus.js';

const PT_LABEL = ['PERFEITO', 'BOM', 'QUASE', 'ERROU'];

/**
 * Which drum answers which lane.
 *
 * Both bois play the surdo line. The Marujada's own colours — caixa, repique,
 * agogô — have not gone anywhere, but they now come from the backing bateria
 * rather than from the player's hands. A caixa under a finger reads as thin and
 * papery next to a surdo, and it made hitting a note on the blue side feel like
 * less of an event than the same note on the red one.
 *
 * The drum being heavy is also a charting constraint, not just a sound: a surdo
 * rings for over a second, so strokes need room to speak. Both charts are
 * generated with a minimum gap that respects that.
 */
const SURDO_KIT = {
  lanes: ['surdo1', 'surdo2', 'surdo3', 'surdo1'],
  rate: [1.0, 1.0, 1.0, 1.06],
  big: 'surdo1',
  roll: 'repique',
  shakeBase: 0.18,
  shakeBig: 0.62,
};

const KIT = {
  garantido: SURDO_KIT,
  caprichoso: SURDO_KIT,
};

export class Game {
  constructor() {
    this.state = 'idle';   // idle | countdown | playing | paused | finished
    this.chart = null;
    this.side = 'garantido';
    this.theme = themeFor('garantido');

    this.stage = new Stage(document.getElementById('gl'));
    this.conductor = new Conductor(audio);
    this.music = new MusicDirector(audio, this.conductor);
    this.judge = new Judge();
    this.scoring = new Scoring();
    this.curinga = new Curinga(audio, this.scoring);
    this.hud = new HUD(document);
    this.lyrics = new LyricBar(document);
    this.input = new TouchInput(document.getElementById('lane-touch'), 4);

    this.perf = new PerfMonitor((preset) => this._applyQuality(preset));

    /* ---- scene graph ---- */
    this.arena = new Arena(this.theme, 780);
    this.highway = new Highway(this.theme, 4);
    this.notes = new Notes(this.theme);
    this.sparks = new Sparks(this.theme, 2600);
    this.dust = new AmbientDust(this.theme, 900);
    this.rings = new ShockRings(this.theme, 28);

    this.stage.scene.add(
      this.arena.group,
      this.highway.mesh,
      this.dust.points,
      this.notes.group,
      this.rings.mesh,
      this.sparks.points,
    );

    /* ---- runtime feel state ---- */
    this.pulse = 0;
    this.bassPulse = 0;
    this.hype = 0.5;
    this.sway = 0;
    this.curveAmp = 3.0;
    this.curveTwist = 0;
    this.scrollUnits = BASE_SCROLL;
    this.desat = 0;
    this.chroma = 0;
    this._screenPt = { x: 0, y: 0, visible: true };
    this._lastFrame = 0;
    this._rafId = 0;
    this._holdAccum = new Float32Array(8);
    this._pendingSwipe = new Map();   // pointerId -> { note, time }
    this.debugEl = document.getElementById('debug');
    this.autoplay = false;            // attract / stress mode
    this._countIn = 99;

    this._bindInput();
    this._bindPads();
    this._bindWindow();

    this.stats = { inputLatencyMs: 0, judgeMs: 0, frameBudgetMs: 0 };
  }

  /* ==================================================================== */
  /* setup                                                                */
  /* ==================================================================== */

  _applyQuality(preset) {
    this.stage.setQuality({ ...preset, bloom: preset.bloom && settings.get('bloom') });
    this.sparks.setBudget(preset.particleScale);
    this.dust.setBudget(preset.embers);
    this.arena.setCrowdBudget(preset.crowdCount);
    this.hud.drawHz = preset.hudFps;
  }

  applySettings() {
    audio.setVolume(settings.get('volume'));
    this.conductor.offsetSec = settings.get('audioOffsetMs') / 1000;
    this.stage.shakeEnabled = settings.get('shake');
    haptics.setEnabled(settings.get('haptics'));
    this.judge.assistEnabled = settings.get('assist') !== false;
    this.perf.enabled = settings.get('autoQuality');
    this.stage.setBloomEnabled(settings.get('bloom') && this.perf.preset.bloom);
    this.debugEl.classList.toggle('hidden', !settings.get('debug'));
    this._applyKeyScale();
    this._refreshScroll();
  }

  /**
   * One number drives every tap target the player has: the judgment-line pads,
   * the gems, the Curinga buttons and the height of the lane strip. The two DOM
   * halves are done with a custom property so the CSS keeps ownership of the
   * clamping — in particular the rule that the lane strip may never grow up
   * into the Curinga rail, which would let a pad eat a note.
   */
  _applyKeyScale() {
    const s = settings.get('keyScale') ?? 1;
    document.documentElement.style.setProperty('--key-scale', String(s));
    this.highway.setKeyScale(s);
    this.notes.setKeyScale(s);
  }

  _refreshScroll() {
    const base = this.chart?.scrollBase ?? 1;
    this.scrollUnits = BASE_SCROLL * settings.get('scrollSpeed') * base;
  }

  setSide(side) {
    this.side = side;
    this.theme = themeFor(side);
    document.body.dataset.side = side;
    const t = this.theme;
    const root = document.documentElement.style;
    root.setProperty('--side-1', t.css.p);
    root.setProperty('--side-2', t.css.s);
    root.setProperty('--side-glow', t.css.glow);
    root.setProperty('--side-deep', t.css.deep);

    this.arena.setTheme(t);
    this.highway.setTheme(t);
    this.notes.setTheme(t);
    this.sparks.setTheme(t);
    this.dust.setTheme(t);
    this.rings.setTheme(t);
    haptics.setSide(side);
  }

  /* ==================================================================== */
  /* input                                                                */
  /* ==================================================================== */

  _bindInput() {
    this.input.onDown = (lane, time, frac, id) => this._onDown(lane, time, frac, id);
    this.input.onSwipe = (lane, dir, time, id) => this._onSwipe(lane, dir, time, id);
    this.input.onUp = (lane, time, id) => this._onUp(lane, time, id);
  }

  _bindPads() {
    for (const btn of document.querySelectorAll('.curinga-pad')) {
      const fx = btn.dataset.fx;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        if (this.state !== 'playing') return;
        const t = this.conductor.timeAt(e.timeStamp || performance.now());
        const res = this.curinga.fire(fx, t);
        this.hud.firePad(fx);
        if (res.locked) return;
        haptics.curinga(res.mult);
        if (res.onCue) {
          this.hud.banner(res.mult >= 4 ? `CURINGA ×${res.mult}!` : `NA DEIXA ×${res.mult}`);
          this.hud.flash(0.55);
          this.stage.addShake(0.35);
          this.stage.addDolly(0.9);
          this.chroma = 1;
          for (let i = 0; i < this.chart.lanes; i++) {
            this.rings.fire(laneX(i, this.chart.lanes), 0.25, JUDGE_Z, this.songTime, {
              radius: 3.4, life: 0.62, thickness: 0.22, color: this.theme.accent,
            });
          }
          this.sparks.burst(0, 0.5, JUDGE_Z, 60, this.songTime, {
            color: this.theme.accent, speed: 11, life: 1.0, size: 15, grav: 7, spread: 2.4,
          });
        } else {
          this.hud.popup('FORA DA DEIXA', 'miss', window.innerWidth * 0.5, window.innerHeight * 0.42);
        }
      }, { passive: false });
    }
  }

  _bindWindow() {
    window.addEventListener('resize', () => {
      this.stage.resize();
      this.hud.resize();
    }, { passive: true });
    window.addEventListener('orientationchange', () => {
      setTimeout(() => { this.stage.resize(); this.hud.resize(); }, 220);
    });
    document.addEventListener('visibilitychange', () => {
      if (document.hidden && this.state === 'playing') this.pause();
    });
  }

  get songTime() { return this.conductor.songTime; }

  _onDown(lane, time, frac, id) {
    if (this.state !== 'playing') return;
    const t0 = performance.now();
    const st = this.conductor.timeAt(time);
    this.stats.inputLatencyMs = t0 - time;

    const note = this.judge.findCandidate(lane, st, frac);
    // A swipe note must not be consumed by the finger landing — the gesture has
    // not happened yet. Park it and wait for the move.
    if (note && note.type === 'swipe') {
      this._pendingSwipe.set(id, { note, time: st });
      this._feedbackTouch(lane, 0.25);
      return;
    }

    if (!note) {
      this._feedbackTouch(lane, 0.3);
      this._strayTap(lane);
      this.stats.judgeMs = performance.now() - t0;
      return;
    }

    const delta = st - note.time;
    const grade = this.judge.gradeFor(delta, false);
    if (grade === GRADE.MISS) {
      this._feedbackTouch(lane, 0.3);
      this._strayTap(lane);
      return;
    }

    if (note.type === 'hold') {
      note.state = NS.HOLDING;
      note.grade = grade;
      note.judgedAt = st;
      note.holdOwner = id;
      this.judge.activeHolds[lane] = note;
      this.notes.setNoteState(note.id, NS.HOLDING, st);
      this.notes.setHoldState(note.id, NS.HOLDING, st);
      haptics.startHold(note.big);
      this._award(note, grade, delta, true);
    } else {
      note.state = NS.HIT;
      note.grade = grade;
      note.judgedAt = st;
      this.notes.setNoteState(note.id, NS.HIT, st);
      haptics.hit(grade, note.big);
      this._award(note, grade, delta, false);
    }
    this.stats.judgeMs = performance.now() - t0;
  }

  _onSwipe(lane, dir, time, id) {
    if (this.state !== 'playing') return;
    const st = this.conductor.timeAt(time);
    const pending = this._pendingSwipe.get(id);
    let note = pending?.note;
    let refTime = pending?.time ?? st;

    if (!note || note.state !== 0) {
      note = this.judge.findCandidate(lane, st, -1);
      refTime = st;
      if (!note || note.type !== 'swipe') return;
    }
    this._pendingSwipe.delete(id);

    const delta = refTime - note.time;
    let grade = this.judge.gradeFor(delta, true);
    if (grade === GRADE.MISS) return;

    // Wrong direction still counts, one grade down. Being strict here reads as
    // broken on a phone; being free reads as pointless. One step is the deal.
    const want = note.dir;
    const ok = want === dir || (want === 'U' && (dir === 'U' || dir === 'D'));
    if (!ok) grade = Math.min(GRADE.GOOD, grade + 1);

    note.state = NS.HIT;
    note.grade = grade;
    note.judgedAt = st;
    this.notes.setNoteState(note.id, NS.HIT, st);
    haptics.roll();
    this._award(note, grade, delta, false, true);
  }

  _onUp(lane, time, id) {
    this._pendingSwipe.delete(id);
    if (this.state !== 'playing') return;
    const st = this.conductor.timeAt(time);
    const held = this.judge.activeHolds[lane];
    if (!held || held.holdOwner !== id) return;

    haptics.stopHold();
    this.judge.activeHolds[lane] = null;

    if (st >= held.endTime - WINDOWS.holdRelease) {
      this._completeHold(held, st);
    } else {
      held.state = NS.DROPPED;
      this.notes.setNoteState(held.id, NS.DROPPED, st);
      this.notes.setHoldState(held.id, NS.DROPPED, st);
      this.scoring.holdDropped();
      audio.duck(0.35, 0.2);
      haptics.miss();
      this.hud.popup('SOLTOU!', 'miss', this._laneScreenX(lane), this._judgeScreenY() - 40);
      this.hud.setCombo(0, false);
    }
  }

  _completeHold(note, st) {
    note.state = NS.HIT;
    this.notes.setNoteState(note.id, NS.HIT, st);
    this.notes.setHoldState(note.id, NS.HIT, st);
    const kit = this._kit;
    audio.play(kit.lanes[note.lane % 4], { gain: 0.55, pan: note.lane, rate: 0.94 });
    this.sparks.burst(laneX(note.lane, this.chart.lanes), 0.3, JUDGE_Z, 34, this.songTime, {
      color: this.theme.accent, speed: 8.5, life: 0.8, size: 13, grav: 8,
    });
    this.rings.fire(laneX(note.lane, this.chart.lanes), 0.25, JUDGE_Z, this.songTime, {
      radius: 3.0, life: 0.55, thickness: 0.24, color: this.theme.accent,
    });
    this.stage.addShake(0.28);
    this.hud.popup('SEGUROU!', 'perfect', this._laneScreenX(note.lane), this._judgeScreenY() - 40);
  }

  /* ==================================================================== */
  /* feedback                                                             */
  /* ==================================================================== */

  get _kit() { return KIT[this.side]; }

  /**
   * A tap that scores nothing still hits a drum.
   *
   * You are holding a caixa. Striking it has to make a noise, whether or not
   * the chart wanted that stroke — otherwise a mistimed hit and an input the
   * game never received sound exactly alike, and the player learns nothing from
   * either. It is the lane's own voice so a stray tap tells you *which* drum
   * you played, pitched and panned like the real thing, just under the level of
   * a stroke that scores.
   */
  _strayTap(lane) {
    const kit = this._kit;
    audio.play(kit.lanes[lane % 4], {
      gain: 0.42,
      pan: lane,
      rate: kit.rate[lane % 4],
    });
  }

  _feedbackTouch(lane, amount) {
    this.highway.flashLane(lane, amount);
  }

  _laneScreenX(lane) {
    this.stage.projectToScreen(laneX(lane, this.chart.lanes), 0.6, JUDGE_Z, this._screenPt);
    return this._screenPt.x;
  }

  _judgeScreenY() {
    this.stage.projectToScreen(0, 0.6, JUDGE_Z, this._screenPt);
    return this._screenPt.y;
  }

  _award(note, grade, delta, isHoldHead, isSwipe = false) {
    const lanes = this.chart.lanes;
    const x = laneX(note.lane, lanes);
    const st = this.songTime;
    const kit = this._kit;
    const perfect = grade === GRADE.PERFECT;

    /* ---------- audio: the player IS the lead drummer ---------- */
    const vel = perfect ? 1.0 : grade === GRADE.GREAT ? 0.86 : 0.68;
    if (isSwipe) {
      // a swipe is a roll, not a hit — three fast strokes
      for (let i = 0; i < 3; i++) {
        audio.play(kit.roll, {
          when: audio.now + i * 0.031, gain: vel * (0.62 - i * 0.12),
          rate: 1.0 + i * 0.06, pan: note.lane,
        });
      }
      audio.play(kit.lanes[note.lane % 4], { gain: vel * 0.5, pan: note.lane, rate: 1.05 });
    } else if (note.big) {
      audio.play(kit.big, { gain: vel * 1.0, pan: note.lane, rate: kit.rate[note.lane % 4] });
      if (this.side === 'garantido') {
        audio.play('surdo1', { gain: vel * 0.45, pan: note.lane, rate: 0.72 }); // sub reinforcement
      }
    } else {
      audio.play(kit.lanes[note.lane % 4], { gain: vel * 0.8, pan: note.lane, rate: kit.rate[note.lane % 4] });
    }

    /* ---------- score ---------- */
    const pts = this.scoring.judge(grade, delta * 1000, note.big);
    this.music.setIntensity(clamp(this.scoring.galeraNorm * 0.7 + Math.min(1, this.scoring.combo / 40) * 0.3, 0, 1));

    /* ---------- visuals ---------- */
    const heavy = note.big && this.side === 'garantido';
    const force = (perfect ? 1 : 0.72) * (note.big ? 1 : 0.42);

    this.highway.flashLane(note.lane, 0.6 + force * 0.8);
    // Shake is proportional to impact force, and a running combo makes the
    // whole Bumbódromo hit harder — a surdo at 100 combo should not feel the
    // same as the first one of the song.
    const drive = 1 + Math.min(0.45, this.scoring.combo / 140) + (this.scoring.fever ? 0.2 : 0);
    this.stage.addShake((note.big ? kit.shakeBig : kit.shakeBase) * (perfect ? 1 : 0.7) * drive);
    this.stage.addRoll((note.lane - (lanes - 1) / 2) * 0.004 * (note.big ? 2.4 : 1));
    if (heavy) { this.bassPulse = 1; this.stage.addDolly(0.35); this.chroma = Math.max(this.chroma, 0.55); }

    const pc = perfect ? this.theme.accent : this.theme.particle;
    const n = perfect ? (note.big ? 34 : 22) : grade === GRADE.GREAT ? 13 : 7;
    this.sparks.burst(x, 0.28, JUDGE_Z, n, st, {
      color: pc,
      speed: note.big ? 9.5 : 6.6,
      life: perfect ? 0.8 : 0.55,
      size: note.big ? 15 : 11,
      grav: 10,
      spread: isSwipe ? 2.2 : 1,
    });
    this.rings.fire(x, 0.22, JUDGE_Z, st, {
      radius: note.big ? 3.6 : 2.1,
      life: note.big ? 0.62 : 0.4,
      thickness: note.big ? 0.26 : 0.16,
      color: perfect ? this.theme.accent : this.theme.primary,
    });

    /* ---------- HUD ---------- */
    const label = perfect ? PT_LABEL[0] : GRADE_NAME[grade];
    const cls = ['perfect', 'great', 'good', 'miss'][grade];
    const sx = this._laneScreenX(note.lane);
    const sy = this._judgeScreenY() - 52;
    // Only tell the player they are early/late when it actually cost them
    // something. Labelling a PERFECT "late" is noise that trains nothing.
    const lateness = perfect ? 0 : (delta < 0 ? -1 : 1);
    this.hud.popup(label, cls, sx, sy, lateness);
    this.hud.pushTiming(delta * 1000);
    if (this.scoring.combo > 0 && this.scoring.combo % 25 === 0) {
      this.hud.banner(`${this.scoring.combo} SEGUIDAS!`);
      haptics.fever();
    }
    this.hud.flash(perfect ? (note.big ? 0.5 : 0.28) : 0.12);
    this.pulse = Math.min(1.4, this.pulse + (note.big ? 0.9 : 0.4));

    if (!isHoldHead) bus.emit('note:hit', note, grade, pts);
  }

  _onMiss(note) {
    this.scoring.judge(GRADE.MISS, 0, note.big);
    this.notes.setNoteState(note.id, NS.MISS, this.songTime);
    if (note.type === 'hold') this.notes.setHoldState(note.id, NS.MISS, this.songTime);
    audio.duck(0.42, 0.24);
    haptics.miss();
    this.hud.popup(PT_LABEL[3], 'miss', this._laneScreenX(note.lane), this._judgeScreenY() - 30);
    this.hud.setCombo(0, false);
    this.music.setIntensity(clamp(this.scoring.galeraNorm, 0, 1));
    this.stage.addShake(0.06);
  }

  /* ==================================================================== */
  /* lifecycle                                                            */
  /* ==================================================================== */

  async play(chart) {
    this.chart = chart;
    this.setSide(chart.side);
    this._refreshScroll();

    this.input.setLanes(chart.lanes);
    this.judge.setChart(chart);
    this.judge.reset();
    this.scoring.reset();
    this.curinga.setChart(chart);
    this.notes.setChart(chart);
    this.notes.resetStates();
    this.sparks.clear();
    this.rings.clear();
    this.music.load(chart);
    this.hud.reset();
    this.hud.setSongTitle(chart.title);
    this.hud.missWindowMs = WINDOWS.miss * 1000;
    this.lyrics.setChart(chart);
    this.hud.show();
    this.perf.reset();
    this.applySettings();

    await audio.resume();
    audio.startCrowd(0.14);
    audio.setPercussionBrightness(1);

    this.conductor.start(chart.leadIn);
    this.music.start();
    this.input.enable();
    this.state = 'playing';
    this._countIn = 99;
    this._lastFrame = performance.now();
    this._startLoop();
    bus.emit('game:start', chart);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this.input.releaseAll();
    this.input.disable();
    haptics.killAll();
    this.music.stop();
    this.conductor.stop();
    audio.suspend();
    // Any sustain in progress is credited, not punished. Clearing activeHolds
    // without resolving the notes would leave them in HOLDING forever: the
    // miss collector skips non-pending notes, so they would never resolve and
    // their tails would hang on the highway for the rest of the song.
    const st = this.songTime;
    for (let i = 0; i < this.judge.activeHolds.length; i++) {
      const n = this.judge.activeHolds[i];
      if (!n) continue;
      n.state = NS.HIT;
      this.notes.setNoteState(n.id, NS.HIT, st);
      this.notes.setHoldState(n.id, NS.HIT, st);
      this.judge.activeHolds[i] = null;
    }
    bus.emit('game:pause');
  }

  async resume() {
    if (this.state !== 'paused') return;
    await audio.resume();
    this.conductor.running = true;
    this.conductor.resync();
    this.music.start();
    this.input.enable();
    this.state = 'playing';
    this._lastFrame = performance.now();
    bus.emit('game:resume');
  }

  stop() {
    this.state = 'idle';
    this.input.disable();
    haptics.killAll();
    this.music.stop();
    this.conductor.stop();
    audio.stopCrowd();
    cancelAnimationFrame(this._rafId);
    this._rafId = 0;
    this.hud.hide();
  }

  /** QA helper: jump the whole timeline to `t` seconds without breaking sync. */
  seek(t) {
    if (!this.chart || this.state !== 'playing') return;
    const delta = t - this.songTime;
    this.conductor.shiftStart(-delta);
    for (const n of this.chart.notes) {
      if (n.time < t && n.state === 0) {
        n.state = NS.HIT;
        n.grade = GRADE.PERFECT;
        this.notes.setNoteState(n.id, NS.HIT, t - 5);
        if (n.type === 'hold') this.notes.setHoldState(n.id, NS.HIT, t - 5);
      }
    }
    this.judge.cursor = 0;
    this.judge.advance(t);
    this.curinga.cursor = 0;
    this.curinga.update(t);
    // Restarting the director re-seeks the arrangement cursor to the new clock.
    this.music.stop();
    this.music.start();
  }

  _finish(failed) {
    if (this.state === 'finished') return;
    this.state = 'finished';
    this.input.disable();
    haptics.killAll();
    this.music.stop();
    this.conductor.stop();
    for (let i = 0; i < this.judge.activeHolds.length; i++) this.judge.activeHolds[i] = null;
    audio.setCrowdLevel(failed ? 0.05 : 0.3);
    if (!failed) {
      audio.play('grito', { stem: 'fx', gain: 0.8 });
      audio.play('apito', { stem: 'fx', gain: 0.5, when: audio.now + 0.35 });
    }
    setTimeout(() => audio.stopCrowd(), 2500);
    bus.emit('game:finish', {
      failed,
      scoring: this.scoring,
      chart: this.chart,
      perf: this.perf,
    });
  }

  /* ==================================================================== */
  /* main loop                                                            */
  /* ==================================================================== */

  _startLoop() {
    if (this._rafId) return;
    const frame = (now) => {
      this._rafId = requestAnimationFrame(frame);
      this._tick(now);
    };
    this._rafId = requestAnimationFrame(frame);
  }

  _tick(now) {
    const rawDt = now - this._lastFrame;
    this._lastFrame = now;
    const dt = Math.min(0.05, Math.max(0.0005, rawDt / 1000));
    this.perf.sample(rawDt);

    if (this.state === 'paused') {
      this.stage.render(now * 0.001);
      return;
    }

    /* ---------------- clock ---------------- */
    this.conductor.update(now);
    const st = this.conductor.songTime;
    const chart = this.chart;

    if (this.state === 'playing') {
      this._countIn_(st);
      this.judge.advance(st);
      if (this.autoplay) this._autoplay(st);
      this.judge.collectMisses(st, (n) => this._onMiss(n));
      this._updateHolds(st, dt);
      this.curinga.update(st);
      this.scoring.update(dt, true);

      if (this.scoring.failed) this._finish(true);
      else if (st > chart.duration) this._finish(false);
    }

    /* ---------------- musical feel ---------------- */
    const beat = chart.tempo.beatAtTime(Math.max(0, st));
    const beatFrac = beat - Math.floor(beat);
    const beatPulse = Math.pow(1 - beatFrac, 3);
    const bpm = chart.tempo.bpmAtBeat(beat);
    const secPerBeat = 60 / bpm;

    this.pulse = damp(this.pulse, beatPulse * 0.28, 9, dt);
    this.bassPulse = Math.max(0, this.bassPulse - dt * 2.6);
    this.chroma = Math.max(0, this.chroma - dt * 3.2);

    const gal = this.scoring.galeraNorm;
    this.hype = damp(this.hype, clamp(gal * 0.8 + Math.min(1, this.scoring.combo / 50) * 0.35, 0, 1), 3, dt);
    this.desat = damp(this.desat, gal < 0.3 ? (0.3 - gal) * 2.2 : 0, 4, dt);

    // Dynamic stem mixing: the bateria gets muffled when the crowd cools off,
    // and snaps wide open when a combo is running.
    const brightness = clamp(gal * 0.72 + Math.min(1, this.scoring.combo / 30) * 0.34 + (this.scoring.fever ? 0.12 : 0), 0, 1);
    audio.setPercussionBrightness(brightness);
    audio.setCrowdLevel(0.06 + this.hype * 0.24);
    this.music.setIntensity(clamp(gal * 0.7 + Math.min(1, this.scoring.combo / 40) * 0.3, 0.15, 1));

    /* ---------------- camera / track motion ---------------- */
    this.curveTwist = st * 0.15;
    this.curveAmp = 2.4 + Math.sin(st * 0.11) * 1.5 + this.hype * 0.7;
    this.sway = Math.sin(st * 0.23) * 0.42;
    this.stage.updateCamera(dt, st, this.sway);

    /* ---------------- render objects ---------------- */
    const scroll = st * this.scrollUnits;
    const beatUnits = this.scrollUnits * secPerBeat;
    const energy = this._sectionEnergy(beat);

    this.highway.update(dt, st, scroll, beatUnits, this.pulse, this.bassPulse, energy, gal, this.curveAmp, this.curveTwist);
    this.notes.update(st, this.scrollUnits, this.pulse, this.curveAmp, this.curveTwist);
    this.sparks.update(st, this.stage.pixelRatio, this.curveAmp, this.curveTwist);
    this.dust.update(st, this.stage.pixelRatio, this.hype);
    this.rings.update(st, this.curveAmp, this.curveTwist);
    this.arena.update(st, this.hype, beatPulse);

    const comp = this.stage.post.compMat.uniforms;
    comp.uDesat.value = this.desat;
    comp.uChroma.value = this.chroma;
    comp.uBloom.value = 0.34 + this.hype * 0.22 + this.pulse * 0.16;

    /* ---------------- HUD ---------------- */
    this.hud.setScore(this.scoring.displayScore);
    this.hud.setCombo(this.scoring.combo, this.scoring.fever);
    this.hud.setProgress(clamp(st / chart.duration, 0, 1));
    for (const fx of FX_LIST) {
      const lock = this.curinga.lockUntil[fx];
      const cd = lock > st ? clamp((lock - st) / 1.15, 0, 1) : 0;
      this.hud.setPad(fx, this.curinga.cueState[fx], cd > 0, cd);
    }
    this.hud.update(dt, {
      galera: gal,
      mult: this.scoring.multiplier,
      comboFrac: (this.scoring.combo % 25) / 25,
      fever: this.scoring.fever,
      boost: this.curinga.boostActive,
      pulse: this.pulse,
      time: st,
      color1: this.theme.css.p,
      color2: this.theme.css.s,
    });
    this.lyrics.update(st);

    /* ---------------- draw ---------------- */
    this.stage.render(st);

    if (settings.get('debug')) this._drawDebug(rawDt, st);
  }

  _sectionEnergy(beat) {
    const secs = this.chart.sections;
    if (!secs.length) return 1;
    let i = 0;
    while (i < secs.length - 1 && secs[i + 1].beat <= beat) i++;
    return secs[i].energy / 3;
  }

  /**
   * COUNT-IN — the lead-in must be audible, not just empty air. Four beats of
   * agogô with a spoken-size number on screen so beat 1 is never a surprise.
   */
  _countIn_(st) {
    if (st >= 0.05) { this._countIn = 0; return; }
    const spb = 60 / this.chart.tempo.bpmAtBeat(0);
    const n = Math.ceil(-st / spb);
    if (n === this._countIn || n > 4 || n < 1) return;
    this._countIn = n;
    audio.play(n === 1 ? 'agogo' : 'agogoLo', { gain: 0.55, pan: 1 });
    audio.play('chocalho', { gain: 0.3, pan: 2 });
    this.hud.banner(String(n));
    this.pulse = Math.min(1.4, this.pulse + 0.5);
    for (let i = 0; i < this.chart.lanes; i++) this.highway.flashLane(i, 0.35);
  }

  /**
   * ATTRACT / STRESS MODE — a virtual player that hits everything on time.
   *
   *  This is the harness the performance pass is measured against: it drives
   *  the *complete* pipeline (audio voices, particle bursts, shock rings, HUD
   *  popups, screen shake, haptics) at the chart's true note density, including
   *  the apoteose sections where a human would be dropping notes. If the frame
   *  budget survives autoplay, it survives a real player.
   */
  _autoplay(st) {
    const notes = this.chart.notes;
    const lanes = this.judge.activeHolds;

    for (let i = this.judge.cursor; i < notes.length; i++) {
      const n = notes[i];
      if (n.time > st) break;
      if (n.state !== 0) continue;

      // Deliberately NOT gated on the PERFECT window: when the harness runs on
      // a throttled/occluded tab the tick interval can exceed the window, and a
      // stress test that silently stops firing effects measures nothing.
      const delta = Math.min(st - n.time, WINDOWS.perfect);

      if (n.type === 'hold') {
        n.state = NS.HOLDING;
        n.grade = GRADE.PERFECT;
        n.judgedAt = st;
        n.holdOwner = -777;
        lanes[n.lane] = n;
        this.notes.setNoteState(n.id, NS.HOLDING, st);
        this.notes.setHoldState(n.id, NS.HOLDING, st);
        this._award(n, GRADE.PERFECT, delta, true);
      } else {
        n.state = NS.HIT;
        n.grade = GRADE.PERFECT;
        n.judgedAt = st;
        this.notes.setNoteState(n.id, NS.HIT, st);
        this._award(n, GRADE.PERFECT, delta, false, n.type === 'swipe');
      }
    }

    // fire curinga pads on their cues too, so the stress test includes them
    for (const fx of FX_LIST) {
      if (this.curinga.cueState[fx] <= 0.5) continue;
      const cue = this.curinga.cueFor(fx, st);
      if (!cue) continue;
      const res = this.curinga.fire(fx, st);
      this.hud.firePad(fx);
      if (!res.onCue) continue;
      this.hud.banner(res.mult >= 4 ? `CURINGA ×${res.mult}!` : `NA DEIXA ×${res.mult}`);
      this.stage.addShake(0.32);
      this.chroma = 1;
      this.sparks.burst(0, 0.5, JUDGE_Z, 60, st, {
        color: this.theme.accent, speed: 11, life: 1.0, size: 15, grav: 7, spread: 2.4,
      });
    }
  }

  _updateHolds(st, dt) {
    const holds = this.judge.activeHolds;
    for (let lane = 0; lane < holds.length; lane++) {
      const n = holds[lane];
      if (!n) continue;

      this.scoring.holdTick(dt, n.big);
      this._holdAccum[lane] += dt;

      // rhythmic sparks + ring pips along the sustain so it never feels dead
      const step = this.side === 'garantido' ? 0.11 : 0.08;
      if (this._holdAccum[lane] >= step) {
        this._holdAccum[lane] = 0;
        this.sparks.burst(laneX(lane, this.chart.lanes), 0.25, JUDGE_Z, 4, st, {
          color: this.theme.accent, speed: 4.2, life: 0.42, size: 8, grav: 5, spread: 0.7,
        });
        this.highway.flashLane(lane, 0.28);
        if (this.side === 'garantido') this.bassPulse = Math.max(this.bassPulse, 0.55);
        this.stage.addShake(0.035);
      }

      if (st >= n.endTime) {
        holds[lane] = null;
        haptics.stopHold();
        this._completeHold(n, st);
      }
    }
  }

  _drawDebug(rawDt, st) {
    const p = this.perf;
    const s = this.scoring;
    const jank = p.totalFrames ? ((p.longFrames / p.totalFrames) * 100).toFixed(1) : '0.0';
    const cls = p.p95 > 19 ? 'bad' : p.p95 > 17 ? 'warn' : '';
    this.debugEl.innerHTML =
      `<b class="${cls}">${p.fps.toFixed(0)} fps  p95 ${p.p95.toFixed(1)}ms</b>\n` +
      `tier ${p.tier}  dpr ${this.stage.pixelRatio.toFixed(2)}  jank ${jank}%\n` +
      `draws ${this.stage.renderer.info.render.calls}  tris ${(this.stage.renderer.info.render.triangles / 1000).toFixed(1)}k\n` +
      `sync ${this.conductor.syncErrorMs.toFixed(2)}ms  resync ${this.conductor.resyncCount}\n` +
      `outLat ${(audio.outputLatency * 1000).toFixed(1)}ms  off ${settings.get('audioOffsetMs')}ms  ${audio.onMediaChannel ? 'mídia' : 'campainha'}\n` +
      `input ${this.stats.inputLatencyMs.toFixed(1)}ms  judge ${this.stats.judgeMs.toFixed(2)}ms\n` +
      `hit μ ${s.meanOffsetMs.toFixed(1)}ms  σ ${s.timingSpreadMs.toFixed(1)}ms\n` +
      `song ${st.toFixed(2)}s  notes ${s.totalJudged}/${this.chart.notes.length}`;
  }
}
