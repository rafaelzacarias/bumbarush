import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import { INK, VEIL, glsl } from './toon.js';

/**
 * SHOCK RINGS — the wave a stroke pushes out across the road: a flat inked band cut
 * into pieces that shrink as it spreads.
 *
 * Each ring is a strip that hugs its own wavefront, so no pixel is shaded for the
 * empty middle, and only live rings are submitted. Garantido's is round, in long and
 * short dashes; Caprichoso's is an octagon open at the corners.
 */

/** A multiple of SIDES, so every corner of the octagon lands on a vertex. */
const SEGMENTS = 48;
const SIDES = 8;
const tint = new THREE.Color();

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
    this.aShape = new Float32Array(max * 4);   // radius, life, thickness, 0 round / 1 octagon
    this.aTint = new Float32Array(max * 4);    // display colour, turn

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
      ...VEIL,
      depthTest: false,
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute vec4 aPlace, aShape, aTint;
        varying vec4 vTint;            // colour, octagon
        varying highp vec3 vWave;      // across the band, round the ring, how much of each piece is left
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
          float band = min(aShape.z * 2.4 * (1.0 - n) * smoothstep(0.55, 1.0, r), r);
          float edge = (r - band * (1.0 - position.y)) * mix(1.0, facet, gem);
          float a = position.x * 6.2831853 + aTint.w * (1.0 - gem);
          vec3 p = aPlace.xyz + vec3(cos(a), 0.0, sin(a) * 1.22) * edge;

          vTint = vec4(aTint.rgb, gem);
          vWave = vec3(position.y, position.x, 1.0 - n);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec4 vTint;
        varying highp vec3 vWave;
        const vec3 INK = ${glsl(INK)};
        #define COV(d, a) clamp(0.5 - (d) / (a), 0.0, 1.0)
        void main(){
          highp vec2 at = vec2(abs(vWave.x - 0.5), vWave.y * ${SIDES}.0);
          highp vec2 px = max(fwidth(vWave.xy) * vec2(1.0, ${SIDES}.0), 1e-4);
          // round: a long dash and a short one in every eighth. Octagon: one piece a side
          float turn = fract(at.y);
          float half_ = 0.43;
          float mid = abs(turn - 0.5);
          if (vTint.w < 0.5) {
            half_ = turn < 0.66 ? 0.27 : 0.10;
            mid = abs(turn - (turn < 0.66 ? 0.33 : 0.83));
          }
          half_ *= 0.35 + 0.65 * vWave.z;
          float edge = min(COV(at.x - 0.5 + px.x * 0.5, px.x), COV(mid - half_, px.y));
          float fill = min(COV(at.x - 0.5 + max(0.14, px.x * 1.6), px.x), COV(mid - half_ + max(0.016, px.y * 1.3), px.y));
          edge *= smoothstep(0.42, 0.22, px.x);     // gone before it is all outline
          gl_FragColor = vec4(mix(INK, vTint.rgb, fill), 1.0) * edge;
        }
      `,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 2.5;             // paint on the road: over the drums, under the notes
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
    tint.copy(o.color || this.theme.primary).convertLinearToSRGB();
    this.aPlace.set([x, y, z, songTime], i * 4);
    this.aShape.set([o.radius ?? 2.4, o.life ?? 0.5, o.thickness ?? 0.18, o.shape ?? this.theme.ringShape], i * 4);
    this.aTint.set([tint.r, tint.g, tint.b, Math.random() * 6.2831853], i * 4);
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
