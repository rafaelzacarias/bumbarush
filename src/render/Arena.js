import * as THREE from 'three';
import { ArenaBackdrop } from './ArenaBackdrop.js';
import { ArenaCrowd } from './ArenaCrowd.js';

/**
 * The Bumbódromo around the road, in four draws: stands, backdrop, light beams
 * and crowd. Red sits on the left and blue on the right whichever boi you play;
 * your half is lit and jumping, the other one sits quietly and watches.
 */
const w3 = (r, g, b) => new THREE.Vector3(r, g, b);
const LOOK = {
  garantido: {
    stone: w3(0.215, 0.135, 0.135), lamp: w3(1.000, 0.700, 0.400),
    teamL: w3(0.900, 0.170, 0.120), teamR: w3(0.150, 0.250, 0.680),
    hazeL: w3(0.300, 0.080, 0.070), hazeR: w3(0.065, 0.080, 0.220), edge: w3(0.200, 0.090, 0.035),
  },
  caprichoso: {
    stone: w3(0.110, 0.150, 0.225), lamp: w3(0.620, 0.900, 1.000),
    teamL: w3(0.620, 0.110, 0.160), teamR: w3(0.120, 0.460, 0.940),
    hazeL: w3(0.180, 0.040, 0.090), hazeR: w3(0.050, 0.160, 0.320), edge: w3(0.200, 0.520, 0.640),
  },
};
const lookUniforms = (look) => Object.fromEntries(Object.keys(look).map((k) => [`u_${k}`, { value: look[k].clone() }]));

export class Arena {
  constructor(theme) {
    this.group = new THREE.Group();
    this.theme = theme;
    this.pool = new THREE.Vector4(-20, -60, 0, 0);

    this._buildStands();
    this._backdrop = new ArenaBackdrop(theme);
    this._buildSpots();
    this._crowd = new ArenaCrowd(theme);

    this.backdrop = this._backdrop.mesh;
    this.crowd = this._crowd.mesh;
    this.crowdGeo = this._crowd.geo;
    this._crowd.mat.uniforms.uPool.value = this.pool;
    this.maxCrowd = this._crowd.seats.length;
    this.group.add(this.stands, this.backdrop, this.spots, this.crowd);

    // Seating and painting depend on the screen's shape; settle both now so the
    // first frame does not have to.
    if (typeof window !== 'undefined') {
      const a = window.innerWidth / Math.max(1, window.innerHeight);
      const fov = a <= 1 ? Math.min(82, Math.max(58, 58 + (1 / a - 1.6) * 16)) : 52;
      this._backdrop.fit(a, fov);
      this._crowd.fit(a, fov);
    }
    this.stands.onBeforeRender = (_r, _s, camera) => this._crowd.fit(camera.aspect, camera.fov);
    this.setTheme(theme);
  }

