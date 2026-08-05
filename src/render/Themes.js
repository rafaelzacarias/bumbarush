import * as THREE from 'three';

/**
 * Two arenas, two identities.
 *
 *  GARANTIDO — heat. Crimson, orange embers, thick bass rings, heavy fog, a
 *  track that glows like it is lit from underneath by fire.
 *
 *  CAPRICHOSO — cold precision. Electric blue, silver star dust, laser rails,
 *  hard geometric wave cuts, a track that looks cut from glass.
 */

const c = (hex) => new THREE.Color(hex);

export const THEMES = {
  garantido: {
    key: 'garantido',
    name: 'GARANTIDO',
    band: 'BATUCADA',
    primary: c(0xff2637),
    secondary: c(0xff7a2a),
    accent: c(0xffd06a),
    rail: c(0xff4455),
    deep: c(0x2a0209),
    fog: c(0x14020a),
    bg: c(0x0b0206),
    crowdA: c(0xff3344),
    crowdB: c(0x2f7bd6),
    laneGlow: c(0xff3b2a),
    particle: c(0xff8a3d),
    dust: c(0xff5a2a),
    ringShape: 0.0,       // 0 = soft bass ring, 1 = geometric blade
    dustSpeed: 1.0,
    dustSize: 1.35,
    hazeStrength: 0.55,
    scanline: 0.0,
    css: { p: '#ff2d3e', s: '#ff6a3d', glow: 'rgba(255,45,62,.55)', deep: '#7a0716' },
  },
  caprichoso: {
    key: 'caprichoso',
    name: 'CAPRICHOSO',
    band: 'MARUJADA DE GUERRA',
    primary: c(0x2ea8ff),
    secondary: c(0x8ef1ff),
    accent: c(0xdfe9ff),
    rail: c(0x66d0ff),
    deep: c(0x02132e),
    fog: c(0x020a1c),
    bg: c(0x02060f),
    crowdA: c(0x2f9bff),
    crowdB: c(0xd63a4a),
    laneGlow: c(0x3fd0ff),
    particle: c(0xa9e8ff),
    dust: c(0xcfeaff),
    ringShape: 1.0,
    dustSpeed: 1.45,
    dustSize: 0.95,
    hazeStrength: 0.35,
    scanline: 1.0,
    css: { p: '#2ea8ff', s: '#8ef1ff', glow: 'rgba(46,168,255,.55)', deep: '#06204d' },
  },
};

export function themeFor(side) {
  return THEMES[side] || THEMES.garantido;
}
