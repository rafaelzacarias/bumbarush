import * as THREE from 'three';
import { SDF_CHUNK, NOISE_CHUNK } from './shaders.js';
import { rng } from '../core/MathUtils.js';

/**
 * ============================================================================
 *  ARENA — the Bumbódromo around the highway
 * ============================================================================
 *
 *  Four draw calls total:
 *    1. backdrop  — night sky + arena roof silhouette + haze (one cylinder)
 *    2. stands    — the raked concrete banks either side
 *    3. crowd     — up to 780 instanced billboard people, animated in the
 *                   vertex shader (bob, jump, arms, flashlights)
 *    4. spotlights— additive light shafts sweeping the arena
 *
 *  The Bumbódromo is genuinely split in half: red torcida on one side, blue on
 *  the other. Your side is lit and jumping; the rival side is dimmer, and both
 *  react to your Galera meter — because in Parintins the crowd IS the score.
 */

const SD_SEG = ''; // bmSeg now lives in the shared SDF chunk

export class Arena {
  constructor(theme, crowdCount = 780) {
    this.group = new THREE.Group();
    this.theme = theme;
    this.maxCrowd = crowdCount;

    this._buildBackdrop(theme);
    this._buildStands(theme);
    this._buildCrowd(theme, crowdCount);
    this._buildSpots(theme);
  }

