import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import { highwayWidth, JUDGE_Z } from './layout.js';

/**
 * The arena floor on both sides of the road: a painted woven border, then packed
 * earth and confetti (Garantido) or a wet night floor that mirrors the LED
 * boards (Caprichoso). A wave of light rolls in with the notes and reaches the
 * judgment line on every beat.
 *
 * The inner edge takes the road's full bend and the outer edge none of it, so
 * the strip stays welded to the road and to the stands. Everything is painted
 * in unbent coordinates and therefore never slides against the road.
 */
const WELD_X = highwayWidth(4) * 0.5;   // the road's edge
const FREE_X = 5.6;                     // the stands' foot
const INNER_X = WELD_X - 0.30;          // tucked under the road
const OUTER_X = 5.78;                   // and under the stands
const APRON_Y = -0.06;                  // below the deck, clear of depth fighting
const Z_NEAR = 9, Z_FAR = -100.5;
const SEG_Z = 48;
const COLUMNS = [INNER_X, WELD_X, 4.2, 4.65, 5.1, FREE_X, OUTER_X];
const WAVE = 38;                        // distance between two beats of light

const w3 = (r, g, b) => new THREE.Vector3(r, g, b);
/* Written (display-referred) values. */
const LOOK = {
  garantido: {
    ground: w3(0.500, 0.330, 0.280), paint: w3(0.270, 0.050, 0.065), line: w3(0.900, 0.560, 0.260),
    amb: w3(0.190, 0.140, 0.160), key: w3(0.760, 0.500, 0.330), road: w3(0.420, 0.080, 0.050),
    boardL: w3(0.900, 0.300, 0.130), boardR: w3(0.560, 0.360, 0.130), far: w3(0.110, 0.030, 0.040),
    flakeA: w3(0.950, 0.200, 0.170), flakeB: w3(1.000, 0.820, 0.560), wet: 0,
  },
  caprichoso: {
    ground: w3(0.110, 0.200, 0.330), paint: w3(0.030, 0.100, 0.250), line: w3(0.290, 0.610, 0.830),
    amb: w3(0.170, 0.200, 0.260), key: w3(0.330, 0.560, 0.780), road: w3(0.050, 0.260, 0.420),
    boardL: w3(0.950, 0.640, 0.240), boardR: w3(0.260, 0.760, 1.000), far: w3(0.018, 0.050, 0.110),
    flakeA: w3(0.250, 0.680, 1.000), flakeB: w3(0.860, 0.950, 1.000), wet: 1,
  },
};

