import * as THREE from 'three';

import { Stage } from '../render/Stage.js';
import { Highway } from '../render/Highway.js';
import { Notes, NS } from '../render/Notes.js';
import { CuringaGate } from '../render/CuringaGate.js';
import { Sparks, AmbientDust } from '../render/Particles.js';
import { ShockRings } from '../render/ShockRings.js';
import { Arena } from '../render/Arena.js';
import { ArenaFloor } from '../render/ArenaFloor.js';
import { Ribbons } from '../render/Ribbons.js';
import { Boi } from '../render/Boi.js';
import { Motocars } from '../render/Motocars.js';
import { themeFor } from '../render/Themes.js';
import {
  laneX, JUDGE_Z, BATERIA_JUDGE_Z, BASE_SCROLL, DRUM_ASPECT,
  BIG_DRUM_R, BIG_DRUM_HEAD, BIG_DRUM_RIM,
} from '../render/layout.js';

import { audio } from '../audio/AudioEngine.js';
import { Conductor } from '../audio/Conductor.js';
import { MusicDirector } from '../audio/MusicDirector.js';

import { Judge, GRADE, WINDOWS, WIDE_WINDOWS } from './Judge.js';
import { Scoring } from './Scoring.js';
import { Curinga, FX_LIST } from './Curinga.js';
import { haptics } from './Haptics.js';

import { TouchInput } from '../input/TouchInput.js';
import { GamepadInput } from '../input/GamepadInput.js';
import { HUD } from '../ui/HUD.js';
import { LyricBar } from '../ui/LyricBar.js';

import { PerfMonitor } from '../core/PerfMonitor.js';
import { settings } from '../core/Settings.js';
import { clamp, damp, lerp } from '../core/MathUtils.js';
import { bus } from '../core/EventBus.js';
import { t } from '../core/I18n.js';

const GRADE_KEYS = ['game.perfect', 'game.great', 'game.good', 'game.miss'];

/**
 * A press that hit nothing has to say a DIFFERENT WORD from PT_LABEL[3].
 *
 * "ERROU" is what a note the player never touched says. If a wrong press said
 * it too, the two mistakes would be indistinguishable on screen — and they are
 * corrected with opposite instincts: one means "you are not playing enough",
 * the other means "you are playing things that are not there". "FORA!" is what
 * gets shouted at a stroke that is outside the pattern.
 */
/**
 * The stray ring is dark on purpose. Every other ring in the game is bright
 * theme colour, and on garantido — whose primary is 0xff2637 — a bright red one
 * would be indistinguishable from a landed hit. This reaches the shader at
 * about a quarter of that radiance, so it reads as a bruise at the judge line
 * instead of a reward: the visual twin of the choked, detuned stroke _badTap
 * plays over it.
 */
const STRAY_COLOR = new THREE.Color(0x8e1119);

/**
 * PENALTY COOLDOWN — bill the mistake, not the panic.
 *
 * Only the PENALTY is gated. The dull stroke in _badTap still fires on every
 * single press, so the pads never go dead under a fast hand and the input
 * always answers; what the player stops paying for is the same mistake twice.
 *
 * The global gate does most of the work, and there are two real inputs behind
 * the number:
 *   • the mash. Eight presses inside 200 ms is one panic, not eight decisions.
 *     At 220 ms that whole burst is billed once. Without it a lost player can
 *     delete a chart's score in under a second, which ends the run emotionally
 *     long before the galera meter ends it.
 *   • the chord. Four fingers land over ~20-60 ms and one of them is always the
 *     early one. Those fingers are in DIFFERENT lanes, so only a global gate
 *     can stop one chord being charged three times.
 *
 * The per-lane gate is longer because stabbing one dead pad over and over is
 * the same wrong idea repeated, not new information. 400 ms is a little under
 * a beat at 160 BPM, so a player working a genuinely busy lane can still be
 * billed for two separate mistakes inside a bar.
 *
 * Both are stamped with the INPUT event's timestamp rather than song time: that
 * clock is monotonic for the life of the page, so a seek, a pause or a restart
 * can never leave a stamp in the future and silently switch the penalty off.
 */
const STRAY_CD_MS = 220;
const STRAY_CD_LANE_MS = 400;
const BIG_BOTH_HANDS = 0.060;
const ROLL_MIN_GAP = 0.045;
const ROLL_SCORE_INTERVAL = 0.09;
const AUTOPLAY_HOLD_OWNER = -777;
const ZONE_KIT = ['surdo1', 'caixa'];
const ZONE_PAN = [1, 2];

/**
 * How loud the synthesised drum sits under the record.
 *
 * The stroke the player just earned is already in the drum stem, at the instant
 * the bateria played it. This layer fires at the instant of the tap instead,
 * which is the difference between feeling your hit and merely hearing it — but
 * it is a reinforcement, not a voice, and above about a third it starts to flam
 * audibly against the record whenever the player is a few milliseconds off.
 */
const HIT_LAYER = 0.34;

const GOLD = new THREE.Color(1.0, 0.70, 0.20);
/** Fireworks open behind the boi, in front of the far stand. */
const SKY_Z = -96;
/** The scene runs on this long after the last beat. By then the results cover it and the loop stops. */
const ENCORE_S = 3.2;

/**
 * The fallback drum for a lane, and the parts of a hit that are not a voice.
 *
 * A generated chart names the drum for every playable stroke, taken from the
 * bateria it was transcribed out of, so `lanes` is only reached for a chart
 * that predates the transcription. It used to be the whole story: every stroke
 * came out as a surdo chosen by which lane the thumb landed in, which meant the
 * one part of the bateria the player could hear themselves play was the one
 * part that was not the record.
 *
 * The drum being heavy is also a charting constraint, not just a sound: a surdo
 * rings for over a second, so strokes need room to speak. Both charts are
 * generated with a minimum gap that respects that.
 */
