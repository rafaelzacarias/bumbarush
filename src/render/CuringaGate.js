import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import { JUDGE_Z, BATERIA_JUDGE_Z, FAR_Z, NEAR_Z, highwayWidth } from './layout.js';

/**
 * ============================================================================
 *  CURINGA GATE — the wildcard cue, painted on the road
 * ============================================================================
 *
 *  The pads live on the right rail, in peripheral vision, and they only start
 *  glowing 1.25 s before the cue. That is enough to react to and not enough to
 *  prepare for, which is why the wildcards were easy to miss entirely: nothing
 *  about them was ever in the place the player is actually looking.
 *
 *  So the cue is also a gate across the highway. It scrolls in from the horizon
 *  like everything else, carries the glyph of the pad it wants, and crosses the
 *  judgment line at the exact instant the window opens. By then the player has
 *  had the whole length of the road to see it coming.
 *
 *  Position is derived on the GPU from (cueTime − songTime) × speed, the same
 *  expression Notes uses and reading the same uSongTime, so the gate cannot
 *  drift out of step with either the notes or the judge.
 */

/**
 * Depth of the quad along the track. Wider than the bar it paints: the strip
 * past GATE_BAR carries nothing but the gate's own contact shadow, and without
 * somewhere for that shadow to fall the cue floats over the road and reads as
 * a HUD overlay pasted on the track rather than a thing standing on it.
 */
const GATE_L = 6.2;

/** Where the gold bar ends, as a fraction of the quad. 2.5 units either side. */
const GATE_BAR = 2.5 / GATE_L;

/**
 * The road is seen from about 28° above, so anything painted flat on it arrives
 * squashed along the track. The glyph is stretched to compensate, for the same
 * reason and by roughly the same amount as the drum heads at the judgment line.
 */
const GLYPH_STRETCH = 1.5;

/**
 * Glyph space is pinned to this many world units rather than to GATE_L, so the
 * quad can be lengthened to make room for the shadow without the glyph growing
 * with it. It is the old gate length: the shapes were tuned against it.
 */
const GLYPH_UNIT = 5.0;