export class ArenaFloor {
  constructor(theme) {
    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.0 },
      uCurveTwist: { value: 0 },
      uHype: { value: 0.5 },
      uBeat: { value: 0 },
      uPhase: { value: 0 },
    };
    for (const [k, v] of Object.entries(LOOK.garantido)) this.uniforms[`u_${k}`] = { value: k === 'wet' ? v : v.clone() };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      // A strong curve can wind the strip backwards at the far end.
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        uniform float uHype, uBeat;
        uniform highp float uPhase;
        uniform vec3 u_amb, u_key, u_boardL, u_boardR, u_road;
        varying highp vec2 vP;
        varying vec4 vLight;
        varying vec3 vBoard, vRoad;
        void main(){
          vec3 p = position;
          float t = clamp((abs(p.x) - ${WELD_X.toFixed(3)}) / ${(FREE_X - WELD_X).toFixed(3)}, 0.0, 1.0);
          vec3 bend = bmBend(p) - p;
          p += bend * (1.0 - t * t * (3.0 - 2.0 * t));
          vP = vec2(abs(position.x), position.z);

          float z = position.z;
          float depth = 12.2 - z;
          // The far strip climbs like a bank to stay with the road: keep it in shade.
          float bank = clamp(bend.y * 6.0 * t * (1.0 - t) * 0.16, 0.0, 1.0);
          float pool = 0.5 + 0.5 * cos((z + 8.0) * 0.4833);
          float wave = 0.5 + 0.5 * cos((z / ${WAVE.toFixed(1)} - uPhase) * 6.28319);
          wave *= wave;
          wave *= wave * smoothstep(95.0, 40.0, depth);
          float power = 0.72 + 0.28 * uHype;
          float dusk = 1.0 - smoothstep(-4.0, 5.5, z - ${JUDGE_Z.toFixed(1)}) * 0.90;
          dusk *= (1.0 - 0.75 * bank);
          vLight.rgb = (u_amb + u_key * (0.18 + 0.62 * pool * pool + wave * 0.30 * uHype) * power) * dusk;
          vLight.a = smoothstep(26.0, 92.0, depth);
          vBoard = mix(u_boardL, u_boardR, step(0.0, position.x)) * dusk * power * (0.85 + 0.25 * wave);
          vRoad = u_road * dusk * (0.55 + 0.45 * uBeat * uHype + 0.25 * wave);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform vec3 u_ground, u_paint, u_line, u_flakeA, u_flakeB, u_far;
        uniform float u_wet;
        varying highp vec2 vP;
        varying vec4 vLight;
        varying vec3 vBoard, vRoad;

        float hash(vec2 p){
          vec3 q = fract(vec3(p.xyx) * 0.1031);
          q += dot(q, q.yzx + 33.33);
          return fract((q.x + q.y) * q.z);
        }
        // Coverage of d < 0, one pixel soft at any distance.
        float cover(float d, float w){ return clamp(0.5 - d / w, 0.0, 1.0); }

        void main(){
          float x = vP.x, z = vP.y;
          // Soft organic patches: trodden earth on one side, puddles on the other.
          float n = 0.5 + 0.5 * sin(x * 2.3 + 1.7 * sin(z * 0.37)) * sin(z * 0.61 + 1.3 * sin(x * 1.9 + z * 0.13));

          float wx = fwidth(x) + 1e-4;
          float outer = ${FREE_X.toFixed(2)} - x;
          float edge = x - ${WELD_X.toFixed(3)};

          vec3 ground = u_ground * (0.72 + 0.56 * n);
          float puddle = smoothstep(0.36, 0.64, n);

          /* confetti: one flake per cell */
          vec2 cp = vec2(x * 3.1, z * 1.25);
          vec2 ci = floor(cp), cf = cp - ci - 0.5;
          float h = hash(ci + 7.0);
          vec2 at = cf - (vec2(fract(h * 17.0), fract(h * 53.0)) - 0.5) * 0.55;
          vec2 turn = normalize(vec2(fract(h * 29.0) - 0.5, 0.35));
          at = vec2(at.x * turn.x + at.y * turn.y, at.y * turn.x - at.x * turn.y);
          float fd = max(abs(at.x) - 0.17, abs(at.y) - 0.10);
          float fw = wx * 3.1 + 0.02;
          float flake = cover(fd, fw) * step(h, 0.56) * (1.0 - vLight.a) * smoothstep(0.30, 0.10, fw);
          ground = mix(ground, mix(u_flakeA, u_flakeB, step(0.28, h)), flake * mix(0.85, 0.6, u_wet));

          /* woven border: concentric diamonds between two rules */
          float b = abs(edge - 0.62) / 0.30;
          float wb = wx / 0.30;
          float band = cover(b - 1.0, wb);
          float tri = abs(fract(z / 2.6) - 0.5) * 2.0;
          float d = b + tri * 1.05;
          float wd = fwidth(d) + 1e-3;
          float weave = cover(abs(d - 0.86) - 0.10, wd) + cover(d - 0.42, wd);
          weave = mix(weave, 0.30, smoothstep(0.35, 0.95, wd)) * step(b, 0.90);
          float rules = cover(abs(b - 0.93) - 0.07, wb);
          vec3 paint = mix(u_paint, u_line, min(1.0, weave * 0.74 + rules * 0.85));
          vec3 albedo = mix(ground, paint * (0.86 + 0.28 * n), band);

          float shade = smoothstep(-0.02, 0.42, edge) * 0.90 + 0.10;
          float foot = smoothstep(0.02, 0.14, outer) * 0.75 + 0.25;
          vec3 light = vLight.rgb * shade;
          light += vBoard * exp(-outer * 2.4) * mix(0.55, 0.20, u_wet);
          light += vRoad * exp(-max(edge, 0.0) * 2.6) * shade;
          vec3 col = albedo * light * foot;

          /* the boards, mirrored in the wet floor: seen from the road their
             lettering lands around x 5.0, softened and broken by ripples */
          if (u_wet > 0.5) {
            float near = 1.0 - vLight.a;
            float r = x + 0.07 * sin(z * 2.9 + 2.0 * sin(z * 1.3)) * near;
            float glow = smoothstep(4.45, 5.05, r) * smoothstep(5.50, 5.15, r);
            float words = 0.5 + 0.5 * sin(z * 5.1 + 1.7 * sin(z * 1.9)) * near;
            float water = 1.0 - band;
            col = mix(col, vLight.rgb * u_ground * 0.60 * shade, water * puddle);
            col += vBoard * glow * glow * (0.10 + 0.24 * words) * water * mix(0.45, 1.0, puddle);
          }

          col = mix(col, u_far, vLight.a * 0.85);
          highp float dither = fract(dot(gl_FragCoord.xy, vec2(0.7548777, 0.5698403)));
          gl_FragColor = vec4(col + (dither - 0.5) * 0.006, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(this._buildGeometry(), this.material);
    this.mesh.frustumCulled = false;   // the bend leaves the resting bounds
    this.mesh.renderOrder = -6;
    this.group = this.mesh;
    this.setTheme(theme);
  }

  _buildGeometry() {
    const pos = [], idx = [], stride = COLUMNS.length;
    for (const s of [-1, 1]) {
      const base = pos.length / 3;
      for (let j = 0; j <= SEG_Z; j++) {
        const z = Z_NEAR + (Z_FAR - Z_NEAR) * (j / SEG_Z);
        for (const x of COLUMNS) pos.push(s * x, APRON_Y, z);
      }
      for (let j = 0; j < SEG_Z; j++) {
        for (let i = 0; i < stride - 1; i++) {
          const a = base + j * stride + i, c = a + stride;
          idx.push(a, c, a + 1, a + 1, c, c + 1);
        }
      }
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    return g;
  }

  setTheme(theme) {
    this.theme = theme;
    for (const [k, v] of Object.entries(LOOK[theme.key] || LOOK.garantido)) {
      if (k === 'wet') this.uniforms.u_wet.value = v;
      else this.uniforms[`u_${k}`].value.copy(v);
    }
  }

  update(songTime, hype, beatPulse, curveAmp, curveTwist) {
    const u = this.uniforms;
    u.uSongTime.value = songTime;
    u.uHype.value = hype;
    u.uBeat.value = beatPulse;
    // beatPulse is (1 - beat fraction) cubed.
    u.uPhase.value = 1 - Math.cbrt(beatPulse);
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
  }

  /** Cheap enough to look the same on every tier. */
  setQuality() {}

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
