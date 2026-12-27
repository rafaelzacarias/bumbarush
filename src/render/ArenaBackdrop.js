import * as THREE from 'three';
import { HUE, INK, TEXTURES, TOON_CHUNK, VEIL, glsl, rgb } from './toon.js';
import ATLAS from './arena-atlas.json';

/**
 * The far end of the Bumbódromo, in two sheets hung behind everything else:
 *
 *  sky    a clean navy night: flat rings of glow, hard little stars, the forest and the floor in front of the stage
 *  stage  Motocar's festival stage as cut-outs, back to front: light towers, the set with its jungle and video
 *         walls, the feather sun, jaguar, macaw and the boiúna. Baked by tools/motocar/bake-arena.mjs.
 *
 * Both are laid out in view tangents from the resting eye (x right, y up, 0 = eye level). Your boi stands at
 * x 0, y 0.03..0.25: the sun carries a plain medallion there, so he reads against a flat colour with the feathers
 * around him.
 */
export const EYE_Y = 6.4, EYE_Z = 12.2;
const WALL_D = 162;

const LAYERS = ['towerL', 'towerR', 'wallL', 'wallR', 'set', 'sun', 'jaguar', 'macaw', 'boiuna'];
const [TOWER_L, TOWER_R, WALL_L, WALL_R, , SUN, JAGUAR, MACAW, BOIUNA] = LAYERS.keys();
/** The two video walls are lifted out of the set: wide screens would lose them behind the stands. Metres. */
const WALLS = { wallL: { x: [-38.8, -25.4], y: [6.0, 15.2] }, wallR: { x: [25.4, 38.8], y: [6.0, 15.2] } };
/** Cells of the layers that bend. */
const GRID = { jaguar: [2, 6], macaw: [12, 6], boiuna: [2, 14] };
const SUN_Y = 17.6, SUN_DISC = 9.4, BEAST_X = 17.6;

function cutOf(name) {
  const part = WALLS[name];
  if (!part) return ATLAS.stage[name];
  const { uv: [u0, v0, u1, v1], x, y } = ATLAS.stage.set;
  const u = (m) => u0 + (u1 - u0) * (m - x[0]) / (x[1] - x[0]), v = (m) => v0 + (v1 - v0) * (m - y[0]) / (y[1] - y[0]);
  return { ...part, uv: [u(part.x[0]), v(part.y[0]), u(part.x[1]), v(part.y[1])] };
}

/** Where a layer's origin (metre 0, ground level) hangs and how big a metre is: [x, y, scale]. */
const TALL = {
  towerL: [0.196, 0.004, 0.0094], towerR: [-0.196, 0.004, 0.0094],
  wallL: [0, 0.012, 0.0082], wallR: [0, 0.012, 0.0082],
  set: [0, 0.012, 0.0082], sun: [0, -0.046, 0.0112],
  jaguar: [-0.030, 0.006, 0.0090], macaw: [0.036, 0.006, 0.0090], boiuna: [0.128, 0.010, 0.0092],
};
const WIDE = {
  towerL: [0.090, 0.000, 0.0094], towerR: [-0.090, 0.000, 0.0094],
  wallL: [-0.012, 0.142, 0.0082], wallR: [0.022, 0.142, 0.0082],
  set: [0, 0.012, 0.0100], sun: [0, -0.050, 0.0116],
  jaguar: [-0.036, 0.006, 0.0096], macaw: [0.066, 0.006, 0.0094], boiuna: [0.140, 0.008, 0.0086],
};