const SURDO_KIT = {
  lanes: ['surdo1', 'surdo2', 'surdo3', 'surdo1'],
  rate: [1.0, 1.0, 1.0, 1.06],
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
    this.curinga = new Curinga(audio, this.scoring, this.conductor);
    // Both the pad and the autoplay path go through fire(), so the gate is
    // consumed here rather than at either call site.
    this.curinga.onFire = (fx, onCue, mult, cue) => {
      if (cue) this.curingaGate.consume(this.chart.curinga.indexOf(cue), this.songTime);
    };
    this.hud = new HUD(document);
    this.lyrics = new LyricBar(document);
    this.input = new TouchInput(document.getElementById('lane-touch'), 4);
    this.input.setZoneMapper((clientX, clientY) => this._drumZoneAt(clientX, clientY));
    this.gamepad = new GamepadInput(4);
    this.gamepad.onActuatorChange = (actuator) => haptics.setGamepadActuator(actuator);

    this.perf = new PerfMonitor(
      (preset) => this._applyQuality(preset),
      () => this._applyPace(),
    );
    this._performanceGpu = null;
    this.perf.attachRenderer(this.stage.renderer);
    this.perf.setSnapshotProvider(() => this._performanceSnapshot());

    /* ---- scene graph ---- */
    this.arena = new Arena(this.theme);
    // The building the crowd is sitting in, in the order you meet it looking
    // down the bowl: the lit sand the bois parade on, then the LED boards
    // ringing the seating.
    this.arenaFloor = new ArenaFloor(this.theme);
    this.ribbons = new Ribbons(this.theme);
    this.boi = new Boi(this.theme);
    this.motocars = new Motocars(this.theme);
    this.highway = new Highway(this.theme, 4);
    this.notes = new Notes(this.theme);
    this.curingaGate = new CuringaGate(this.theme, 4);
    this.sparks = new Sparks(this.theme);
    this.dust = new AmbientDust(this.theme, 900);
    this.rings = new ShockRings(this.theme, 28);

    this.stage.scene.add(
      this.arena.group,
      this.arenaFloor.mesh,
      this.ribbons.group,
      this.boi.mesh,
      this.motocars.mesh,
      this.highway.mesh,
      this.dust.points,
      this.curingaGate.mesh,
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
    this._drumLabels = [...document.querySelectorAll('.bateria-zones span')];
    this._drumLabelXY = [-999, -999, -999, -999, -999, -999];
    this._drumTouchTop = Infinity;
    this._drumSplitX = this.stage.width * 0.5;
    // Rebuilt in place every frame. A fresh literal per frame is a small object
    // sixty times a second on top of everything else the loop touches, and a
    // nursery collection landing on a downbeat is exactly the stutter this is
    // all trying to avoid.
    this._hudState = {
      galera: 0, mult: 1, stepFrac: 0, hitsToNext: 0, nextMult: 0, fever: false, boost: false,
      boostFrac: 0, boostMult: 1, pulse: 0, time: 0, color1: '#fff', color2: '#fff',
    };
    this._lastFrame = 0;
    this._rafId = 0;
    this._holdAccum = new Float32Array(8);
    this._pendingSwipe = new Map();   // pointerId -> { note, time }
    this.playStyle = 'classic';
    this._bigGrace = [null, null];
    this._rolls = new Map();          // note id -> active BATERIA roll
    this._lastPts = 0;
    this._strayT = 0;                 // input time of the last billed stray, any lane
    this._strayLaneT = new Float64Array(8);   // ...and per lane
    this._secIdx = 0;
    this.debugEl = document.getElementById('debug');
    this._debugNextAt = 0;
    this.autoplay = false;            // attract / stress mode
    this._countIn = 99;
    this.unison = 0;                  // 0..1 crowd chanting together
    this._wasFever = false;
    this._shellTurn = 0;              // which side of the sky opens first
    this._reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    this._encore = 0;                 // seconds the show has run past the last beat
    this._stale = true;               // the paused picture has to be drawn again

    this._bindInput();
    this._bindPads();
    this._bindWindow();

    this.stats = { inputLatencyMs: 0, judgeMs: 0, frameBudgetMs: 0 };
  }

  /* ==================================================================== */
  /* setup                                                                */
  /* ==================================================================== */

  _performanceSnapshot() {
    const renderer = this.stage.renderer;
    const gl = renderer.getContext();
    if (!this._performanceGpu) {
      try {
        const debug = gl.getExtension('WEBGL_debug_renderer_info');
        this._performanceGpu = {
          vendor: gl.getParameter(debug?.UNMASKED_VENDOR_WEBGL || gl.VENDOR),
          renderer: gl.getParameter(debug?.UNMASKED_RENDERER_WEBGL || gl.RENDERER),
          version: gl.getParameter(gl.VERSION),
          shadingLanguage: gl.getParameter(gl.SHADING_LANGUAGE_VERSION),
          maxTextureSize: gl.getParameter(gl.MAX_TEXTURE_SIZE),
          maxSamples: gl.getParameter(gl.MAX_SAMPLES),
        };
      } catch (error) {
        this._performanceGpu = { error: error?.message || String(error) };
      }
    }
    const info = renderer.info;
    let activeHolds = 0;
    for (let i = 0; i < this.judge.activeHolds.length; i++) {
      if (this.judge.activeHolds[i]) activeHolds++;
    }
    return {
      game: {
    state: this.state,
    songId: this.chart?.id || null,
    difficulty: this.chart?.difficulty || null,
    playStyle: this.playStyle,
    songTime: Number.isFinite(this.songTime) ? +this.songTime.toFixed(2) : null,
    chartNotes: this.chart?.notes?.length || 0,
      },
      renderer: {
    cssWidth: this.stage.width,
    cssHeight: this.stage.height,
    bufferWidth: gl.drawingBufferWidth,
    bufferHeight: gl.drawingBufferHeight,
    pixelRatio: this.stage.pixelRatio,
    bloom: this.stage.post.enabled,
    calls: info.render.calls,
    triangles: info.render.triangles,
    points: info.render.points,
    lines: info.render.lines,
    geometries: info.memory.geometries,
    textures: info.memory.textures,
    programs: info.programs?.length ?? null,
    contextLost: gl.isContextLost(),
    gpu: this._performanceGpu,
      },
      audio: {
    state: audio.ctx?.state || null,
    sampleRate: audio.ctx?.sampleRate || null,
    baseLatencyMs: Number.isFinite(audio.ctx?.baseLatency) ? +(audio.ctx.baseLatency * 1000).toFixed(2) : null,
    outputLatencyMs: +(audio.outputLatency * 1000).toFixed(2),
    mediaChannel: audio.onMediaChannel,
    ...audio.diagnostics,
      },
      runtime: {
    domNodes: document.getElementsByTagName('*').length,
    activeRolls: this._rolls.size,
    pendingSwipes: this._pendingSwipe.size,
    activeHolds,
    gamepadPolling: !!this.gamepad._raf,
        debugPanel: !!settings.get('debug'),
        inputLatencyMs: +this.stats.inputLatencyMs.toFixed(2),
        lastJudgeWorkMs: +this.stats.judgeMs.toFixed(2),
      },
    };
  }

  _applyQuality(preset) {
    this.stage.setQuality({ ...preset, bloom: preset.bloom && settings.get('bloom') });
    this.sparks.setBudget(preset.particleScale);
    this.dust.setBudget(preset.embers);
    this.arena.setCrowdBudget(preset.crowdCount);
    const tier = preset.tier || 'high';
    this.arenaFloor.setQuality(tier);
    this.ribbons.setQuality(tier);
    this.boi.setQuality(tier);
    this.motocars.setQuality(tier);
    this._stale = true;
    this._applyPace();
  }

  /**
   * The pacer halved (or restored) the frame rate. Nothing about the scene
   * changes with it; the Canvas2D gauges just stop redrawing more often than
   * the frame they are composited into, which at half rate is pure waste.
   */
  _applyPace() {
    this.hud.drawHz = Math.min(this.perf.preset.hudFps, this.perf.targetFps);
  }

  applySettings() {
    audio.setVolume(settings.get('volume'));
    this.conductor.offsetSec = settings.get('audioOffsetMs') / 1000;
    this.stage.shakeEnabled = settings.get('shake');
    haptics.setEnabled(settings.get('haptics'));
    this.judge.assistEnabled = settings.get('assist') !== false;
    this.scoring.noFail = !!settings.get('noFail');
    const wide = !!settings.get('wideTiming');
    this.judge.windows = this.hud.windows = wide ? WIDE_WINDOWS : WINDOWS;
    if (wide) this.scoring.wideTiming = true;      // stays, even if it is turned off mid-song
    this.perf.setQuality(settings.get('qualityTier') || 'auto');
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
    this.arenaFloor.setTheme(t);
    this.ribbons.setTheme(t);
    this.motocars.setTheme(t);
    this.boi.setTheme(t);
    this.highway.setTheme(t);
    this.notes.setTheme(t);
    this.curingaGate.setTheme(t);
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
    this.gamepad.onDown = (lane, time, frac, id) => this._onDown(lane, time, frac, id);
    this.gamepad.onSwipe = (lane, dir, time, id) => this._onSwipe(lane, dir, time, id);
    this.gamepad.onUp = (lane, time, id) => this._onUp(lane, time, id);
    this.gamepad.onCuringa = (fx, time) => this.fireCuringa(fx, time);
  }

  _bindPads() {
    for (const btn of document.querySelectorAll('.curinga-pad')) {
      const fx = btn.dataset.fx;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        e.stopPropagation();
        this.fireCuringa(fx, e.timeStamp || performance.now());
      }, { passive: false });
    }
  }

  fireCuringa(fx, inputTime = performance.now()) {
    if (this.state !== 'playing') return;
    const songTime = this.conductor.timeAt(inputTime);
    const res = this.curinga.fire(fx, songTime);
    this.hud.firePad(fx);
    if (res.locked) return;
    haptics.curinga(res.mult);
    if (res.onCue) {
      this._curingaBlast(res.mult);
    } else {
      this.hud.popup(t('game.offCue'), 'miss', window.innerWidth * 0.5, window.innerHeight * 0.42);
    }
  }

  /** The wildcard landed: gold off the road, gold paper from both rails, gold in the sky. */
  _curingaBlast(mult) {
    const st = this.songTime;
    this.hud.banner(t(mult >= 4 ? 'game.wildcard' : 'game.onCue', { mult }));
    this.hud.flash(0.55);
    this.stage.addShake(0.35);
    this.stage.addDolly(0.9);
    this.chroma = 1;
    this.rings.fire(0, 0.25, this.judgeZ, st, { radius: 7.5, life: 0.85, thickness: 0.20, color: GOLD });
    this.rings.fire(0, 0.25, this.judgeZ, st + 0.09, { radius: 5.0, life: 0.7, thickness: 0.16, color: this.theme.primary });
    this.sparks.burst(0, 0.5, this.judgeZ, 42, st, {
      color: GOLD, speed: 11, life: 1.0, size: 15, grav: 7, spread: 1.7,
    });
    this.sparks.emblems(0, 0.6, this.judgeZ, 6, st, { speed: 7, size: 20, life: 0.9 });
    if (!this._calm) {
      this._paperGuns(16, st, true);
      this.sparks.firework(-17, 20, SKY_Z, st, { gold: true });
      this.sparks.firework(16, 23, SKY_Z, st + 0.2, { gold: true });
    }
  }

  /** True when the player asked for less motion, in the options or in the system. */
  get _calm() { return !this.stage.shakeEnabled || this._reducedMotion.matches; }

  /** Paper from both rails, thrown up beside the road so it never covers a lane. */
  _paperGuns(count, st, gold = false) {
    for (const side of [-1, 1]) {
      this.sparks.confetti(side * 5.4, 0.4, -5, count, st, {
        vx: side * 1.6, vy: 13, vz: -3, scatter: 2.6, life: 1.9, stagger: 0.12, gold,
      });
    }
  }

  /** Shells over the arena for the moments the crowd would stand up for. */
  _celebrate(shells, st = this.songTime) {
    if (this._calm) return;
    this._shellTurn ^= 1;
    for (let i = 0; i < shells; i++) {
      const side = (i + this._shellTurn) % 2 ? 1 : -1;
      this.sparks.firework(side * (13 + (i * 5.3) % 9), 17 + (i * 6.1) % 12, SKY_Z, st + i * 0.22, {
        emblem: i % 3 === 0, size: 0.9 + (i % 3) * 0.12,
      });
    }
  }

  /** How long the finale deserves the screen to itself before the results come in. */
  get finaleMs() { return this._calm ? 900 : 2200; }

  /** The last beat has rung: a volley over the arena and paper over everyone. */
  _finale() {
    if (this._calm) return;
    const st = this.songTime;
    this._celebrate(9, st);
    this._paperGuns(30, st);
    this.sparks.confetti(0, 15, -14, 64, st + 0.2, {
      vy: 0, scatter: 7, life: 3.4, stagger: 1.8, grav: 4.5,
    });
  }

  _bindWindow() {
    /* Mobile browsers fire `resize` for every pixel of a collapsing URL bar, and
       each one reallocates the scene target, the glow targets and the HUD
       canvas. Taking them literally turns one scroll into a second of dropped
       frames, so they are coalesced onto the trailing edge — the canvas is
       stretched by CSS for a fifth of a second instead, which nobody sees. */
    let resizeT = 0;
    const relayout = () => {
      resizeT = 0;
      this.stage.resize();
      this.hud.resize();
      this.lyrics.resize();
      if (this.bateria) this._updateDrumLayout();
      this._repaint();
    };
    const schedule = (delay) => {
      clearTimeout(resizeT);
      resizeT = setTimeout(relayout, delay);
    };
    window.addEventListener('resize', () => schedule(180), { passive: true });
    window.addEventListener('orientationchange', () => schedule(260));
    document.addEventListener('visibilitychange', () => {
      if (!document.hidden) this._repaint();
      else if (this.state === 'playing') this.pause();
    });
    this.stage.canvas.addEventListener('webglcontextrestored', () => this._repaint());
  }

  /** Pause and results hold a still picture; anything that wipes the canvas has to ask for it again. */
  _repaint() {
    this._stale = true;
    if (this.state === 'finished' && !this._rafId) this.stage.render(this.songTime);
  }

  /** The clock stops with the record; the encore carries the scene on past it. */
  get songTime() { return this.conductor.songTime + this._encore; }

  get bateria() { return this.playStyle === 'bateria'; }
  get bateriaSwipes() { return this.bateria && this.chart?.difficulty === 'hard'; }
  get judgeZ() { return this.bateria ? BATERIA_JUDGE_Z : JUDGE_Z; }

  _keyOf(note) { return this.bateria ? note.zone : note.lane; }

  _drumZoneAt(clientX, clientY) {
    if (!this.bateria
        || clientX < 0 || clientX > this.stage.width
        || clientY < this._drumTouchTop || clientY > this.stage.height) return -1;
    return clientX < this._drumSplitX ? 0 : 1;
  }

  _updateDrumLayout() {
    if (!this.bateria || this._drumLabels.length < 2) return;
    const radius = this.highway.uniforms.uBigR.value;
    this.stage.projectToScreen(0, 0, this.judgeZ, this._screenPt);
    const splitX = Math.round(this._screenPt.x);
    const labelY = Math.round(this._screenPt.y);
    this.stage.projectToScreen(
      0, 0, this.judgeZ - radius * BIG_DRUM_RIM * DRUM_ASPECT, this._screenPt,
    );
    const touchTop = Math.max(0, Math.floor(this._screenPt.y - 8));
    this._drumSplitX = splitX;
    this._drumTouchTop = touchTop;
    if (splitX !== this._drumLabelXY[4]) {
      this._drumLabelXY[4] = splitX;
      this.hud.el.hud.style.setProperty('--bateria-split-x', `${splitX}px`);
    }
    if (touchTop !== this._drumLabelXY[5]) {
      this._drumLabelXY[5] = touchTop;
      this.hud.el.hud.style.setProperty('--bateria-zone-top', `${touchTop}px`);
    }

    const positions = [
      [splitX * 0.5, labelY],
      [splitX + (this.stage.width - splitX) * 0.5, labelY],
    ];
    for (let index = 0; index < positions.length; index++) {
      const sx = Math.round(positions[index][0]);
      const sy = Math.round(positions[index][1]);
      const offset = index * 2;
      if (sx === this._drumLabelXY[offset] && sy === this._drumLabelXY[offset + 1]) continue;
      this._drumLabelXY[offset] = sx;
      this._drumLabelXY[offset + 1] = sy;
      this._drumLabels[index].style.transform = `translate3d(${sx}px, ${sy}px, 0) translate(-50%, -50%)`;
    }
  }

  _onDown(lane, time, frac, id) {
    if (this.state !== 'playing') return;
    const t0 = performance.now();
    const st = this.conductor.timeAt(time);
    this.stats.inputLatencyMs = t0 - time;

    const bat = this.bateria;
    const note = this.judge.findCandidate(lane, st, bat ? -1 : frac);
    // A swipe note must not be consumed by the finger landing — the gesture has
    // not happened yet. Park it and wait for the move.
    if (note && note.type === 'swipe' && (!bat || this.bateriaSwipes)) {
      this._pendingSwipe.set(id, { note, time: st });
      this._feedbackTouch(lane, 0.25);
      return;
    }

    if (bat && !note) {
      if (this._claimBothHands(lane, st) || this._rollStroke(lane, st)) {
        this._feedbackTouch(lane, 0.5);
        return;
      }
    }

    if (!note) {
      this._feedbackTouch(lane, 0.3);
      this._badTap(lane);
      this._strayPenalty(lane, time);
      this.stats.judgeMs = performance.now() - t0;
      return;
    }

    const delta = st - note.time;
    const grade = this.judge.gradeFor(delta, false);
    if (grade === GRADE.MISS) {
      // Outside every window, so the note is left alive and un-judged. If the
      // press was early the player can still land it; if it was late the miss
      // collector will take it. Either way THIS press was a wrong stroke and is
      // billed as one — the note's own fate is a separate account.
      this._feedbackTouch(lane, 0.3);
      this._badTap(lane, note);
      this._strayPenalty(lane, time);
      return;
    }

    if (bat && note.rollDur > 0) {
      this._openRoll(note, grade, delta, st, lane, id);
    } else if (note.type === 'hold') {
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
      if (bat && note.big) {
        this._bigGrace[note.zone] = { until: st + BIG_BOTH_HANDS, note, points: this._lastPts };
      }
    }
    this.stats.judgeMs = performance.now() - t0;
  }

  _onSwipe(lane, dir, time, id) {
    if (this.state !== 'playing') return;
    if (this.bateria && !this.bateriaSwipes) return;
    const st = this.conductor.timeAt(time);
    const pending = this._pendingSwipe.get(id);
    let note = pending?.note;
    let refTime = pending?.time ?? st;

    if (!note || note.state !== 0) {
      note = this.judge.findCandidate(lane, st, -1);
      refTime = st;
      // A flick over a lane with no swipe note in it is not billed here: the
      // pointerdown that started this gesture already went through _onDown,
      // which either landed a tap or charged the stray for it. One finger, one
      // bill.
      if (!note || note.type !== 'swipe') return;
    }
    this._pendingSwipe.delete(id);

    const delta = refTime - note.time;
    let grade = this.judge.gradeFor(delta, true);
    // The finger landed ON a swipe note, so _onDown deliberately charged
    // nothing and parked it waiting for the gesture. The gesture has now
    // arrived outside even the widened swipe window, so nothing else in the
    // frame is going to bill this press: it is the swipe's own stray.
    if (grade === GRADE.MISS) { this._strayPenalty(lane, time); return; }

    // Wrong direction still counts, one grade down. Being strict here reads as
    // broken on a phone; being free reads as pointless. One step is the deal.
    // (Note this is a downgrade and not a fall-through, so it must NOT also be
    // charged as a stray — the stroke did land.)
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

  _claimBothHands(key, st) {
    const grace = this._bigGrace[key];
    if (!grace) return false;
    if (st > grace.until) {
      this._bigGrace[key] = null;
      return false;
    }
    this._bigGrace[key] = null;
    const note = grace.note;
    this.scoring.bothHands(grace.points);
    audio.play(note.sample || ZONE_KIT[key], {
      gain: HIT_LAYER * 0.8, pan: ZONE_PAN[key], rate: 0.97,
    });
    haptics.hit(GRADE.PERFECT, true);
    this.highway.flashLane(key, 1, 1);
    this.stage.addShake(this._kit.shakeBig * 0.55);
    this.pulse = Math.min(1.4, this.pulse + 0.5);
    const x = this._fxX(note);
    this.sparks.burst(x, 0.3, this.judgeZ, 24, st, {
      color: this.theme.accent, speed: 10.5, life: 0.75, size: 15, grav: 9, spread: 1.5,
    });
    this.rings.fire(x, 0.24, this.judgeZ, st, {
      radius: 4.2, life: 0.6, thickness: 0.3, color: this.theme.accent,
    });
    this.hud.popup(t('game.bothHands'), 'perfect', this._keyScreenX(key), this._judgeScreenY() - 78);
    return true;
  }

  _openRoll(note, grade, delta, st, lane, id) {
    note.state = NS.HOLDING;
    note.grade = grade;
    note.judgedAt = st;
    note.holdOwner = id;
    this.judge.activeHolds[lane] = note;
    this.notes.setNoteState(note.id, NS.HOLDING, st);
    this.notes.setHoldState(note.id, NS.HOLDING, st);
    this._rolls.set(note.id, {
      note,
      ticks: 1,
      bonusTicks: 0,
      maxBonusTicks: Math.max(1, Math.floor(note.rollDur / ROLL_SCORE_INTERVAL)),
      endTime: note.time + note.rollDur,
      lastTick: st,
    });
    haptics.startHold(note.big);
    this._award(note, grade, delta, true);
    if (note.big) {
      this._bigGrace[note.zone] = { until: st + BIG_BOTH_HANDS, note, points: this._lastPts };
    }
  }

  _rollStroke(key, st) {
    let selected = null;
    for (const roll of this._rolls.values()) {
      if (st > roll.endTime + this.judge.windows.holdRelease) continue;
      if (!selected || roll.endTime < selected.endTime) selected = roll;
    }
    if (!selected) return false;
    if (st - selected.lastTick < ROLL_MIN_GAP) return true;
    selected.lastTick = st;
    selected.ticks++;
    const note = selected.note;
    audio.openDrums(1, 0.008);
    audio.play(key === 0 ? (note.sample || ZONE_KIT[0]) : ZONE_KIT[1], {
      gain: HIT_LAYER * 0.62,
      pan: ZONE_PAN[key],
      rate: 1 + (selected.ticks % 3) * 0.05,
    });
    if (selected.bonusTicks < selected.maxBonusTicks) {
      selected.bonusTicks++;
      this.scoring.rollTick(note.big);
    }
    haptics.roll();
    this.highway.flashLane(key, 0.5, 0.8);
    this.sparks.burst(this._fxX(note), 0.26, this.judgeZ, 5, st, {
      color: this.theme.particle, speed: 5.4, life: 0.4, size: 9, grav: 6, spread: 0.9,
    });
    this.stage.addShake(0.05);
    this.pulse = Math.min(1.4, this.pulse + 0.12);
    return true;
  }

  _closeRoll(id, st, show = true) {
    const roll = this._rolls.get(id);
    if (!roll) return;
    this._rolls.delete(id);
    const note = roll.note;
    const lane = this._keyOf(note);
    if (this.judge.activeHolds[lane] === note) {
      this.judge.activeHolds[lane] = null;
      haptics.stopHold();
    }
    if (note.state !== NS.HOLDING) return;
    note.state = NS.HIT;
    this.notes.setNoteState(note.id, NS.HIT, st);
    this.notes.setHoldState(note.id, NS.HIT, st);
    if (!show) return;
    this.stage.addShake(0.22);
    this.hud.popup(t('game.rolled', { count: roll.ticks }), 'perfect', this._fxScreenX(note), this._judgeScreenY() - 40);
    this.rings.fire(this._fxX(note), 0.25, this.judgeZ, st, {
      radius: 3.2, life: 0.55, thickness: 0.24, color: this.theme.accent,
    });
  }

  _closeAllRolls(st, show = false) {
    for (const id of this._rolls.keys()) this._closeRoll(id, st, show);
  }

  _onUp(lane, time, id) {
    // A parked swipe that never became a gesture is NOT billed as a stray. The
    // note is still un-judged, so the miss collector ages it out and _onMiss
    // charges the full MISS for it — charging here as well would take one
    // finger to court twice for one mistake.
    this._pendingSwipe.delete(id);
    if (this.state !== 'playing') return;
    const st = this.conductor.timeAt(time);
    const held = this.judge.activeHolds[lane];
    if (!held || held.holdOwner !== id) return;

    haptics.stopHold();
    this.judge.activeHolds[lane] = null;
    this._rolls.delete(held.id);

    if (st >= held.endTime - this.judge.windows.holdRelease) {
      this._completeHold(held, st);
    } else {
      held.state = NS.DROPPED;
      this.notes.setNoteState(held.id, NS.DROPPED, st);
      this.notes.setHoldState(held.id, NS.DROPPED, st);
      this.scoring.holdDropped();
      audio.duck(0.35, 0.2);
      haptics.miss();
      this.hud.popup(t('game.released'), 'miss', this._keyScreenX(lane), this._judgeScreenY() - 40);
      this.hud.setCombo(0, false);
    }
  }

  _completeHold(note, st) {
    this._rolls.delete(note.id);
    note.state = NS.HIT;
    this.notes.setNoteState(note.id, NS.HIT, st);
    this.notes.setHoldState(note.id, NS.HIT, st);
    const kit = this._kit;
    const key = this._keyOf(note);
    const x = this._fxX(note);
    audio.openDrums(1, 0.008);
    audio.play(note.sample || kit.lanes[note.lane % 4], {
      gain: HIT_LAYER * 0.55,
      pan: this.bateria ? ZONE_PAN[key] : note.lane,
      rate: note.sample ? 1 : 0.94,
    });
    this.sparks.burst(x, 0.3, this.judgeZ, 34, this.songTime, {
      color: this.theme.accent, speed: 8.5, life: 0.8, size: 13, grav: 8,
    });
    this.rings.fire(x, 0.25, this.judgeZ, this.songTime, {
      radius: 3.0, life: 0.55, thickness: 0.24, color: this.theme.accent,
    });
    this.highway.flashLane(key, 1, 1);
    this.stage.addShake(0.28);
    this.hud.popup(t('game.held'), 'perfect', this._fxScreenX(note), this._judgeScreenY() - 40);
  }

  /* ==================================================================== */
  /* feedback                                                             */
  /* ==================================================================== */

  get _kit() { return KIT[this.side]; }

  /**
   * A stroke that did not land.
   *
   * Striking a drum has to make a noise whether or not the chart wanted that
   * stroke, otherwise a mistimed hit and an input the game never received sound
   * exactly alike and the player learns nothing from either. But it must not
   * sound like a good one: pitched well below where the drum really sits and
   * choked off after a fraction of its ring, it reads the way a real drum reads
   * when you catch it wrong — dead, flat, no body. Loud enough to be
   * unmistakably your fault, quiet enough not to be a punishment.
   *
   * When we know which note was being aimed at, the fluffed stroke is that
   * note's own drum, so a botched surdo and a botched caixa are different
   * mistakes.
   */
  _badTap(lane, note = null) {
    const kit = this._kit;
    const fallback = this.bateria ? ZONE_KIT[lane] : kit.lanes[lane % 4];
    audio.play(note?.sample || fallback, {
      gain: 0.46,
      pan: this.bateria ? ZONE_PAN[lane] : lane,
      rate: 0.72,
      duration: 0.13,
    });
  }

  /**
   * ...and what that stroke COSTS.
   *
   * _badTap above is the sound; this is the bill. They are separate on purpose:
   * the sound must answer every press so the pads always feel alive, while the
   * bill is rate-limited so a panic is charged once (see STRAY_CD_MS).
   *
   * The feedback is deliberately the same vocabulary as _onMiss — same haptic,
   * same duck, same shut of the drum stem, same red at the judge line — because
   * to the record they are the same event: the bateria stopped being right. The
   * only thing that differs is the word, so the player can tell which of the
   * two mistakes they just made without having to interpret anything else.
   */
  _strayPenalty(lane, evTime) {
    if (evTime - this._strayT < STRAY_CD_MS) return;
    if (evTime - this._strayLaneT[lane] < STRAY_CD_LANE_MS) return;
    this._strayT = evTime;
    this._strayLaneT[lane] = evTime;

    const lost = this.scoring.strayTap();
    const st = this.songTime;

    // The drummer played a stroke that is not in the record, so the record's
    // drums stop — same shut, and the same slow one, as a missed note: a hard
    // cut across a ringing surdo is a click, not a silence.
    audio.openDrums(0, 0.09);
    audio.duck(0.34, 0.2);
    haptics.miss();

    this.highway.flashLane(lane, 0.55);
    this.rings.fire(this._keyWorldX(lane), 0.22, this.judgeZ, st, {
      radius: 1.5, life: 0.34, thickness: 0.3, color: STRAY_COLOR,
    });
    this.stage.addShake(0.06);

    // Name the mistake. No early/late sub-label and no points figure: there was
    // no note to be early or late for, and billing a number at someone who is
    // already being told off just adds arithmetic to a moment that needs none.
    this.hud.popup(t('game.stray'), 'miss',
      this._keyScreenX(lane), this._judgeScreenY() - 30);
    this.hud.setCombo(0, false);
    bus.emit('note:stray', lane, lost);
  }

  _feedbackTouch(lane, amount) {
    this.highway.flashLane(lane, amount, 0, 0.8);   // every press moves the drum, only a good one lights it
  }

  _keyWorldX(key) {
    return this.bateria ? (key === 0 ? 0 : BIG_DRUM_R * 0.82) : laneX(key, this.chart.lanes);
  }

  _fxX(note) {
    if (!this.bateria) return laneX(note.lane, this.chart.lanes);
    if (note.zone === 0) return 0;
    return (note.lane % 2 === 0 ? -1 : 1) * BIG_DRUM_R * (1 + BIG_DRUM_HEAD) * 0.5;
  }

  _keyScreenX(key) {
    this.stage.projectToScreen(this._keyWorldX(key), 0.6, this.judgeZ, this._screenPt);
    return this._screenPt.x;
  }

  _fxScreenX(note) {
    this.stage.projectToScreen(this._fxX(note), 0.6, this.judgeZ, this._screenPt);
    return this._screenPt.x;
  }

  _judgeScreenY() {
    this.stage.projectToScreen(0, 0.6, this.judgeZ, this._screenPt);
    return this._screenPt.y;
  }

  _award(note, grade, delta, isHoldHead, isSwipe = false) {
    const lanes = this.chart.lanes;
    const x = this._fxX(note);
    const st = this.songTime;
    const kit = this._kit;
    const perfect = grade === GRADE.PERFECT;

    /* ---------- audio: the player IS the lead drummer ----------
       Not "a drum for this lane" — the stroke that is actually in the record,
       on the drum it was played on, at the force it was played with. These
       strokes were lifted out of the bateria and are not in the backing layer,
       so this is the only place they can come from. Land them and the bateria
       is complete; miss them and the hole is real.

       The grade scales how well the drum speaks; the recording's own velocity
       keeps a ghost note a ghost note and an accent an accent. */
    const voice = note.sample || kit.lanes[note.lane % 4];
    const voiceRate = note.sample ? 1 : kit.rate[note.lane % 4];
    const key = this._keyOf(note);
    const pan = this.bateria ? ZONE_PAN[key] : note.lane;
    const grip = perfect ? 1.0 : grade === GRADE.GREAT ? 0.86 : 0.68;
    const vel = grip * (0.42 + note.vel * 0.62);

    /* The bateria is the player's track and it is shut until they play it.
       Landing a stroke opens it and it stays open, so a run of good hits is a
       continuous drum track and the song is simply the record; drop a note and
       it shuts, which is the bateria walking off mid-bar. */
    audio.openDrums(1, 0.008);

    const layer = HIT_LAYER;
    if (isSwipe) {
      // a swipe is a roll, not a hit — three fast strokes
      for (let i = 0; i < 3; i++) {
        audio.play(kit.roll, {
          when: audio.now + i * 0.031, gain: layer * grip * (0.62 - i * 0.12),
          rate: 1.0 + i * 0.06, pan,
        });
      }
      audio.play(voice, { gain: layer * vel * 0.62, pan, rate: voiceRate * 1.05 });
    } else if (note.big) {
      audio.play(voice, { gain: layer * vel * 1.15, pan, rate: voiceRate });
      if (this.side === 'garantido') {
        audio.play('surdo1', { gain: layer * grip * 0.45, pan, rate: 0.72 }); // sub reinforcement
      }
    } else {
      audio.play(voice, { gain: layer * vel, pan, rate: voiceRate });
    }

    /* ---------- score ---------- */
    const pts = this.scoring.judge(grade, delta * 1000, note.big);
    this._lastPts = pts;

    /* ---------- visuals ---------- */
    const heavy = note.big && this.side === 'garantido';
    const force = (perfect ? 1 : 0.72) * (note.big ? 1 : 0.42);

    this.highway.flashLane(key, 0.6 + force * 0.8, perfect ? 1 : grade === GRADE.GREAT ? 0.5 : 0);
    // Shake is proportional to impact force, and a running combo makes the
    // whole Bumbódromo hit harder — a surdo at 100 combo should not feel the
    // same as the first one of the song.
    const drive = 1 + Math.min(0.45, this.scoring.combo / 140) + (this.scoring.fever ? 0.2 : 0);
    this.stage.addShake((note.big ? kit.shakeBig : kit.shakeBase) * (perfect ? 1 : 0.7) * drive);
    const bias = this.bateria ? (note.zone - 0.5) * 2 : note.lane - (lanes - 1) / 2;
    this.stage.addRoll(bias * 0.004 * (note.big ? 2.4 : 1));
    if (heavy) { this.bassPulse = 1; this.stage.addDolly(0.35); this.chroma = Math.max(this.chroma, 0.55); }

    // a swipe throws everything the way the finger went
    const lean = isSwipe ? (note.dir === 'L' ? -1.1 : note.dir === 'R' ? 1.1 : 0) : 0;
    const n = perfect ? (note.big ? 34 : 24) : grade === GRADE.GREAT ? 11 : 4;
    this.sparks.burst(x, 0.28, this.judgeZ, n, st, {
      color: perfect ? this.theme.accent : this.theme.particle,
      speed: note.big ? 9.5 : 7,
      life: perfect ? 0.8 : 0.55,
      size: note.big ? 15 : 12,
      grav: 10,
      lean,
      bang: perfect ? 1.25 : grade === GRADE.GREAT ? 0.95 : 0.6,
    });
    if (perfect) this.sparks.emblems(x, 0.5, this.judgeZ, note.big ? 6 : 3, st, { size: note.big ? 20 : 16, lean });
    if (perfect && note.big) this.sparks.confetti(x, 0.5, this.judgeZ, 8, st, { vy: 10, vz: -2, life: 1.1, size: 9 });
    this.rings.fire(x, 0.22, this.judgeZ, st, {
      radius: (note.big ? 3.8 : 2.3) * (perfect ? 1.15 : grade === GRADE.GREAT ? 1 : 0.7),
      life: note.big ? 0.62 : 0.42,
      thickness: note.big ? 0.24 : 0.17,
      color: perfect ? this.theme.accent : this.theme.primary,
    });

    /* ---------- HUD ---------- */
    const label = t(GRADE_KEYS[grade]);
    const cls = ['perfect', 'great', 'good', 'miss'][grade];
    const sx = this._fxScreenX(note);
    const sy = this._judgeScreenY() - 52;
    // Only tell the player they are early/late when it actually cost them
    // something. Labelling a PERFECT "late" is noise that trains nothing.
    const lateness = perfect ? 0 : (delta < 0 ? -1 : 1);
    this.hud.popup(label, cls, sx, sy, lateness);
    this.hud.pushTiming(delta * 1000);
    if (this.scoring.combo > 0 && this.scoring.combo % 25 === 0) {
      this.hud.banner(t('game.streak', { count: this.scoring.combo }));
      haptics.fever();
      this.highway.wave();
      if (this.scoring.combo % 50 === 0) this._celebrate(3);
    }
    this.hud.flash(perfect ? (note.big ? 0.5 : 0.28) : 0.12);
    this.pulse = Math.min(1.4, this.pulse + (note.big ? 0.9 : 0.4));

    if (!isHoldHead) bus.emit('note:hit', note, grade, pts);
  }

  _onMiss(note) {
    this.scoring.judge(GRADE.MISS, 0, note.big);
    this.notes.setNoteState(note.id, NS.MISS, this.songTime);
    if (note.rollDur > 0) this.notes.setHoldState(note.id, NS.MISS, this.songTime);
    // The drummer stopped playing, so the drums stop. Shut slower than it
    // opens: a hard cut across a ringing surdo is a click, not a silence.
    audio.openDrums(0, 0.09);
    audio.duck(0.42, 0.24);
    haptics.miss();
    this.hud.popup(t(GRADE_KEYS[3]), 'miss', this._fxScreenX(note), this._judgeScreenY() - 30);
    this.hud.setCombo(0, false);
    this.stage.addShake(0.06);
  }

  /* ==================================================================== */
  /* lifecycle                                                            */
  /* ==================================================================== */

  async play(chart, onLoadProgress = null) {
    onLoadProgress?.(0.04, 'setup');
    this.chart = chart;
    this.setSide(chart.side);
    this._refreshScroll();

    this.playStyle = settings.get('playStyle') === 'bateria' ? 'bateria' : 'classic';
    document.body.dataset.playStyle = this.playStyle;
    chart.playStyle = this.playStyle;
    this._bigGrace.fill(null);
    this._rolls.clear();
    this._pendingSwipe.clear();
    this._secIdx = 0;
    this._encore = 0;
    this._wasFever = false;
    audio.stopVoices();
    this.input.setLanes(this.bateria ? 2 : chart.lanes);
    this.input.setStyle(this.playStyle);
    this.input.setSwipeEnabled(!this.bateria || chart.difficulty === 'hard');
    this.gamepad.setLanes(this.bateria ? 2 : chart.lanes);
    this.gamepad.setStyle(this.playStyle);
    this.judge.zoneMode = this.bateria;
    this.judge.swipeMode = !this.bateria || chart.difficulty === 'hard';
    this.judge.setChart(chart);
    this.judge.reset();
    this.scoring.gentle = chart.difficulty !== 'hard';
    this.scoring.reset();
    this.curinga.setChart(chart);
    this.curingaGate.setChart(chart);
    this.curingaGate.setStyle(this.playStyle);
    this.highway.setStyle(this.playStyle);
    this.notes.setStyle(this.playStyle);
    this.notes.setChart(chart);
    this.notes.resetStates();
    this.sparks.clear();
    this.rings.clear();
    this.highway.clear();
    this.music.load(chart);
    this.hud.reset();
    this.hud.setSongTitle(chart.title);
    this.lyrics.setChart(chart);
    this.hud.show();
    this.applySettings();
    if (this.bateria) this._updateDrumLayout();
    onLoadProgress?.(0.16, 'setup');

    await audio.resume();
    onLoadProgress?.(0.22, 'audio');

    /* ---------- the record ----------
       Stems are named after the song id, which is also the chart's filename.
       There is no synthesised fallback: the arrangement this game used to
       generate was an impression of the master built from a pitch
       transcription of it, and the transcription was noise. Better to refuse
       to start than to play that. */
    /* The ?v= is the hash of the stems this chart was transcribed from. Stem
       filenames do not change when a master is re-cut and the service worker's
       audio cache is never invalidated, so without it a returning player keeps
       the old audio and plays it against the new notes. */
    const v = chart.audioV ? `?v=${chart.audioV}` : '';
    const ok = await audio.loadSong(`${chart.id}:${chart.audioV}`, {
      backing: `audio/${chart.id}-nodrums.mp3${v}`,
      drums: `audio/${chart.id}-drums.mp3${v}`,
    }, (progress) => {
      this.hud.banner(t('game.loading'));
      onLoadProgress?.(0.22 + progress * 0.74, progress < 0.5 ? 'audio' : 'decode');
    });
    if (!ok) {
      this.hud.hide();
      throw new Error(`missing audio stems for ${chart.id}`);
    }

    clearTimeout(this._crowdLeaves);   // a quick retry must not lose its crowd to the last run's exit
    audio.startCrowd(0.14);
    audio.setPercussionBrightness(1);
    this.perf.reset();
    audio.resetDiagnostics();

    this.conductor.start(chart.leadIn);
    // Beat 0 of the chart is sample 0 of the master: the transcription measured
    // every beat from the head of the file, so the stem needs no offset of its
    // own and rides the same clock as every scheduled note.
    audio.openDrums(0);
    audio.startSong(this.conductor.ctxTimeOf(0), 0);
    this.music.start();
    this.input.enable();
    this.gamepad.enable();
    this.state = 'playing';
    this._countIn = 99;
    this._lastFrame = performance.now();
    this._startLoop();
    onLoadProgress?.(1, 'ready');
    bus.emit('game:start', chart);
  }

  pause() {
    if (this.state !== 'playing') return;
    this.state = 'paused';
    this._stale = true;
    this.input.releaseAll();
    this.input.disable();
    this.gamepad.disable();
    haptics.killAll();
    this.music.stop();
    this.conductor.stop();
    audio.stopVoices('fx');
    audio.suspend();
    // Any sustain in progress is credited, not punished. Clearing activeHolds
    // without resolving the notes would leave them in HOLDING forever: the
    // miss collector skips non-pending notes, so they would never resolve and
    // their tails would hang on the highway for the rest of the song.
    const st = this.songTime;
    this._closeAllRolls(st);
    this._bigGrace.fill(null);
    this._pendingSwipe.clear();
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
    this.gamepad.enable();
    this.state = 'playing';
    this._lastFrame = performance.now();
    bus.emit('game:resume');
  }

  stop() {
    this.state = 'idle';
    this.input.disable();
    this.gamepad.disable();
    haptics.killAll();
    this.music.stop();
    this.conductor.stop();
    audio.stopSong();
    audio.stopCrowd();
    this._closeAllRolls(this.songTime);
    this._bigGrace.fill(null);
    this._pendingSwipe.clear();
    cancelAnimationFrame(this._rafId);
    this._rafId = 0;
    this.hud.hide();
  }

  /** QA helper: jump the whole timeline to `t` seconds without breaking sync. */
  seek(t) {
    if (!this.chart || this.state !== 'playing') return;
    const delta = t - this.songTime;
    this.conductor.shiftStart(-delta);
    this._closeAllRolls(t);
    this._bigGrace.fill(null);
    this._pendingSwipe.clear();
    for (const n of this.chart.notes) {
      if (n.time < t && n.state === 0) {
        n.state = NS.HIT;
        n.grade = GRADE.PERFECT;
        this.notes.setNoteState(n.id, NS.HIT, t - 5);
        if (n.rollDur > 0) this.notes.setHoldState(n.id, NS.HIT, t - 5);
      }
    }
    this.judge.cursor = 0;
    this.judge.advance(t);
    this.curinga.cursor = 0;
    this.curinga.update(t);
    this._secIdx = 0;
    audio.stopVoices();
    // Restarting the director re-seeks the arrangement cursor to the new clock.
    this.music.stop();
    this.music.start();
    // A buffer source cannot be scrubbed, only restarted, so the record has to
    // be relaunched from the new position a beat into the future.
    const from = this.songTime + 0.06;
    audio.startSong(this.conductor.ctxTimeOf(from), from);
  }

  _finish(failed) {
    if (this.state === 'finished') return;
    this.state = 'finished';
    this.input.disable();
    this.gamepad.disable();
    haptics.killAll();
    this.music.stop();
    this.conductor.stop();
    this._closeAllRolls(this.songTime);
    this._bigGrace.fill(null);
    this._pendingSwipe.clear();
    for (let i = 0; i < this.judge.activeHolds.length; i++) this.judge.activeHolds[i] = null;
    audio.stopSong();
    audio.setCrowdLevel(failed ? 0.05 : 0.3);
    if (!failed) {
      audio.play('grito', { stem: 'fx', gain: 0.8 });
      audio.play('apitoLong', { stem: 'fx', gain: 0.4, when: audio.now + 0.35 });
      this._finale();
    }
    this._crowdLeaves = setTimeout(() => audio.stopCrowd(), 2500);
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
    // FRAME PACING. `presentDue` is false on the vsyncs this cadence is not
    // drawing, and returning here costs nothing at all: no clock read, no
    // uniform writes, no draw. Half rate is therefore genuinely half the work
    // rather than the same work spread unevenly, which is the whole reason a
    // locked 30 reads better than a wobbling 45. Input is event-driven and
    // timestamped off the pointer event, so judgment accuracy does not move
    // with the frame rate.
    if (!this.perf.presentDue(now)) return;
    const workStart = performance.now();

    const rawDt = now - this._lastFrame;
    this._lastFrame = now;
    const dt = Math.min(0.05, Math.max(0.0005, rawDt / 1000));

    if (this.state === 'paused') {
      // Nothing moves until the player comes back, so one frame is enough.
      if (!this._stale) return;
      this._stale = false;
      const renderStart = performance.now();
      this.perf.beginGpuFrame();
      this.stage.render(now * 0.001);
      this.perf.endGpuFrame();
      const workEnd = performance.now();
      this.perf.recordFrameWork(
        workEnd - workStart, renderStart - workStart, 0, workEnd - renderStart, this.state,
      );
      return;
    }

    this.perf.sample(rawDt);

    /* ---------------- clock ---------------- */
    this.conductor.update(now);
    if (this.state === 'finished') {
      this._encore += dt;
      if (this._encore > ENCORE_S) {
        cancelAnimationFrame(this._rafId);
        this._rafId = 0;
      }
    }
    const st = this.songTime;
    const chart = this.chart;

    if (this.state === 'playing') {
      this._countIn_(st);
      this.judge.advance(st);
      if (this.autoplay) this._autoplay(st);
      this.judge.collectMisses(st, (n) => this._onMiss(n));
      this._updateHolds(st, dt);
      this._updateRolls(st);
      this.curinga.update(st);
      this.scoring.update(dt, true);
      if (this.scoring.fever && !this._wasFever && !this._calm) {
        this._celebrate(4);
        this._paperGuns(22, st);
      }
      this._wasFever = this.scoring.fever;

      if (this.scoring.failed) this._finish(true);
      else if (st > chart.duration) this._finish(false);
    }

    /* ---------------- musical feel ---------------- */
    const beat = chart.tempo.beatAtTime(Math.max(0, st));
    const felt = chart.feltBeat(beat);     // the arena dances to the recording, like the HEI it jumps to
    const beatFrac = felt - Math.floor(felt);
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
    // and snaps wide open when a combo is running. This rides the same chain
    // the streamed drum track runs through, so it shapes the record itself.
    const brightness = clamp(gal * 0.72 + Math.min(1, this.scoring.combo / 30) * 0.34 + (this.scoring.fever ? 0.12 : 0), 0, 1);
    audio.setPercussionBrightness(brightness);
    if (this.state !== 'finished') audio.setCrowdLevel(0.06 + this.hype * 0.24);

    /* ---------------- camera / track motion ---------------- */
    this.curveTwist = st * 0.15;
    this.curveAmp = 2.4 + Math.sin(st * 0.11) * 1.5 + this.hype * 0.7;
    if (this.bateria) this.curveAmp *= 0.45;
    this.sway = Math.sin(st * 0.23) * 0.42;
    this.stage.updateCamera(dt, st, this.sway);
    this._updateDrumLayout();

    /* ---------------- render objects ---------------- */
    const scroll = st * this.scrollUnits;
    const beatUnits = this.scrollUnits * secPerBeat;
    const energy = this._sectionEnergy(beat);

    this.highway.setCombo(this.scoring.climb);     // the road is lit as far as the multiplier has climbed
    this.highway.update(dt, st, scroll, beatUnits, chart.feltBeat(chart.tempo.beatAtTime(st)), this.pulse, this.bassPulse, energy, gal, this.curveAmp, this.curveTwist);
    this.notes.update(st, this.scrollUnits, this.pulse, this.curveAmp, this.curveTwist);
    this.curingaGate.update(st, this.scrollUnits, this.curveAmp, this.curveTwist);
    this.sparks.update(st, this.curveAmp, this.curveTwist);
    this.dust.update(st, this.stage.pixelRatio, this.hype);
    this.rings.update(st, this.curveAmp, this.curveTwist);
    // The chant pulls the whole galera onto one beat. Ramped rather than
    // switched: a stand does not snap into formation, and it does not snap out
    // of one either.
    this.unison = damp(this.unison, this.curinga.chantUntil > st ? 1 : 0, 7, dt);
    this.arena.update(st, this.hype, beatPulse, felt, this.unison);
    this.arenaFloor.update(st, this.hype, beatPulse, this.curveAmp, this.curveTwist);
    this.ribbons.update(st, this.hype, beatPulse, felt, this.unison);
    this.boi.update(st, this.hype, beatPulse, felt, this.unison, this.curveAmp, this.curveTwist);
    this.motocars.update(st, this.hype, beatPulse, felt, this.unison, this.curveAmp, this.curveTwist);

    const comp = this.stage.post.compMat.uniforms;
    comp.uDesat.value = this.desat;
    comp.uChroma.value = this.chroma;
    comp.uBloom.value = 0.2 + this.hype * 0.12 + this.pulse * 0.1;

    /* ---------------- HUD ---------------- */
    const hudStart = performance.now();
    this.hud.setScore(this.scoring.displayScore);
    this.hud.setCombo(this.scoring.combo, this.scoring.fever);
    this.hud.setProgress(clamp(st / chart.duration, 0, 1));
    for (const fx of FX_LIST) {
      const lock = this.curinga.lockUntil[fx];
      const cd = lock > st ? clamp((lock - st) / 1.15, 0, 1) : 0;
      this.hud.setPad(fx, this.curinga.cueState[fx], cd > 0, cd, this.curinga.cueHot[fx]);
    }
    const hs = this._hudState;
    hs.galera = gal;
    hs.mult = this.scoring.multiplier;
    hs.stepFrac = this.scoring.stepFrac;
    hs.hitsToNext = this.scoring.hitsToNext;
    hs.nextMult = this.scoring.nextMultiplier;
    hs.fever = this.scoring.fever;
    hs.boost = this.curinga.boostActive;
    hs.boostFrac = this.curinga.boostFrac?.(st) ?? 0;
    hs.boostMult = this.curinga.boostMult;
    hs.pulse = this.pulse;
    hs.time = st;
    hs.color1 = this.theme.css.p;
    hs.color2 = this.theme.css.s;
    this.hud.update(dt, hs);
    this.lyrics.update(st);

    /* ---------------- draw ---------------- */
    const renderStart = performance.now();
    this.perf.beginGpuFrame();
    this.stage.render(st);
    this.perf.endGpuFrame();
    const workEnd = performance.now();
    this.perf.recordFrameWork(
      workEnd - workStart,
      hudStart - workStart,
      renderStart - hudStart,
      workEnd - renderStart,
      this.state,
    );

    if (settings.get('debug')) this._drawDebug(now, st);
  }

  _sectionEnergy(beat) {
    const secs = this.chart.sections;
    if (!secs.length) return 1;
    let i = this._secIdx;
    while (i < secs.length - 1 && secs[i + 1].beat <= beat) i++;
    while (i > 0 && secs[i].beat > beat) i--;
    this._secIdx = i;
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
    for (let i = 0; i < (this.bateria ? 2 : this.chart.lanes); i++) this.highway.flashLane(i, 0.35);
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

      if (this.bateria && n.rollDur > 0) {
        this._openRoll(n, GRADE.PERFECT, delta, st, n.zone, AUTOPLAY_HOLD_OWNER);
        if (n.big) this._claimBothHands(n.zone, st);
      } else if (n.type === 'hold') {
        n.state = NS.HOLDING;
        n.grade = GRADE.PERFECT;
        n.judgedAt = st;
        n.holdOwner = AUTOPLAY_HOLD_OWNER;
        lanes[n.lane] = n;
        this.notes.setNoteState(n.id, NS.HOLDING, st);
        this.notes.setHoldState(n.id, NS.HOLDING, st);
        this._award(n, GRADE.PERFECT, delta, true);
      } else {
        n.state = NS.HIT;
        n.grade = GRADE.PERFECT;
        n.judgedAt = st;
        this.notes.setNoteState(n.id, NS.HIT, st);
        this._award(n, GRADE.PERFECT, delta, false, n.type === 'swipe' && (!this.bateria || this.bateriaSwipes));
        if (this.bateria && n.big) {
          this._bigGrace[n.zone] = { until: st + BIG_BOTH_HANDS, note: n, points: this._lastPts };
          this._claimBothHands(n.zone, st);
        }
      }
    }

    // fire curinga pads on their cues too, so the stress test includes them
    for (const fx of FX_LIST) {
      if (!this.curinga.cueHot[fx]) continue;
      const cue = this.curinga.cueFor(fx, st);
      if (!cue) continue;
      const res = this.curinga.fire(fx, st);
      this.hud.firePad(fx);
      if (!res.onCue) continue;
      this._curingaBlast(res.mult);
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
        this.sparks.burst(this._fxX(n), 0.25, this.judgeZ, 4, st, {
          color: this.theme.accent, speed: 4.2, life: 0.42, size: 8, grav: 5, spread: 0.7,
        });
        this.highway.flashLane(lane, 0.28, 0.75);   // held on time: it stays lit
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

  _updateRolls(st) {
    for (const [id, roll] of this._rolls) {
      if (this.autoplay && st <= roll.endTime && st - roll.lastTick >= ROLL_MIN_GAP * 2) {
        this._rollStroke(roll.note.zone, st);
      }
      if (st > roll.endTime) this._closeRoll(id, st);
    }
  }

  _drawDebug(now, st) {
    if (now < this._debugNextAt) return;
    this._debugNextAt = now + 500;
    const p = this.perf;
    const s = this.scoring;
    const diag = p.latestDiagnostic;
    const cpu = diag?.cpuMs;
    const gpu = diag?.gpuMs;
    const totals = p.diagnosticTotals;
    const jank = p.totalFrames ? ((p.longFrames / p.totalFrames) * 100).toFixed(1) : '0.0';
    // Judged against the cadence the pacer is actually holding, not a fixed
    // 16.7: at half rate a 33 ms frame is on time, not a dropped one.
    const target = p.frameIntervalMs;
    const cls = p.p95 > target * 1.20 ? 'bad' : p.p95 > target * 1.06 ? 'warn' : '';
    this.debugEl.innerHTML =
      `<b class="${cls}">${p.fps.toFixed(0)} fps  p95 ${p.p95.toFixed(1)}ms</b>\n` +
      `mode ${this.playStyle}  tier ${p.tier}  pace ${p.targetFps.toFixed(0)}${p.paced ? '½' : ''}/${p.refreshHz.toFixed(0)}Hz  dpr ${this.stage.pixelRatio.toFixed(2)}  jank ${jank}%\n` +
      `cpu95 ${cpu?.total.p95 ?? '—'}ms  logic ${cpu?.logic.p95 ?? '—'}  hud ${cpu?.hud.p95 ?? '—'}  submit ${cpu?.renderSubmit.p95 ?? '—'}\n` +
      `gpu95 ${gpu?.p95 ?? (p.gpuTimerSupported ? '…' : 'n/a')}ms  vsync miss ${totals.missedVsyncs}  long ${totals.longTasks}\n` +
      `draws ${this.stage.renderer.info.render.calls}  tris ${(this.stage.renderer.info.render.triangles / 1000).toFixed(1)}k\n` +
      `sync ${this.conductor.syncErrorMs.toFixed(2)}ms  resync ${this.conductor.resyncCount}\n` +
      `outLat ${(audio.outputLatency * 1000).toFixed(1)}ms  off ${settings.get('audioOffsetMs')}ms  ${audio.onMediaChannel ? 'mídia' : 'campainha'}\n` +
      `input ${this.stats.inputLatencyMs.toFixed(1)}ms  judge ${this.stats.judgeMs.toFixed(2)}ms\n` +
      `hit μ ${s.meanOffsetMs.toFixed(1)}ms  σ ${s.timingSpreadMs.toFixed(1)}ms\n` +
      `song ${st.toFixed(2)}s  notes ${s.totalJudged}/${this.chart.notes.length}  rolls ${s.rollTicks}`;
  }
}
