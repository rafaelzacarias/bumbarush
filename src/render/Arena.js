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
  constructor(theme, crowdCount = 99999) {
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

    /* Seats, not scatter.
       This used to drop everyone at a random point inside the volume of the
       bank, which however many people you spent still read as a thin sprinkle:
       random points clump and leave holes, and the holes are what the eye
       picks up. A Bumbódromo terrace is rows, and the rows are full. So lay
       out an actual seating plan — one seat per place, small jitter so nobody
       is on a perfect line — and the same head count suddenly looks packed. */
    const rand = rng(0xb01);
    /* The plan fills the bank the stands geometry actually describes, which runs
       x 5.6..31, y 0.15..13.2, z 16..-100. It used to stop well short of that
       on every axis, which is why 4,000 people still looked like a half-empty
       terrace: the gaps were at the top and the back, exactly where the eye
       reads a crowd's size.

       Rows are close enough that each one occludes the shins of the row behind,
       which is what a full stand looks like from the floor — you see heads over
       shoulders, not whole people in tidy lines. */
    const ROWS = 40;
    const Z_NEAR = 15.4;
    const Z_FAR = -99.5;
    const seats = [];
    for (const s of [-1, 1]) {
      for (let r = 0; r < ROWS; r++) {
        const t = r / (ROWS - 1);
        const rowX = 6.1 + t * 24.4;
        const rowY = 0.3 + t * 12.75;
        // Rows higher up the rake are physically longer, so their seats sit a
        // little further apart; without this the top rows read denser than the
        // rail, which is backwards.
        const step = 0.80 + t * 0.30;
        // Offset every other row by half a seat and jitter hard along it.
        // A plan this regular otherwise shows through as diagonal stripes
        // running up the bank — obvious on the seated side, where nobody is
        // bouncing to break the pattern up.
        const stagger = (r % 2) * step * 0.5;
        for (let z = Z_NEAR - stagger; z > Z_FAR; z -= step) {
          seats.push([
            s * (rowX + (rand() - 0.5) * 0.42),
            rowY + (rand() - 0.5) * 0.20,
            z + (rand() - 0.5) * step * 0.7,
            s,
          ]);
        }
      }
    }

    /* Shuffle before writing the buffers. The quality tiers render a prefix of
       these instances, and an unshuffled prefix is a contiguous block of the
       plan — a low tier would show one side fully seated and the other bare.
       Shuffled, any prefix is an even thinning of the whole Bumbódromo. */
    for (let i = seats.length - 1; i > 0; i--) {
      const j = (rand() * (i + 1)) | 0;
      const tmp = seats[i]; seats[i] = seats[j]; seats[j] = tmp;
    }

    const total = seats.length;
    this.maxCrowd = total;
    const aPos = new Float32Array(total * 3);
    const aSeed = new Float32Array(total * 3);
    const aSide = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const [x, y, z, s] = seats[i];
      aPos[i * 3] = x; aPos[i * 3 + 1] = y; aPos[i * 3 + 2] = z;
      aSeed[i * 3] = rand(); aSeed[i * 3 + 1] = rand(); aSeed[i * 3 + 2] = rand();
      aSide[i] = s;
    }

    const ia = (arr, n) => new THREE.InstancedBufferAttribute(arr, n);
    geo.setAttribute('aPos', ia(aPos, 3));
    geo.setAttribute('aSeed', ia(aSeed, 3));
    geo.setAttribute('aSide', ia(aSide, 1));
    // The seating plan is the real ceiling, not whatever budget was asked for:
    // an instanceCount past the end of the attributes is a draw three.js can
    // only save us from by clamping against a private field.
    this.maxCrowd = total;
    geo.instanceCount = Math.max(40, Math.min(total, count));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBeatPos: { value: 0 },
        uHype: { value: 0.5 },
        uBeat: { value: 0 },
        uUnison: { value: 0 },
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
        uniform float uTime, uBeatPos, uHype, uBeat, uUnison, uMySide;
        uniform vec3 uMine, uRival;
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vRaise, vLight, vAlpha, vSeated;
        void main(){
          vUv = uv;
          float mine = step(0.0, aSide * uMySide);

          /* Only the boi being played is on its feet. The rival torcida is
             still there, still its own colour, still half the Bumbódromo — but
             sitting the song out, which is what the other side actually does
             while your toada is playing. */
          float seated = 1.0 - mine;
          float hype = uHype * mine;

          /* The crowd jumps on the song's beat, not on a timer of its own.
             uBeatPos is the position in beats straight off the same tempo map
             the chart is built from, so the bank lands with the surdo instead
             of drifting past it.

             Half of them hop every beat and half every other, because a whole
             terrace hopping in unison reads as a machine — and each person is
             given a small lag so they are together, not sample-locked. That is
             what a real crowd looks like: roughly on it, never exactly.

             Except during a galera. uUnison collapses both the lag and the
             every-other-beat half, and for those few bars the stand really does
             move as one thing — which is the point of a chant, and why it has
             to look different from the crowd's ordinary bouncing. */
          float per = mix(1.0 + step(0.55, aSeed.z), 1.0, uUnison);
          float lag = (aSeed.x - 0.5) * 0.16 * (1.0 - uUnison);
          float f = fract(uBeatPos / per + lag);

          // Ballistic hop: leave the ground on the beat, land before the next
          // one. Scaled by the period so the every-other-beat half hangs in the
          // air for the same wall time rather than for twice as long.
          float air = 0.62 / per;
          float j = clamp(f / air, 0.0, 1.0);
          float hop = 4.0 * j * (1.0 - j);
          // A chant lifts a cold stand: it drives the jump on its own rather
          // than scaling whatever the Galera meter happens to be sitting at.
          float drive = max(hype, uUnison * mine);
          float bounce = hop * (0.02 + drive * 0.95) * (0.55 + aSeed.y * 0.6);

          vec3 wp = aPos;
          wp.y += bounce * mine;
          wp.y -= seated * 0.18;                       // down onto the bench

          vRaise = mine * clamp(drive * (0.35 + aSeed.y * 0.9) + uBeat * 0.4, 0.0, 1.0);
          /* The rival is sitting, not absent. Its lamps do not follow your
             meter — they are not celebrating your run — but they keep a fixed
             level of their own, because half the Bumbódromo going dark reads as
             an empty stand rather than a seated one. */
          vLight = step(0.80, aSeed.z) * (mine * (0.25 + drive * 0.8) + seated * 0.62);
          vColor = mix(uRival, uMine, mine) * (0.42 + aSeed.y * 0.42);
          vSeated = seated;
          vAlpha = 1.0;

          float sc = 0.62 + aSeed.y * 0.24;
          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          mv.xy += position.xy * vec2(sc * 0.60, sc * 1.30 * (1.0 - seated * 0.16));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        ${SD_SEG}
        varying vec2 vUv;
        varying vec3 vColor;
        varying float vRaise, vLight, vAlpha, vSeated;
        void main(){
          vec2 q = vUv - vec2(0.5, 0.0);
          float head = length((q - vec2(0.0, 0.80)) * vec2(1.15, 1.0)) - 0.115;
          float body = bmRoundRect(q - vec2(0.0, 0.36), vec2(0.15, 0.30), 0.12);
          // Arms drop to the lap when seated and climb with the meter when not.
          float ang = 0.45 + vRaise * 1.05 - vSeated * 0.34;
          vec2 dir = vec2(cos(ang), sin(ang)) * (0.30 - vSeated * 0.10);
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

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    this.crowdMat.uniforms.uBeatPos.value = beat;
    this.crowdMat.uniforms.uUnison.value = unison;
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
