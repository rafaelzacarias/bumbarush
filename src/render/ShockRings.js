import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';

/**
 * SHOCK RINGS — the wave a stroke pushes out across the road.
 *
 * Each ring is a strip that hugs its own wavefront, so no pixel is shaded for
 * the empty middle, and only live rings are submitted. Garantido rolls out ember
 * tongues; Caprichoso cuts an octagon, faceted like the rim of a gem.
 */

/** A multiple of SIDES, so every corner of the gem lands on a vertex. */
const SEGMENTS = 48;
const SIDES = 8;

export class ShockRings {
  constructor(theme, max = 28) {
    this.max = max;
    this.live = 0;
    this._dirty = false;

    const strip = [], index = [];
    for (let i = 0; i <= SEGMENTS; i++) strip.push(i / SEGMENTS, 0, 0, i / SEGMENTS, 1, 0);
    for (let i = 0; i < SEGMENTS; i++) {
      const v = i * 2;
      index.push(v, v + 1, v + 3, v, v + 3, v + 2);
    }

    this.aPlace = new Float32Array(max * 4);   // x, y, z, spawn time
    this.aShape = new Float32Array(max * 4);   // radius, life, thickness, 0 ember / 1 gem
    this.aTint = new Float32Array(max * 4);    // r, g, b, seed

    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(strip, 3));
    this.geo.setIndex(index);
    for (const name of ['aPlace', 'aShape', 'aTint']) {
      const attribute = new THREE.InstancedBufferAttribute(this[name], 4);
      attribute.setUsage(THREE.DynamicDrawUsage);
      this.geo.setAttribute(name, attribute);
    }
    this.geo.instanceCount = 0;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSongTime: { value: 0 },
        uCurveAmp: { value: 3.2 },
        uCurveTwist: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      depthTest: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
      premultipliedAlpha: true,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute vec4 aPlace, aShape, aTint;
        varying vec4 vTint;            // colour, gem
        varying highp vec3 vWave;      // across the band, round the ring, fade
        void main(){
          float n = (uSongTime - aPlace.w) / aShape.y;
          if (n < 0.0 || n >= 1.0) {
            vTint = vec4(0.0); vWave = vec3(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
          float gem = aShape.w;
          // leaves at once, then stalls against the air it is pushing
          float r = aShape.x * (1.0 - pow(1.0 - n, 3.1));
          float facet = cos(3.14159265 / ${SIDES}.0) / cos((fract(position.x * ${SIDES}.0) - 0.5) * 6.2831853 / ${SIDES}.0);
          float band = aShape.z * mix(2.6, 2.2, gem) * (1.0 - 0.5 * n);
          float edge = r * mix(1.0, facet, gem) * mix(1.0 - band, 1.0, position.y);
          float a = position.x * 6.2831853 + aTint.w * (1.0 - gem);
          vec3 p = aPlace.xyz + vec3(cos(a), 0.0, sin(a) * 1.22) * edge;
          // the front rears up off the road and settles as it spends itself
          p.y += r * 0.13 * position.y * (1.0 - n);

          vTint = vec4(aTint.rgb, gem);
          // it is a wave IN the drum head: nothing to see until it clears the rim
          vWave = vec3(position.y, position.x, pow(1.0 - n, 1.4) * smoothstep(0.30, 0.62, r));
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec4 vTint;
        varying highp vec3 vWave;
        void main(){
          float v = vWave.x;
          float front = smoothstep(1.0, 0.94, v);
          float lip = front * smoothstep(0.80, 0.93, v);
          vec3 hot = mix(vTint.rgb, vec3(1.0), 0.72);

          // ember: tongues of two sizes trailing the front
          float tongue = 0.5 + 0.32 * cos(vWave.y * 125.66) + 0.18 * cos(vWave.y * 56.55);
          vec3 ember = vTint.rgb * front * pow(v, mix(6.5, 1.5, tongue)) * 0.95 + hot * lip * 0.75;

          // gem: every other facet catches the light, and the corners spark
          float side = vWave.y * ${SIDES}.0;
          float lit = mod(floor(side), 2.0);
          float corner = abs(fract(side) * 2.0 - 1.0);
          corner *= corner; corner *= corner; corner *= corner;
          vec3 cut = vTint.rgb * front * v * v * (0.16 + 0.44 * lit)
                   + hot * lip * (0.55 + 0.25 * lit + 0.9 * corner);

          gl_FragColor = vec4(mix(ember, cut, vTint.w) * vWave.z, 0.0);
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
    let i = this.live;
    if (i < this.max) this.live++;
    else {
      // full: take over the ring closest to its end
      i = 0;
      for (let k = 1; k < this.max; k++) if (this._endOf(k) < this._endOf(i)) i = k;
    }
    const c = o.color || this.theme.primary;
    this.aPlace.set([x, y, z, songTime], i * 4);
    this.aShape.set([o.radius ?? 2.4, o.life ?? 0.5, o.thickness ?? 0.18, o.shape ?? this.theme.ringShape], i * 4);
    this.aTint.set([c.r, c.g, c.b, Math.random() * 6.2831853], i * 4);
    this._dirty = true;
  }

  /** Alias, so either verb works at a call site. */
  spawn(x, y, z, songTime, o) { this.fire(x, y, z, songTime, o); }

  _endOf(i) { return this.aPlace[i * 4 + 3] + this.aShape[i * 4 + 1]; }

  update(songTime, curveAmp, curveTwist) {
    const u = this.mat.uniforms;
    u.uSongTime.value = songTime;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    // keep the live rings packed at the front: the last one fills any gap
    for (let i = this.live - 1; i >= 0; i--) {
      if (this._endOf(i) > songTime) continue;
      const last = --this.live;
      if (i !== last) {
        for (const a of [this.aPlace, this.aShape, this.aTint]) a.copyWithin(i * 4, last * 4, last * 4 + 4);
        this._dirty = true;
      }
    }
    this.geo.instanceCount = this.live;
    if (this._dirty) this._upload();
  }

  _upload() {
    this._dirty = false;
    for (const name of ['aPlace', 'aShape', 'aTint']) {
      const attribute = this.geo.attributes[name];
      attribute.addUpdateRange(0, this.live * 4);
      attribute.needsUpdate = true;
    }
  }

  clear() {
    this.live = 0;
    this.geo.instanceCount = 0;
    this._dirty = false;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
