import * as THREE from 'three';
import { HUE, TOON_CHUNK, glsl } from './toon.js';

/**
 * The stands of the Bumbódromo after Motocar's bowl.ts: front wall with its cream coping, twenty concrete tiers,
 * gold aisle steps with a rail, balustrade, lit boxes, and a cantilever roof with trusses, lamps and a striped
 * fascia. Seats lie on the plane from (5.6, 0.15) to (31, 13.2); aisles run every 11 m.
 *
 * One mesh of flat painted faces: the light side and the shade side of every colour are settled here, on the CPU.
 */
export const SLOPE = { x0: 5.6, y0: 0.15, x1: 31, y1: 13.2 };
/** Front wall leans back so the boards on it face the player: foot and top of the panel. */
export const WALL = { x0: 5.50, y0: 0.16, x1: 5.90, y1: 1.12 };
export const BACK_X = 33.4;
export const ROOF = { x: 27, y: 19.8, h: 1.9, z0: -8, z1: -90.5 };
const Z0 = 16, Z1 = -100, BAY = 5.5, AISLE = 11, TIERS = 20;

const TEAM = {
  [-1]: { main: 0xcf1a22, deep: 0x7c0c14, riser: 0xb03840, tread: 0xc48f86, wall: 0xa3141c },
  [1]: { main: 0x1559cc, deep: 0x0a2c78, riser: 0x3563b8, tread: 0x8ea5d2, wall: 0x1148a8 },
};
const CREAM = 0xf0e4cc, GOLD = 0xf2b31c, STEP = 0xe0cfae, DARK = 0x1a1c26, LIT = 0xffd48a, SOFFIT = 0x4a4763;

const shade = (hex, k) => ((hex >> 16 & 255) * k << 16) | ((hex >> 8 & 255) * k << 8) | Math.min(255, (hex & 255) * (k + 0.05));

