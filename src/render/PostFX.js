import * as THREE from 'three';

/**
 * ============================================================================
 *  POST FX — a deliberately cheap bloom + grade chain
 * ============================================================================
 *
 *  Full-res scene → 1/4-res bright pass → 1/4 blur H → 1/4 blur V → composite.
 *  Extra fill cost ≈ 3/16 of a screen, i.e. about 1.2× total. A stock
 *  UnrealBloomPass runs five mip levels and roughly doubles fill cost, which is
 *  exactly the kind of thing that turns 60 FPS into 45 on a mid-range Android.
 *
 *  The whole chain is skipped entirely on the "low" quality tier — the scene
 *  then renders straight to the default framebuffer with zero overhead.
 */

const TRI_POS = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
const TRI_UV = new Float32Array([0, 0, 2, 0, 0, 2]);

class Blit {
  constructor(material) {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(TRI_POS, 3));
    geo.setAttribute('uv', new THREE.BufferAttribute(TRI_UV, 2));
    this.geo = geo;
    this.mesh = new THREE.Mesh(geo, material);
    this.mesh.frustumCulled = false;
    this.scene = new THREE.Scene();
    this.scene.add(this.mesh);
    this.cam = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  }
  render(renderer, target) {
    renderer.setRenderTarget(target || null);
    renderer.render(this.scene, this.cam);
  }
  dispose() { this.geo.dispose(); this.mesh.material.dispose(); }
}

const rtOpts = {
  minFilter: THREE.LinearFilter,
  magFilter: THREE.LinearFilter,
  format: THREE.RGBAFormat,
  type: THREE.UnsignedByteType,
  depthBuffer: true,
  stencilBuffer: false,
};

export class PostFX {
  constructor(renderer) {
    this.renderer = renderer;
    this.enabled = true;
    this.w = 2; this.h = 2;

    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { ...rtOpts });
    this.sceneRT.texture.colorSpace = THREE.SRGBColorSpace;
    this.brightRT = new THREE.WebGLRenderTarget(2, 2, { ...rtOpts, depthBuffer: false });
    this.blurRT = new THREE.WebGLRenderTarget(2, 2, { ...rtOpts, depthBuffer: false });

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tSrc: { value: null },
        uTexel: { value: new THREE.Vector2() },
        uThreshold: { value: 0.74 },
        uKnee: { value: 0.22 },
        uIntensity: { value: 0.85 },
      },
      depthTest: false, depthWrite: false,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tSrc;
        uniform vec2 uTexel;
        uniform float uThreshold, uKnee, uIntensity;
        varying vec2 vUv;
        void main(){
          // 4-tap box downsample fused into the bright pass
          vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
          c *= 0.25;
          float l = max(c.r, max(c.g, c.b));
          float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
          soft = soft * soft / (4.0 * uKnee + 0.0001);
          float w = max(soft, l - uThreshold) / max(l, 0.0001);
          gl_FragColor = vec4(c * w * uIntensity, 1.0);
        }
      `,
    });

    this.blurMat = new THREE.ShaderMaterial({
      uniforms: { tSrc: { value: null }, uDir: { value: new THREE.Vector2(1, 0) } },
      depthTest: false, depthWrite: false,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tSrc;
        uniform vec2 uDir;
        varying vec2 vUv;
        void main(){
          // 9-tap gaussian expressed as 5 bilinear fetches
          vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
          c += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
          c += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
          c += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
          c += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });

    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tBloom: { value: this.blurRT.texture },
        uBloom: { value: 0.45 },
        uVignette: { value: 0.5 },
        uChroma: { value: 0.0 },
        uFlash: { value: 0.0 },
        uFlashColor: { value: new THREE.Color(1, 1, 1) },
        uGrain: { value: 0.035 },
        uTime: { value: 0 },
        uDesat: { value: 0.0 },
        uTexel: { value: new THREE.Vector2() },
      },
      depthTest: false, depthWrite: false,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D tScene, tBloom;
        uniform float uBloom, uVignette, uChroma, uFlash, uGrain, uTime, uDesat;
        uniform vec3 uFlashColor;
        uniform vec2 uTexel;
        varying vec2 vUv;
        void main(){
          vec2 d = (vUv - 0.5);
          vec3 col;
          if (uChroma > 0.001) {
            // radial chromatic split — only when something just hit hard
            vec2 off = d * uChroma * 0.02;
            col.r = texture2D(tScene, vUv + off).r;
            col.g = texture2D(tScene, vUv).g;
            col.b = texture2D(tScene, vUv - off).b;
          } else {
            col = texture2D(tScene, vUv).rgb;
          }
          col += texture2D(tBloom, vUv).rgb * uBloom;

          // desaturate when the galera is dying
          float lum = dot(col, vec3(0.299, 0.587, 0.114));
          col = mix(col, vec3(lum), uDesat);

          col += uFlashColor * uFlash;

          float vig = 1.0 - uVignette * dot(d, d) * 1.9;
          col *= clamp(vig, 0.0, 1.0);

          float g = fract(sin(dot(vUv * 1024.0 + uTime, vec2(12.9898, 78.233))) * 43758.5453);
          col += (g - 0.5) * uGrain;

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.brightPass = new Blit(this.brightMat);
    this.blurPass = new Blit(this.blurMat);
    this.compPass = new Blit(this.compMat);
  }

  setSize(w, h, pixelRatio) {
    const W = Math.max(2, Math.floor(w * pixelRatio));
    const H = Math.max(2, Math.floor(h * pixelRatio));
    if (W === this.w && H === this.h) return;
    this.w = W; this.h = H;
    this.sceneRT.setSize(W, H);
    const bw = Math.max(2, W >> 2), bh = Math.max(2, H >> 2);
    this.brightRT.setSize(bw, bh);
    this.blurRT.setSize(bw, bh);
    this.brightMat.uniforms.uTexel.value.set(0.5 / W, 0.5 / H);
    this.compMat.uniforms.uTexel.value.set(1 / W, 1 / H);
  }

  render(scene, camera, time) {
    const r = this.renderer;
    if (!this.enabled) {
      r.setRenderTarget(null);
      r.render(scene, camera);
      return;
    }
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(scene, camera);

    this.brightMat.uniforms.tSrc.value = this.sceneRT.texture;
    this.brightPass.render(r, this.brightRT);

    const bw = this.brightRT.width, bh = this.brightRT.height;
    this.blurMat.uniforms.tSrc.value = this.brightRT.texture;
    this.blurMat.uniforms.uDir.value.set(1 / bw, 0);
    this.blurPass.render(r, this.blurRT);

    this.blurMat.uniforms.tSrc.value = this.blurRT.texture;
    this.blurMat.uniforms.uDir.value.set(0, 1 / bh);
    this.blurPass.render(r, this.brightRT);

    this.compMat.uniforms.tBloom.value = this.brightRT.texture;
    this.compMat.uniforms.uTime.value = time;
    this.compPass.render(r, null);
  }

  dispose() {
    this.sceneRT.dispose(); this.brightRT.dispose(); this.blurRT.dispose();
    this.brightPass.dispose(); this.blurPass.dispose(); this.compPass.dispose();
  }
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main(){
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;
