import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';

/**
 * ============================================================================
 *  PARTICLES — GPU-simulated. The CPU only writes spawn data.
 * ============================================================================
 *
 *  A "PERFECT" burst is 26 sparks. At 8 notes/sec that is 200 spawns a second.
 *  Simulating those on the CPU would mean 200 × N position writes per frame and
 *  a full buffer re-upload — the classic reason mobile rhythm games hitch on
 *  fever sections. Here every particle is a closed-form function of
 *  (spawnTime, position, velocity, gravity), so the vertex shader integrates it
 *  for free and JS writes ~13 floats once, at spawn.
 */

const FLOATS = { pos: 3, vel: 3, color: 3 };

export class Sparks {
  constructor(theme, max = 2600) {
    this.max = max;
    this.head = 0;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this.budget = 1;

    this.aSpawn = new Float32Array(max).fill(-999);
    this.aPos = new Float32Array(max * 3);
    this.aVel = new Float32Array(max * 3);
    this.aColor = new Float32Array(max * 3);
    this.aSize = new Float32Array(max);
    this.aLife = new Float32Array(max).fill(1);
    this.aGrav = new Float32Array(max);

    const geo = new THREE.BufferGeometry();
    const attr = (arr, size) => {
      const a = new THREE.BufferAttribute(arr, size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    geo.setAttribute('position', attr(this.aPos, 3)); // aliased: shader reads `position`
    geo.setAttribute('aSpawn', attr(this.aSpawn, 1));
    geo.setAttribute('aVel', attr(this.aVel, 3));
    geo.setAttribute('aColor', attr(this.aColor, 3));
    geo.setAttribute('aSize', attr(this.aSize, 1));
    geo.setAttribute('aLife', attr(this.aLife, 1));
    geo.setAttribute('aGrav', attr(this.aGrav, 1));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSongTime: { value: 0 },
        uCurveAmp: { value: 3.2 },
        uCurveTwist: { value: 0 },
        uPixelRatio: { value: 1 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aSpawn;
        attribute vec3 aVel;
        attribute vec3 aColor;
        attribute float aSize;
        attribute float aLife;
        attribute float aGrav;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying float vAlpha;
        void main(){
          float age = uSongTime - aSpawn;
          if (age < 0.0 || age >= aLife) {
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            gl_PointSize = 0.0;
            vAlpha = 0.0;
            return;
          }
          float n = age / aLife;
          vec3 p = position + aVel * age * (1.0 - n * 0.42);
          p.y -= aGrav * 0.5 * age * age;
          p = bmBend(p);
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(-mv.z, 1.0);
          vAlpha = (1.0 - n) * (1.0 - n * 0.6) * 0.8;
          vColor = aColor;
          // Perspective scale is deliberately gentle. The judgment line sits
          // ~13 units from the eye; an aggressive 1/z term turns a 14 px spark
          // into a 190 px additive disc there and 25 of them white out the
          // entire play area on every PERFECT.
          gl_PointSize = clamp(aSize * uPixelRatio * (1.0 - n * 0.55) * (15.0 / dist), 1.0, 44.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec3 vColor;
        varying float vAlpha;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          float d2 = dot(c, c);
          if (d2 > 0.25) discard;
          float core = smoothstep(0.25, 0.02, d2);
          float a = core * vAlpha;
          gl_FragColor = vec4(vColor * (0.30 + core * 1.05), a);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    this.setTheme(theme);
  }

  setTheme(theme) { this.theme = theme; }
  setBudget(scale) { this.budget = scale; }

  /**
   * @param {number} count particles requested (scaled by the quality budget)
   * @param {object} o { speed, spread, life, size, grav, color:THREE.Color, up }
   */
  burst(x, y, z, count, songTime, o = {}) {
    const n = Math.max(1, Math.round(count * this.budget));
    const col = o.color || this.theme.particle;
    const speed = o.speed ?? 6;
    const spread = o.spread ?? 1;
    const life = o.life ?? 0.72;
    const size = o.size ?? 12;
    const grav = o.grav ?? 9;
    const up = o.up ?? 1;

    for (let i = 0; i < n; i++) {
      const idx = this.head;
      this.head = (this.head + 1) % this.max;
      if (idx < this._dirtyLo) this._dirtyLo = idx;
      if (idx > this._dirtyHi) this._dirtyHi = idx;

      const a = Math.random() * Math.PI * 2;
      const el = Math.random();
      const sp = speed * (0.45 + Math.random() * 0.85);
      const i3 = idx * 3;
      this.aPos[i3] = x + (Math.random() - 0.5) * 0.35;
      this.aPos[i3 + 1] = y + Math.random() * 0.2;
      this.aPos[i3 + 2] = z + (Math.random() - 0.5) * 0.35;
      this.aVel[i3] = Math.cos(a) * sp * spread;
      this.aVel[i3 + 1] = (0.35 + el * 1.5) * sp * up;
      this.aVel[i3 + 2] = Math.sin(a) * sp * spread * 0.75;
      const tint = 0.72 + Math.random() * 0.55;
      this.aColor[i3] = col.r * tint;
      this.aColor[i3 + 1] = col.g * tint;
      this.aColor[i3 + 2] = col.b * tint;
      this.aSpawn[idx] = songTime;
      this.aSize[idx] = size * (0.6 + Math.random() * 0.9);
      this.aLife[idx] = life * (0.7 + Math.random() * 0.65);
      this.aGrav[idx] = grav;
    }
  }

  update(songTime, pixelRatio, curveAmp, curveTwist) {
    const u = this.mat.uniforms;
    u.uSongTime.value = songTime;
    u.uPixelRatio.value = pixelRatio;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    if (this._dirtyHi < 0) return;
    const lo = this._dirtyLo, hi = this._dirtyHi, n = hi - lo + 1;
    const mark = (attr, comps) => {
      if (attr.addUpdateRange) { attr.clearUpdateRanges(); attr.addUpdateRange(lo * comps, n * comps); }
      attr.needsUpdate = true;
    };
    const A = this.geo.attributes;
    mark(A.position, 3); mark(A.aVel, 3); mark(A.aColor, 3);
    mark(A.aSpawn, 1); mark(A.aSize, 1); mark(A.aLife, 1); mark(A.aGrav, 1);
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
  }

  clear() {
    this.aSpawn.fill(-999);
    this.geo.attributes.aSpawn.needsUpdate = true;
    this.head = 0;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* ========================================================================== */
/*  AMBIENT DUST — embers (Garantido) / star dust (Caprichoso)                 */
/*  Zero CPU cost, ever: position is a pure function of time and a seed.       */
/* ========================================================================== */

export class AmbientDust {
  constructor(theme, count = 900) {
    this.maxCount = count;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 3);
    for (let i = 0; i < count; i++) {
      pos[i * 3] = (Math.random() - 0.5) * 52;
      pos[i * 3 + 1] = Math.random() * 26;
      // Keep the ember field ahead of the camera (which sits near z = +12), so
      // nothing ever drifts between the eye and the judgment line.
      pos[i * 3 + 2] = -4 - Math.random() * 84;
      seed[i * 3] = Math.random();
      seed[i * 3 + 1] = Math.random();
      seed[i * 3 + 2] = Math.random();
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 3));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    geo.setDrawRange(0, count);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uColor: { value: theme.dust.clone() },
        uColor2: { value: theme.accent.clone() },
        uRise: { value: theme.key === 'garantido' ? 1 : -1 },
        uSpeed: { value: theme.dustSpeed },
        uSize: { value: theme.dustSize },
        uHype: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        uniform float uTime, uPixelRatio, uRise, uSpeed, uSize, uHype;
        varying float vAlpha;
        varying float vSeed;
        void main(){
          vSeed = aSeed.z;
          vec3 p = position;
          float t = uTime * uSpeed;
          float rise = mod(p.y + t * (1.3 + aSeed.y * 2.4) * uRise + 40.0, 30.0);
          p.y = rise;
          p.x += sin(t * (0.5 + aSeed.x) + aSeed.z * 12.0) * (1.2 + aSeed.y * 2.0);
          p.z += cos(t * 0.35 + aSeed.x * 9.0) * 1.4;
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(-mv.z, 1.0);
          float tw = 0.55 + 0.45 * sin(uTime * (3.0 + aSeed.y * 7.0) + aSeed.z * 20.0);
          // Embers that drift within ~14 units of the eye turn into screen-wide
          // blurry discs and bury the track. Fade them out instead of clamping.
          float nearCull = smoothstep(9.0, 22.0, dist);
          vAlpha = tw * (0.14 + uHype * 0.30) * smoothstep(30.0, 6.0, rise) * nearCull;
          gl_PointSize = clamp(uSize * (0.9 + aSeed.y * 1.3) * uPixelRatio * (90.0 / dist), 1.0, 13.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uColor, uColor2;
        varying float vAlpha;
        varying float vSeed;
        void main(){
          vec2 c = gl_PointCoord - 0.5;
          float d2 = dot(c, c);
          if (d2 > 0.25) discard;
          float core = smoothstep(0.25, 0.0, d2);
          vec3 col = mix(uColor, uColor2, vSeed);
          gl_FragColor = vec4(col * core * 1.1, core * vAlpha);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  setTheme(theme) {
    const u = this.mat.uniforms;
    u.uColor.value.copy(theme.dust);
    u.uColor2.value.copy(theme.accent);
    u.uRise.value = theme.key === 'garantido' ? 1 : -1;
    u.uSpeed.value = theme.dustSpeed;
    u.uSize.value = theme.dustSize;
  }

  setBudget(scale) {
    this.geo.setDrawRange(0, Math.max(60, Math.round(this.maxCount * scale)));
  }

  update(time, pixelRatio, hype) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uPixelRatio.value = pixelRatio;
    this.mat.uniforms.uHype.value = hype;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