function skyMesh() {
  const mat = new THREE.ShaderMaterial({
    uniforms: { uTime: { value: 0 }, uDrive: { value: 0.5 }, uMySide: { value: -1 } },
    depthWrite: false,
    fog: false,
    vertexShader: /* glsl */ `
      varying highp vec2 vQ;
      void main(){
        // Well past the screen, so no shake can uncover the void behind it.
        vQ = position.xy * vec2(2.6, 1.0) + vec2(0.0, 0.30);
        gl_Position = projectionMatrix * modelViewMatrix
          * vec4(vQ.x * ${WALL_D.toFixed(1)}, ${EYE_Y} + vQ.y * ${WALL_D.toFixed(1)}, ${(EYE_Z - WALL_D).toFixed(1)}, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision highp float;
      uniform highp float uTime;
      uniform float uDrive, uMySide;
      varying highp vec2 vQ;
      // An edge of slope k, about a pixel wide: the sheet faces the camera, so a pixel is the same size all over it.
      #define EDGE(x, k) smoothstep(-px * (k), px * (k), x)
      float hash(vec2 p){
        vec3 q = fract(vec3(p.xyx) * 0.1031);
        q += dot(q, q.yzx + 33.33);
        return fract((q.x + q.y) * q.z);
      }
      // A row of round tree crowns.
      float crowns(float x, float w, float seed){
        float c = floor(x / w), f = x / w - c - 0.5;
        float h = hash(vec2(c, seed));
        return sqrt(max(0.0, 0.42 - f * f)) * w * (0.5 + h * 0.8) + h * w * 0.6;
      }
      void main(){
        vec2 q = vQ;
        float px = max(fwidth(vQ.y), 1e-5);
        vec3 col = ${glsl(0x0a1230)};
        float r = length((q - vec2(0.0, 0.10)) * vec2(0.80, 1.0));
        col = mix(col, ${glsl(0x0e1a44)}, EDGE(0.44 + uDrive * 0.02 - r, 1.27));
        col = mix(col, ${glsl(0x13255c)}, EDGE(0.31 + uDrive * 0.02 - r, 1.27));

        // Stars, forest and floor each keep to their own band of the sheet.
        if (q.y > 0.13) {
          vec2 cell = q * 26.0, id = floor(cell);
          float h = hash(id);
          if (h > 0.50) {
            vec2 at = cell - id - 0.5 - (vec2(fract(h * 17.0), fract(h * 53.0)) - 0.5) * 0.7;
            if (h > 0.93) {
              vec2 s = abs(at);
              float size = 0.030 + 0.030 * fract(h * 91.0) + 0.075 * (0.8 + 0.2 * sin(uTime * 2.0 + h * 60.0));
              col = mix(col, ${glsl(0xe9e2cf)}, EDGE(size - (s.x + s.y + 3.2 * min(s.x, s.y)), 26.0 * 4.0));
            } else {
              col = mix(col, ${glsl(0x6f86c8)}, EDGE(0.030 + 0.030 * fract(h * 91.0) - length(at), 26.0 * 1.27));
            }
          }
        }
        float hills = 0.052 + 0.03 * q.x * q.x;
        if (q.y < hills + 0.09) {
          col = mix(col, ${glsl(0x0d2b3a)}, EDGE(hills + 0.022 + crowns(q.x, 0.040, 3.0) - q.y, 1.5));
          col = mix(col, ${glsl(0x0a1d28)}, EDGE(hills + crowns(q.x + 0.013, 0.027, 9.0) - q.y, 1.5));
        }
        // The floor between the end of the stands and the stage.
        if (q.y < 0.016) {
          float home = step(0.0, q.x * uMySide);
          vec3 paint = mix(${glsl(0xa8141b)}, ${glsl(0x0f46a6)}, EDGE(q.x, 1.0)) * mix(0.62, 0.92, home);
          paint = mix(paint, ${glsl(HUE.gold)} * 0.9, EDGE(0.0016 - abs(q.y - 0.006), 1.0));
          paint = mix(paint, ${glsl(INK)}, EDGE(0.0022 - abs(q.y - 0.011), 1.0));
          col = mix(col, paint, EDGE(0.013 - q.y, 1.0));
        }
        gl_FragColor = vec4(col, 1.0);
      }
    `,
  });
  const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
  mesh.frustumCulled = false;
  // Last of the opaque queue, so early-Z drops everything that is already covered.
  mesh.renderOrder = 0.5;
  return mesh;
}

