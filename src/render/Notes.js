import * as THREE from 'three';
import { BEND_CHUNK, SDF_CHUNK } from './shaders.js';
import { LANE_W, JUDGE_Z, FAR_Z, NEAR_Z, laneX } from './layout.js';

/**
 * ============================================================================
 *  NOTES — two draw calls for the whole chart, positioned entirely on the GPU
 * ============================================================================
 *
 *  Every note in the song lives in one InstancedBufferGeometry. Its position is
 *  NOT written by JavaScript each frame — the vertex shader derives it from
 *  (noteTime − songTime) × scrollSpeed. So a 1,300-note chart costs the CPU
 *  exactly nothing per frame, and the note can never be one frame out of step
 *  with the audio clock, because it reads the same uSongTime the judge uses.
 *
 *  JS touches the buffers only when a note changes state (hit / missed / held)
 *  — a handful of times a second.
 */

const NOTE_W = LANE_W * 0.78;
/**
 * Notes are round, like the drums they land on. They are also stretched along
 * the track for the same reason the drum heads are: the road is seen at a
 * shallow angle, so a note that is round in world space arrives on screen as a
 * sliver. Full aspect correction (1.9×) would make dense passages touch, and a
 * note is read while it is still far away and foreshortened anyway, so this
 * takes most of the correction and stops.
 */
const NOTE_L = NOTE_W * 1.36;
/** A gem wider than this touches the lane divider and the lanes stop reading. */
const NOTE_W_MAX = LANE_W * 0.9;

/* state ids shared with the gameplay layer */
export const NS = { PENDING: 0, HIT: 1, MISS: 2, HOLDING: 3, DROPPED: 4 };

/**
 * A fresh instanced quad, base geometry and all.
 *
 * Deliberately built from scratch every time rather than swapping the instance
 * buffers on a geometry we keep. three.js works out an InstancedBufferGeometry's
 * instance ceiling the first time it draws it and caches it on the geometry
 * (`_maxInstanceCount`, assigned only while undefined); every later draw is
 * clamped to `min(instanceCount, that ceiling)`. Replacing the attributes with
 * a longer chart's does not move it.
 *
 * That is a silent, and very confusing, bug: the warm-up loads whichever chart
 * comes first, so every song afterwards was capped at THAT song's note count.
 * Only the one chart longer than it lost anything, and it lost it three minutes
 * in — the highway simply stopped producing notes while the game went on
 * scoring the ones you could no longer see.
 *
 * A new geometry per chart has no cached ceiling, and owning its own base
 * attributes means disposing the old one cannot pull buffers out from under it.
 *
 * @param {number} segW plane subdivisions across
 * @param {number} segL plane subdivisions along the track
 * @param {number} shift z-translation applied to the base plane
 */
function makeInstancedGeo(segW, segL, shift = 0) {
  const base = new THREE.PlaneGeometry(1, 1, segW, segL);
  base.rotateX(-Math.PI / 2);
  if (shift) base.translate(0, 0, shift);
  const geo = new THREE.InstancedBufferGeometry();
  geo.index = base.index;
  geo.attributes.position = base.attributes.position;
  geo.attributes.uv = base.attributes.uv;
  geo.instanceCount = 0;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return geo;
}

export class Notes {
  constructor(theme) {
    this.theme = theme;
    this.count = 0;
    this.holdCount = 0;
    this._dirty = false;
    this._holdDirty = false;

    const common = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uSpeed: { value: 27 },
      uJudgeZ: { value: JUDGE_Z },
      uFarZ: { value: FAR_Z - 6 },
      uNearZ: { value: NEAR_Z },
      uPrimary: { value: theme.primary.clone() },
      uSecondary: { value: theme.secondary.clone() },
      uAccent: { value: theme.accent.clone() },
      uPulse: { value: 0 },
    };
    this.uniforms = common;

    /* ---------------------------------------------------------------- */
    /* TILES                                                             */
    /* ---------------------------------------------------------------- */
    this.tileGeo = makeInstancedGeo(1, 1);

