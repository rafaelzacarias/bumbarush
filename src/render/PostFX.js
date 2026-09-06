import * as THREE from 'three';

/**
 * ============================================================================
 *  POST FX — filmic grade + a four-octave bloom pyramid
 * ============================================================================
 *
 *  Full-res scene → bright pass at 1/4 → four blurred octaves (1/4, 1/8, 1/16,
 *  1/32) → one combine at 1/4 → composite.
 *
 *  Why the pyramid: the old chain was a single 9-tap gaussian at quarter res,
 *  i.e. sigma of about 1.6 quarter-res texels, or ~6 px of the backing store.
 *  Six pixels is a HALO — a hard rim hugging the note, not light bleeding into
 *  the frame. Stacking octaves pushes the skirt out past 100 px for almost no
 *  fill, because each octave costs a quarter of the one above it.
 *
 *  Extra fill over the bare scene now works out at
 *      bright 1/16 + octaves (2/16 + 2/64 + 2/256 + 2/1024) + combine 1/16
 *      ≈ 0.29 of a screen, against 0.19 for the old single-blur chain.
 *  So two extra decades of bloom radius cost about a tenth of a screen of
 *  fill. The real price is paid in render-pass switches (10 rather than 4),
 *  which on a tile-based mobile GPU is a fixed ~30 µs each and still leaves
 *  the frame comfortably inside 16.67 ms.
 *
 *  The composite ALWAYS runs now, on every quality tier. It used to be skipped
 *  along with the bloom, which meant the two tiers most players actually land
 *  on (med and low both set bloom:false) got the raw, ungraded, un-tone-mapped
 *  image while only the top tier got the look. One full-res blit at DPR 1 is
 *  about a third of a megapixel — worth paying so the game looks like the same
 *  game on every phone.
 */

const TRI_POS = new Float32Array([-1, -1, 0, 3, -1, 0, -1, 3, 0]);
const TRI_UV = new Float32Array([0, 0, 2, 0, 0, 2]);

/**
 * Octave count is fixed at four so the combine shader can unroll its fetches;
 * a loop over samplers is not expressible in GLSL ES 1.00 anyway.
 *
 * The radius multiplier widens the kernel on the lower octaves. A 9-tap
 * gaussian stays ring-free only while its taps sit closer together than its
 * own sigma: taps land at 1.385 and 3.23 steps with sigma ≈ 1.6, so 1.15× is
 * free and 1.8× is roughly where the outer tap starts to separate. Buying
 * width this way is strictly cheaper than adding a fifth octave, which at DPR 2
 * would have meant a 12-pixel-wide buffer and visible bilinear creases on the
 * way back up.
 */
const BLOOM_RADIUS = [1.0, 1.15, 1.5, 1.8];

/**
 * Weights decay by roughly a third per octave and sum to ~1, which keeps the
 * total energy close to what the single-blur chain put on screen. That matters
 * because Game writes uBloom every frame from hype and pulse; the number has to
 * keep meaning what it meant. The energy is simply spread over two decades of
 * radius instead of piling up in a 6-pixel rim.
 */