function stageGeometry() {
  const pos = [], uv = [], idx = [];
  LAYERS.forEach((name, layer) => {
    const { uv: [u0, v0, u1, v1], x: [x0, x1], y: [y0, y1] } = cutOf(name);
    const [nx, ny] = GRID[name] || [1, 1];
    const base = pos.length / 3;
    for (let j = 0; j <= ny; j++) {
      for (let i = 0; i <= nx; i++) {
        const a = i / nx, b = j / ny;
        pos.push(x0 + (x1 - x0) * a, y0 + (y1 - y0) * b, layer);
        uv.push(u0 + (u1 - u0) * a, v0 + (v1 - v0) * b);
      }
    }
    for (let j = 0; j < ny; j++) {
      for (let i = 0; i < nx; i++) {
        const k = base + j * (nx + 1) + i;
        idx.push(k, k + 1, k + nx + 2, k, k + nx + 2, k + nx + 1);
      }
    }
  });
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setIndex(idx);
  return g;
}

function stageMesh() {
  const map = TEXTURES['arena-stage'];
  map.premultiplyAlpha = true;   // or the cut-outs filter with dark fringes
  const mat = new THREE.ShaderMaterial({
    ...VEIL,
    depthWrite: true,   // the light show passes behind it
    uniforms: {
      tMap: { value: map },
      uAt: { value: LAYERS.map(() => new THREE.Vector3()) },
      uMySide: { value: -1 }, uBeatPos: { value: 0 }, uBeat: { value: 0 }, uDrive: { value: 0.5 },
      uDisc: { value: new THREE.Vector3() }, uRay: { value: new THREE.Vector3() },
    },
    fog: false,
    vertexShader: /* glsl */ `
      uniform vec3 uAt[${LAYERS.length}];
      uniform highp float uBeatPos;
      uniform float uMySide, uBeat, uDrive;
      varying highp vec2 vUv;
      varying highp vec2 vSun;
      varying float vLight;
      void main(){
        int layer = int(position.z + 0.5);
        vec2 m = position.xy;
        float ph = uBeatPos * 1.5708;
        vUv = uv;
        vSun = vec2(1e3);
        float side = layer == ${TOWER_L} || layer == ${WALL_L} || layer == ${JAGUAR} ? -1.0
          : layer == ${TOWER_R} || layer == ${WALL_R} || layer == ${MACAW} ? 1.0 : 0.0;
        float home = side == 0.0 ? 1.0 : step(0.0, side * uMySide);
        float live = mix(0.25, 0.55 + 0.45 * uDrive, home);
        if (layer == ${SUN}) {
          vec2 d = m - vec2(0.0, ${SUN_Y});
          vSun = d;
          float a = 0.045 * sin(ph * 0.5) * (0.5 + uDrive);
          d = mat2(cos(a), sin(a), -sin(a), cos(a)) * d * (1.0 + 0.022 * uBeat * uDrive);
          m = d + vec2(0.0, ${SUN_Y});
        } else if (layer == ${JAGUAR}) {
          float w = smoothstep(7.0, 17.0, m.y);
          m += vec2(0.55 * sin(ph), 0.5 * uBeat) * w * live;
        } else if (layer == ${MACAW}) {
          float d = m.x - ${BEAST_X}, a = max(abs(d) - 2.6, 0.0) / 10.5;
          float f = sin(ph * 2.0) * live;
          m += vec2(-sign(d) * (0.4 + 0.6 * f) * live, 2.1 * f) * a * a + vec2(0.0, 0.3 * f * (1.0 - a));
        } else if (layer == ${BOIUNA}) {
          float w = smoothstep(9.0, 26.0, m.y);
          m += vec2(1.9 * sin(ph * 0.5 - w * 1.6), 0.5 * sin(ph + 1.0)) * w * w * (0.4 + 0.6 * uDrive);
        }
        vLight = mix(0.80, 0.93, home);
        vec2 q = uAt[layer].xy + m * uAt[layer].z;
        gl_Position = projectionMatrix * modelViewMatrix
          * vec4(q.x * ${WALL_D.toFixed(1)}, ${EYE_Y} + q.y * ${WALL_D.toFixed(1)}, ${(EYE_Z - WALL_D + 1).toFixed(1)} + position.z * 0.6, 1.0);
      }
    `,
    fragmentShader: /* glsl */ `
      precision mediump float;
      uniform sampler2D tMap;
      uniform vec3 uDisc, uRay;
      varying highp vec2 vUv;
      varying highp vec2 vSun;
      varying float vLight;
      ${TOON_CHUNK}
      void main(){
        vec4 t = texture2D(tMap, vUv);
        t.rgb *= vLight;
        highp float r = length(vSun);
        if (r < ${(SUN_DISC + 1.4).toFixed(1)}) {
          vec3 disc = mix(uDisc, uRay, toonStep(sin(atan(vSun.y, vSun.x) * 9.0)));
          disc = mix(disc, TOON_INK, toonStep(r - ${(SUN_DISC - 0.9).toFixed(1)}));
          disc = mix(disc, ${glsl(HUE.gold)} * 0.88, toonStep(r - ${(SUN_DISC - 0.65).toFixed(2)}));
          disc = mix(disc, TOON_INK, toonStep(r - ${(SUN_DISC + 0.15).toFixed(2)}));
          t = mix(t, vec4(disc, 1.0), toonStep(${(SUN_DISC + 0.4).toFixed(1)} - r));
        }
        if (t.a < 0.06) discard;
        gl_FragColor = t;
      }
    `,
  });
  const mesh = new THREE.Mesh(stageGeometry(), mat);
  mesh.frustumCulled = false;
  mesh.renderOrder = -4;
  return mesh;
}