function build() {
  const pos = [], col = [], glow = [];
  let side = 1;
  const quad = (a, b, c, d, hex, g = 0) => {
    for (const [x, y, z] of [a, b, c, a, c, d]) {
      pos.push(x * side, y, z);
      col.push(hex >> 16 & 255, hex >> 8 & 255, hex & 255);
      glow.push(g);
    }
  };
  /** A face that runs the length of the stand, from (ax, ay) to (bx, by) in section. */
  const run = (ax, ay, bx, by, hex, z0 = Z0, z1 = Z1, g = 0) => quad([ax, ay, z0], [ax, ay, z1], [bx, by, z1], [bx, by, z0], hex, g);
  /** Square bar between two points of one section, seen from the front and from inside. */
  const bar = (ax, ay, bx, by, z, r, hex) => {
    const l = Math.hypot(bx - ax, by - ay), nx = -(by - ay) / l * r, ny = (bx - ax) / l * r;
    quad([ax - nx, ay - ny, z + r], [bx - nx, by - ny, z + r], [bx + nx, by + ny, z + r], [ax + nx, ay + ny, z + r], hex);
    const u = ny < 0 ? 1 : -1;
    quad([ax + nx * u, ay + ny * u, z + r], [bx + nx * u, by + ny * u, z + r], [bx + nx * u, by + ny * u, z - r], [ax + nx * u, ay + ny * u, z - r], shade(hex, 0.62));
  };
  const box = (x0, x1, y0, y1, z0, z1, hex) => {
    quad([x0, y0, z0], [x1, y0, z0], [x1, y1, z0], [x0, y1, z0], hex);
    quad([x0, y0, z0], [x0, y1, z0], [x0, y1, z1], [x0, y0, z1], shade(hex, 0.8));
    quad([x0, y0, z0], [x1, y0, z0], [x1, y0, z1], [x0, y0, z1], shade(hex, 0.55));
  };

  for (side of [-1, 1]) {
    const T = TEAM[side];
    const dx = (SLOPE.x1 - SLOPE.x0) / TIERS, dy = (SLOPE.y1 - SLOPE.y0) / TIERS;

    // front wall
    run(5.62, -0.5, WALL.x0 - 0.02, WALL.y0 - 0.06, T.deep);
    run(WALL.x0 - 0.02, WALL.y0 - 0.06, WALL.x0, WALL.y0, GOLD);
    run(WALL.x0, WALL.y0, WALL.x1, WALL.y1, T.deep);
    run(WALL.x1, WALL.y1, WALL.x1 + 0.03, WALL.y1 + 0.13, CREAM);
    run(WALL.x1 + 0.03, WALL.y1 + 0.13, WALL.x1 + 0.26, WALL.y1 + 0.13, shade(CREAM, 0.94));

    for (let i = 0; i < TIERS; i++) {
      const x = SLOPE.x0 + i * dx, y = SLOPE.y0 + i * dy;
      run(i ? x : x + 0.5, y, x + dx, y, T.tread);
      run(x + dx, y, x + dx, y + dy, i % 5 === 4 ? T.main : T.riser);
    }
    for (let n = 1; n > -9; n--) {
      const z = AISLE * (n - 0.4475), w = 0.62;
      for (let i = 0; i < TIERS * 2; i++) {
        const x = SLOPE.x0 + i * dx / 2, y = SLOPE.y0 + (i + 1) * dy / 2 + 0.05;
        if (i < 1) continue;
        quad([x, y - dy / 2, z + w], [x, y - dy / 2, z - w], [x, y, z - w], [x, y, z + w], GOLD);
        quad([x, y, z + w], [x, y, z - w], [x + dx / 2, y, z - w], [x + dx / 2, y, z + w], STEP);
        if (z > -50) quad([x, y - dy / 2, z + w], [x, y, z + w], [x + dx / 2, y, z + w], [x + dx / 2, y - dy / 2, z + w], shade(STEP, 0.6));
      }
      const at = (t, up) => [SLOPE.x0 + t * (SLOPE.x1 - SLOPE.x0), SLOPE.y0 + t * (SLOPE.y1 - SLOPE.y0) + up];
      bar(...at(0.05, 1.12), ...at(0.98, 1.12), z, 0.055, GOLD);
      for (let k = 0; k < 8; k++) bar(...at(0.06 + k * 0.131, 0.1), ...at(0.06 + k * 0.131, 1.1), z, 0.045, CREAM);
    }

    // balustrade, walkway and the boxes behind it
    run(SLOPE.x1, SLOPE.y1, SLOPE.x1, SLOPE.y1 + 0.95, T.main);
    run(SLOPE.x1, SLOPE.y1 + 0.95, SLOPE.x1, SLOPE.y1 + 1.12, GOLD);
    run(SLOPE.x1, SLOPE.y1 + 1.12, BACK_X, SLOPE.y1 + 1.12, shade(CREAM, 0.72));
    for (let z = Z0, k = 0; z > Z1 + 0.1; z -= BAY, k++) {
      const wall = k % 3 === 1 ? CREAM : k % 3 ? T.wall : T.deep;
      run(BACK_X, SLOPE.y1 + 1.12, BACK_X, 21, wall, z, z - BAY);
      run(BACK_X - 0.06, 15.4, BACK_X - 0.06, 17.6, DARK, z - 0.9, z - BAY + 0.9);
      run(BACK_X - 0.1, 15.55, BACK_X - 0.1, 17.45, k % 2 ? LIT : 0xf0a94e, z - 1.1, z - BAY + 1.1, 0.4);
    }

    // roof: soffit, trusses, lamps, fascia, pennants
    const { x, y, h, z0, z1 } = ROOF;
    run(x, y + 0.5, BACK_X + 0.6, y + 1.6, SOFFIT, z0, z1);
    for (let z = z0, k = 0; z > z1 + 0.1; z -= BAY, k++) {
      run(x, y, x, y + h, k % 3 === 1 ? CREAM : T.main, z, z - BAY);
      if (k % 3 === 0) {
        const c = z - 0.3;
        bar(x + 0.2, y + 0.1, BACK_X, y - 1.3, c, 0.13, CREAM);
        for (let q = 0; q < 3; q++) {
          const xa = x + 0.4 + q * 2, ya = y + 0.05 - (xa - x) * 0.195;
          bar(xa, ya, xa + 1, y + 0.55 + (xa - x) * 0.13, c, 0.07, CREAM);
          bar(xa + 1, y + 0.55 + (xa - x) * 0.13, xa + 2, ya - 0.39, c, 0.07, CREAM);
        }
        const f = [T.main, CREAM, GOLD][(k / 3) % 3], top = y + h;
        bar(x, top, x, top + 3, c, 0.05, CREAM);
        quad([x, top + 3, c], [x, top + 1.7, c], [x - 1.2, top + 1.9, c - 2.4], [x - 1.2, top + 2.8, c - 2.4], f);
      }
      box(x - 0.45, x + 0.35, y - 0.75, y - 0.05, z - 2.4, z - 3.3, DARK);
      quad([x - 0.38, y - 0.68, z - 2.38], [x + 0.28, y - 0.68, z - 2.38], [x + 0.28, y - 0.12, z - 2.38], [x - 0.38, y - 0.12, z - 2.38], 0xfff3dc, 1);
      quad([x - 0.46, y - 0.68, z - 2.5], [x - 0.46, y - 0.68, z - 3.2], [x - 0.46, y - 0.12, z - 3.2], [x - 0.46, y - 0.12, z - 2.5], 0xfff3dc, 1);
    }
    run(x - 0.05, y - 0.02, x - 0.05, y + 0.2, GOLD, z0, z1);
    run(x - 0.05, y + h - 0.2, x - 0.05, y + h, GOLD, z0, z1);
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Uint8BufferAttribute(col, 3, true));
  g.setAttribute('aGlow', new THREE.Float32BufferAttribute(glow, 1));
  return g;
}

