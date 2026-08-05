import * as THREE from 'three';
import { BEND_CHUNK, NOISE_CHUNK } from './shaders.js';
import {
  FAR_Z, NEAR_Z, HIGHWAY_LEN, LANE_W, highwayWidth, JUDGE_Z,
  DRUM_R, DRUM_R_MAX, DRUM_ASPECT,
} from './layout.js';

/**
 * ============================================================================
 *  HIGHWAY — one mesh, one draw call, everything procedural in the shader.
 * ============================================================================
 *
 *  Contains: the road surface, lane dividers, scrolling beat grid, side rails,
 *  the row of drums at the judgment line, per-side aesthetic (fire wash vs
 *  laser cuts) and a distance fog that hides the geometry's far edge.
 *
 *  The mesh never moves. Scroll is a uniform. That means zero CPU work per
 *  frame and zero chance of the road and the notes disagreeing about position.
 */
export class Highway {
  constructor(theme, lanes) {
    const w = highwayWidth(lanes);
    const geo = new THREE.PlaneGeometry(w, HIGHWAY_LEN, 8, 110);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, (FAR_Z + NEAR_Z) / 2);

    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uScroll: { value: 0 },
      uBeatUnits: { value: 12 },
      uPulse: { value: 0 },
      uBassPulse: { value: 0 },
      uEnergy: { value: 0.5 },
      uGalera: { value: 0.6 },
      uLanes: { value: lanes },
      uLaneW: { value: LANE_W },
      uHalfW: { value: w * 0.5 },
      uJudgeZ: { value: JUDGE_Z },
      uPrimary: { value: theme.primary.clone() },
      uSecondary: { value: theme.secondary.clone() },
      uDeep: { value: theme.deep.clone() },
      uRail: { value: theme.rail.clone() },
      uFog: { value: theme.fog.clone() },
      uSide: { value: theme.key === 'caprichoso' ? 1 : 0 },
      uDrumR: { value: DRUM_R },                            // head radius, lane widths
      uLaneHit: { value: new THREE.Vector4(0, 0, 0, 0) },   // per-lane afterglow
      // Strike time and strike strength are kept apart from the afterglow: the
      // glow decays, but the head's wobble has to be driven by how hard the
      // drum was actually struck, not by whatever is left of the glow now.
      uLaneHitT: { value: new THREE.Vector4(-999, -999, -999, -999) },
      uLaneHitAmp: { value: new THREE.Vector4(0, 0, 0, 0) },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: false,
      depthWrite: true,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        varying vec2 vUv;
        varying vec3 vLocal;
        varying float vDist;
        void main(){
          vUv = uv;
          vLocal = position;
          vDist = clamp(-position.z / 82.0, 0.0, 1.0);
          vec3 p = bmBend(position);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${NOISE_CHUNK}
        uniform vec3 uPrimary, uSecondary, uDeep, uRail, uFog;
        uniform highp float uSongTime;
        uniform float uScroll, uBeatUnits, uPulse, uBassPulse;
        uniform float uEnergy, uGalera, uLanes, uLaneW, uHalfW, uSide, uJudgeZ;
        uniform float uDrumR;
        uniform vec4 uLaneHit, uLaneHitAmp;
        // highp: song time reaches 240s, and mediump quantises that to steps of
        // ~0.25s — the strike animation would advance in visible jumps by the
        // last chorus. The subtraction below has to happen at full precision.
        uniform highp vec4 uLaneHitT;
        varying vec2 vUv;
        varying vec3 vLocal;
        varying float vDist;

        void main(){
          float z = vLocal.z;
          float x = vLocal.x;

          /* ---- lane grid ---- */
          float lanePos = x / uLaneW + uLanes * 0.5;
          // The road is wider than the playfield (it has shoulders), so the
          // grid has to be masked to the real lanes or fract() paints phantom
          // lanes on the shoulders and the player aims at nothing.
          float onField = step(0.0, lanePos) * step(lanePos, uLanes);
          float lf = fract(lanePos);
          float edge = min(lf, 1.0 - lf);
          // two-tier divider: a hard core so lanes are unambiguous at a glance,
          // plus a soft bleed so it still looks lit rather than drawn
          float laneCore = smoothstep(0.016, 0.0, edge) * onField;
          float laneSoft = smoothstep(0.075, 0.012, edge) * onField;
          float laneIdx = floor(clamp(lanePos, 0.0, uLanes - 0.001));

          /* ---- scrolling beat grid ---- */
          float bz = (-z + uScroll) / max(uBeatUnits, 0.001);
          float bf = fract(bz);
          float beatLine = smoothstep(0.05, 0.0, min(bf, 1.0 - bf));
          float barLine = smoothstep(0.07, 0.0, min(fract(bz * 0.25), 1.0 - fract(bz * 0.25)));

          /* ---- judgment zone ---- */
          float jd = abs(z - uJudgeZ);
          float judge = smoothstep(6.5, 0.0, jd);
          float judgeCore = smoothstep(0.8, 0.0, jd);

          // Everything nearer than the judgment line is dead screen space. Fade
          // it hard: it is 25% of a phone display and it must not compete with
          // the notes the player is reading.
          float nearFade = 1.0 - smoothstep(0.9, 4.6, z - uJudgeZ) * 0.93;

          /* ---- per-lane strike state ---- */
          vec4 laneSel = vec4(step(abs(laneIdx - 0.0), 0.5), step(abs(laneIdx - 1.0), 0.5),
                              step(abs(laneIdx - 2.0), 0.5), step(abs(laneIdx - 3.0), 0.5));
          float hitAmt = dot(uLaneHit, laneSel);
          float hitAmp = dot(uLaneHitAmp, laneSel);
          // clamped so a lane that was never struck (t = -999) cannot feed a
          // huge argument into cos() and alias into a flicker
          float hitAge = clamp(uSongTime - dot(uLaneHitT, laneSel), 0.0, 8.0);
          float hitGlow = hitAmt * smoothstep(9.0, 0.0, jd);

          /* ---- base surface ---- */
          vec3 col = uDeep * (0.34 + 0.28 * (1.0 - vDist));
          col += vec3(0.75, 0.78, 0.85) * laneCore * 0.20;
          col += uPrimary * laneSoft * (0.07 + 0.11 * uGalera);
          col += uSecondary * beatLine * (0.035 + 0.055 * uEnergy);
          col += uPrimary * barLine * 0.11;

          /* ---- side identity ---------------------------------------- */
          // GARANTIDO: fire wash from underneath + travelling bass swell
          float emberBand = smoothstep(0.55, 0.0, abs(fract(bz * 0.5) - 0.5)) * 0.22;
          float heat = bmNoise(vec2(x * 2.4, -z * 0.9 + uSongTime * 1.6));
          vec3 fire = uPrimary * (0.05 + heat * 0.045) + uSecondary * emberBand * (0.08 + uEnergy * 0.13);
          float bassRing = smoothstep(0.32, 0.0, abs(fract((-z + uSongTime * 22.0) / 34.0) - 0.15));
          fire += uSecondary * bassRing * uBassPulse * 0.55;

          // CAPRICHOSO: cold glass + hard geometric cuts along the rails
          float cut = smoothstep(0.94, 1.0, abs(x) / uHalfW);
          float blade = smoothstep(0.14, 0.0, abs(fract(bz * 0.5 + 0.25) - 0.5)) * cut;
          float scan = 0.5 + 0.5 * sin((-z + uSongTime * 30.0) * 1.9);
          vec3 ice = uDeep * 0.42 + uPrimary * (0.04 + scan * 0.035)
                   + uSecondary * blade * (0.55 + uBassPulse * 1.0)
                   + uSecondary * cut * 0.20;

          col += mix(fire, ice, uSide);

          /* ---- rails ---- */
          float rail = smoothstep(0.982, 1.0, abs(x) / uHalfW);
          col += uRail * rail * (1.0 + uPulse * 1.5);

          /* ---- judgment zone paint ---- */
          col += uPrimary * judge * (0.08 + uPulse * 0.26);
          // The bright bar across the road is deliberately faint now: the drums
          // are the target, and a lit line behind them just competes with them.
          col += (uSecondary + vec3(0.85)) * judgeCore * (0.09 + uPulse * 0.20);
          col += uSecondary * hitGlow * 0.30;

          /* ---- the drums ------------------------------------------------
             This is the whole point of the playfield: not a fret board with
             coloured keys, but a bateria laid out in front of you, seen from
             above. Every lane owns one head with a rim, tension rods and skin,
             and striking it swells the head and throws a ripple across it, so
             the target itself is the feedback rather than a flash behind it.

             The depth axis is divided by DRUM_ASPECT because the camera meets
             the judgment plane at a shallow angle; without that a true circle
             painted on the road arrives on screen as a flat slot. */
          vec2 dp = vec2(lf - 0.5, (z - uJudgeZ) / (uLaneW * ${DRUM_ASPECT.toFixed(2)}));

          // A struck membrane does not simply grow and shrink back - it
          // overshoots and rings down. One damped cosine buys that, but a pure
          // cosine spends most of its first period below zero, so the head is
          // seen shrinking rather than swelling; biasing it keeps the swell
          // dominant and leaves just enough undershoot to feel like a rebound.
          float wob = exp(-hitAge * 7.0) * (cos(hitAge * 20.0) * 0.65 + 0.35) * hitAmp;
          // Capped in absolute terms, not as a factor: two heads meet at 0.5
          // lane widths, and a pair of drums struck together must not merge at
          // the peak of the swell even at the largest key size.
          float rEff = min(uDrumR * (1.0 + wob * 0.22), 0.49);
          float dr = length(dp) / rEff;

          if (onField > 0.5 && dr < 1.5) {
            // the epsilon keeps atan defined at the exact centre of the head,
            // where dp is (0,0) and some drivers hand back a NaN
            float ang = atan(dp.y, dp.x + 1e-6);
            float head = smoothstep(1.0, 0.93, dr);
            float rim  = smoothstep(0.085, 0.0, abs(dr - 1.0));
            float hoop = smoothstep(0.05, 0.0, abs(dr - 0.85));
            float shell = smoothstep(1.0, 1.07, dr) * smoothstep(1.30, 1.12, dr);

            // Tension rods. Alternating counts give the row four drums that
            // look like four drums; the heads stay the same size, because a
            // smaller target on one lane would be a smaller target to hit.
            float lugs = 6.0 + 2.0 * mod(laneIdx, 2.0);
            float lugF = abs(fract(ang * 0.15915494 * lugs) - 0.5);
            float lug = smoothstep(0.15, 0.03, lugF) * smoothstep(0.13, 0.0, abs(dr - 1.06));

            float skin = bmNoise(dp * 34.0);
            float dome = 1.0 - dr * dr * 0.5;

            // strike ripple: a wave leaving the centre and dying at the rim
            float rw = hitAge / 0.34;
            float wave = smoothstep(0.24, 0.0, abs(dr - rw * 1.15))
                       * (1.0 - clamp(rw, 0.0, 1.0)) * hitAmp;

            vec3 skinCol = mix(vec3(0.80, 0.78, 0.84), uPrimary, 0.55);
            vec3 drum = skinCol * head * (0.13 + dome * 0.15 + skin * 0.05) * (0.88 + uPulse * 0.30);
            drum += uDeep * shell * 1.20 + uRail * shell * 0.34;
            drum += (uSecondary + vec3(0.55)) * rim * (0.40 + uPulse * 0.45);
            drum += uPrimary * hoop * 0.26;
            drum += vec3(0.95, 0.93, 0.88) * lug * 0.75;
            drum += (uSecondary + vec3(0.35)) * wave * 1.60;
            drum += mix(uPrimary, vec3(1.0), 0.35) * head * hitAmt * 0.85;
            drum += uSecondary * rim * hitAmt * 1.20;

            // The drum is a solid object standing on a road that is lit like a
            // furnace. Without the head cutting the surface out and a shadow
            // ringing it, the glow underneath bleeds straight through and the
            // whole row flattens back into a painted stripe.
            col *= 1.0 - head * 0.90;
            col *= 1.0 - smoothstep(1.42, 1.0, dr) * 0.55 * (1.0 - head);
            col += drum;
          }

          /* ---- global pulse + fog ---- */
          col *= (1.0 + uPulse * 0.20) * nearFade;
          float fogAmt = pow(vDist, 1.75);
          col = mix(col, uFog, fogAmt * 0.9);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;

    this._laneHit = new THREE.Vector4(0, 0, 0, 0);
    this._laneHitT = new THREE.Vector4(-999, -999, -999, -999);
    this._laneHitAmp = new THREE.Vector4(0, 0, 0, 0);
    this._songTime = 0;
  }

  setTheme(theme) {
    const u = this.uniforms;
    u.uPrimary.value.copy(theme.primary);
    u.uSecondary.value.copy(theme.secondary);
    u.uDeep.value.copy(theme.deep);
    u.uRail.value.copy(theme.rail);
    u.uFog.value.copy(theme.fog);
    u.uSide.value = theme.key === 'caprichoso' ? 1 : 0;
  }

  /**
   * Grow the drum heads with the player's key-size setting.
   *
   * Capped at DRUM_R_MAX rather than at a scale factor: two heads meet at 0.5
   * lane widths, and a row of drums that touch reads as one long bar, which is
   * exactly the fret board this replaced.
   */
  setKeyScale(scale) {
    const s = Math.min(1.5, Math.max(1, scale || 1));
    this.uniforms.uDrumR.value = Math.min(DRUM_R_MAX, DRUM_R * s);
  }

  /**
   * Strike a drum. Also stamps the time, which drives the head's wobble and
   * the ripple: the last song time the renderer saw is close enough, since it
   * is at most one frame stale and the animation runs for a third of a second.
   */
  flashLane(lane, amount = 1) {
    const k = lane === 0 ? 'x' : lane === 1 ? 'y' : lane === 2 ? 'z' : 'w';
    this._laneHit[k] = Math.min(1.4, this._laneHit[k] + amount);
    this._laneHitT[k] = this._songTime;
    this._laneHitAmp[k] = Math.min(1, amount);
  }

  update(dt, songTime, scroll, beatUnits, pulse, bassPulse, energy, galera, curveAmp, curveTwist) {
    const u = this.uniforms;
    this._songTime = songTime;
    u.uSongTime.value = songTime;
    u.uScroll.value = scroll;
    u.uBeatUnits.value = beatUnits;
    u.uPulse.value = pulse;
    u.uBassPulse.value = bassPulse;
    u.uEnergy.value = energy;
    u.uGalera.value = galera;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    const decay = Math.exp(-dt * 7.5);
    const v = this._laneHit;
    v.x *= decay; v.y *= decay; v.z *= decay; v.w *= decay;
    u.uLaneHit.value.copy(v);
    u.uLaneHitT.value.copy(this._laneHitT);
    u.uLaneHitAmp.value.copy(this._laneHitAmp);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
