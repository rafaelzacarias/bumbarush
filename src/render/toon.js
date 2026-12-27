import * as THREE from 'three';

/**
 * TOON — the look shared with Motocar Parintins: flat colours, one hard edge
 * between light and shade, and ink around everything (PostFX draws the ink from
 * the depth buffer; anything flat on the road draws its own).
 *
 * Every shader writes display values, and the composite leaves them alone below
 * the highlights: a hex written here is the hex on screen.
 */

export const INK = 0x0b0d16;
export const HUE = {
  red: 0xe01f26, redDeep: 0x8f0c14, redHot: 0xff4a36,
  blue: 0x1463d8, blueDeep: 0x0a2c78, blueHot: 0x3f9bff,
  gold: 0xffc21c, amber: 0xff9a12, cream: 0xfff3dc, green: 0x17382a, teal: 0x11a08c,
};

/** Display RGB of a hex as a uniform value, or as a GLSL literal. */
export const rgb = (hex) => new THREE.Vector3((hex >> 16 & 255) / 255, (hex >> 8 & 255) / 255, (hex & 255) / 255);
export const glsl = (hex) => `vec3(${rgb(hex).toArray().map((v) => v.toFixed(4)).join(', ')})`;

export const TOON_CHUNK = /* glsl */ `
const vec3 TOON_KEY = vec3(-0.502, 0.622, 0.602);   // upper left, from the player's side
const vec3 TOON_INK = ${glsl(INK)};

// 0 below zero, 1 above, with an edge about a pixel wide.
float toonStep(float x){
  float w = clamp(fwidth(x), 1e-4, 0.25);
  return smoothstep(-w, w, x);
}
vec3 toonLinear(vec3 c){ return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878); }
vec3 toonDisplay(vec3 c){
  c = max(c, vec3(0.0));
  vec3 s = sqrt(c), q = sqrt(s);
  return clamp(0.585122381 * s + 0.783140355 * q - 0.368262736 * sqrt(q), 0.0, 1.0);
}
// Display colour in, display colour out. occ: 0 hidden, 1 open.
vec3 toonLit(vec3 display, vec3 n, float occ, vec3 key, vec3 shade){
  float lit = toonStep(dot(n, TOON_KEY) - 0.08);
  vec3 light = mix(shade, key, lit) * mix(0.72, 1.0, toonStep(occ - 0.42));
  return toonDisplay(toonLinear(display) * light);
}
`;

/**
 * Blending for transparent materials. The scene's alpha is ink, not coverage:
 * VEIL (premultiplied colour) hides the outlines behind it as much as it hides the
 * surface; GLARE adds light and leaves them alone.
 */
export const VEIL = {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneMinusSrcAlphaFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneMinusSrcAlphaFactor,
};
export const GLARE = {
  transparent: true, depthWrite: false, blending: THREE.CustomBlending,
  blendSrc: THREE.OneFactor, blendDst: THREE.OneFactor,
  blendSrcAlpha: THREE.ZeroFactor, blendDstAlpha: THREE.OneFactor,
};

const TYPES = { i16: Int16Array, u16: Uint16Array, u32: Uint32Array, i8: Int8Array, u8: Uint8Array, f32: Float32Array };

/**
 * A baked model: gzip over [u32 header length][header JSON][buffers]. The header is
 * { attributes: { name: { type, size, normalized, at, count } }, index: { type, at, count }, ...anything }
 * with every buffer aligned to 4 bytes. Written by tools/motocar/pack.mjs.
 */
export function unpackModel(buffer) {
  const n = new DataView(buffer).getUint32(0, true);
  const head = JSON.parse(new TextDecoder().decode(new Uint8Array(buffer, 4, n)));
  const base = 4 + n;
  const view = ({ type, at, count, size = 1 }) => new TYPES[type](buffer, base + at, count * size);
  const geo = new THREE.BufferGeometry();
  for (const [name, a] of Object.entries(head.attributes)) {
    geo.setAttribute(name, new THREE.BufferAttribute(view(a), a.size, !!a.normalized));
  }
  geo.setIndex(new THREE.BufferAttribute(view(head.index), 1));
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  geo.userData = head;
  return geo;
}

async function fetchModel(name) {
  const res = await fetch(new URL(`models/${name}.bin`, document.baseURI));
  if (!res.ok) throw new Error(`model ${name}: ${res.status}`);
  return unpackModel(await new Response(res.body.pipeThrough(new DecompressionStream('gzip'))).arrayBuffer());
}

async function fetchTexture(name) {
  const img = new Image();
  img.src = new URL(`models/${name}.webp`, document.baseURI).href;
  await img.decode();
  const tex = new THREE.Texture(img);
  tex.colorSpace = THREE.NoColorSpace;   // display values go straight through
  tex.anisotropy = 4;
  tex.needsUpdate = true;
  return tex;
}

/** Filled by loadModels() before the Game is built, so the scene can be assembled synchronously. */
export const MODELS = {};
export const TEXTURES = {};

export async function loadModels(models, textures) {
  await Promise.all([
    ...models.map(async (name) => { MODELS[name] = await fetchModel(name); }),
    ...textures.map(async (name) => { TEXTURES[name] = await fetchTexture(name); }),
  ]);
}