  /* ------------------------------------------------------------------ */
  _buildBackdrop(theme) {
    const geo = new THREE.CylinderGeometry(120, 120, 110, 24, 1, true);
    geo.scale(-1, 1, 1); // render inside faces
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTop: { value: theme.bg.clone() },
        uHorizon: { value: theme.deep.clone() },
        uGlow: { value: theme.primary.clone() },
        uRival: { value: theme.crowdB.clone() },
        uTime: { value: 0 },
        uHype: { value: 0.5 },
      },
      side: THREE.FrontSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        varying vec2 vUv;
        varying vec3 vPos;
        void main(){
          vUv = uv; vPos = position;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${NOISE_CHUNK}
        uniform vec3 uTop, uHorizon, uGlow, uRival;
        uniform float uTime, uHype;
        varying vec2 vUv;
        varying vec3 vPos;
        void main(){
          float h = clamp(vUv.y, 0.0, 1.0);
          vec3 col = mix(uHorizon, uTop, smoothstep(0.42, 0.95, h));

          // the two torcidas glowing on either side of the arena
          float sideMix = smoothstep(-0.35, 0.35, sin(vUv.x * 6.2831));
          vec3 torcida = mix(uGlow, uRival, sideMix);
          float band = smoothstep(0.56, 0.34, h) * smoothstep(0.12, 0.33, h);
          col += torcida * band * (0.10 + uHype * 0.20);

          // upper deck: a dark mass with a lit rim, no high-frequency detail
          // (a repeating rib pattern moirés horribly against the cylinder
          //  tessellation and reads as rendering damage on a phone)
          col *= 1.0 - smoothstep(0.62, 0.78, h) * 0.55;
          float rim = smoothstep(0.60, 0.635, h) * smoothstep(0.70, 0.645, h);
          col += torcida * rim * (0.25 + uHype * 0.35);

          // floodlights along the roof line
          float lampX = fract(vUv.x * 22.0);
          float lamps = smoothstep(0.94, 0.99, lampX) * smoothstep(0.78, 0.745, h) * smoothstep(0.70, 0.735, h);
          col += vec3(1.0, 0.95, 0.82) * lamps * (0.7 + 0.3 * sin(uTime * 3.0 + vUv.x * 90.0));

          // stars
          float st = bmNoise(vUv * vec2(200.0, 90.0));
          col += vec3(0.9) * step(0.988, st) * smoothstep(0.78, 1.0, h) * 0.4;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.backdrop = new THREE.Mesh(geo, mat);
    this.backdrop.position.set(0, 22, -30);
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -10;
    this.backdropMat = mat;
    this.group.add(this.backdrop);
  }

  /* ------------------------------------------------------------------ */
  _buildStands(theme) {
    // Two raked banks, one BufferGeometry, one draw. The stepped rows come from
    // the shader rather than geometry so the silhouette stays at 4 triangles.
    const g = new THREE.BufferGeometry();
    const verts = [];
    const side = [];
    for (const s of [-1, 1]) {
      const inner = 5.6 * s, outer = 31 * s;
      const zA = 16, zB = -100;
      const quad = [
        [inner, 0.15, zA], [outer, 13.2, zA], [outer, 13.2, zB],
        [inner, 0.15, zA], [outer, 13.2, zB], [inner, 0.15, zB],
      ];
      for (const v of quad) { verts.push(v[0], v[1], v[2]); side.push(s); }
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
    g.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMine: { value: theme.crowdA.clone() },
        uRival: { value: theme.crowdB.clone() },
        uMySide: { value: theme.key === 'garantido' ? -1 : 1 },
        uHype: { value: 0.5 },
      },
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aSide;
        varying vec3 vW;
        varying float vSide;
        void main(){
          vW = position; vSide = aSide;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uMine, uRival;
        uniform float uMySide, uHype;
        varying vec3 vW;
        varying float vSide;
        void main(){
          float mine = step(0.0, vSide * uMySide);
          vec3 tint = mix(uRival, uMine, mine);
          // concrete terrace steps
          float rows = smoothstep(0.06, 0.0, abs(fract(vW.y * 1.15) - 0.5) - 0.44);
          float depth = smoothstep(16.0, -100.0, vW.z);
          vec3 col = vec3(0.035, 0.032, 0.045);
          col += tint * (0.030 + uHype * 0.055) * mix(0.35, 1.0, mine);
          col += vec3(0.05, 0.05, 0.062) * rows;
          col *= 1.0 - depth * 0.55;
          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.stands = new THREE.Mesh(g, mat);
    this.stands.frustumCulled = false;
    this.stands.renderOrder = -5;
    this.standsMat = mat;
    this.group.add(this.stands);
  }

  /* ------------------------------------------------------------------ */
  _buildCrowd(theme, count) {
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0);

    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const aPos = new Float32Array(count * 3);
    const aSeed = new Float32Array(count * 3);
    const aSide = new Float32Array(count);
    const rand = rng(0xb01);

    let i = 0;
    while (i < count) {
      const s = rand() < 0.5 ? -1 : 1;
      // bias toward the lower rows: a real terrace is densest near the rail
      const t = Math.pow(rand(), 1.45);
      const x = s * (6.6 + t * 23.5);
      const y = 0.35 + t * 12.6 + rand() * 0.22;
      const z = 14 - rand() * 110;
      aPos[i * 3] = x; aPos[i * 3 + 1] = y; aPos[i * 3 + 2] = z;
      aSeed[i * 3] = rand(); aSeed[i * 3 + 1] = rand(); aSeed[i * 3 + 2] = rand();
      aSide[i] = s;
      i++;
    }

    const ia = (arr, n) => new THREE.InstancedBufferAttribute(arr, n);
    geo.setAttribute('aPos', ia(aPos, 3));
    geo.setAttribute('aSeed', ia(aSeed, 3));
    geo.setAttribute('aSide', ia(aSide, 1));
    geo.instanceCount = count;

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uHype: { value: 0.5 },
        uBeat: { value: 0 },
        uMine: { value: theme.crowdA.clone() },
        uRival: { value: theme.crowdB.clone() },
        uMySide: { value: theme.key === 'garantido' ? -1 : 1 },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        attribute vec3 aPos;
        attribute vec3 aSeed;
        attribute float aSide;
        uniform float uTime, uHype, uBeat, uMySide;
        uniform vec3 uMine, uRival;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vRaise, vLight, vAlpha;
        void main(){
          vUv = uv;
          float mine = step(0.0, aSide * uMySide);
          float hype = uHype * mix(0.42, 1.0, mine);

          float ph = aSeed.x * 6.2831;
          float bounce = max(0.0, sin(uTime * 3.4 + ph)) * (0.12 + hype * 0.75);
          vec3 wp = aPos;
          wp.y += bounce + uBeat * hype * 0.35 * (0.5 + aSeed.y);

          vRaise = clamp(hype * (0.35 + aSeed.y * 0.9) + uBeat * 0.4, 0.0, 1.0);
          vLight = step(0.80, aSeed.z) * (0.25 + hype * 0.8);
          vColor = mix(uRival, uMine, mine) * (0.42 + aSeed.y * 0.42);
          vAlpha = 1.0;

          float sc = 0.62 + aSeed.y * 0.24;
          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          mv.xy += position.xy * vec2(sc * 0.60, sc * 1.30);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        ${SD_SEG}
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vRaise, vLight, vAlpha;
        void main(){
          vec2 q = vUv - vec2(0.5, 0.0);
          float head = length((q - vec2(0.0, 0.80)) * vec2(1.15, 1.0)) - 0.115;
          float body = bmRoundRect(q - vec2(0.0, 0.36), vec2(0.15, 0.30), 0.12);
          float ang = 0.45 + vRaise * 1.05;
          vec2 dir = vec2(cos(ang), sin(ang)) * 0.30;
          float arms = min(bmSeg(q - vec2(0.0, 0.56), vec2(0.0), dir),
                           bmSeg(q - vec2(0.0, 0.56), vec2(0.0), vec2(-dir.x, dir.y))) - 0.045;
          float d = min(min(head, body), arms);
          float a = smoothstep(0.035, -0.01, d);
          // phone light / flag above the raised hands
          float lamp = smoothstep(0.075, 0.0, length(q - vec2(0.0, 0.56) - dir * 1.05)) * vLight;
          if (a + lamp < 0.01) discard;
          vec3 col = vColor * (0.24 + a * 0.34) + vec3(1.0, 0.92, 0.75) * lamp * 1.5;
          gl_FragColor = vec4(col, clamp(a * 0.85 + lamp, 0.0, 1.0) * vAlpha);
        }
      `,
    });

    this.crowd = new THREE.Mesh(geo, mat);
    this.crowd.frustumCulled = false;
    this.crowd.renderOrder = -3;
    this.crowdMat = mat;
    this.crowdGeo = geo;
    this.group.add(this.crowd);
  }

  /* ------------------------------------------------------------------ */
  _buildSpots(theme) {
    const count = 8;
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, -0.5, 0);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    const aSeed = new Float32Array(count * 3);
    const aOrigin = new Float32Array(count * 3);
    const rand = rng(0x5907);
    for (let i = 0; i < count; i++) {
      const s = i % 2 === 0 ? -1 : 1;
      aOrigin[i * 3] = s * (11 + rand() * 9);
      aOrigin[i * 3 + 1] = 20 + rand() * 5;
      aOrigin[i * 3 + 2] = -8 - i * 9 - rand() * 6;
      aSeed[i * 3] = rand(); aSeed[i * 3 + 1] = rand(); aSeed[i * 3 + 2] = s;
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 3));
    geo.setAttribute('aOrigin', new THREE.InstancedBufferAttribute(aOrigin, 3));
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: theme.secondary.clone() },
        uHype: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec3 aSeed;
        attribute vec3 aOrigin;
        uniform float uTime, uHype;
        varying vec2 vUv;
        varying float vI;
        void main(){
          vUv = uv;
          float sway = sin(uTime * (0.45 + aSeed.x * 0.5) + aSeed.y * 6.28);
          vI = (0.35 + 0.65 * (0.5 + 0.5 * sin(uTime * 1.7 + aSeed.x * 9.0))) * (0.35 + uHype * 0.9);
          vec3 wp = aOrigin;
          wp.x += sway * 4.0;
          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          mv.xy += position.xy * vec2(9.0 + aSeed.y * 5.0, 34.0);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uColor;
        varying vec2 vUv;
        varying float vI;
        void main(){
          float cone = smoothstep(0.42, 0.0, abs(vUv.x - 0.5) / max(vUv.y, 0.02));
          float fall = pow(1.0 - vUv.y, 1.9);
          float a = cone * fall * vI * 0.06;
          if (a < 0.003) discard;
          gl_FragColor = vec4(uColor * (0.7 + vI), a);
        }
      `,
    });
    this.spots = new THREE.Mesh(geo, mat);
    this.spots.frustumCulled = false;
    this.spots.renderOrder = -4;
    this.spotMat = mat;
    this.group.add(this.spots);
  }

  /* ------------------------------------------------------------------ */
  setTheme(theme) {
    this.theme = theme;
    this.backdropMat.uniforms.uTop.value.copy(theme.bg);
    this.backdropMat.uniforms.uHorizon.value.copy(theme.deep);
    this.backdropMat.uniforms.uGlow.value.copy(theme.crowdA);
    this.backdropMat.uniforms.uRival.value.copy(theme.crowdB);
    this.crowdMat.uniforms.uMine.value.copy(theme.crowdA);
    this.crowdMat.uniforms.uRival.value.copy(theme.crowdB);
    this.crowdMat.uniforms.uMySide.value = theme.key === 'garantido' ? -1 : 1;
    this.standsMat.uniforms.uMine.value.copy(theme.crowdA);
    this.standsMat.uniforms.uRival.value.copy(theme.crowdB);
    this.standsMat.uniforms.uMySide.value = theme.key === 'garantido' ? -1 : 1;
    this.spotMat.uniforms.uColor.value.copy(theme.secondary);
  }

  setCrowdBudget(n) {
    this.crowdGeo.instanceCount = Math.max(40, Math.min(this.maxCrowd, n | 0));
  }

  update(time, hype, beatPulse) {
    this.crowdMat.uniforms.uTime.value = time;
    this.crowdMat.uniforms.uHype.value = hype;
    this.crowdMat.uniforms.uBeat.value = beatPulse;
    this.standsMat.uniforms.uHype.value = hype;
    this.spotMat.uniforms.uTime.value = time;
    this.spotMat.uniforms.uHype.value = hype;
    this.backdropMat.uniforms.uTime.value = time;
    this.backdropMat.uniforms.uHype.value = hype;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}