export class ArenaStands {
  /** @param {THREE.Vector4} pool z of the two pools of light travelling along the stands */
  constructor(pool) {
    this.material = new THREE.ShaderMaterial({
      uniforms: { uMySide: { value: -1 }, uDrive: { value: 0.5 }, uBeatPos: { value: 0 }, uPool: { value: pool } },
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec3 color;
        attribute float aGlow;
        uniform float uMySide, uDrive;
        uniform highp float uBeatPos;
        varying highp vec3 vW;
        varying vec3 vCol;
        varying float vHome;
        void main(){
          vW = position;
          vHome = step(0.0, position.x * uMySide);
          float far = smoothstep(30.0, 112.0, ${(12.2).toFixed(1)} - position.z);
          vec3 night = position.x < 0.0 ? ${glsl(0x3a1030)} : ${glsl(0x0c1f5c)};
          float chase = step(0.5, fract(position.z * 0.0909 + floor(uBeatPos) * 0.5));
          vec3 c = color * mix(0.80, 0.93 + 0.05 * uDrive, vHome);
          c = mix(c, night, (0.10 + 0.24 * far) * mix(1.1, 0.8, vHome) * (1.0 - aGlow));
          vCol = mix(c, color * mix(0.62, 0.72 + 0.28 * chase, vHome), aGlow);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform highp vec4 uPool;
        varying highp vec3 vW;
        varying vec3 vCol;
        varying float vHome;
        ${TOON_CHUNK}
        void main(){
          highp float up = (vW.y - 6.5) * 0.62;
          float a = length(vec2(vW.z - uPool.x, up)), b = length(vec2(vW.z - uPool.y, up));
          float lit = max(toonStep(6.0 - a), toonStep(6.0 - b));
          gl_FragColor = vec4(min(vCol * (1.0 + lit * vHome * 0.24), 0.96), 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(build(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -5;
  }

  setTheme(theme) { this.material.uniforms.uMySide.value = theme.key === 'caprichoso' ? 1 : -1; }

  update(drive, beat) {
    this.material.uniforms.uDrive.value = drive;
    this.material.uniforms.uBeatPos.value = beat % 64;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}