  _buildStands() {
    const pos = [], kind = [];
    const zA = 16, zB = -100;
    const quad = (ax, ay, bx, by, s, k) => {
      for (const [x, y, z, v] of [
        [ax, ay, zA, 0], [bx, by, zA, 1], [bx, by, zB, 1],
        [ax, ay, zA, 0], [bx, by, zB, 1], [ax, ay, zB, 0],
      ]) { pos.push(x * s, y, z); kind.push(k, v); }
    };
    for (const s of [-1, 1]) {
      quad(30.9, 13.1, 30.9, 14.5, s, 1);
      quad(5.6, -0.4, 5.6, 0.15, s, 3);
      quad(5.6, 0.15, 31, 13.2, s, 0);
      quad(31, 13.2, 33.6, 21.5, s, 2);
    }
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 2));
    g.computeBoundingSphere();
    this.standsMat = new THREE.ShaderMaterial({
      uniforms: {
        ...lookUniforms(LOOK.garantido),
        uMySide: { value: -1 }, uHype: { value: 0.5 }, uBeat: { value: 0 }, uUnison: { value: 0 },
        uPool: { value: this.pool },
      },
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec2 aKind;
        uniform vec3 u_teamL, u_teamR, u_hazeL, u_hazeR, u_stone, u_lamp, u_edge;
        uniform float uMySide, uHype, uBeat, uUnison;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying vec2 vKind;
        varying vec3 vTeam, vHaze, vStone, vLamp, vEdge;
        void main(){
          vW = position;
          vKind = aKind;
          float right = step(0.0, position.x);
          float home = step(0.0, position.x * uMySide);
          float drive = uHype * 0.7 + uUnison * 0.5 + uBeat * 0.15;
          vTeam = mix(u_teamL, u_teamR, right) * mix(0.42, 0.60 + drive * 0.40, home);
          vHaze = mix(u_hazeL, u_hazeR, right) * mix(0.75, 0.85 + drive * 0.30, home);
          vStone = mix(u_stone * 0.55, vHaze * 0.62, mix(0.85, 0.55, home));
          vLamp = u_lamp * mix(0.35, 1.0, home);
          vEdge = u_edge * home;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform highp vec4 uPool;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying vec2 vKind;
        varying vec3 vTeam, vHaze, vStone, vLamp, vEdge;
        void main(){
          float aa = clamp(vDepth * 0.011, 0.04, 0.5);
          highp float z = vW.z;
          vec3 col;
          if (vKind.x < 0.5) {
            float t = vKind.y;
            float f = fract(t * 20.0);
            float nose = smoothstep(0.80 - aa, 0.94, f) * (1.0 - aa);
            float dark = 1.0 - 0.70 * t;
            highp float a = abs(fract(z / 11.0 + 0.9475) - 0.5) * 11.0;
            float stair = 1.0 - smoothstep(0.50, 0.66 + aa, a);
            float tread = smoothstep(0.55 - aa, 0.75, fract(t * 40.0));
            float pool = exp(-abs(z - uPool.x) * 0.10) + exp(-abs(z - uPool.y) * 0.10);
            col = vStone * (0.42 + 0.46 * f + nose * 0.75) * dark;
            col += vTeam * (0.05 + 0.20 * exp(-t * 7.0) + nose * 0.10 + pool * 0.05) * dark;
            col += vEdge * nose * nose * dark * 0.55;
            col = mix(col, vStone * (0.55 + tread * 0.80) + vLamp * tread * 0.16 * dark, stair);
            // Beyond this nobody is resolvable: the block itself carries the colour.
            col = mix(col, vTeam * (0.30 + 0.12 * f) * dark, smoothstep(30.0, 74.0, vDepth) * (1.0 - stair * 0.6) * 0.8);
          } else if (vKind.x < 1.5) {
            float y = vKind.y;
            highp float w = abs(fract(z * 0.42) - 0.5) * 2.0;
            float zig = smoothstep(0.16 + aa, 0.10, abs(y - 0.24 - w * 0.40));
            col = mix(vTeam * 0.18, vTeam * 0.62 + vLamp * 0.06, zig);
            col += vLamp * smoothstep(0.84 - aa * 0.3, 0.92, y) * 0.42;
          } else if (vKind.x > 2.5) {
            col = vStone * 0.12;
          } else {
            float y = vKind.y;
            highp float b = fract(z / 5.5);
            float cloth = smoothstep(0.0, 0.03 + aa * 0.1, b) * smoothstep(0.50, 0.47 - aa * 0.1, b);
            float fold = 0.72 + 0.28 * cos(b * 25.13);
            float tip = smoothstep(0.02, 0.06, y - 0.16 - abs(b - 0.25) * 0.55);
            col = vStone * (0.52 + 0.34 * (1.0 - y)) * (0.86 + 0.14 * cos(z * 9.0));
            col = mix(col, vTeam * fold * (0.55 - 0.32 * y), cloth * tip);
            col += vLamp * 0.20 * exp(-y * 16.0);
          }
          col = mix(col, vHaze, smoothstep(22.0, 118.0, vDepth) * 0.72);
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.stands = new THREE.Mesh(g, this.standsMat);
    this.stands.frustumCulled = false;
    this.stands.renderOrder = -5;
  }

  _buildSpots() {
    // x, y, z of the lamp, resting angle from vertical, throw, spread, whiteness.
    const beams = [];
    for (const s of [-1, 1]) {
      beams.push([s * 24, 25.5, -140, s * 0.26, 74, 9.0, 0.15], [s * 39, 27.2, -140, s * 0.52, 70, 10.0, 0.75]);
      beams.push([s * 26, 30.4, -98, s * 2.72, 40, 10.0, 0.45]);
    }
    const pos = [], beam = [], arm = [], idx = [];
    beams.forEach(([x, y, z, a, len, wide, tone], i) => {
      for (let k = 0; k < 4; k++) {
        pos.push(x, y, z);
        beam.push((k & 1) * 2 - 1, k >> 1, a, i * 1.7);
        arm.push(len, wide, tone);
      }
      const v = i * 4;
      idx.push(v, v + 1, v + 3, v, v + 3, v + 2);
    });
    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aBeam', new THREE.Float32BufferAttribute(beam, 4));
    g.setAttribute('aArm', new THREE.Float32BufferAttribute(arm, 3));
    g.setIndex(idx);
    const { lamp, teamL, teamR } = LOOK.garantido;
    this.spotMat = new THREE.ShaderMaterial({
      uniforms: {
        ...lookUniforms({ lamp, teamL, teamR }),
        uSwing: { value: 0 }, uHype: { value: 0.5 }, uBeat: { value: 0 }, uUnison: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 aBeam;
        attribute vec3 aArm;
        uniform vec3 u_lamp, u_teamL, u_teamR;
        uniform float uSwing, uHype, uBeat, uUnison;
        varying vec3 vB;
        varying vec3 vCol;
        void main(){
          float a = aBeam.z + uSwing * sign(position.x) * (aBeam.z * aBeam.z > 2.0 ? 0.16 : 0.24);
          vec2 dir = vec2(sin(a), cos(a));
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          float w = mix(0.7, aArm.y, aBeam.y);
          mv.xy += dir * aBeam.y * aArm.x + vec2(dir.y, -dir.x) * aBeam.x * w;
          // Offset and width travel separately: a trapezoid is only two
          // triangles, and their ratio is what keeps the diagonal invisible.
          vB = vec3(aBeam.x * w, w, aBeam.y);
          vec3 team = mix(u_teamL, u_teamR, step(0.0, position.x));
          vCol = mix(team, u_lamp, aArm.z) * (0.16 + uHype * 0.16 + uBeat * 0.14 + uUnison * 0.12);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec3 vB;
        varying vec3 vCol;
        void main(){
          float x = vB.x / vB.y;
          float e = max(0.0, 1.0 - x * x);
          float far = 1.0 - vB.z;
          float e2 = e * e;
          gl_FragColor = vec4(vCol * (e2 * 0.55 + e2 * e2 * e2 * 0.55) * far * far * min(vB.z * 9.0, 1.0), 1.0);
        }
      `,
    });
    this.spots = new THREE.Mesh(g, this.spotMat);
    this.spots.frustumCulled = false;
    this.spots.renderOrder = -4;
  }

  setTheme(theme) {
    this.theme = theme;
    const look = LOOK[theme.key] || LOOK.garantido;
    for (const mat of [this.standsMat, this.spotMat]) {
      for (const k of Object.keys(look)) mat.uniforms[`u_${k}`]?.value.copy(look[k]);
    }
    this.standsMat.uniforms.uMySide.value = theme.key === 'garantido' ? -1 : 1;
    this._backdrop.setTheme(theme);
    this._crowd.setTheme(theme);
  }

  setCrowdBudget(n) { this._crowd.setBudget(n); }

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    // Two bars of lamps: each move starts on a beat, lands early and holds.
    const half = beat * 0.5, k = Math.floor(half), f = Math.min(1, (half - k) * 1.5);
    const swing = Math.cos(Math.PI * (k + f * f * (3 - 2 * f)));
    this.pool.x = -34 + swing * 24;
    this.pool.y = -62 - swing * 22;

    const s = this.standsMat.uniforms;
    s.uHype.value = hype;
    s.uBeat.value = beatPulse;
    s.uUnison.value = unison;
    const b = this.spotMat.uniforms;
    b.uSwing.value = swing;
    b.uHype.value = hype;
    b.uBeat.value = beatPulse;
    b.uUnison.value = unison;
    this._backdrop.update(time, hype, beatPulse, beat, unison);
    this._crowd.update(time, hype, beat, unison);
  }

  dispose() {
    for (const mesh of [this.stands, this.spots]) { mesh.geometry.dispose(); mesh.material.dispose(); }
    this._backdrop.dispose();
    this._crowd.dispose();
  }
}