/** A plain ground that sets off each boi's hide, as on Motocar's posters. Large, so it has to stay under the glow. */
const MEDAL = {
  garantido: [rgb(0xc42f1d), rgb(0xd24a27)],
  caprichoso: [rgb(0x6ea6d2), rgb(0x86b9de)],
};

export class ArenaBackdrop {
  constructor(theme) {
    this.sky = skyMesh();
    this.stage = stageMesh();
    this.aspect = 0;
    this.stage.onBeforeRender = (_r, _s, camera) => this.fit(camera.aspect);
    this.setTheme(theme);
  }

  /** Phones see a narrow slice, so the pieces close ranks around the boi. */
  fit(aspect) {
    if (aspect === this.aspect) return;
    this.aspect = aspect;
    const k = Math.min(1, Math.max(0, (aspect - 0.62) / 0.6));
    LAYERS.forEach((name, i) => {
      const a = TALL[name], b = WIDE[name];
      this.stage.material.uniforms.uAt.value[i].set(a[0] + (b[0] - a[0]) * k, a[1] + (b[1] - a[1]) * k, a[2] + (b[2] - a[2]) * k);
    });
  }

  setTheme(theme) {
    const u = this.stage.material.uniforms;
    const [disc, ray] = MEDAL[theme.key] || MEDAL.garantido;
    u.uDisc.value.copy(disc);
    u.uRay.value.copy(ray);
    u.uMySide.value = this.sky.material.uniforms.uMySide.value = theme.key === 'caprichoso' ? 1 : -1;
  }

  update(time, hype, beatPulse, beat, unison) {
    const drive = Math.min(1, hype * 0.8 + unison * 0.4);
    const s = this.sky.material.uniforms, u = this.stage.material.uniforms;
    s.uTime.value = time;
    s.uDrive.value = u.uDrive.value = drive;
    u.uBeatPos.value = beat % 64;
    u.uBeat.value = beatPulse;
  }

  dispose() {
    for (const mesh of [this.sky, this.stage]) { mesh.geometry.dispose(); mesh.material.dispose(); }
  }
}