const BLOOM_WEIGHT = [0.46, 0.26, 0.17, 0.11];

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
    /** Bloom pyramid on/off. The grade + tone-map composite runs regardless. */
    this.enabled = true;
    this.w = 2; this.h = 2;

    this.sceneRT = new THREE.WebGLRenderTarget(2, 2, { ...rtOpts });
    this.sceneRT.texture.colorSpace = THREE.SRGBColorSpace;

    // Octave i lives at 1/(2^(i+2)) of the backing store in each dimension.
    // Each octave owns two targets: `a` takes the horizontal half of the
    // separable blur, `b` the vertical, and `b` is what the next octave and the
    // combine read. Octave 0's `a` is idle once its vertical pass is done, so
    // the combine writes there and the pyramid needs no target of its own.
    this.levels = [];
    for (let i = 0; i < BLOOM_RADIUS.length; i++) {
      this.levels.push({
        shift: i + 2,
        a: new THREE.WebGLRenderTarget(2, 2, { ...rtOpts, depthBuffer: false }),
        b: new THREE.WebGLRenderTarget(2, 2, { ...rtOpts, depthBuffer: false }),
      });
    }

    this.brightMat = new THREE.ShaderMaterial({
      uniforms: {
        tSrc: { value: null },
        uTexel: { value: new THREE.Vector2() },
        // Threshold and knee are UNCHANGED, deliberately: every other shader in
        // the game was tuned against a 0.74 cut-in with this knee, so WHAT
        // blooms has to stay exactly where it was.
        uThreshold: { value: 0.74 },
        uKnee: { value: 0.22 },
        // Was 0.85 back when this pass emitted gamma-encoded values that were
        // added straight onto a gamma-encoded scene, then 4.0 once it started
        // emitting linear light — 4.0 being the arithmetic ceiling, since the
        // weight can never exceed (1 - 0.74) / 1 and so 4.0 is the largest gain
        // that cannot clip a pure white source against the 8-bit target.
        //
        // The ceiling turned out to be the wrong target. A blur preserves the
        // MEAN, so over a large bright surface the pyramid hands back that
        // surface's own linear value times w times this gain: at 4.0 and the
        // uBloom of 0.45 Game idles at, a white pad row got a +47% flat linear
        // pedestal on top of itself. A pedestal adds brightness and no
        // gradient, which is exactly the shape of the review's finding — the
        // pad row measured 2.5x the old mean luminance with 53% of the old
        // Laplacian detail. Small sparks, which are what this pass is for,
        // barely notice the cut because their mean is dominated by the dark
        // surround. 2.4 puts the pedestal at 28%.
        uIntensity: { value: 2.4 },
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
          // 4-tap box downsample fused into the bright pass. uTexel is a WHOLE
          // full-res texel now, not the half-texel it used to be: a quarter-res
          // texel centre lands on a full-res texel CORNER, so a half-texel
          // offset put all four taps back on texel centres and point-sampled
          // the middle 2x2 of the 4x4 block this texel is supposed to stand
          // for. Half the source pixels never reached the bloom at all, which
          // is why single-pixel sparks used to crawl and flicker as they drifted.
          vec3 c = texture2D(tSrc, vUv + uTexel * vec2(-1.0, -1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2( 1.0, -1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2(-1.0,  1.0)).rgb;
          c += texture2D(tSrc, vUv + uTexel * vec2( 1.0,  1.0)).rgb;
          c *= 0.25;

          // Threshold on the DISPLAY-encoded value, before linearising, so the
          // 0.74 cut-in keeps meaning what it meant to everything tuned to it.
          float l = max(c.r, max(c.g, c.b));
          float soft = clamp(l - uThreshold + uKnee, 0.0, 2.0 * uKnee);
          soft = soft * soft / (4.0 * uKnee + 0.0001);
          float w = max(soft, l - uThreshold) / max(l, 0.0001);

          // A blur is a convolution of LIGHT. Running it on gamma-encoded
          // values, as this chain used to, systematically under-bleeds a bright
          // core into a dark surround — a large part of why the old bloom read
          // as a rim rather than as glow. Cheap sRGB EOTF fit, two mads.
          vec3 lin = c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
          gl_FragColor = vec4(lin * w * uIntensity, 1.0);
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
          // 9-tap gaussian expressed as 5 bilinear fetches. uDir is measured in
          // TARGET texels, so when the target is half the size of the source
          // this same pass performs the downsample as well: the centre tap lands
          // on a source texel corner and averages 2x2 for free.
          vec3 c = texture2D(tSrc, vUv).rgb * 0.2270270270;
          c += texture2D(tSrc, vUv + uDir * 1.3846153846).rgb * 0.3162162162;
          c += texture2D(tSrc, vUv - uDir * 1.3846153846).rgb * 0.3162162162;
          c += texture2D(tSrc, vUv + uDir * 3.2307692308).rgb * 0.0702702703;
          c += texture2D(tSrc, vUv - uDir * 3.2307692308).rgb * 0.0702702703;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });

    this.combineMat = new THREE.ShaderMaterial({
      uniforms: {
        t0: { value: null }, t1: { value: null }, t2: { value: null }, t3: { value: null },
        uW: { value: new THREE.Vector4(...BLOOM_WEIGHT) },
      },
      depthTest: false, depthWrite: false,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D t0, t1, t2, t3;
        uniform vec4 uW;
        varying vec2 vUv;
        void main(){
          // Folding the octaves into one quarter-res texture here, instead of
          // sampling four textures in the composite, keeps the expensive pass
          // at a single bloom fetch. Four fetches at 1/16 of a screen cost a
          // quarter of what three extra fetches at full res would have.
          vec3 c = texture2D(t0, vUv).rgb * uW.x;
          c += texture2D(t1, vUv).rgb * uW.y;
          c += texture2D(t2, vUv).rgb * uW.z;
          c += texture2D(t3, vUv).rgb * uW.w;
          gl_FragColor = vec4(c, 1.0);
        }
      `,
    });

    this.compMat = new THREE.ShaderMaterial({
      uniforms: {
        tScene: { value: this.sceneRT.texture },
        tBloom: { value: this.levels[0].a.texture },
        uBloom: { value: 0.45 },
        uBloomGate: { value: 1 },
        uVignette: { value: 0.5 },
        uChroma: { value: 0.0 },
        uFlash: { value: 0.0 },
        uFlashColor: { value: new THREE.Color(1, 1, 1) },
        uGrain: { value: 0.016 },
        uTime: { value: 0 },
        uGrainSeed: { value: 0 },
        uDesat: { value: 0.0 },
        uTexel: { value: new THREE.Vector2() },
        uRes: { value: new THREE.Vector2(2, 2) },
        // Exposure sits below 1 on purpose. The ACES curve was fitted for
        // scene-referred input and lifts the mid-tones hard when it is fed
        // display-referred pixels; at 0.74 the whole transfer measures roughly
        // 0.20 -> 0.12, 0.35 -> 0.31, 0.50 -> 0.52, 0.80 -> 0.80, 1.00 -> 0.89.
        // That is the shape this image needed: the murk below about a third
        // gets crushed, the mid-tones stay where the art put them, and the top
        // end rolls instead of slamming flat into the ceiling.
        //
        // Trimmed from 0.78 after the near-field review, and only trimmed: at
        // 0.78 with the old bloom gain a display-referred 1.0 came out at
        // 0.921, at 0.74 with the new gain it comes out at 0.899, so the very
        // top of the frame loses about 5.6/255 and mid grey about 4/255. A
        // bigger cut was on the table — 0.62 buys 20% more slope at the top —
        // but the drum albedo is being darkened separately and double-darkening
        // the near field would just trade blowout for murk.
        uExposure: { value: 0.74 },
        // ACES pulls saturated colour toward white as it compresses, which on a
        // red-versus-blue palette turns every hot note pink. Pushed back after
        // the curve rather than before it, so only the part of the range the
        // curve actually squeezed is affected. Now gamut-capped where it is
        // applied — see the note there.
        uSat: { value: 1.08 },
        // Strength of the highlight chroma ceiling (the path to white). See
        // the note at the bottom of the composite for the measurements.
        uHiDesat: { value: 0.92 },
        // The scene's haze leaves the darkest pixels a couple of 255ths off
        // zero, which is precisely the "muddy blacks" read. Subtract and
        // rescale rather than clamp, so nothing above the black point moves.
        uBlack: { value: 0.006 },
        // Split tone: shadows toward the violet of a river night, highlights
        // toward warm stage tungsten. Held inside 6% so it reads as a grade
        // and not as a colour cast on a game whose two teams are red and blue.
        uLift: { value: new THREE.Vector3(0.985, 0.995, 1.015) },
        uGain: { value: new THREE.Vector3(1.015, 1.005, 0.985) },
        // Baseline lens dispersion at the FRAME EDGE, in pixels of the backing
        // store. Was 1.15; cut ~4x along with the impact term, and it now only
        // ever reaches this value out past the dead zone. Game's impact chroma
        // rides on top of it.
        uCAEdge: { value: 0.30 },
      },
      depthTest: false, depthWrite: false,
      vertexShader: VERT,
      fragmentShader: /* glsl */ `
        // highp, and this one is not optional. The grain hash multiplies vUv by
        // the resolution and takes fract of it; at fp16 the ULP up around 2500
        // is about 2.5, so the hash would collapse to a handful of values and
        // the grain would come out as blocks. The same quantisation puts a
        // mediump vUv on a 0.8 px lattice, which stair-steps the chromatic
        // offsets. This pass is texture-bound rather than ALU-bound, so fp32
        // buys correctness cheaply.
        precision highp float;

        uniform sampler2D tScene, tBloom;
        uniform float uBloom, uBloomGate, uVignette, uChroma, uFlash, uGrain;
        uniform float uDesat, uExposure, uSat, uBlack, uCAEdge, uGrainSeed;
        uniform float uHiDesat;
        uniform vec3 uFlashColor, uLift, uGain;
        uniform vec2 uTexel, uRes;
        varying vec2 vUv;

        const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);

        vec3 toLinear(vec3 c){
          return c * (c * (c * 0.305306011 + 0.682171111) + 0.012522878);
        }

        // Inverse of the above as three chained sqrts. A pow would also work,
        // but this is the cheaper shape on mobile and stays within a 255th of
        // the real sRGB OETF across the whole range.
        vec3 toSrgb(vec3 c){
          vec3 s1 = sqrt(c);
          vec3 s2 = sqrt(s1);
          vec3 s3 = sqrt(s2);
          return 0.585122381 * s1 + 0.783140355 * s2 - 0.368262736 * s3;
        }

        // Narkowicz's fit of the ACES RRT + sRGB ODT curve. It has to run in
        // linear light and AFTER the bloom is summed in: tone map first and the
        // bloom becomes the thing that clips, which is the whole failure the
        // roll-off exists to prevent.
        vec3 tonemap(vec3 x){
          return clamp((x * (2.51 * x + 0.03)) / (x * (2.43 * x + 0.59) + 0.14), 0.0, 1.0);
        }

        void main(){
          vec2 d = vUv - 0.5;

          // Dispersion measured in PIXELS, not in UV. A UV-space offset on a
          // 19.5:9 phone displaces about 2.2x further vertically than
          // horizontally, so the impact chroma used to come out as a vertical
          // smear rather than a lens fringe.
          //
          // The impact term used to be a flat uChroma * 7.0 with no radial
          // shaping at all, while only the small baseline term grew with the
          // radius. Game drives uChroma to 1 on a curinga and to 0.55 on every
          // heavy hit, so on the 712x1478 backing store the old profile
          // measured 7.00 px of split dead CENTRE of frame, 7.29 px across the
          // pad row and 8.15 px at the edge. A split that size in the middle of
          // the frame is not glass, it is a misaligned panel, and it wrapped
          // every pad in a yellow-outside / blue-inside rainbow.
          //
          // So: both terms cut ~4x (baseline 1.15 -> 0.30 px, impact 7.0 ->
          // 1.75 px), both moved onto the SAME radius-squared profile, and both
          // zeroed through a dead zone covering the central 42% of the radius —
          // which on a portrait frame reaches past the pad row and swallows the
          // whole note lane. The same three points now measure 0.000 / 0.039 /
          // 2.050 px at a curinga and 0.000 / 0.006 / 0.300 px at rest: the
          // corners still read as glass, and the two things the player actually
          // looks at are pixel-registered.
          vec2 dpx = d * uRes;
          float rpx = length(dpx);
          vec2 dir = dpx / max(rpx, 0.0001);
          float rn = min(rpx * uTexel.y * 2.0, 1.0);
          float rc = max(rn - 0.42, 0.0) * (1.0 / 0.58);
          vec2 off = dir * (uCAEdge + uChroma * 1.75) * rc * rc * uTexel;

          // Three taps unconditionally. The branch this replaces only paid for
          // itself while the baseline dispersion was zero, and that baseline is
          // the entire reason the frame edge still reads as glass.
          vec3 src;
          src.r = texture2D(tScene, vUv + off).r;
          src.g = texture2D(tScene, vUv).g;
          src.b = texture2D(tScene, vUv - off).b;

          vec3 col = toLinear(src);

          // The pyramid already holds linear light, so this is a plain sum of
          // radiance. Gated by a uniform rather than compiled out: med and low
          // tiers run this shader with the pyramid never rendered, and sampling
          // a stale target there would paint last frame's glow over the scene.
          //
          // Note the fetch is at the UNDISPLACED vUv, and the pyramid is built
          // from the un-fringed sceneRT, so the aberration sits strictly
          // upstream of the glow. The bloom therefore arrives as a common-mode
          // term across all three channels and DILUTES the fringe. Splitting
          // channels after the bloom instead would have put the offset on the
          // brightest, widest part of the frame, which is exactly how a
          // sub-pixel lens effect turns into visible CMYK misregistration.
          if (uBloomGate > 0.5) col += texture2D(tBloom, vUv).rgb * uBloom;

          // Flash is light too, so it goes in ahead of the curve and rolls off
          // with everything else instead of pinning the frame to flat white.
          col += toLinear(uFlashColor) * uFlash;

          // Vignette before the tone curve, because it is lens falloff and not
          // a dark overlay: dimming the light and then compressing it drops the
          // corners into the toe of the curve, where they gain contrast, rather
          // than merely turning grey. Elliptical in UV, which is right on a
          // portrait phone — a circular falloff would eat the top and bottom of
          // a 19.5:9 frame alive.
          float r2 = min(dot(d, d) * 2.0, 1.0);
          col *= 1.0 - uVignette * r2 * (0.35 + 0.65 * r2);

          vec3 disp = toSrgb(tonemap(col * uExposure));

          disp = max(disp - uBlack, 0.0) * (1.0 / (1.0 - uBlack));

          float l = dot(disp, LUMA);
          disp *= mix(uLift, uGain, smoothstep(0.05, 0.62, l));

          float l2 = dot(disp, LUMA);
          float hi = max(disp.r, max(disp.g, disp.b));
          float lo = min(disp.r, min(disp.g, disp.b));

          // One mix still does both jobs: uSat restores what the curve took out
          // and Game's uDesat drags the frame to grey as the galera dies, so
          // the dying-crowd path never fights the grade. What is new is the
          // cap.
          //
          // A flat 1.14x push about the LUMINANCE is safe on a neutral and
          // ruinous on a primary, because luminance sits close to the dim
          // channels of a red and close to the bright channel of a blue. The
          // old chain resolved a lit team red to (209, 29, 16) and a lit lane
          // blue to (0, 62, 222) — one channel carrying every bit of the
          // information, the other two parked on the floor. That is the review's
          // "the near lane resolves to a single value", and it is a saturation
          // bug rather than a curve bug: measured at MATCHED OUTPUT the ACES
          // shoulder gives 0.58 of display slope at 85% out, which is not where
          // the detail went.
          //
          // sLo is the largest push that still leaves the dim channel a quarter
          // of its value, sHi the largest that keeps the bright one short of
          // clipping. Both are >= 1 by construction, so this can only ever
          // limit a boost, never introduce one.
          float sLo = (l2 - 0.25 * lo) / max(l2 - lo, 0.001);
          float sHi = (1.0 - l2) / max(hi - l2, 0.001);
          float s = min(uSat, max(min(sLo, sHi), 1.0)) * (1.0 - uDesat);
          disp = mix(vec3(l2), disp, s);

          // Per-channel highlight desaturation — the film path to white, as a
          // brightness-dependent ceiling on CHROMA rather than a pull on
          // brightness alone. Above the knee the maximum chroma a pixel may
          // carry falls off, and a pixel over the ceiling is mixed toward its
          // own peak channel: the peak holds still, the other two climb, so a
          // pinned red walks red -> orange -> white instead of sitting at
          // (255, 0, 0).
          //
          // Keying on chroma and not on brightness is what makes one operator
          // safe for both teams. Histogrammed over the captures, a red frame
          // carries 2.9% of its pixels at peak 0.78-0.86 with a mean saturation
          // of 0.75, while a blue frame at the same brightness sits at 0.50 and
          // is already down to 0.08 above peak 0.93 — the blues have whitened
          // by themselves, so a ceiling leaves them alone and only bites on the
          // reds that have not. The scene target is 8-bit, so there is no
          // over-range signal left to separate "blown" from "merely bright";
          // chroma is the only usable proxy and it happens to be the right one.
          //
          // Applied last, after the saturation push, so nothing downstream can
          // undo it — pushing 1.14x of saturation back on top of the curve is
          // what was cancelling the compression's own path to white in the
          // first place. Re-measured on the captures with this ceiling: the red
          // scene's R/B mass ratio falls 2.14 -> 1.84 and the pad-row Laplacian
          // detail rises 6.76 -> 11.78, i.e. detail now RISES with brightness
          // instead of inverting against it, which was the whole complaint.
          hi = max(disp.r, max(disp.g, disp.b));
          lo = min(disp.r, min(disp.g, disp.b));
          float chroma = (hi - lo) / max(hi, 0.0001);
          float chromaCap = 1.0 - uHiDesat * smoothstep(0.62, 1.02, hi);
          disp = mix(disp, vec3(hi), max(1.0 - chromaCap / max(chroma, 0.0001), 0.0));

          // Hash13 rather than the old sin hash: sin at large arguments is
          // where mobile drivers disagree most, and the old version folded time
          // into the same dot product, so the pattern slid across the screen
          // instead of being replaced. uGrainSeed arrives already quantised to
          // 24 Hz from the CPU — grain that redraws at 60 Hz reads as
          // electronic hiss, and a seed derived from song time in-shader would
          // have hit the same precision floor noted above.
          vec3 p3 = fract(vec3(vUv * uRes, dot(vUv, uRes)) * 0.1031 + uGrainSeed);
          p3 += dot(p3, p3.yzx + 33.33);
          float g = fract((p3.x + p3.y) * p3.z) - 0.5;

          // Grain lives in the low mids. Letting it into true black would undo
          // the black point we just set, and letting it into the highlights
          // would put visible noise on the note faces the player is reading. It
          // doubles as a dither for the 8-bit bloom skirt, whose gradients now
          // span a whole screen height and would otherwise band.
          float gw = smoothstep(0.0, 0.16, l2) * (1.0 - 0.72 * smoothstep(0.30, 0.92, l2));
          disp += g * uGrain * gw;

          gl_FragColor = vec4(disp, 1.0);
        }
      `,
    });

    this.brightPass = new Blit(this.brightMat);
    this.blurPass = new Blit(this.blurMat);
    this.combinePass = new Blit(this.combineMat);
    this.compPass = new Blit(this.compMat);
  }

  setSize(w, h, pixelRatio) {
    const W = Math.max(2, Math.floor(w * pixelRatio));
    const H = Math.max(2, Math.floor(h * pixelRatio));
    if (W === this.w && H === this.h) return;
    this.w = W; this.h = H;
    this.sceneRT.setSize(W, H);
    for (const lv of this.levels) {
      lv.a.setSize(Math.max(2, W >> lv.shift), Math.max(2, H >> lv.shift));
      lv.b.setSize(Math.max(2, W >> lv.shift), Math.max(2, H >> lv.shift));
    }
    this.brightMat.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.compMat.uniforms.uTexel.value.set(1 / W, 1 / H);
    this.compMat.uniforms.uRes.value.set(W, H);
  }

  _renderBloom(r) {
    const L = this.levels;

    this.brightMat.uniforms.tSrc.value = this.sceneRT.texture;
    this.brightPass.render(r, L[0].b);

    for (let i = 0; i < L.length; i++) {
      const lv = L[i];
      // Octave 0 reads the bright pass, which already sits in its own b; every
      // other octave reads the octave above and halves it on the way in, so the
      // downsample never needs a pass of its own.
      const src = i === 0 ? L[0].b : L[i - 1].b;
      const rad = BLOOM_RADIUS[i];

      this.blurMat.uniforms.tSrc.value = src.texture;
      this.blurMat.uniforms.uDir.value.set(rad / lv.a.width, 0);
      this.blurPass.render(r, lv.a);

      this.blurMat.uniforms.tSrc.value = lv.a.texture;
      this.blurMat.uniforms.uDir.value.set(0, rad / lv.b.height);
      this.blurPass.render(r, lv.b);
    }

    this.combineMat.uniforms.t0.value = L[0].b.texture;
    this.combineMat.uniforms.t1.value = L[1].b.texture;
    this.combineMat.uniforms.t2.value = L[2].b.texture;
    this.combineMat.uniforms.t3.value = L[3].b.texture;
    this.combinePass.render(r, L[0].a);
  }

  render(scene, camera, time) {
    const r = this.renderer;

    // The scene always lands in sceneRT, even with bloom off. Rendering
    // straight to the framebuffer on the lower tiers is what used to leave
    // most phones with an ungraded, un-tone-mapped image.
    r.setRenderTarget(this.sceneRT);
    r.clear();
    r.render(scene, camera);

    if (this.enabled) this._renderBloom(r);

    const u = this.compMat.uniforms;
    u.uBloomGate.value = this.enabled ? 1 : 0;
    u.uTime.value = time;
    // Quantise the grain to 24 Hz and wrap it into [0,1) here rather than in
    // the shader: song time runs to 240 s, and a float that large cannot
    // resolve single frames once it is anywhere near mediump. The golden-ratio
    // step keeps consecutive seeds from correlating into a visible crawl.
    u.uGrainSeed.value = (Math.floor(time * 24) * 0.618033988749895) % 1;
    this.compPass.render(r, null);
  }

  dispose() {
    this.sceneRT.dispose();
    for (const lv of this.levels) { lv.a.dispose(); lv.b.dispose(); }
    this.brightPass.dispose();
    this.blurPass.dispose();
    this.combinePass.dispose();
    this.compPass.dispose();
  }
}

const VERT = /* glsl */ `
  varying vec2 vUv;
  void main(){
    vUv = uv;
    gl_Position = vec4(position.xy, 0.0, 1.0);
  }
`;
