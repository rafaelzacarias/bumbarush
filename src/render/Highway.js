import * as THREE from 'three';
import { BEND_CHUNK, NOISE_CHUNK, SDF_CHUNK } from './shaders.js';
import { FAR_Z, NEAR_Z, HIGHWAY_LEN, LANE_W, highwayWidth, JUDGE_Z } from './layout.js';

/**
 * ============================================================================
 *  HIGHWAY — one mesh, one draw call, everything procedural in the shader.
 * ============================================================================
 *
 *  Contains: the road surface, lane dividers, scrolling beat grid, side rails,
 *  the judgment zone glow, per-side aesthetic (fire wash vs laser cuts) and a
 *  distance fog that hides the geometry's far edge.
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
      uPadScale: { value: 1 },                              // tap-target size
      uLaneHit: { value: new THREE.Vector4(0, 0, 0, 0) }, // per-lane flash decay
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
        ${SDF_CHUNK}
        uniform vec3 uPrimary, uSecondary, uDeep, uRail, uFog;
        uniform highp float uSongTime;
        uniform float uScroll, uBeatUnits, uPulse, uBassPulse;
        uniform float uEnergy, uGalera, uLanes, uLaneW, uHalfW, uSide, uJudgeZ;
        uniform float uPadScale;
        uniform vec4 uLaneHit;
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

          /* ---- per-lane hit flash ---- */
          float hitAmt = 0.0;
          hitAmt += uLaneHit.x * step(abs(laneIdx - 0.0), 0.5);
          hitAmt += uLaneHit.y * step(abs(laneIdx - 1.0), 0.5);
          hitAmt += uLaneHit.z * step(abs(laneIdx - 2.0), 0.5);
          hitAmt += uLaneHit.w * step(abs(laneIdx - 3.0), 0.5);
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
          col += (uSecondary + vec3(0.85)) * judgeCore * (0.34 + uPulse * 0.55);
          col += uSecondary * hitGlow * 0.30;

          /* ---- per-lane target pads ------------------------------------
             Without a concrete target the player is aiming at an abstract
             line and every hit feels like a guess. These sit exactly on the
             judgment plane, breathe on the beat, and light up on contact.

             uPadScale is the player's key-size setting. The half-extent is
             capped on the CPU side below 0.5 lanes, because at 0.5 the pads
             touch the lane dividers and the four targets read as one bar. */
          vec2 lp = vec2(lf - 0.5, (z - uJudgeZ) / 2.55);
          float padD = bmRoundRect(lp, vec2(0.325) * uPadScale, 0.135 * uPadScale);
          float padRing = smoothstep(0.035 * uPadScale, 0.0, abs(padD)) * onField;
          float padFill = smoothstep(0.0, -0.28, padD) * onField;
          col += uPrimary * padRing * (0.55 + uPulse * 1.5 + hitAmt * 1.6);
          col += vec3(0.9) * padRing * (0.16 + hitAmt * 0.9);
          col += uSecondary * padFill * (0.04 + hitAmt * 0.45);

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
   * Grow the judgment-line targets with the player's key-size setting.
   * Capped at 1.5 so the half-extent stays under half a lane (0.325 × 1.5 =
   * 0.4875) and the pads never merge across the lane dividers.
   */
  setKeyScale(scale) {
    this.uniforms.uPadScale.value = Math.min(1.5, Math.max(1, scale || 1));
  }

  flashLane(lane, amount = 1) {
    const v = this._laneHit;
    if (lane === 0) v.x = Math.min(1.4, v.x + amount);
    else if (lane === 1) v.y = Math.min(1.4, v.y + amount);
    else if (lane === 2) v.z = Math.min(1.4, v.z + amount);
    else v.w = Math.min(1.4, v.w + amount);
  }

  update(dt, songTime, scroll, beatUnits, pulse, bassPulse, energy, galera, curveAmp, curveTwist) {
    const u = this.uniforms;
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
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