    this.tileMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uNoteW: { value: NOTE_W }, uNoteL: { value: NOTE_L } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aX;
        attribute float aType;
        attribute float aBig;
        attribute float aDir;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW, uNoteL;
        varying vec2 vUv;
        varying float vType, vBig, vDir, vFade, vPop, vDist;
        void main(){
          vUv = uv; vType = aType; vBig = aBig; vDir = aDir;

          float rel = aTime - uSongTime;
          float z = uJudgeZ - rel * uSpeed;

          float st = aState.x;
          float age = uSongTime - aState.y;
          float pop = 0.0;
          float alive = 1.0;

          // hit / miss => 0.17s pop-out animation pinned at the judgment line
          if (st > 0.5 && st < 2.5) {
            pop = clamp(age / 0.17, 0.0, 1.0);
            alive = 1.0 - step(0.999, pop);
            z = uJudgeZ;
          } else if (st > 2.5) {
            alive = 0.0;                       // hold head consumed
          }
          alive *= step(uFarZ, z) * step(z, uNearZ);

          vPop = pop;
          float scale = (1.0 + pop * (0.85 + aBig * 0.5)) * alive;

          vec3 p = position;
          p.x *= uNoteW * (1.0 + aBig * 0.12) * scale;
          p.z *= uNoteL * (1.0 + aBig * 0.20) * scale;
          p.x += aX;
          p.z += z;
          p.y += 0.075 + aBig * 0.025;

          vDist = clamp(-z / 82.0, 0.0, 1.0);
          vFade = (1.0 - pop) * smoothstep(0.0, 0.14, 1.0 - vDist);

          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        uniform vec3 uPrimary, uSecondary, uAccent;
        uniform float uPulse;
        varying vec2 vUv;
        varying float vType, vBig, vDir, vFade, vPop, vDist;

        void main(){
          vec2 p = vUv - 0.5;
          float d = length(p) - 0.455;
          float body = smoothstep(0.012, -0.014, d);
          float rim  = smoothstep(0.062, 0.0, abs(d + 0.028));
          if (body + rim < 0.004) discard;

          // base colour by type: tap = primary, hold = hot accent, swipe = cool
          vec3 base = uPrimary;
          base = mix(base, uAccent, step(0.5, vType) * step(vType, 1.5));
          base = mix(base, uSecondary, step(1.5, vType));

          // inner gradient — light comes from the near edge
          float grad = smoothstep(0.0, 1.0, vUv.y);
          vec3 col = base * (0.55 + grad * 0.60);
          col += vec3(1.0) * rim * (1.05 + uPulse * 0.5);
          col += base * rim * 1.6;

          /* ---- icons ------------------------------------------------
             Built from segment SDFs rather than clever inequalities: an
             arrow the player misreads is a note the player misses. */
          if (vType > 0.5 && vType < 1.5) {
            // HOLD: double chevron pointing up-track
            float c1 = min(bmSeg(p, vec2(-0.17, -0.02), vec2(0.0, 0.13)),
                           bmSeg(p, vec2( 0.17, -0.02), vec2(0.0, 0.13)));
            float c2 = min(bmSeg(p, vec2(-0.17, -0.19), vec2(0.0, -0.04)),
                           bmSeg(p, vec2( 0.17, -0.19), vec2(0.0, -0.04)));
            float chev = smoothstep(0.055, 0.022, min(c1, c2));
            col += vec3(1.0, 0.96, 0.88) * chev * 1.35;
          } else if (vType > 1.5) {
            // SWIPE: shaft + head, rotated to the required direction
            vec2 q = abs(vDir) > 0.5 ? vec2(p.x * sign(vDir), p.y) : vec2(p.y, p.x);
            float head = min(bmSeg(q, vec2(-0.04,  0.17), vec2(0.19, 0.0)),
                             bmSeg(q, vec2(-0.04, -0.17), vec2(0.19, 0.0)));
            float shaft = bmSeg(q, vec2(-0.22, 0.0), vec2(0.15, 0.0));
            float arrow = smoothstep(0.055, 0.022, min(head, shaft));
            col += vec3(0.88, 0.98, 1.0) * arrow * 1.5;
          }
          // BIG accent ring
          if (vBig > 0.5) {
            float ring = smoothstep(0.045, 0.0, abs(d + 0.10));
            col += uAccent * ring * 1.2;
          }

          float a = clamp(body * 0.94 + rim * 0.9, 0.0, 1.0) * vFade;
          col *= 1.0 + vPop * 2.2;
          gl_FragColor = vec4(col, a * (1.0 - vPop * 0.55));
        }
      `,
    });

    this.tileMesh = new THREE.Mesh(this.tileGeo, this.tileMat);
    this.tileMesh.frustumCulled = false;
    this.tileMesh.renderOrder = 4;

    /* ---------------------------------------------------------------- */
    /* HOLD BODIES                                                       */
    /* ---------------------------------------------------------------- */
    // uv.y 0..1 maps to z 0..1 along the tail
    this.holdGeo = makeInstancedGeo(1, 14, 0.5);

    this.holdMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uNoteW: { value: NOTE_W * 0.62 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aDur;
        attribute float aX;
        attribute float aBig;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW;
        varying vec2 vUv;
        varying float vFade, vHeld, vBig, vDist;
        void main(){
          vUv = uv; vBig = aBig;
          float st = aState.x;
          float tt = aTime + uv.y * aDur;
          float z = uJudgeZ - (tt - uSongTime) * uSpeed;
          z = min(z, uJudgeZ + 0.02);

          float alive = 1.0;
          float age = uSongTime - aState.y;
          if (st > 0.5 && st < 2.5) alive = 1.0 - step(0.22, age);   // completed / missed fade
          if (st > 3.5) alive = 1.0 - step(0.22, age);               // dropped
          vHeld = step(2.5, st) * step(st, 3.5);

          // hide once the whole tail is behind the line
          alive *= step(uFarZ, z);
          alive *= 1.0 - step(aTime + aDur + 0.45, uSongTime);

          float w = uNoteW * (1.0 + aBig * 0.25) * (1.0 + vHeld * 0.35) * alive;
          vec3 p = position;
          p.x = p.x * w + aX;
          p.z = z;
          p.y += 0.05;

          vDist = clamp(-z / 82.0, 0.0, 1.0);
          vFade = smoothstep(0.0, 0.14, 1.0 - vDist) * alive;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uPrimary, uAccent;
        uniform highp float uSongTime;
        uniform float uPulse;
        varying vec2 vUv;
        varying float vFade, vHeld, vBig, vDist;
        void main(){
          float edge = smoothstep(0.5, 0.12, abs(vUv.x - 0.5));
          float core = smoothstep(0.26, 0.0, abs(vUv.x - 0.5));
          // energy running down the tail while it is held
          float flow = 0.5 + 0.5 * sin(vUv.y * 26.0 - uSongTime * (8.0 + vHeld * 22.0));
          vec3 col = mix(uPrimary, uAccent, 0.35 + vHeld * 0.5);
          float a = (edge * 0.16 + core * 0.26) * (0.65 + flow * 0.35) * vFade;
          col *= 0.7 + flow * 0.35 + vHeld * 0.55 + uPulse * 0.2;
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.holdMesh = new THREE.Mesh(this.holdGeo, this.holdMat);
    this.holdMesh.frustumCulled = false;
    this.holdMesh.renderOrder = 3;

    this.group = new THREE.Group();
    this.group.add(this.holdMesh, this.tileMesh);
  }

  /**
   * Grow the gems with the player's key-size setting.
   *
   * Deliberately gentler than the growth of the target pads underneath them
   * (55% of it) and hard-capped at 0.9 lanes: a gem that reaches the lane
   * divider makes four lanes look like one strip, which costs more accuracy
   * than the extra size buys.
   */
  setKeyScale(scale) {
    const s = 1 + (Math.min(1.6, Math.max(1, scale || 1)) - 1) * 0.55;
    const w = Math.min(NOTE_W_MAX, NOTE_W * s);
    this.tileMat.uniforms.uNoteW.value = w;
    this.tileMat.uniforms.uNoteL.value = NOTE_L * s;
    this.holdMat.uniforms.uNoteW.value = w * 0.62;
  }

  /** Build instance buffers for a chart. Called once per song load. */
  setChart(chart) {
    const notes = chart.notes;
    const n = notes.length;
    this.count = n;

    const aTime = new Float32Array(n);
    const aX = new Float32Array(n);
    const aType = new Float32Array(n);
    const aBig = new Float32Array(n);
    const aDir = new Float32Array(n);
    const aState = new Float32Array(n * 2);

    const holds = notes.filter((x) => x.type === 'hold');
    const hn = holds.length;
    this.holdCount = hn;
    const hTime = new Float32Array(hn);
    const hDur = new Float32Array(hn);
    const hX = new Float32Array(hn);
    const hBig = new Float32Array(hn);
    const hState = new Float32Array(hn * 2);
    this._holdIndexById = new Map();

    for (let i = 0; i < n; i++) {
      const note = notes[i];
      aTime[i] = note.time;
      aX[i] = laneX(note.lane, chart.lanes);
      aType[i] = note.type === 'hold' ? 1 : note.type === 'swipe' ? 2 : 0;
      aBig[i] = note.big ? 1 : 0;
      aDir[i] = note.dir === 'L' ? -1 : note.dir === 'R' ? 1 : 0;
      aState[i * 2] = 0;
      aState[i * 2 + 1] = -99;
    }
    for (let i = 0; i < hn; i++) {
      const note = holds[i];
      hTime[i] = note.time;
      hDur[i] = note.dur;
      hX[i] = laneX(note.lane, chart.lanes);
      hBig[i] = note.big ? 1 : 0;
      hState[i * 2] = 0;
      hState[i * 2 + 1] = -99;
      this._holdIndexById.set(note.id, i);
    }

    const ib = (arr, size) => new THREE.InstancedBufferAttribute(arr, size);

    /* New geometries, not new attributes on the old ones — see makeInstancedGeo
       for why reusing them silently truncates a longer chart. */
    const tileGeo = makeInstancedGeo(1, 1);
    tileGeo.setAttribute('aTime', ib(aTime, 1));
    tileGeo.setAttribute('aX', ib(aX, 1));
    tileGeo.setAttribute('aType', ib(aType, 1));
    tileGeo.setAttribute('aBig', ib(aBig, 1));
    tileGeo.setAttribute('aDir', ib(aDir, 1));
    tileGeo.setAttribute('aState', ib(aState, 2));
    tileGeo.instanceCount = n;
    this.tileGeo.dispose();
    this.tileGeo = tileGeo;
    this.tileMesh.geometry = tileGeo;
    this._tileState = aState;

    const holdGeo = makeInstancedGeo(1, 14, 0.5);
    holdGeo.setAttribute('aTime', ib(hTime, 1));
    holdGeo.setAttribute('aDur', ib(hDur, 1));
    holdGeo.setAttribute('aX', ib(hX, 1));
    holdGeo.setAttribute('aBig', ib(hBig, 1));
    holdGeo.setAttribute('aState', ib(hState, 2));
    holdGeo.instanceCount = hn;
    this.holdGeo.dispose();
    this.holdGeo = holdGeo;
    this.holdMesh.geometry = holdGeo;
    this._holdState = hState;
  }

  /** Reset all instance state (retry) without rebuilding buffers. */
  resetStates() {
    if (!this._tileState) return;
    for (let i = 0; i < this.count; i++) {
      this._tileState[i * 2] = 0;
      this._tileState[i * 2 + 1] = -99;
    }
    for (let i = 0; i < this.holdCount; i++) {
      this._holdState[i * 2] = 0;
      this._holdState[i * 2 + 1] = -99;
    }
    this._dirty = this._holdDirty = true;
  }

  setNoteState(index, state, songTime) {
    if (!this._tileState || index < 0 || index >= this.count) return;
    this._tileState[index * 2] = state;
    this._tileState[index * 2 + 1] = songTime;
    this._dirty = true;
  }

  setHoldState(noteId, state, songTime) {
    const i = this._holdIndexById?.get(noteId);
    if (i == null) return;
    this._holdState[i * 2] = state;
    this._holdState[i * 2 + 1] = songTime;
    this._holdDirty = true;
  }

  setTheme(theme) {
    this.theme = theme;
    for (const m of [this.tileMat, this.holdMat]) {
      m.uniforms.uPrimary.value.copy(theme.primary);
      m.uniforms.uSecondary.value.copy(theme.secondary);
      m.uniforms.uAccent.value.copy(theme.accent);
    }
  }

  update(songTime, speed, pulse, curveAmp, curveTwist) {
    for (const m of [this.tileMat, this.holdMat]) {
      const u = m.uniforms;
      u.uSongTime.value = songTime;
      u.uSpeed.value = speed;
      u.uPulse.value = pulse;
      u.uCurveAmp.value = curveAmp;
      u.uCurveTwist.value = curveTwist;
    }
    if (this._dirty) {
      this.tileGeo.attributes.aState.needsUpdate = true;
      this._dirty = false;
    }
    if (this._holdDirty) {
      this.holdGeo.attributes.aState.needsUpdate = true;
      this._holdDirty = false;
    }
  }

  dispose() {
    this.tileGeo.dispose();
    this.holdGeo.dispose();
    this.tileMat.dispose();
    this.holdMat.dispose();
  }
}
