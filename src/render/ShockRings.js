import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';

/**
 * SHOCK RINGS — the physical read-out of impact force.
 *
 *  Garantido fires soft, thick, low bass rings that swell outward from the
 *  judgment zone like a subwoofer cone. Caprichoso fires hard geometric blade
 *  cuts — thin, angular, fast. Same 28-instance mesh, one shape uniform.
 *
 *  Purely GPU driven from (spawnTime, life); JS writes ~11 floats per hit.
 *
 *  What changed and why: the ring used to be a symmetric smoothstep band on a
 *  flat quad, which is the recipe for an outline someone drew on the floor. A
 *  blast front is not symmetric — it is a compression discontinuity with a long
 *  rarefaction wake behind it — and it is not flat, it is a shell. Both are
 *  fixed here, plus a chromatic split across the front to stand in for the
 *  refraction there is no scene texture to do properly.
 */
export class ShockRings {
  constructor(theme, max = 28) {
    this.max = max;
    this.head = 0;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;

    // Subdivided, because the quad is domed in the vertex shader now and four
    // corners cannot carry a ridge. 18x18 is where the ridge stops faceting
    // visibly at the widest ring this fires (radius 4 in the QA stress test);
    // it costs 18k triangles across the whole pool, which is noise next to the
    // additive fill these already spend.
    const base = new THREE.PlaneGeometry(2, 2, 18, 18);
    base.rotateX(-Math.PI / 2);
    const basePos = base.attributes.position.array;
    const baseUv = base.attributes.uv.array;
    const baseIdx = base.index.array;
    const vPerInst = basePos.length / 3;
    const iPerInst = baseIdx.length;
    this._vertsPerRing = vPerInst;
    const vTotal = max * vPerInst;

    const pos = new Float32Array(vTotal * 3);
    const uv = new Float32Array(vTotal * 2);
    const idx = vTotal > 65535 ? new Uint32Array(max * iPerInst) : new Uint16Array(max * iPerInst);
    for (let i = 0; i < max; i++) {
      pos.set(basePos, i * vPerInst * 3);
      uv.set(baseUv, i * vPerInst * 2);
      const v0 = i * vPerInst, iOff = i * iPerInst;
      for (let k = 0; k < iPerInst; k++) idx[iOff + k] = v0 + baseIdx[k];
    }
    base.dispose();

    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.instanceCount = max;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.aSpawn = new Float32Array(vTotal).fill(-999);
    this.aPos = new Float32Array(vTotal * 3);
    this.aColor = new Float32Array(vTotal * 3);
    this.aParam = new Float32Array(vTotal * 4); // radius, life, thickness, shape
    this.aSeed = new Float32Array(vTotal);

    const ia = (arr, n) => {
      const a = new THREE.Float32BufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.geo.setAttribute('aSpawn', ia(this.aSpawn, 1));
    this.geo.setAttribute('aPos', ia(this.aPos, 3));
    this.geo.setAttribute('aColor', ia(this.aColor, 3));
    this.geo.setAttribute('aParam', ia(this.aParam, 4));
    this.geo.setAttribute('aSeed', ia(this.aSeed, 1));

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSongTime: { value: 0 },
        uCurveAmp: { value: 3.2 },
        uCurveTwist: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aSpawn;
        attribute vec3 aPos;
        attribute vec3 aColor;
        attribute vec4 aParam;
        attribute float aSeed;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vN, vThick, vShape, vSeed;
        void main(){
          vUv = uv; vColor = aColor; vSeed = aSeed;
          float age = uSongTime - aSpawn;
          float life = aParam.y;
          if (age < 0.0 || age >= life) {
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            vN = 1.0; vThick = 0.0; vShape = 0.0;
            return;
          }
          float n = age / life;
          vN = n; vThick = aParam.z; vShape = aParam.w;
          // A blast front leaves at once and then stalls against the air it is
          // compressing. Exponent 3.1 rather than 2.6 makes the first two
          // frames of the ring noticeably violent, which is the part the player
          // actually connects to the stroke.
          float r = aParam.x * (1.0 - pow(1.0 - n, 3.1));

          /* Hold the front until it has cleared the drum head it was struck on.
             One frame in, r is about 0.22 world units — still inside the head,
             where the compression lip is sub-pixel and aliases into a stray
             cream crescent lying flat on the road. An art-direction review
             picked it out as "a misplaced decal" on the rightmost pad, and it
             was measured to be road-plane (aspect 1.94) rather than head-space
             (1.05), which is what identified it as this ring rather than
             anything in the drum shader.
             A ring is a wave in the head's surface: it has no business being
             visible while it is smaller than the head. */
          float clear = smoothstep(0.34, 0.62, r);
          vThick *= clear;
          vec3 p = position * r + aPos;
          // The ridge. A pressure wave is a shell, not a decal: lifting the
          // band off the road by a fraction of its own radius puts the near and
          // far sides of the ring at different heights on screen, which is the
          // entire difference between "a circle was drawn on the floor" and
          // "something shoved the air". It flattens as the wave loses energy.
          float rr = length(uv - 0.5) * 2.0;
          float ridge = max(0.0, 1.0 - abs(rr - 0.80) * 2.4);
          p.y += r * 0.15 * ridge * ridge * (1.0 - n);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vN, vThick, vShape, vSeed;

        // One asymmetric pressure profile: hard on the leading side, long
        // exponential wake behind, with a rarefaction ripple riding the wake.
        // The symmetric smoothstep band this replaces had the same brightness
        // in front of the front as behind it, which is why the old ring read as
        // an outline instead of as a wave with a direction of travel.
        float bmWave(float rad, float front, float th){
          float outer = smoothstep(front + th * 0.18, front, rad);
          float back = max(front - rad, 0.0);
          return outer * exp(-back / th) * (0.72 + 0.28 * cos(back / th * 4.6));
        }

        void main(){
          if (vThick <= 0.0) discard;
          vec2 q = (vUv - 0.5) * 2.0;
          float rr = length(q);

          // Caprichoso cuts, Garantido pushes. Running the same profile against
          // an octagonal distance instead of a radial one gives the blade
          // without a second code path — which matters, because the three-tap
          // chromatic sampling below is the only expensive thing in this file
          // and duplicating it per shape would double the worst frame.
          float oct = max(abs(q.x) * 0.92388 + abs(q.y) * 0.38268,
                          abs(q.y) * 0.92388 + abs(q.x) * 0.38268);
          float rad = mix(rr, oct, vShape);
          float th = max(vThick * mix(1.0, 0.55, vShape), 0.004);

          // No strike is perfectly circular. Two low harmonics keyed off the
          // instance seed give every ring its own dents, which is what stops a
          // run of hits on one lane from looking like a single looping clip.
          float ang = atan(q.y, q.x);
          float front = 0.80 * (1.0 + 0.050 * sin(ang * 3.0 + vSeed * 6.283)
                                    + 0.025 * sin(ang * 7.0 - vSeed * 11.0));

          float fade = pow(1.0 - vN, 1.5);

          // Nothing outside the front plus a lip is ever lit, and the front
          // always sits at 0.80 of the quad because the quad scales with it, so
          // this throws away a fixed ~40% of every ring's fill, corners
          // included (the octagonal distance never drops below 0.924 of the
          // radial one, so this covers the blade too). Written as a clean outer
          // annulus rather than as a branch on band width: an earlier version
          // skipped the chromatic taps for the quiet interior instead, which
          // measured as doing nothing at all, because a thick Garantido ring
          // has a wake long enough to reach its own centre.
          if (rad > front + th * 0.30) discard;

          // Chromatic split across the front. A shockwave bends what is behind
          // it, and there is no scene texture to sample for a real refraction
          // (this draws additively, after the highway, with depthTest off), so
          // the next best physical tell is that the front does not put every
          // wavelength at the same radius.
          float e = th * 0.34;
          vec3 m = vec3(bmWave(rad + e, front, th),
                        bmWave(rad, front, th),
                        bmWave(rad - e, front, th));

          // The compression lip: a hairline of white riding the very front.
          // Without it the wave has a bright body and no surface, and the whole
          // thing reads as fog rather than as something with an edge.
          float lip = smoothstep(front - th * 0.55, front - th * 0.06, rad)
                    * smoothstep(front + th * 0.18, front, rad);

          // The pressure still sitting on the strike point. Only the bass ring
          // gets it; a blade cut leaves a hole, not a bruise.
          float wash = exp(-rad * rad * 3.2) * 0.09 * (1.0 - vShape);

          // Blade segmentation, rotating as the cut opens.
          float seg = mix(1.0, 0.45 + 0.55 * step(0.0, sin(ang * 8.0 + vN * 2.4)), vShape);

          float a = (max(max(m.r, m.g), m.b) * 0.55 + lip * 0.50 + wash) * fade * seg;
          if (a < 0.004) discard;
          vec3 col = (vColor * (m * 1.15 + wash) + vec3(1.0, 0.98, 0.95) * lip * 0.85) * fade * seg;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.theme = theme;
  }

  setTheme(theme) { this.theme = theme; }

  /** @param {object} o { radius, life, thickness, shape, color } */
  fire(x, y, z, songTime, o = {}) {
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    if (i < this._dirtyLo) this._dirtyLo = i;
    if (i > this._dirtyHi) this._dirtyHi = i;
    const c = o.color || this.theme.primary;
    const rad = o.radius ?? 2.4;
    const life = o.life ?? 0.5;
    const thick = o.thickness ?? 0.18;
    const shape = o.shape ?? this.theme.ringShape;
    const seed = Math.random();
    const vCount = this._vertsPerRing;
    const v0 = i * vCount;
    for (let k = 0; k < vCount; k++) {
      const v = v0 + k;
      const v3 = v * 3, v4 = v * 4;
      this.aSpawn[v] = songTime;
      this.aPos[v3] = x;
      this.aPos[v3 + 1] = y;
      this.aPos[v3 + 2] = z;
      this.aColor[v3] = c.r;
      this.aColor[v3 + 1] = c.g;
      this.aColor[v3 + 2] = c.b;
      this.aParam[v4] = rad;
      this.aParam[v4 + 1] = life;
      this.aParam[v4 + 2] = thick;
      this.aParam[v4 + 3] = shape;
      this.aSeed[v] = seed;
    }
    this._dirty = true;
  }

  /** Alias, so either verb works at a call site. */
  spawn(x, y, z, songTime, o) { this.fire(x, y, z, songTime, o); }

  update(songTime, curveAmp, curveTwist) {
    const u = this.mat.uniforms;
    u.uSongTime.value = songTime;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      const lo = this._dirtyLo, hi = this._dirtyHi;
      const vCount = this._vertsPerRing;
      const start = lo * vCount, count = (hi - lo + 1) * vCount;
      const A = this.geo.attributes;
      const mark = (attr, comps) => {
        if (attr.addUpdateRange && hi >= lo) {
          attr.clearUpdateRanges();
          attr.addUpdateRange(start * comps, count * comps);
        }
        attr.needsUpdate = true;
      };
      mark(A.aSpawn, 1); mark(A.aPos, 3); mark(A.aColor, 3); mark(A.aParam, 4); mark(A.aSeed, 1);
      this._dirty = false;
      this._dirtyLo = Infinity;
      this._dirtyHi = -1;
    }
  }

  clear() {
    this.aSpawn.fill(-999);
    const attr = this.geo.attributes.aSpawn;
    if (attr.clearUpdateRanges) attr.clearUpdateRanges();
    attr.needsUpdate = true;
    this._dirty = false;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
