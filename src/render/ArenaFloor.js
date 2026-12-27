import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import { highwayWidth, JUDGE_Z } from './layout.js';
import { HUE, INK, TEXTURES, TOON_CHUNK, glsl } from './toon.js';
import ATLAS from './arena-atlas.json';

/**
 * The painted floor on both sides of the road, after Motocar's arena floor: rays of two reds on the left and two
 * blues on the right, the boi's name in cream, and next to the road the stepped gold and cream border on black.
 * A flat wave of light rolls in with the notes and reaches the judgment line on every beat.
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
const NAME_LEN = 13.5, NAME_GAP = 5.5;  // metres of lettering, and of plain floor after it

const uvRect = (name) => `vec4(${ATLAS.art[name].uv.map((v) => v.toFixed(5)).join(', ')})`;

export class ArenaFloor {
  constructor(theme) {
    this.uniforms = {
      tMap: { value: TEXTURES['arena-art'] },
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.0 },
      uCurveTwist: { value: 0 },
      uHype: { value: 0.5 },
      uPhase: { value: 0 },
      uMySide: { value: -1 },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      // A strong curve can wind the strip backwards at the far end.
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        varying highp vec3 vP;
        void main(){
          vec3 p = position;
          float t = clamp((abs(p.x) - ${WELD_X.toFixed(3)}) / ${(FREE_X - WELD_X).toFixed(3)}, 0.0, 1.0);
          p += (bmBend(p) - p) * (1.0 - t * t * (3.0 - 2.0 * t));
          vP = vec3(abs(position.x), position.z, position.x < 0.0 ? -1.0 : 1.0);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D tMap;
        uniform highp float uPhase;
        uniform float uHype, uMySide;
        varying highp vec3 vP;
        ${TOON_CHUNK}
        const vec3 GOLD = ${glsl(HUE.gold)} * 0.93;
        const vec3 CREAM = ${glsl(HUE.cream)} * 0.93;
        // Paint of colour c where d > 0, blending into the mean colour once it is finer than a pixel.
        float paint(float d, float w){ return clamp(d / w + 0.5, 0.0, 1.0); }

        void main(){
          float z = vP.y, side = vP.z, edge = vP.x - ${WELD_X.toFixed(3)};
          float wx = fwidth(vP.x) + 1e-4, wz = fwidth(z) + 1e-4;
          float home = step(0.0, side * uMySide);
          float depth = 12.2 - z;

          // rays
          float ray = abs(fract((z + edge * 2.6) / 7.0) - 0.5) * 7.0;
          float rays = mix(paint(ray - 1.75, wz * 1.4), 0.5, smoothstep(2.0, 7.0, wz));
          vec3 col = side < 0.0 ? mix(${glsl(0xb3151d)}, ${glsl(0xd42a26)}, rays) : mix(${glsl(0x1148a8)}, ${glsl(0x1b63cf)}, rays);

          // the boi's name, read from the road like the boards
          float run = ${(NAME_LEN + NAME_GAP).toFixed(1)}, at = (z + 6.0) / run;
          float along = fract(side < 0.0 ? -at : at) * run / ${NAME_LEN.toFixed(1)};
          float up = (edge - 0.68) / 0.74;
          vec4 r = side < 0.0 ? ${uvRect('floorG')} : ${uvRect('floorC')};
          vec2 size = r.zw - r.xy;
          vec2 raw = vec2((side < 0.0 ? -z - 6.0 : z + 6.0) / ${NAME_LEN.toFixed(1)}, up) * size;
          vec2 dx = dFdx(raw), dy = dFdy(raw);
          if (along < 1.0 && abs(up - 0.5) < 0.5) {
            float ink = textureGrad(tMap, r.xy + clamp(vec2(along, up), 0.004, 0.996) * size, dx, dy).r;
            col = mix(col, CREAM * 0.94, ink * 0.94);
          }

          // stepped border on black between two gold lines
          float b = edge - 0.10;
          float cell = z / 0.92, id = floor(cell), f = abs(fract(cell) - 0.5) * 2.0;
          float tooth = b < 0.16 ? 0.92 : b < 0.28 ? 0.62 : 0.30;
          float far = smoothstep(0.35, 1.1, wz);
          float teeth = mix(paint((tooth - f) * 0.46, wz), tooth * 0.6, far) * paint(b - 0.05, wx) * paint(0.40 - b, wx);
          vec3 step2 = mix(mod(id, 2.0) < 0.5 ? GOLD : CREAM, mix(GOLD, CREAM, 0.5), far);
          vec3 band = mix(${glsl(INK)}, step2, teeth);
          band = mix(band, GOLD, paint(0.05 - b, wx) + paint(b - 0.40, wx));
          col = mix(col, band, paint(0.48 - b, wx));
          col = mix(col, ${glsl(INK)}, paint(0.024 - abs(b - 0.50), wx));

          // cream line along the stands
          float outer = ${FREE_X.toFixed(2)} - vP.x;
          col = mix(col, CREAM, paint(0.13 - outer, wx) * paint(outer - 0.03, wx));

          // Light in flat steps: pools under the lamps, the wave on the beat, dusk behind the judgment line.
          float pool = length(vec2((fract((z + 3.0) / 16.0) - 0.5) * 16.0 / 4.6, (edge - 0.9) / 1.3));
          float wave = abs(fract(z / ${WAVE.toFixed(1)} - uPhase + 0.5) - 0.5) * ${WAVE.toFixed(1)};
          float lit = 0.80 + 0.13 * toonStep(1.0 - pool) + 0.16 * uHype * toonStep(2.2 - wave) * step(depth, 90.0);
          lit *= mix(0.80, 1.0, home);
          lit *= 1.0 - 0.45 * smoothstep(-1.0, 5.5, z - ${JUDGE_Z.toFixed(1)});
          gl_FragColor = vec4(min(col * lit, 0.95), 1.0);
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
    this.uniforms.uMySide.value = theme.key === 'caprichoso' ? 1 : -1;
  }

  update(songTime, hype, beatPulse, curveAmp, curveTwist) {
    const u = this.uniforms;
    u.uSongTime.value = songTime;
    u.uHype.value = hype;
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