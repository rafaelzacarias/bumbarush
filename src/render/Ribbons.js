import * as THREE from 'three';
import { TEXTURES } from './toon.js';
import { BACK_X, WALL } from './ArenaStands.js';
import ATLAS from './arena-atlas.json';

/**
 * Everything printed in the arena, in one draw: Motocar's sponsor boards along both front walls, with a board of
 * the game itself on each side, and the team names, banners and billboard on the wall behind the last row.
 * Painted wood, not screens: the letters never move, a flat light runs over the boards on the beat.
 */
const ART = ATLAS.art;
/** Letters are seen almost end-on, so boards are wider than their print. */
const STRETCH = 1.45;
const GAP = 0.35;
const ADS = {
  [-1]: ['tacaca', 'garantido', 'motocar', 'lanche', 'guarana', 'garantido', 'kikao', 'acai', 'agua'],
  [1]: ['acai', 'caprichoso', 'motocar', 'agua', 'cafe', 'caprichoso', 'guarana', 'lanche', 'artesanato'],
};
/** Behind the last row: [print, z of the near end, foot, height, stretch]. */
const HIGH = (team, banner) => [
  ['billboard', -22, 14.5, 4.9, 1.2], [banner, -36, 14.4, 5, 1.7], [team, -42, 14.9, 3.6, 1.1], [banner, -66, 14.4, 5, 1.7],
  ['billboard', -71, 14.5, 4.6, 1.2], [team, -83, 14.9, 2.8, 1],
];

function build() {
  const pos = [], uv = [], board = [], idx = [];
  /** One board on a side wall: z0 is its near end, a and b its lower and upper edge in section. */
  const hang = (side, name, z0, z1, [ax, ay], [bx, by], cell) => {
    const [u0, v0, u1, v1] = ART[name].uv, n = pos.length / 3;
    // Read from the road: away from you on the left, towards you on the right.
    const near = side < 0 ? u0 : u1, away = side < 0 ? u1 : u0;
    pos.push(ax * side, ay, z0, ax * side, ay, z1, bx * side, by, z1, bx * side, by, z0);
    uv.push(near, v0, away, v0, away, v1, near, v1);
    for (let i = 0; i < 4; i++) board.push(side, cell);
    idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
  };
  const inset = 0.05, tall = Math.hypot(WALL.x1 - WALL.x0, WALL.y1 - WALL.y0) - 0.04;
  const lift = (t) => [WALL.x0 + (WALL.x1 - WALL.x0) * t - inset, WALL.y0 + (WALL.y1 - WALL.y0) * t];
  for (const side of [-1, 1]) {
    for (let z = 6.5, i = 0; ; i++) {
      const name = ADS[side][i % ADS[side].length], len = ART[name].aspect * tall * STRETCH;
      if (z - len < -99.5) break;
      hang(side, name, z, z - len, lift(0.03), lift(0.97), i);
      z -= len + GAP;
    }
    HIGH(side < 0 ? 'garantido' : 'caprichoso', side < 0 ? 'bannerG' : 'bannerC').forEach(([name, z, y, h, k], i) => {
      hang(side, name, z, z - ART[name].aspect * h * k, [BACK_X - 0.25, y], [BACK_X - 0.25, y + h], i + 1);
    });
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.setAttribute('aBoard', new THREE.Float32BufferAttribute(board, 2));
  g.setIndex(idx);
  return g;
}

export class Ribbons {
  constructor(theme) {
    const map = TEXTURES['arena-art'];
    map.anisotropy = 8;
    this.material = new THREE.ShaderMaterial({
      uniforms: { tMap: { value: map }, uMySide: { value: -1 }, uBeatPos: { value: 0 }, uDrive: { value: 0.5 } },
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec2 aBoard;
        uniform float uMySide, uDrive;
        uniform highp float uBeatPos;
        varying highp vec2 vUv;
        varying float vLight;
        void main(){
          vUv = uv;
          float home = step(0.0, aBoard.x * uMySide);
          // Every third board has the light, and hands it on towards the stage.
          float turn = step(0.5, 1.0 - abs(mod(aBoard.y - floor(uBeatPos), 3.0)));
          vLight = mix(0.76, 0.81 + 0.08 * turn * step(0.3, uDrive), home);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tMap;
        varying highp vec2 vUv;
        varying float vLight;
        void main(){ gl_FragColor = vec4(texture2D(tMap, vUv).rgb * vLight, 1.0); }
      `,
    });
    this.mesh = new THREE.Mesh(build(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -4.9;
    this.group = this.mesh;
    this.setTheme(theme);
  }

  setTheme(theme) {
    this.theme = theme;
    this.material.uniforms.uMySide.value = theme.key === 'caprichoso' ? 1 : -1;
  }

  /** One small textured draw on every tier; nothing to scale down. */
  setQuality() {}

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    this.material.uniforms.uBeatPos.value = beat % 48;
    this.material.uniforms.uDrive.value = Math.min(1, hype + unison * 0.4);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}