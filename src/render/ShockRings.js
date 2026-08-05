import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';

/**
 * SHOCK RINGS — the physical read-out of impact force.
 *
 *  Garantido fires soft, thick, low bass rings that swell outward from the
 *  judgment zone like a subwoofer cone. Caprichoso fires hard geometric blade
 *  cuts — thin, angular, fast. Same 24-instance mesh, one shape uniform.
 *
 *  Purely GPU driven from (spawnTime, life); JS writes ~10 floats per hit.
 */
export class ShockRings {
  constructor(theme, max = 28) {
    this.max = max;
    this.head = 0;

    const base = new THREE.PlaneGeometry(2, 2, 1, 1);
    base.rotateX(-Math.PI / 2);

    this.geo = new THREE.InstancedBufferGeometry();
    this.geo.index = base.index;
    this.geo.attributes.position = base.attributes.position;
    this.geo.attributes.uv = base.attributes.uv;
    this.geo.instanceCount = max;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    this.aSpawn = new Float32Array(max).fill(-999);
    this.aPos = new Float32Array(max * 3);
    this.aColor = new Float32Array(max * 3);
    this.aParam = new Float32Array(max * 4); // radius, life, thickness, shape

    const ia = (arr, n) => {
      const a = new THREE.InstancedBufferAttribute(arr, n);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    this.geo.setAttribute('aSpawn', ia(this.aSpawn, 1));
    this.geo.setAttribute('aPos', ia(this.aPos, 3));
    this.geo.setAttribute('aColor', ia(this.aColor, 3));
    this.geo.setAttribute('aParam', ia(this.aParam, 4));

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
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vN, vThick, vShape;
        void main(){
          vUv = uv; vColor = aColor;
          float age = uSongTime - aSpawn;
          float life = aParam.y;
          if (age < 0.0 || age >= life) {
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            vN = 1.0; vThick = 0.0; vShape = 0.0;
            return;
          }
          float n = age / life;
          vN = n; vThick = aParam.z; vShape = aParam.w;
          float r = aParam.x * (1.0 - pow(1.0 - n, 2.6));
          vec3 p = position * r + aPos;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vN, vThick, vShape;
        void main(){
          if (vThick <= 0.0) discard;
          vec2 q = (vUv - 0.5) * 2.0;
          float rr = length(q);
          // soft bass ring
          float ring = smoothstep(vThick, 0.0, abs(rr - 0.82)) * (1.0 - smoothstep(0.9, 1.05, rr));
          // hard geometric blade: octagonal cut with sharp chords
          float oct = max(abs(q.x) * 0.9239 + abs(q.y) * 0.3827, abs(q.y) * 0.9239 + abs(q.x) * 0.3827);
          float blade = smoothstep(vThick * 0.55, 0.0, abs(oct - 0.82));
          blade *= 0.55 + 0.45 * step(0.0, sin(atan(q.y, q.x) * 8.0));
          float m = mix(ring, blade, vShape);
          float fade = (1.0 - vN) * (1.0 - vN * 0.4);
          float a = m * fade * 0.55;
          if (a < 0.004) discard;
          gl_FragColor = vec4(vColor * (0.45 + m * 0.85), a);
        }
      `,
    });

    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 6;
    this.theme = theme;
  }

  setTheme(theme) { this.theme = theme; }

  /** @param {object} o { radius, life, thickness, color } */
  fire(x, y, z, songTime, o = {}) {
    const i = this.head;
    this.head = (this.head + 1) % this.max;
    const c = o.color || this.theme.primary;
    this.aSpawn[i] = songTime;
    this.aPos[i * 3] = x;
    this.aPos[i * 3 + 1] = y;
    this.aPos[i * 3 + 2] = z;
    this.aColor[i * 3] = c.r;
    this.aColor[i * 3 + 1] = c.g;
    this.aColor[i * 3 + 2] = c.b;
    this.aParam[i * 4] = o.radius ?? 2.4;
    this.aParam[i * 4 + 1] = o.life ?? 0.5;
    this.aParam[i * 4 + 2] = o.thickness ?? 0.18;
    this.aParam[i * 4 + 3] = o.shape ?? this.theme.ringShape;
    this._dirty = true;
  }

  update(songTime, curveAmp, curveTwist) {
    const u = this.mat.uniforms;
    u.uSongTime.value = songTime;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      for (const k of ['aSpawn', 'aPos', 'aColor', 'aParam']) this.geo.attributes[k].needsUpdate = true;
      this._dirty = false;
    }
  }

  clear() {
    this.aSpawn.fill(-999);
    this._dirty = true;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