export class CuringaGate {
  constructor(theme, lanes = 4) {
    this.count = 0;
    this._dirty = false;
    this.width = highwayWidth(lanes);

    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uSpeed: { value: 27 },
      uJudgeZ: { value: JUDGE_Z },
      uFarZ: { value: FAR_Z - 6 },
      uNearZ: { value: NEAR_Z },
      uWidth: { value: this.width },
      uLen: { value: GATE_L },
      uGold: { value: new THREE.Color(0xffce4d) },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aFx;
        attribute float aWin;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ;
        // highp in both stages: the fragment declares "precision mediump float",
        // and GLSL refuses to link a program whose uniform precisions disagree.
        // Same trap BEND_CHUNK documents for uSongTime.
        uniform highp float uWidth, uLen;
        varying vec2 vUv;
        varying float vFx, vRel, vWin, vFade, vPop;
        void main(){
          vUv = uv; vFx = aFx; vWin = aWin;

          float rel = aTime - uSongTime;
          vRel = rel;
          float z = uJudgeZ - rel * uSpeed;

          // Spending the cue consumes the gate: it blows open at the judgment
          // line rather than sliding on past, which would read as a cue still
          // waiting to be played.
          float pop = 0.0;
          float alive = 1.0;
          if (aState.x > 0.5) {
            pop = clamp((uSongTime - aState.y) / 0.3, 0.0, 1.0);
            alive = 1.0 - step(0.999, pop);
            z = uJudgeZ;
          }
          alive *= step(uFarZ, z) * step(z, uNearZ);
          if (alive < 0.5) {
            vPop = 0.0; vFade = 0.0;
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
          vPop = pop;

          vec3 p = position;
          p.x *= uWidth * alive;
          p.z *= uLen * (1.0 + pop * 0.7) * alive;
          p.z += z;
          p.y += 0.045;                      // on the road, under the notes

          float dist = clamp(-z / 82.0, 0.0, 1.0);
          // Reaches full strength almost immediately after spawning. The whole
          // point of the gate is the warning, so the far end of the road is
          // where it has to be legible, not where it is allowed to be faint.
          vFade = (1.0 - pop) * smoothstep(0.0, 0.05, 1.0 - dist);

          /* ...and then it has to LEAVE, which it never did. There was no near
             falloff of any kind: the gate held full strength from the judgment
             line all the way to uNearZ, by which point the quad is most of the
             screen, and an art review named the result the single worst element
             in the game - "the bottom fifth is a blown yellow-olive mass ...
             sitting between the camera and the game like a thumb over the lens".

             Both ends of the ramp are pinned by something that is not allowed
             to move. It may not begin any earlier than 2.2 units past the line:
             the cue scores for +/-0.20 s and the road runs at 27 units a
             second, so the gate is still marking a live window out to 5.4, and
             starting the ramp at 2.2 leaves the far half of the plate - the
             half the player is actually reading, since the glyph sits at the
             quad's centre - at full strength for all of it. It has to reach
             ZERO by uNearZ = 6, because that is where the instance is culled,
             so the ramp also retires a hard pop that was there before.

             Driven by the FRAGMENT's own z rather than the instance's, so the
             near edge dissolves progressively into the dead zone instead of the
             whole bar sliding out as a rectangle. */
          vFade *= 1.0 - smoothstep(2.2, 6.0, p.z - uJudgeZ);

          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uGold;
        uniform highp float uWidth, uLen;
        varying vec2 vUv;
        varying float vFx, vRel, vWin, vFade, vPop;

        /* Signed distance to whichever pad glyph this cue wants. Pulled out of
           main so it can be sampled twice: once where it is, and once pushed
           down-key, which is the shadow it drops on the plate. Two samples of
           one field is the whole emboss - no extra pass, no normal map. */
        float bmGateGlyph(vec2 g, float fx){
          float r = 0.30;
          float dApito = max(length(g) - r, -g.x - 0.02);          // half disc  = ◗
          float dGalera = abs(g.x) + abs(g.y) - r * 1.12;          // diamond    = ◆
          return mix(dApito, dGalera, step(0.5, fx));
        }

        void main(){
          float ax = vUv.x - 0.5;            // across the road
          float az = vUv.y - 0.5;            // along it; +uv.y is away from the player, i.e. up-screen
          float ad = abs(az);

          /* The plate stops well inside the quad; everything past it is the
             room its shadow needs. */
          float bar = ${GATE_BAR.toFixed(3)};
          float plate = smoothstep(bar, bar - 0.030, ad);
          float inset = bar - ad;            // distance in from the plate's long edge

          /* Glyph space: isotropic in world units, then stretched along the
             track to undo the camera's foreshortening, and pinned to a fixed
             world scale so lengthening the quad cannot resize the mark. The
             shapes are the ones printed on the pads, so the gate names the pad
             it wants without a word of text. */
          vec2 g = vec2(ax * uWidth, az * uLen / ${GLYPH_STRETCH.toFixed(2)}) / ${GLYPH_UNIT.toFixed(1)};
          float d = bmGateGlyph(g, vFx);
          // The key light is the same one the drum heads use: upper left of the
          // screen. Four heads and a gate lit from different lamps is the kind
          // of disagreement that reads as flatness without being nameable.
          float dKey = bmGateGlyph(g - vec2(0.030, -0.030), vFx);

          float glyph = smoothstep(0.024, -0.008, d);
          // Where the pushed field is FARTHER out than the original, we are on
          // the up-key face of the stroke: that is the lit bevel, and its
          // opposite is the shadow the mark drops on the gold. Named glyphDrop
          // rather than the obvious word because cast is a reserved keyword in
          // GLSL ES and the compiler refuses it as an identifier.
          float bevel = clamp((dKey - d) * 26.0, 0.0, 1.0) * glyph;
          float glyphDrop = smoothstep(0.026, -0.006, dKey) * (1.0 - glyph);

          /* ---- the plate --------------------------------------------
             Polished metal under a stage lamp shows one long smear down its
             length, never an even fill; the even fill is exactly what made
             this band read as a decal laid over the road. */
          float sweep = smoothstep(0.30, 0.0, abs(az + 0.10));
          sweep = sweep * sweep * (0.72 + 0.34 * sin(ax * 4.0 + vRel * 0.55));

          /* Both long edges are chamfers rather than lines. The one facing the
             key takes a hot lip, the one away from it takes a dark one, and
             that pair is the only thing telling the eye the bar has thickness.
             Neither is masked by the fill: multiplying an edge band by a mask
             that is already falling off at that edge cancels most of it, which
             is how the old rules ended up as faint smudges. */
          float rule = smoothstep(0.045, 0.008, inset) * smoothstep(-0.014, 0.002, inset);
          float lip = smoothstep(0.030, 0.055, inset) * smoothstep(0.125, 0.085, inset);
          float lipKey = mix(0.40, 1.45, step(0.0, az));

          // the gate posts, standing at the rails
          float post = smoothstep(0.38, 0.5, abs(ax)) * plate;
          float postCore = smoothstep(0.455, 0.5, abs(ax)) * plate;

          /* Contact shadow. Thrown down-key, so the near edge carries most of
             it, and tight at the foot before it opens out - a shadow of even
             density all the way round is a drop shadow, not a contact. */
          float skirt = smoothstep(0.5, bar - 0.01, ad) * (1.0 - plate);
          skirt *= mix(1.20, 0.55, smoothstep(-0.10, 0.10, az));

          /* Two separate signals. The first is the anticipation, and it is only
             a modest boost: the gate is already bold at the horizon, because a
             warning that fades in as it arrives is not a warning. The second is
             the window itself, a hard edge rather than a ramp because it marks
             400 ms the player has to hit. */
          float near = 1.0 - clamp(max(vRel, 0.0) / 3.2, 0.0, 1.0);
          float hot = 1.0 - smoothstep(vWin * 0.55, vWin, abs(vRel));
          // spending the cue throws a ring off the bar. It starts at the glyph
          // and is gone by the time it reaches the quad's edge, because the
          // quad is also being stretched underneath it and a ring that outruns
          // its own geometry is a ring that vanishes mid-flight.
          float shock = smoothstep(0.075, 0.0, abs(ad - vPop * 0.48)) * (1.0 - vPop);

          vec3 gold = mix(uGold, vec3(1.0, 0.97, 0.86), max(hot, vPop) * 0.72);

          /* ---- what this is allowed to emit ---------------------------
             uGold is 0xffce4d, which colour management hands the shader as
             (1.00, 0.62, 0.07) LINEAR: the red channel on its own is already
             double the bright pass's cut-in, which is 0.507 in the linear
             values written here since it thresholds after the sRGB encode. The
             old line multiplied that by up to 1.75 and then added 0.55 of white
             bevel, so the plate and the glyph both left here between 1.75 and
             2.30 linear. Measured through exposure / ACES / sRGB that is
             (238, 236, 231) - the review's "two enormous pale-yellow lozenges,
             hard-edged, completely detail-free" - and it sits 0.19 above the
             cut-in over a fifth of the screen, which is the yellow glow box it
             was throwing onto the Curinga rail.

             Gold is a REFLECTOR, not a lamp. The plate is legible because it is
             opaque and covers the road, not because it out-emits it, so the
             radiance drops by about 4x and the opacity below rises to pay for
             it. The fill now lands at 0.19-0.25 linear at the horizon
             (123-144 of 255, saturated gold, nothing near the cut-in), 0.23-0.31
             close in, and 0.34-0.45 for the 400 ms the window is open. */
          vec3 lit = gold * (0.22 + near * 0.05 + hot * 0.12) * (0.86 + 0.28 * sweep);
          /* The mark has to read by VALUE now. It used to be separated from the
             plate by opacity alone - 0.88 alpha against the plate's 0.16 - and
             raising the plate to something that actually covers the road would
             have swallowed it. So the plate is brushed and the glyph is
             polished: 0.39-0.45 linear against 0.19-0.25, which is 40-50 levels
             of display separation at every distance, and still under the cut-in
             except while the window is open. */
          lit += gold * glyph * (0.20 + hot * 0.10);
          // The hairlines keep their gain. They are one or two device pixels
          // wide, so crossing the cut-in there is a glint on an edge rather
          // than a glow box, and it is the only thing on the gate that blooms
          // while the cue is still approaching.
          lit += vec3(1.0, 0.95, 0.80) * (bevel * 0.22 + lip * lipKey * 0.12 + postCore * 0.14);

          /* The plate used to sit at 0.16-0.36 alpha, so the lit road showed
             straight through it and the only way to make the bar read was to
             over-emit - which is exactly the trade that blew it out. Opaque and
             dim reads as metal lying on the road; transparent and bright reads
             as a stain on the lens. Over the near field's own red this lands at
             (166, 96, 30) rather than (231, 214, 78). */
          float aLit = plate * (0.58 + sweep * 0.22)
                     + rule * (0.55 + near * 0.30)
                     + lip * lipKey * (0.34 + near * 0.22)
                     + post * (0.45 + near * 0.30)
                     + glyph * (0.88 + near * 0.12)
                     + bevel * 0.30
                     + shock * 0.55;
          aLit *= (0.85 + hot * 0.45);
          aLit += glyph * hot * 0.30;
          // the glyph's own shadow and the plate's, both pure black
          float aDark = (glyphDrop * 0.55 + skirt * 0.50) * (0.75 + near * 0.25);

          float a = clamp(aLit + aDark, 0.0, 1.0) * vFade;
          if (a < 0.004) discard;

          /* Hand-premultiplied: the dark terms contribute black to a normally
             blended pixel, so the gold has to be weighted by the share of the
             alpha that is actually light. Adding the shadow as a colour instead
             would make it glow gold at low opacity. */
          gl_FragColor = vec4(lit * (aLit / max(aLit + aDark, 1e-4)), a);
        }
      `,
    });

    this.geo = new THREE.BufferGeometry();
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this.mesh = new THREE.Mesh(this.geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;               // over the road, under the notes
  }

  setChart(chart) {
    const cues = chart.curinga || [];
    const n = cues.length;
    this.count = n;
    const vTotal = n * 4;

    const base = new THREE.PlaneGeometry(1, 1, 1, 1);
    base.rotateX(-Math.PI / 2);
    const basePos = base.attributes.position.array;
    const baseUv = base.attributes.uv.array;
    const baseIdx = base.index.array;

    const pos = new Float32Array(vTotal * 3);
    const uv = new Float32Array(vTotal * 2);
    const idx = new Uint16Array(n * 6);
    const aTime = new Float32Array(vTotal);
    const aFx = new Float32Array(vTotal);
    const aWin = new Float32Array(vTotal);
    this._state = new Float32Array(vTotal * 2);

    const FX_ID = { apito: 0, galera: 1 };
    for (let i = 0; i < n; i++) {
      pos.set(basePos, i * 12);
      uv.set(baseUv, i * 8);
      const v0 = i * 4, i6 = i * 6;
      for (let k = 0; k < 6; k++) idx[i6 + k] = v0 + baseIdx[k];
      const time = cues[i].time;
      const fx = FX_ID[cues[i].fx] ?? 0;
      const win = cues[i].window;
      for (let c = 0; c < 4; c++) {
        const v = v0 + c;
        aTime[v] = time;
        aFx[v] = fx;
        aWin[v] = win;
      }
    }
    base.dispose();

    const old = this.geo;
    this.geo = new THREE.BufferGeometry();
    this.geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    this.geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    this.geo.setAttribute('aTime', new THREE.Float32BufferAttribute(aTime, 1));
    this.geo.setAttribute('aFx', new THREE.Float32BufferAttribute(aFx, 1));
    this.geo.setAttribute('aWin', new THREE.Float32BufferAttribute(aWin, 1));
    const stateAttr = new THREE.Float32BufferAttribute(this._state, 2);
    stateAttr.setUsage(THREE.DynamicDrawUsage);
    this.geo.setAttribute('aState', stateAttr);
    this.geo.setIndex(new THREE.BufferAttribute(idx, 1));
    this.geo.instanceCount = n;
    this.geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.mesh.geometry = this.geo;
    this._dirty = false;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    old.dispose();
  }

  setStyle(style) {
    this.uniforms.uJudgeZ.value = style === 'bateria' ? BATERIA_JUDGE_Z : JUDGE_Z;
  }

  /** Blow the gate open — the cue has been spent. */
  consume(index, songTime) {
    if (!this._state || index < 0 || index >= this.count) return;
    const v0 = index * 4 * 2;
    for (let c = 0; c < 4; c++) {
      this._state[v0 + c * 2] = 1;
      this._state[v0 + c * 2 + 1] = songTime;
    }
    if (index < this._dirtyLo) this._dirtyLo = index;
    if (index > this._dirtyHi) this._dirtyHi = index;
    this._dirty = true;
  }

  update(songTime, speed, curveAmp, curveTwist) {
    const u = this.uniforms;
    u.uSongTime.value = songTime;
    u.uSpeed.value = speed;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      const attr = this.geo.attributes.aState;
      if (attr.addUpdateRange && this._dirtyHi >= this._dirtyLo) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(this._dirtyLo * 8, (this._dirtyHi - this._dirtyLo + 1) * 8);
      }
      attr.needsUpdate = true;
      this._dirty = false;
      this._dirtyLo = Infinity;
      this._dirtyHi = -1;
    }
  }

  dispose() {
    this.geo.dispose();
    this.material.dispose();
  }
}
