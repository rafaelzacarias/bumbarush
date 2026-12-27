import * as THREE from 'three';
import { TOON_CHUNK } from './toon.js';

/**
 * POST — ink, glow and grade. The composite runs on every tier, so the game looks
 * like the same game on every phone; only the glow is optional.
 *
 * The ink is Motocar's: outlines found in the depth buffer alone, so they cost the
 * same whatever is on screen. The alpha of the scene says how much ink a surface
 * takes: 1 unless its shader writes less, or a VEIL (toon.js) is drawn over it.
 *
 * Glow in five small passes: bright parts at 1/4 size, spread to 1/16 and 1/64,
 * then folded back up. Phones pay for each switch of render target, so there are
 * as few as three widths of glow allow.
 */

/** How the light is shared between the tight, middle and wide glow. Sums to 1. */
const GLOW = [0.46, 0.26, 0.28];

const VERT = /* glsl */ `
  varying highp vec2 vUv;
  void main(){
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

const rtOpts = {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  format: THREE.RGBAFormat,
  type: THREE.UnsignedByteType,
  depthBuffer: false,
  stencilBuffer: false,
};

/** The composite's four ink taps, worked out here so that phones can fetch them ahead of the shader. */
const INK_VERT = /* glsl */ `
  uniform highp vec2 uInk;
  varying highp vec2 vUv;
  varying highp vec4 vInkA, vInkB;
  void main(){
    vUv = uv;
    vInkA = vec4(uv + uInk, uv - uInk);
    vInkB = vec4(uv + vec2(uInk.x, -uInk.y), uv - vec2(uInk.x, -uInk.y));
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;

function screenMaterial(uniforms, fragmentShader, vertexShader = VERT) {
  return new THREE.ShaderMaterial({
    uniforms, vertexShader, fragmentShader, depthTest: false, depthWrite: false, blending: THREE.NoBlending,
  });
}

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    /** Glow on/off. The grade + tone curve runs regardless. */
    this.enabled = true;
    this.w = 2; this.h = 2;

    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { ...rtOpts, depthBuffer: true });
    this.sceneRT.texture.colorSpace = THREE.SRGBColorSpace;
    this.sceneRT.depthTexture = new THREE.DepthTexture(2, 2, THREE.UnsignedIntType);
    const target = () => new THREE.WebGLRenderTarget(2, 2, rtOpts);
    this.bright = target();
    this.middle = target();
    this.wide = target();
    this.glow = target();

    this.brightMat = screenMaterial({
      tSrc: { value: this.sceneRT.texture },
      uTexel: { value: new THREE.Vector2() },
    }, /* glsl */ `
        precision mediump float;
        uniform sampler2D tSrc;
        uniform highp vec2 uTexel;
        varying highp vec2 vUv;
        void main(){
          // four filtered taps cover all 16 source pixels, so small sparks do not flicker
          vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb
                 + texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb
                 + texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb
                 + texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
          c *= 0.25;
          // All the art is tuned to this threshold: display value 0.74, with a soft knee.
          float l = max(c.r, max(c.g, c.b));
          float soft = clamp(l - 0.52, 0.0, 0.44);
          float w = max(soft * soft * 1.136, l - 0.74) / max(l, 0.0001);
          // a glow is light spreading, so it has to be blurred in linear light
          c = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
          gl_FragColor = vec4(c * w * 2.4, 1.0);
        }
    `);

    this.spreadMat = screenMaterial({
      tSrc: { value: null },
      uStep: { value: new THREE.Vector2() },
      uShare: { value: 1 },
    }, /* glsl */ `
        precision mediump float;
        uniform sampler2D tSrc;
        uniform highp vec2 uStep;
        uniform float uShare;
        varying highp vec2 vUv;
        void main(){
          vec3 c = texture2D(tSrc, vUv).rgb * 4.0;
          c += (texture2D(tSrc, vUv + vec2(uStep.x, 0.0)).rgb + texture2D(tSrc, vUv - vec2(uStep.x, 0.0)).rgb
              + texture2D(tSrc, vUv + vec2(0.0, uStep.y)).rgb + texture2D(tSrc, vUv - vec2(0.0, uStep.y)).rgb) * 2.0;
          c += texture2D(tSrc, vUv + uStep).rgb + texture2D(tSrc, vUv - uStep).rgb
             + texture2D(tSrc, vUv + vec2(uStep.x, -uStep.y)).rgb + texture2D(tSrc, vUv + vec2(-uStep.x, uStep.y)).rgb;
          gl_FragColor = vec4(c / 16.0, uShare);
        }
    `);
    this.spreadMat.transparent = true;   // or three turns NormalBlending off and the share is lost

    this.gatherMat = screenMaterial({
      tNear: { value: this.bright.texture },
      tFar: { value: this.middle.texture },
      uNear: { value: new THREE.Vector2() },
      uFar: { value: new THREE.Vector2() },
    }, /* glsl */ `
        precision mediump float;
        uniform sampler2D tNear, tFar;
        uniform highp vec2 uNear, uFar;
        varying highp vec2 vUv;
        void main(){
          vec3 near = vec3(0.0), far = vec3(0.0);
          // two turned squares of filtered taps: round enough to hide the grid
          for (int i = 0; i < 4; i++) {
            float a = float(i) * 1.5707963 + 0.35;
            vec2 o = vec2(cos(a), sin(a));
            near += texture2D(tNear, vUv + o * uNear).rgb + texture2D(tNear, vUv + vec2(o.x - o.y, o.x + o.y) * 1.55 * uNear).rgb * 0.5;
            far += texture2D(tFar, vUv + vec2(o.x - o.y, o.x + o.y) * 0.5 * uFar).rgb;
          }
          gl_FragColor = vec4(near * ${(GLOW[0] / 6).toFixed(5)} + far * ${((1 - GLOW[0]) / 4).toFixed(5)}, 1.0);
        }
    `);

    this.compMat = screenMaterial({
      tScene: { value: this.sceneRT.texture },
      tBloom: { value: this.glow.texture },
      tDepth: { value: this.sceneRT.depthTexture },
      uInk: { value: new THREE.Vector2() },
      uLens: { value: new THREE.Vector2(0.001, 1) },
      uBloom: { value: 0.3 },
      uBloomGate: { value: 1 },
      uChroma: { value: 0 },
      uDesat: { value: 0 },
      uGrain: { value: 0.008 },
      uGrainSeed: { value: 0 },
      uRes: { value: new THREE.Vector2(2, 2) },
    }, /* glsl */ `
        precision mediump float;
        uniform sampler2D tScene, tBloom;
        uniform highp sampler2D tDepth;
        uniform highp vec2 uInk, uLens;
        uniform float uBloom, uBloomGate, uChroma, uDesat, uGrain;
        uniform highp float uGrainSeed;
        uniform highp vec2 uRes;
        varying highp vec2 vUv;
        varying highp vec4 vInkA, vInkB;

        const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
        ${TOON_CHUNK}

        // Proportional to 1 / distance, which is linear across any flat surface.
        highp float near(highp vec2 uv){ return 1.0 - textureLod(tDepth, uv, 0.0).r + uLens.x; }

        void main(){
          // canvas and scene target are the same size: read the texel, skip the filter
          vec4 seen = texelFetch(tScene, ivec2(gl_FragCoord.xy), 0);
          vec3 src = seen.rgb;
          highp vec2 d = vUv - 0.5;

          if (uChroma > 0.002) {
            // an impact splits the lens, but only out past the lanes
            highp vec2 at = d * uRes;
            highp float r = length(at);
            float edge = max(min(r * 2.0 / uRes.y, 1.0) - 0.42, 0.0) / 0.58;
            highp vec2 off = at / max(r, 0.001) * (uChroma * 1.75 * edge * edge) / uRes;
            src.r = texture2D(tScene, vUv + off).r;
            src.b = texture2D(tScene, vUv - off).b;
          }

          // The second difference of 1 / distance vanishes inside a face and jumps where
          // something stands in front of something else.
          float line = 0.0;
          // Whatever takes no ink, like the crowd, needs no search for it.
          if (seen.a > 0.004) {
            highp float c = near(vUv);
            highp vec4 n = vec4(near(vInkA.xy), near(vInkA.zw), near(vInkB.xy), near(vInkB.zw));
            highp float k = 1.0 / c;
            line = max(
              smoothstep(0.02, 0.07, (max(n.x + n.y, n.z + n.w) - 2.0 * c) * k),
              smoothstep(0.30, 0.55, (2.0 * c - min(n.x + n.y, n.z + n.w)) * k));
            if (line > 0.0) {
              line *= smoothstep(240.0, 150.0, uLens.y * k);
              highp vec2 at = n.x > max(n.y, max(n.z, n.w)) ? vInkA.xy : n.y > max(n.z, n.w) ? vInkA.zw : n.z > n.w ? vInkB.xy : vInkB.zw;
              line *= min(seen.a, textureLod(tScene, at, 0.0).a);
              src = mix(src, min(TOON_INK, src * 0.6), line);
            }
          }

          // Light is summed in squares, close to linear light and a single root to undo: flat colours
          // come out exactly as they were painted.
          vec3 col = src * src;
          if (uBloomGate > 0.5) col += texture2D(tBloom, vUv).rgb * uBloom * (1.0 - line * 0.7);
          float r2 = min(dot(d, d) * 2.0, 1.0);
          col *= 1.0 - r2 * (0.055 + 0.183 * r2);
          // only what the glow pushes past white is rolled off
          if (max(col.r, max(col.g, col.b)) > 0.838) col = mix(col, 1.0 - 0.162 * exp(-(col - 0.838) / 0.162), step(0.838, col));
          vec3 disp = sqrt(col);
          float l = dot(disp, LUMA);
          disp = mix(vec3(l), disp, 1.0 - uDesat);

          // grain in the low mids, doubling as the dither for the glow's long gradients
          highp vec2 g = gl_FragCoord.xy + uGrainSeed * 521.0;
          float noise = fract(52.9829189 * fract(dot(g, vec2(0.06711056, 0.00583715)))) - 0.5;
          disp += noise * uGrain * min(l * 6.0, 1.0) * (1.0 - 0.72 * l);

          gl_FragColor = vec4(disp, 1.0);
        }
    `, INK_VERT);

    // one oversized triangle: no diagonal seam, and nothing off screen is shaded
    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.Float32BufferAttribute([-1, -1, 0, 3, -1, 0, -1, 3, 0], 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute([0, 0, 2, 0, 0, 2], 2));
    this._screen = new THREE.Mesh(geometry, this.compMat);
    this._screen.frustumCulled = false;
    this._camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }

  setSize(w, h, pixelRatio) {
    const W = Math.max(2, Math.floor(w * pixelRatio));
    const H = Math.max(2, Math.floor(h * pixelRatio));
    if (W === this.w && H === this.h) return;
    this.w = W; this.h = H;
    const size = (rt, shift) => rt.setSize(Math.max(2, W >> shift), Math.max(2, H >> shift));
    size(this.sceneRT, 0);
    size(this.bright, 2);
    size(this.glow, 2);
    size(this.middle, 4);
    size(this.wide, 6);
    this.brightMat.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.gatherMat.uniforms.uNear.value.set(1 / this.bright.width, 1 / this.bright.height);
    this.gatherMat.uniforms.uFar.value.set(1 / this.middle.width, 1 / this.middle.height);
    this.compMat.uniforms.uRes.value.set(W, H);
    // Lines keep their weight at any resolution: two texels on a phone, more on a large monitor.
    const texels = Math.max(1.1, Math.min(W, H) / 620);
    this.compMat.uniforms.uInk.value.set(texels / W, texels / H);
  }

  _draw(material, target) {
    this._screen.material = material;
    this.renderer.setRenderTarget(target);
    this.renderer.render(this._screen, this._camera);
  }

  _spread(from, to, reach, share = 1) {
    const u = this.spreadMat.uniforms;
    u.tSrc.value = from.texture;
    u.uStep.value.set(reach / from.width, reach / from.height);
    u.uShare.value = share;
    this.spreadMat.blending = share < 1 ? THREE.NormalBlending : THREE.NoBlending;
    this.renderer.autoClear = share === 1;   // a partial share is mixed into what is there
    this._draw(this.spreadMat, to);
    this.renderer.autoClear = true;
  }

  _renderBloom() {
    this._draw(this.brightMat, this.bright);
    this._spread(this.bright, this.middle, 2.6);
    this._spread(this.middle, this.wide, 2.6);
    this._spread(this.wide, this.middle, 1.1, GLOW[2] / (GLOW[1] + GLOW[2]));
    this._draw(this.gatherMat, this.glow);
  }

  render(scene, camera, time) {
    const r = this.renderer;
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(scene, camera);
    if (this.enabled) this._renderBloom();

    const u = this.compMat.uniforms;
    const { near, far } = camera;
    u.uLens.value.set(near / (far - near), near * far / (far - near));
    u.uBloomGate.value = this.enabled ? 1 : 0;
    // New grain 24 times a second; the golden ratio keeps neighbours apart. Wrapped
    // here because song time is too large a float to be split finely in the shader.
    u.uGrainSeed.value = (Math.floor(time * 24) * 0.618033988749895) % 1;
    this._draw(this.compMat, null);
  }

  dispose() {
    for (const rt of [this.sceneRT, this.bright, this.middle, this.wide, this.glow]) rt.dispose();
    for (const material of [this.brightMat, this.spreadMat, this.gatherMat, this.compMat]) material.dispose();
    this._screen.geometry.dispose();
  }
}
