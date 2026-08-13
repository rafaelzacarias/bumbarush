import * as THREE from 'three';
import { SDF_CHUNK } from './shaders.js';
import { rng } from '../core/MathUtils.js';

/**
 * ============================================================================
 *  ARENA — the Bumbódromo around the highway
 * ============================================================================
 *
 *  Five draw calls total:
 *    1. backdrop  — night sky, light-pollution dome, the far end of the bowl,
 *                   the roof rig and the haze everything dissolves into
 *    2. stands    — the raked concrete banks either side, plus their facade
 *    3. crest     — the railing, banner run and light towers along the top of
 *                   each bank, which is what stops the crowd meeting the sky
 *                   on a clean diagonal
 *    4. crowd     — ~9.8k instanced billboard people, shaded and animated
 *                   entirely in the shader (build, shirts, hats, flags, hop)
 *    5. spotlights— additive volumetric shafts swung from the roof rig
 *
 *  The Bumbódromo is genuinely split in half: red torcida on one side, blue on
 *  the other. Your side is lit and jumping; the rival side is dimmer, and both
 *  react to your Galera meter — because in Parintins the crowd IS the score.
 *
 *  Everything in here is graded against one distance ramp. The old arena had
 *  no depth model at all: the stands multiplied toward black, the crowd kept
 *  full contrast at 100 units and the sky was a band at the horizon, so the
 *  building had no size. Now the stands, the crowd and the far bowl all fade
 *  into theme.haze at the same rate, and the sky is lit from below by the same
 *  floods that light the concrete. That single shared ramp is what makes the
 *  place read as a stadium rather than as three flat layers.
 */

const SD_SEG = ''; // bmSeg now lives in the shared SDF chunk

/**
 * Arena-local GLSL. Everything in here is a precision fix or a shape helper
 * that the shared chunks in shaders.js deliberately do not carry.
 */
const ARENA_CHUNK = /* glsl */ `
// bmHash2/bmNoise in shaders.js take mediump parameters, which is all the
// highway ever needs. The arena does not get away with that. A stadium ring
// 120 units out wants cell counts in the thousands, and fp16 quantises the
// argument of that sin() into steps of tens long before then, so the "noise"
// comes back as flat blocks — the same failure that once made a rib pattern on
// the roof read as rendering damage on a phone. Anything fine-grained in here
// therefore goes through highp copies. The cost is a handful of fp32 ALU in
// shaders that never touch a texture.
highp float bmHashA(highp vec2 p){
  return fract(sin(dot(p, vec2(127.1, 311.7))) * 43758.5453123);
}
highp float bmNoiseA(highp vec2 p){
  highp vec2 i = floor(p), f = fract(p);
  f = f * f * (3.0 - 2.0 * f);
  return mix(mix(bmHashA(i), bmHashA(i + vec2(1.0, 0.0)), f.x),
             mix(bmHashA(i + vec2(0.0, 1.0)), bmHashA(i + vec2(1.0, 1.0)), f.x), f.y);
}

// A window on plain fract(): zero at BOTH ends of the cell, w wide, with soft
// edges. Bands built from a signed fract jump half a cell at the midpoint, and
// that jump lands as a hard step across the whole bank the moment the feature
// is widened with distance to stop it aliasing — which is exactly what every
// terrace row, aisle and truss in here has to do.
float bmBand(float x, float w, float soft){
  float f = fract(x);
  return smoothstep(0.0, soft, f) * smoothstep(w + soft, w, f);
}

// The un-repeated version: one slab between lo and hi. The crest rig is built
// out of these because a railing, a board and a housing are each a ONE-OFF
// feature at an absolute height, and expressing those as a periodic band is
// how you end up with a second copy of the handrail halfway up a mast.
float bmSlab(float x, float lo, float hi, float soft){
  return smoothstep(lo - soft, lo + soft, x) * smoothstep(hi + soft, hi - soft, x);
}

/* Rotate an RGB triple about the achromatic axis — a hue turn, in Rodrigues
   form. The crowd needs a few degrees of hue per person and an HSV round trip
   would cost a pile of min/max and a divide by a chroma that is legitimately
   zero for the white shirts. This is three cheap vector ops, it is continuous
   everywhere, and it does the right thing to the fully saturated primaries the
   boi colours actually are (crowdA is literally 1.0, 0.03, 0.06 in linear).
   The max() is not optional: rotating a primary pushes one channel negative,
   and a negative channel survives all the way to the tone mapper. */
vec3 bmHueTurn(vec3 c, float a){
  const vec3 k = vec3(0.5773503);
  float s = sin(a), t = cos(a);
  return max(vec3(0.0), c * t + cross(k, c) * s + k * dot(k, c) * (1.0 - t));
}
`;

export class Arena {
  constructor(theme, crowdCount = 99999) {
    this.group = new THREE.Group();
    this.theme = theme;
    this.maxCrowd = crowdCount;

    this._buildBackdrop(theme);
    this._buildStands(theme);
    this._buildCrest(theme);
    this._buildCrowd(theme, crowdCount);
    this._buildSpots(theme);
  }

  /* ------------------------------------------------------------------ */
  _buildBackdrop(theme) {
    const geo = new THREE.CylinderGeometry(120, 120, 110, 24, 1, true);
    geo.scale(-1, 1, 1); // render inside faces
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uSky: { value: theme.bg.clone() },
        uHorizon: { value: theme.deep.clone() },
        uMine: { value: theme.crowdA.clone() },
        uRival: { value: theme.crowdB.clone() },
        uFlood: { value: theme.flood.clone() },
        uHaze: { value: theme.haze.clone() },
        uMySide: { value: theme.key === 'garantido' ? -1 : 1 },
        uHazeAmt: { value: 0.55 + theme.hazeStrength },
        uTime: { value: 0 },
        uHype: { value: 0.5 },
        uUnison: { value: 0 },
      },
      side: THREE.FrontSide,
      depthWrite: false,
      fog: false,
      vertexShader: /* glsl */ `
        // vUv is highp on purpose. This cylinder is 754 units around and the
        // camera only ever sees about a tenth of it, so a mediump varying
        // quantises into four-pixel blocks across the screen — which is what
        // the old roof detail was actually moiréing against.
        varying highp vec2 vUv;
        void main(){
          vUv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${ARENA_CHUNK}
        uniform vec3 uSky, uHorizon, uMine, uRival, uFlood, uHaze;
        uniform highp float uTime;
        uniform float uHype, uMySide, uHazeAmt, uUnison;
        varying highp vec2 vUv;

        void main(){
          highp float u = vUv.x;
          float h = clamp(vUv.y, 0.0, 1.0);

          // Where the camera's own height plane cuts this cylinder. Every band
          // below is placed against it, so nudging this one number moves the
          // whole far end of the building together.
          const float HOR = 0.352;

          /* The far bowl has to be the SAME colour on the same side as the
             bank in front of it, and it was not: the backdrop split by raw
             uv.x while the stands split by uMySide, so the stadium changed
             sides halfway to the horizon. u < 0.5 is screen-left, which is the
             bank whose aSide is -1, hence the sign. */
          float sideSign = 1.0 - 2.0 * smoothstep(-0.22, 0.22, sin(u * 6.2831853));
          float mine = clamp(sideSign * uMySide * 0.5 + 0.5, 0.0, 1.0);
          vec3 torcida = mix(uRival, uMine, mine);
          float lift = uHype + uUnison * 0.5;

          /* ---- sky ------------------------------------------------------
             A clear ramp is the giveaway of a cheap backdrop. Parintins in
             June is humid, so there is always low cloud over the arena, and
             that cloud is lit from BELOW by the building — which is also how
             the sky gets any colour at all at night. */
          vec3 col = mix(uHorizon, uSky, pow(smoothstep(HOR, 1.0, h), 1.4));

          highp vec2 cl = vec2(u * 26.0 + uTime * 0.010, h * 7.0);
          float cloud = bmNoiseA(cl) * 0.66 + bmNoiseA(cl * 2.07 + 11.0) * 0.34;
          cloud = smoothstep(0.40, 0.86, cloud);
          float lowLit = smoothstep(0.98, HOR + 0.02, h);
          col += mix(uHaze, torcida, 0.5) * cloud * lowLit * (0.16 + lift * 0.24);

          // The dome of spill the building throws into that cloud. This is the
          // one term that stops the top of the frame being pure black.
          float dome = pow(smoothstep(0.95, HOR, h), 2.2);
          col += mix(torcida, uFlood, 0.40) * dome * (0.050 + lift * 0.085) * uHazeAmt;

          // Stars, before anything bright, so the spill washes them out the way
          // it really does over a lit stadium.
          float st = bmNoiseA(vUv * vec2(220.0, 96.0));
          float twk = 0.55 + 0.45 * sin(uTime * 2.1 + st * 90.0);
          col += vec3(0.76, 0.83, 1.0) * step(0.9865, st)
               * smoothstep(HOR + 0.20, 0.95, h) * twk * (1.0 - cloud * 0.85) * 0.55;

          /* ---- the far end of the bowl ----------------------------------
             The stands geometry stops at z -100. Everything past that is
             painted here, and it is the whole reason the arena reads as
             enclosed instead of as two banks in a void. */
          float deckTop = HOR + 0.088;
          float bowl = smoothstep(HOR - 0.078, HOR - 0.048, h)
                     * smoothstep(deckTop + 0.012, deckTop - 0.020, h);
          float rowT = (h - (HOR - 0.062)) / 0.152;          // 0..1 up the far bank
          float rows = bmBand(rowT * 26.0, 0.52, 0.22);

          /* One blob per person, at roughly two pixels each. That is the point:
             nobody in this band is meant to resolve, they are meant to add up.
             Value noise is bilinear, so at this cell size it softens into the
             coloured static a stand really is at 200 units instead of
             sparkling every time the camera shakes. */
          highp vec2 pc = vec2(u * 3400.0, rowT * 26.0);
          float pack = bmNoiseA(pc) * (0.55 + 0.45 * bmNoiseA(pc * vec2(2.7, 1.0) + 37.0));

          vec3 stand = uHaze * 0.80;
          stand += torcida * (0.28 + 0.72 * pack) * (0.16 + lift * 0.30);
          stand += uFlood * rows * 0.045;
          col = mix(col, stand, bowl);

          /* Camera flashes. A night stadium is measured by them — a couple of
             dozen popping at any moment is the difference between a crowd and
             a painted wall. Bucketed per cell per beat of wall clock, and
             decayed inside the bucket so they pop and fade rather than strobe. */
          highp float fCell = floor(u * 1700.0) + floor(rowT * 26.0) * 1700.0;
          highp float fPhase = uTime * 4.0;
          float pop = step(0.9986, bmHashA(vec2(fCell * 0.017, floor(fPhase))))
                    * pow(1.0 - fract(fPhase), 4.0);
          col += vec3(1.0, 0.97, 0.92) * pop * bowl * 1.8;

          /* ---- roof bays, mass, lit fascia ------------------------------
             Low frequency on purpose. The visible arc is only a tenth of the
             ring, so 132 pylons around it is about eighteen across the screen;
             the version of this that shipped as a rendering artefact had them
             fine enough to land under a pixel each.

             This block used to add ONE band at a constant h, and a constant h
             on a 754-unit cylinder is a perfectly horizontal line across the
             entire frame. Measured off the shipped capture it ran 13 px tall
             with a 7 px plateau, sitting at 45/255 against a roof reading 0-7
             either side of it, and — ported to plain JS and swept along its own
             length — it varied by 4% end to end. That is a ruled line, not an
             architectural edge, and the art review read it exactly as one:
             "you traded a diagonal aliased line for a horizontal blown one".

             Three separate things were wrong and all three are fixed here.
             GEOMETRY: the roof is cut into BAYS, one per floodlight rig, 44
             around the ring and about six across a portrait frame, each with
             its own height, so the line steps instead of ruling. 132 = 44 * 3,
             so a bay is exactly three pylons wide; the -0.07 phase then drops
             the joint at fract 0.21 of a pylon whose dark band runs 0.12..0.30,
             i.e. INSIDE the column rather than at its leading edge, so the
             height step is hidden behind a dark vertical instead of being a
             bare one-pixel discontinuity that crawls when the camera shakes.
             It also lands where the scallop below is near its minimum, so the
             fascia steps while it is at a seventh of its own peak.
             VALUE: peak comes down and the light is scalloped along the run.
             PROFILE: a plateau is replaced by a rolloff. */
          highp float rigU = u * 44.0;
          float bayI = floor(rigU - 0.07);
          float bh1 = bmHashA(vec2(bayI * 0.371, 4.0));
          float bh2 = bmHashA(vec2(bayI * 0.911, 9.0));
          float bh3 = fract(bh1 * 7.13 + bh2 * 3.77);
          // +-5 px of jitter, plus a 10 px step on the four bays in ten that
          // sit on the taller sector. No two neighbours share a row of pixels.
          float roofY = deckTop + (bh1 - 0.5) * 0.011 + step(0.60, bh3) * 0.010;

          float mass = smoothstep(roofY - 0.006, roofY + 0.004, h)
                     * smoothstep(roofY + 0.088, roofY + 0.062, h);
          float pyl = bmBand(u * 132.0, 0.30, 0.12);
          col = mix(col, uHaze * 0.28, mass * 0.90);
          col = mix(col, uHaze * 0.14, mass * pyl * 0.70);
          col += uFlood * mass * pyl * 0.030;

          /* How much light this stretch of fascia is getting. The rigs stand ON
             it, so it SCALLOPS — brightest directly under a fixture, falling
             away between them — and bh2 is that bay's lamp health, squared so
             most bays are dim and only a few are fully lit. With the pylon
             notches and the per-bay height that is four uncorrelated sources of
             variation along a run that previously had none. It never reaches
             zero: a fascia that went dark between fixtures would be the same
             ruled line with gaps chopped in it. */
          float scallop = 0.32 + 0.68 * pow(max(0.0, 1.0 - abs(fract(rigU) - 0.5) * 2.0), 1.5);
          float grime = 0.74 + 0.40 * bmNoiseA(vec2(u * 240.0, 7.0));
          float run = mix(0.30, 1.0, bh2 * bh2) * scallop * grime * (1.0 - pyl * 0.55);

          /* The profile. Asymmetric on purpose: a soft drip edge at the bottom
             and an exponential decay UP the face, rather than two smoothsteps
             meeting at a plateau. The plateau is what made it read as blown —
             every pixel of the line sat at the same value, so the bright pass
             took the whole length of it in one bite. This peaks 1.6 px above
             the drip edge and is down to a twentieth 25 px up. */
          float face = (h - roofY) / 0.019;
          float fascia = smoothstep(-0.16, 0.16, face) * exp(-max(0.0, face) * 3.0);
          // The concrete is always there; only the LIGHT on it scallops.
          col = mix(col, uHaze * 0.80, fascia * 0.60);
          col += mix(uFlood, torcida, 0.45) * fascia * run * (0.13 + lift * 0.20);

          /* And it throws light DOWN onto the top rows of the far bowl. Without
             this the lit edge simply stopped dead against dark seating, which
             is the other half of what made it a seam: the eye reads a boundary
             with nothing on either side of it as a cut. */
          float wash = exp(-max(0.0, roofY - h) * 150.0)
                     * smoothstep(roofY + 0.006, roofY - 0.001, h);
          col += mix(uFlood, torcida, 0.62) * wash * run * (0.030 + lift * 0.055);

          /* ---- floodlight rigs and their shafts -------------------------
             These used to be a lamp grid plus one exponential halo, and the
             art review read them exactly as built: "flat emissive quads with
             visible pixel banding... no housing geometry, no lens, no glare
             anchored to the fixture — they're decals with bloom on them."
             All three notes are the same root cause. A real floodlight is
             mostly DARK: a heavy housing hung off the roof with a small, very
             bright aperture punched into it. So the mass and the mounting stem
             are drawn FIRST, and the lamps are cut into them.

             uv.x and uv.y are wildly different scales on this cylinder — 754
             units around against 110 tall — so a halo drawn in raw uv comes
             out as a horizontal smear. Working in "rig widths" on both axes is
             what makes it round.

             The rigs stand on the roof, so they inherit the bay height for
             free, and the MAST is per-bay on top of that. Both were constants
             before, which put every fixture in the building on one screen row
             — and that row landed straight through the DOM combo counter. The
             row now spreads over about 40 px and its mean sits ~20 px lower,
             which clears the label without moving the roof line the whole
             composition is hung off. */
          float mastH = mix(0.034, 0.058, bh3);
          float rigY = roofY + mastH;
          vec2 lp = vec2(fract(rigU) - 0.5, (h - rigY) * 6.43);
          float flick = 0.90 + 0.10 * sin(uTime * 7.3 + bayI * 2.7);

          // Housing and the mast that stands it off the roof lip. Without the
          // mast the fixture floats, which is half of why it read as a decal.
          // Its foot is tied to the fascia rather than to a fixed length, or a
          // short-masted bay would push it through the roof and out the bottom.
          float stemBot = -(mastH - 0.006) * 6.43;
          float house = smoothstep(0.238, 0.204, abs(lp.x)) * smoothstep(0.086, 0.066, abs(lp.y));
          float stem = smoothstep(0.028, 0.013, abs(lp.x))
                     * smoothstep(stemBot - 0.06, stemBot + 0.02, lp.y) * smoothstep(-0.05, -0.10, lp.y);
          col = mix(col, uHaze * 0.15, max(house, stem) * 0.92);
          // Top of the casing catches the spill it is throwing into the cloud.
          col += uFlood * house * smoothstep(0.060, 0.086, lp.y) * 0.045;

          // Aperture: the lens sheet glows across its whole face, and the eight
          // lamps behind it are the only genuinely hot pixels in the fixture.
          float lens = smoothstep(0.196, 0.178, abs(lp.x)) * smoothstep(0.058, 0.046, abs(lp.y));
          float lamps = bmBand(lp.x * 14.0 + 0.5, 0.55, 0.22)
                      * bmBand(lp.y * 30.0 + 0.5, 0.55, 0.25) * lens;

          /* Glare, anchored to the fixture instead of sprayed around it. Three
             terms, because that is what a lens actually does with a source
             this bright: a round veil, the horizontal streak of the aperture,
             and a vertical spike off its edges. The veil is the term that used
             to band — a smooth exp() over a couple of hundred pixels is
             textbook 8-bit contouring, and the bright pass at 0.74 then
             amplifies precisely those steps. Jittering the glare by a few
             percent of itself costs one hash and removes them; a flat additive
             dither cannot, because the banding is in the bright region where
             one LSB is far below the step. */
          float gr = length(lp * vec2(1.0, 1.6));
          float veil = exp(-gr * 9.5);
          float streak = exp(-abs(lp.y) * 30.0) * exp(-abs(lp.x) * 4.6);
          float spike = exp(-abs(lp.x) * 46.0) * exp(-abs(lp.y) * 6.5);
          float glare = veil * (0.20 + lift * 0.26) + streak * 0.26 + spike * 0.13;
          glare *= 1.0 + (bmHashA(vUv * 733.0) - 0.5) * 0.30;

          col += uFlood * (lamps * 2.4 + lens * 0.42 + glare) * flick;

          /* The shaft each rig pushes up into that humid air. Free light
             shafts: no extra geometry, no extra pass, and they sit exactly
             where the lamps are because they are computed from the same cell.

             The old one was exp(-|x| * 9), which is a stripe of CONSTANT width
             from the lens to the top of its range — the same bug the beam
             billboards had, and the review named the family: "thin white flare
             lines cross the sky at constant width with no falloff - scratches,
             not optics". A shaft is a cone. It spreads as it climbs, and the
             peak drops in proportion because the same flux is covering more
             air, so the two terms are one expression here. The gaussian is
             even in lp.x, so at the cell boundary the two halves meet at the
             same value and neighbouring shafts merge into general glow rather
             than seaming. */
          highp float up = max(0.0, h - rigY);
          float spread = 0.055 + up * 1.9;
          float shaft = exp(-(lp.x * lp.x) / (spread * spread)) * (0.055 / spread)
                      * smoothstep(-0.004, 0.030, up) * smoothstep(0.40, 0.06, up);
          // Density is never uniform in a beam, and lumpiness is what says
          // there is water in the air rather than a gradient on a cylinder.
          shaft *= 0.55 + 0.75 * bmNoiseA(vec2(u * 300.0, up * 26.0 - uTime * 0.5));
          col += uFlood * shaft * (0.05 + lift * 0.10) * uHazeAmt * flick;

          /* ---- the haze everything dissolves into -----------------------
             The stands and the crowd fade toward this same colour at this same
             height, which is the only reason the three layers join up. */
          float hz = exp(-abs(h - (HOR + 0.010)) * 26.0);
          col = mix(col, uHaze * 1.30, hz * (0.32 + lift * 0.16) * uHazeAmt);
          col += mix(torcida, uFlood, 0.25) * hz * (0.05 + lift * 0.12);

          // Below the horizon is arena floor, mostly hidden behind the banks.
          col *= 1.0 - smoothstep(HOR - 0.03, HOR - 0.15, h) * 0.55;

          /* A gradient this smooth bands visibly in 8 bits, and it bands worst
             on exactly the OLED phones this ships to. A static sub-LSB dither
             costs one hash and removes it; animating it would be film grain,
             which is a different and much louder decision. */
          col += (bmHashA(vUv * 1024.0) - 0.5) * (1.0 / 255.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.backdrop = new THREE.Mesh(geo, mat);
    this.backdrop.position.set(0, 22, -30);
    this.backdrop.frustumCulled = false;
    this.backdrop.renderOrder = -10;
    this.backdropMat = mat;
    this.group.add(this.backdrop);
  }

  /* ------------------------------------------------------------------ */
  _buildStands(theme) {
    // Two raked banks plus the facade above them, one BufferGeometry, one draw.
    // Terraces, aisles, vomitories and the rail board all come from the shader
    // rather than geometry so the silhouette stays at 8 triangles.
    const g = new THREE.BufferGeometry();
    const verts = [];
    const side = [];
    const zA = 16, zB = -100;
    const quad = (ax, ay, bx, by, s) => {
      // one bank strip: (ax,ay) is the near-inner edge, (bx,by) the outer one,
      // extruded the whole length of the arena
      const p = [
        [ax * s, ay, zA], [bx * s, by, zA], [bx * s, by, zB],
        [ax * s, ay, zA], [bx * s, by, zB], [ax * s, ay, zB],
      ];
      for (const v of p) { verts.push(v[0], v[1], v[2]); side.push(s); }
    };
    for (const s of [-1, 1]) {
      quad(5.6, 0.15, 31, 13.2, s);   // the rake the crowd sits on
      /* The facade above it. Without this the bank ended in a hard diagonal
         against the sky and the building had no height at all — that edge was
         the single most artificial line in the frame. It leans outward because
         a vertical wall at this angle reads as a cut rather than as mass. */
      quad(31, 13.2, 33.6, 21.5, s);
    }
    g.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    g.setAttribute('aSide', new THREE.Float32BufferAttribute(side, 1));
    g.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMine: { value: theme.crowdA.clone() },
        uRival: { value: theme.crowdB.clone() },
        uConcrete: { value: theme.concrete.clone() },
        uFlood: { value: theme.flood.clone() },
        uHaze: { value: theme.haze.clone() },
        uMySide: { value: theme.key === 'garantido' ? -1 : 1 },
        uTime: { value: 0 },
        uHype: { value: 0.5 },
        uUnison: { value: 0 },
      },
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        attribute float aSide;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying float vSide;
        void main(){
          vW = position; vSide = aSide;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${ARENA_CHUNK}
        uniform vec3 uMine, uRival, uConcrete, uFlood, uHaze;
        uniform highp float uTime;
        uniform float uMySide, uHype, uUnison;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying float vSide;

        void main(){
          float mine = step(0.0, vSide * uMySide);
          vec3 tint = mix(uRival, uMine, mine);
          float lift = uHype + uUnison * 0.4;

          // How far up the rake we are, and whether we are on the facade above
          // it. Both come off world x, so the two strips share one parameter.
          float rake = clamp((abs(vW.x) - 5.6) / 25.4, 0.0, 1.0);
          float facade = step(31.05, abs(vW.x));

          /* Feature width has to grow with distance or every band in here
             moirés into the same rendering damage the roof ribs used to. This
             is a stand-in for the screen-space derivative: one world unit is
             about (screen height / depth) pixels, so scaling softness by depth
             tracks it. Doing it from depth rather than from fwidth is also the
             better behaviour on a plane this oblique — a real derivative blows
             up at grazing angles and mushes the near rows along with the far. */
          float aa = clamp(vDepth * 0.012, 0.05, 0.62);

          /* Terraces. The tread catches the rig and the riser under it sits in
             its own shadow; the shadow is the whole trick. Rows drawn as bright
             lines with no dark side read as stripes painted on a ramp. */
          float rp = rake * 24.0;
          float tread = bmBand(rp + 0.06, 0.30, 0.10 + aa * 0.9);
          float riser = bmBand(rp + 0.40, 0.44, 0.10 + aa * 0.9);

          /* Aisles, every 11 units of track so at least two are always in
             frame from the judgment line. A terrace with no vertical breaks in
             it is a slab; the breaks are most of what says "seating bowl", and
             they are also the only feature in the bank that runs the other way
             to the rows, which is what stops the whole thing reading as a
             corduroy texture. */
          float aisle = bmBand(vW.z / 11.0 + 0.5, 0.105, 0.05 + aa * 0.05);
          float aisleStep = bmBand(rake * 46.0, 0.45, 0.16 + aa);

          // Tunnel mouths at the top of the bank.
          float vom = bmBand(vW.z / 22.0 + 0.28, 0.16, 0.05)
                    * smoothstep(0.70, 0.84, rake) * smoothstep(1.0, 0.92, rake)
                    * (1.0 - facade);

          vec3 col = uConcrete * (0.48 + 0.52 * rake);
          col += uConcrete * tread * 0.60;
          col *= 1.0 - riser * 0.46;
          col += uFlood * tread * (0.030 + lift * 0.022);
          col += uConcrete * aisle * (0.85 + aisleStep * 1.30) * 0.55;

          /* The crowd is a light source. Thousands of bodies in one colour
             throw that colour onto the concrete they are standing on, and the
             seated side throws visibly less of it — that difference is most of
             what tells the player which half of the Bumbódromo is theirs
             without spending a single pixel of UI on it. */
          col += tint * mix(0.026, 0.090, mine) * (0.50 + lift * 0.85);

          // And the highway is a strip light at the foot of the bank, so the
          // rail end of the rake is the brightest concrete in the building.
          col += mix(tint, uFlood, 0.30) * pow(1.0 - rake, 3.0) * (0.10 + lift * 0.12);

          /* The board along the rail. It is the one horizontal in the arena at
             the player's own eye height, so it is where the eye actually
             measures how far away the far end is. Without it the bank just
             tapers to a point and the stadium has no length. */
          float board = smoothstep(0.055, 0.028, rake) * (1.0 - facade);
          col = mix(col, uConcrete * 0.32, board * 0.80);
          col += tint * board * (0.20 + lift * 0.55) * bmBand(vW.z / 6.5 + 0.5, 0.62, 0.10);

          // Facade: darker mass, with the lit gaps of the concourse behind it.
          col = mix(col, uConcrete * 0.40, facade * 0.85);
          float win = bmBand(vW.z / 4.2, 0.34, 0.08 + aa * 0.05)
                    * bmBand((vW.y - 14.2) / 3.4, 0.42, 0.15);
          col += mix(uFlood, tint, 0.35) * win * facade * (0.05 + lift * 0.07);

          col *= 1.0 - vom * 0.78;
          col += mix(tint, uFlood, 0.5) * vom * 0.05;

          /* Two rig beams raking the bank. They are computed here rather than
             cast by the spotlight mesh because there is no shadow pass to cast
             anything — this is the pool the beam would leave if it landed. The
             periods are the ones the beam billboards sweep on, so the two read
             as the same light rather than as two unrelated effects. */
          float p1 = sin(uTime * 0.41) * 46.0 - 34.0;
          float p2 = sin(uTime * 0.29 + 2.1) * 40.0 - 40.0;
          float pool = exp(-abs(vW.z - p1) * 0.055) + exp(-abs(vW.z - p2) * 0.045) * 0.7;
          col += uFlood * pool * (0.020 + lift * 0.034) * (0.35 + 0.65 * rake);

          /* The far end has to become horizon, not blackness. This used to
             multiply toward zero, which is why the bank ended as a hard dark
             wedge against a lit sky — the one silhouette in the frame that
             told you the building stopped 100 units away. It now lands on the
             same colour the backdrop's haze band and the far rows of the crowd
             land on, which is the only reason the three join up. */
          vec3 hazeCol = uHaze * 1.25 + tint * (0.05 + lift * 0.10);
          col = mix(col, hazeCol, smoothstep(10.0, 118.0, vDepth) * 0.88);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });
    this.stands = new THREE.Mesh(g, mat);
    this.stands.frustumCulled = false;
    this.stands.renderOrder = -5;
    this.standsMat = mat;
    this.group.add(this.stands);
  }

  /* ------------------------------------------------------------------ */
  _buildCrest(theme) {
    /* THE CREST RIG — everything that stands where the seating stops.
     *
     * The art review's third and fifth findings: "the crowd/sky boundary is a
     * hard aliased diagonal. Nothing breaks it: no railing, no flagpoles, no
     * standing figures cresting the edge", and "the bowl terminates in a
     * straight extruded edge against the sky. No trusses, no roof structure,
     * no antenna/banner silhouette. It reads as a ramp that was capped, not a
     * building."
     *
     * Before building anything I measured WHERE that diagonal actually is, by
     * projecting every instance through the real camera and taking the topmost
     * crowd pixel per screen column. It is not the top of the bank: at |x|=31
     * the bank top is off the side of a 66-degree portrait frame for all but
     * the last ten units of its length. The edge the eye reads runs
     *
     *     (px   4, y 468) <- world (-30.6, 13.1, -89.7)
     *     (px 131, y 529) <- world (-21.1,  8.2, -96.7)
     *     (px 289, y 610) <- world ( -6.6,  0.7, -96.4)
     *
     * — every single one of them at z between -90 and -99. It is the FAR END
     * of the seating plan, seen almost head-on: the line where the rows simply
     * stop. That is literally "a ramp that was capped", and it is why nothing
     * placed along the top of the bank would have touched it.
     *
     * So the rig is built in two planes:
     *   - a transverse run at z = -100.5, just past the last row: a raked
     *     handrail with an advertising-board run under it, and a comb of masts
     *     whose height follows the rake, so the terminating edge becomes
     *     rail + boards + serrated masts instead of a clean cut;
     *   - the longitudinal run along the top of each bank at |x| = 31, which
     *     is what shows in the outermost few columns of frame and closes the
     *     corner where the two meet.
     *
     * Seventy-odd triangles in ONE draw. Everything on the ribbons (rail,
     * boards, stanchions, the sag in the cloth) is painted from a run
     * parameter in the fragment stage, because the longitudinal run is 116
     * units long and any geometry in it is geometry the phone pays for at
     * every one of the 116.
     *
     * The masts are world-space quads, not billboards. A billboarded rail is a
     * staircase — consecutive instances each drawing a screen-horizontal bar
     * along a line that recedes diagonally — and a billboarded mast leans as
     * the camera moves, which on a vertical against the sky is instantly
     * readable as fake. The transverse quads face down the arena axis, so
     * their lamps are seen head-on and their glare comes out round.
     */
    const RAIL_X = 30.95;   // just inboard of where the rake tops out at x=31
    const MAST_X = 30.72;   // and the masts stand in front of the boards
    const RAIL_Y = 13.25;   // the top row's feet are at 13.05, heads near 14.2
    const RIB_H = 2.30;
    const MAST_W = 4.2;     // z width of a mast quad: room for the lens streak
    const MAST_H = 11.30;
    const Z0 = 16, Z1 = -100;
    const Z_END = -100.5;   // past Z_FAR (-99.5), so it sits behind every seat
    // The rake the stands geometry describes: (5.6, 0.15) to (31, 13.2).
    const rakeY = (x) => 0.15 + (Math.abs(x) - 5.6) * (13.05 / 25.4);

    const pos = [], loc = [], meta = [];
    const quad = (p00, p10, p11, p01, kind, sd, seed, param) => {
      const pts = [p00, p10, p11, p01];
      const uvs = [[0, 0], [1, 0], [1, 1], [0, 1]];
      for (const i of [0, 1, 2, 0, 2, 3]) {
        pos.push(pts[i][0], pts[i][1], pts[i][2]);
        loc.push(uvs[i][0], uvs[i][1]);
        meta.push(kind, sd, seed, param);
      }
    };

    const rand = rng(0x0c3e);
    for (const s of [-1, 1]) {
      /* ---- the transverse run: the edge that is actually in frame ---- */
      const xA = 6.5, xB = 31.5;
      const yA = rakeY(xA) + 0.45, yB = rakeY(xB) + 0.25;
      const runT = Math.hypot(xB - xA, yB - yA);
      quad([s * xA, yA, Z_END], [s * xB, yB, Z_END],
           [s * xB, yB + RIB_H, Z_END], [s * xA, yA + RIB_H, Z_END], 0, s, 0, runT);

      /* Masts whose height follows the rake, so the comb is raked too. A comb
         of equal-height masts is just the straight edge again, moved up. They
         are spaced about 4.6 units, which measures ~55 px apart at this depth
         — punctuation. At 3.4 they would touch and read as a wall. */
      let mx = 8.6;
      while (mx < 30.5) {
        const w = 1.7;
        const yb = rakeY(mx);
        quad([s * (mx - w), yb, Z_END], [s * (mx + w), yb, Z_END],
             [s * (mx + w), yb + MAST_H, Z_END], [s * (mx - w), yb + MAST_H, Z_END],
             1, s, rand(), 3.2 + ((mx - 5.6) / 25.4) * 7.2);
        mx += 4.2 + rand() * 1.2;
      }

      /* ---- the longitudinal run along the top of the bank ---- */
      quad([s * RAIL_X, RAIL_Y, Z0], [s * RAIL_X, RAIL_Y, Z1],
           [s * RAIL_X, RAIL_Y + RIB_H, Z1], [s * RAIL_X, RAIL_Y + RIB_H, Z0],
           0, s, 0, Z0 - Z1);

      // Only the far half: measured, the near masts are off the side of the
      // frame in every camera position the rig ever takes.
      let z = -30;
      while (z > -99) {
        const w = MAST_W * 0.5;
        quad([s * MAST_X, RAIL_Y, z + w], [s * MAST_X, RAIL_Y, z - w],
             [s * MAST_X, RAIL_Y + MAST_H, z - w], [s * MAST_X, RAIL_Y + MAST_H, z + w],
             1, s, rand(), 6.9 + rand() * 2.7);
        z -= 8.4 + rand() * 2.6;
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aLocal', new THREE.Float32BufferAttribute(loc, 2));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 4));
    g.computeBoundingSphere();

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uMine: { value: theme.crowdA.clone() },
        uRival: { value: theme.crowdB.clone() },
        uConcrete: { value: theme.concrete.clone() },
        uFlood: { value: theme.flood.clone() },
        uHaze: { value: theme.haze.clone() },
        uMySide: { value: theme.key === 'garantido' ? -1 : 1 },
        uTime: { value: 0 },
        uHype: { value: 0.5 },
        uUnison: { value: 0 },
      },
      side: THREE.DoubleSide,
      transparent: true,
      /* Blended AND depth-writing, which is unusual and deliberate. The crest
         draws before the crowd, so writing depth is the only thing that lets a
         near mast correctly occlude the far crowd behind it; the crowd itself
         cannot do that job because it writes no depth at all. Alpha-testing
         instead would give hard edges on a mast that is two pixels wide at 110
         units, and a crawling two-pixel vertical is worse than the straight
         edge this whole object exists to break up. */
      depthWrite: true,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec2 aLocal;
        attribute vec4 aMeta;      // kind (0 ribbon / 1 mast), side, seed, param
        varying highp vec4 vWD;    // world position + view depth
        varying highp vec3 vLoc;   // local u, local v, seed
        varying vec3 vKS;          // kind, side, param (run length, or mast height)
        void main(){
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vWD = vec4(position, -mv.z);
          vLoc = vec3(aLocal, aMeta.z);
          vKS = vec3(aMeta.xy, aMeta.w);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${ARENA_CHUNK}
        uniform vec3 uMine, uRival, uConcrete, uFlood, uHaze;
        uniform highp float uTime;
        uniform float uMySide, uHype, uUnison;
        varying highp vec4 vWD;
        varying highp vec3 vLoc;
        varying vec3 vKS;

        void main(){
          float mine = step(0.0, vKS.y * uMySide);
          vec3 tint = mix(uRival, uMine, mine);
          float lift = uHype + uUnison * 0.4;
          float depth = vWD.w;

          /* Same stand-in for the screen-space derivative the bank uses: one
             world unit is about (screen height / depth) pixels, so scaling
             softness by depth tracks it. A real fwidth() blows up at grazing
             angles, and the longitudinal run is seen at nothing but grazing
             angles. */
          float aa = clamp(depth * 0.011, 0.02, 0.55);
          float soft = 0.028 + aa * 0.10;

          vec3 col = vec3(0.0);
          float a = 0.0;

          if (vKS.x < 0.5) {
            /* ---- ribbon: handrail, board run, stanchions ------------------
               One branch serves both runs. The only difference between the
               116-unit longitudinal rail and the 28-unit raked transverse one
               is how much world length a unit of local u is worth, so that
               length rides in on the param and everything below is in metres. */
            float y = vLoc.y * ${RIB_H.toFixed(2)};
            highp float run = vLoc.x * vKS.z;
            // fract() taken in highp before anything mediump touches it: the
            // longitudinal run reaches 116, where fp16 resolves in steps of
            // 0.06 and the board joints snap between rows of pixels.
            highp float pz = run / 8.6;
            float panel = bmBand(fract(pz), 0.80, 0.03 + aa * 0.03);
            float postD = abs(fract(run / 4.3) - 0.5) * 4.3;

            float railA = bmSlab(y, 2.13, 2.28, soft);
            float railB = bmSlab(y, 1.42, 1.51, soft);

            /* Cloth sags between its fixings and lifts in the draught coming
               off the bowl. The sag is what makes the gaps between boards read
               as gaps rather than as a dashed line: the silhouette above the
               crowd now rises and falls instead of running flat, which is the
               specific answer to "a hard aliased diagonal". */
            float sag = 0.11 * sin(fract(pz) * 3.1415927)
                      + 0.05 * sin(run * 0.9 + uTime * 1.7);
            float cloth = bmSlab(y + sag, 0.34, 2.08, soft) * panel;
            float post = smoothstep(0.11 + aa * 0.05, 0.035, postD) * bmSlab(y, -0.1, 2.24, soft);

            a = max(max(railA, railB), max(cloth, post));

            /* The boards are DARK. A bright run of team colour along the edge
               of the bank would pile straight onto the red mass the review
               measured at 2.58x the blue; a dark band above the crowd instead
               raises local contrast and gives the crest-lit heads something to
               pop against. One stripe of the boi and a lit hem is all the
               colour they get. */
            vec3 board = uConcrete * 0.55;
            board = mix(board, tint * 0.50, bmSlab(y + sag, 0.98, 1.30, soft) * 0.85);
            board += uFlood * bmSlab(y + sag, 0.34, 0.46, soft) * 0.09;
            board += tint * (0.05 + lift * 0.10);   // crowd bounce on the back

            col = board * cloth;
            col += uConcrete * 1.30 * (railA + railB * 0.70);
            col += uFlood * railA * (0.09 + lift * 0.10);
            col += uConcrete * 0.70 * post;
          } else {
            /* ---- masts: floodlight towers and flagpoles ------------------- */
            // Local coordinates in WORLD units, so a disc drawn here is round
            // in the world rather than round in uv — the trap the backdrop's
            // rig halo fell into when it was drawn in raw cylinder uv.
            vec2 mp = vec2((vLoc.x - 0.5) * ${MAST_W.toFixed(2)}, vLoc.y * ${MAST_H.toFixed(2)});
            float seed = vLoc.z;
            float tower = step(0.42, seed);           // the rest are flagpoles
            float hy = vKS.z;                         // height, raked per mast

            float halfw = mix(0.17, 0.075, clamp(mp.y / hy, 0.0, 1.0)) * mix(0.42, 1.0, tower);
            float shaft = smoothstep(halfw + 0.02 + aa * 0.03, halfw - 0.02, abs(mp.x))
                        * bmSlab(mp.y, -0.20, hy, 0.04 + aa * 0.05);

            /* The fixture, tilted inboard because that is where the light is
               going. This is the answer to "flat emissive quads... no housing
               geometry, no lens, no glare anchored to the fixture": the mass is
               drawn first and the aperture is punched into it, so most of the
               object is DARK against the sky and only a strip of it is hot. */
            vec2 hq = mp - vec2(0.0, hy + 0.34);
            float ca = cos(0.20), sa = sin(0.20);
            hq = vec2(hq.x * ca - hq.y * sa, hq.x * sa + hq.y * ca);
            float housing = smoothstep(1.00 + aa * 0.04, 0.92, abs(hq.x))
                          * smoothstep(0.34 + aa * 0.03, 0.26, abs(hq.y)) * tower;
            float lens = smoothstep(0.86, 0.78, abs(hq.x)) * smoothstep(0.22, 0.16, abs(hq.y)) * tower;
            float lamps = bmBand(hq.x * 2.2 + 0.5, 0.55, 0.18)
                        * bmBand(hq.y * 6.5 + 0.5, 0.55, 0.24) * lens;

            /* Glare anchored to the fixture. Stretched across, because the
               transverse masts face the camera square and the longitudinal
               ones are foreshortened, and because a lamp BANK really does
               streak along its own aperture. The round half of the glare is
               the bloom the post chain puts on the lamps — which is anchored
               for free, since the lamps are the thing that is bright. */
            float veil = exp(-length(hq * vec2(0.42, 1.0)) * 2.3) * tower;
            float streak = exp(-abs(hq.y) * 5.2) * exp(-abs(hq.x) * 0.52) * tower;
            float spike = exp(-abs(hq.x) * 5.6) * exp(-abs(hq.y) * 1.05) * tower;

            /* Flagpoles. The only thing on the whole crest that MOVES against
               the sky, and movement is most of why the eye stops reading the
               top of the bank as a drawn line. */
            vec2 fq = mp - vec2(0.10, hy - 1.45);
            fq.y -= sin(uTime * 2.3 + seed * 6.2831 + fq.x * 2.6) * 0.14 * smoothstep(0.0, 1.2, fq.x);
            float flag = smoothstep(-0.02, 0.05, fq.x) * smoothstep(1.42 + aa * 0.1, 1.28, fq.x)
                       * smoothstep(-0.02, 0.05, fq.y) * smoothstep(1.02 + aa * 0.1, 0.90, fq.y)
                       * (1.0 - tower);

            a = max(max(shaft, housing), flag);

            // Steel, lit from the rig above and falling off toward the base.
            col = uConcrete * (0.75 + 0.55 * smoothstep(hy, 0.0, mp.y)) * shaft;
            col += uFlood * shaft * smoothstep(0.0, hy, mp.y) * (0.05 + lift * 0.06);
            col += uConcrete * 0.45 * housing;
            col += uFlood * housing * smoothstep(0.20, 0.34, hq.y) * 0.10;

            vec3 cloth = mix(tint * 0.85, vec3(0.62), bmBand(fq.y * 3.0, 0.42, 0.14));
            col += cloth * flag * (0.26 + lift * 0.42);

            float rigOn = 0.72 + lift * 0.38;
            col += vec3(1.0, 0.98, 0.95) * lamps * 2.3 * rigOn;
            col += uFlood * lens * 0.40 * rigOn;
            col += uFlood * (veil * 0.26 + streak * 0.42 + spike * 0.22) * rigOn;
            a = clamp(a + (lamps + lens * 0.7 + veil * 0.45 + streak * 0.55 + spike * 0.3) * rigOn,
                      0.0, 1.0);
          }

          // Most of these quads are empty air. Bail before the fog maths.
          if (a < 0.006) discard;

          /* Same distance ramp as the bank and the far bowl. The crest has to
             dissolve on exactly the ramp everything else does or it becomes
             the one object still at full contrast at 110 units, which would
             replace one artificial edge with another. */
          vec3 hazeCol = uHaze * 1.25 + tint * (0.05 + lift * 0.10);
          col = mix(col, hazeCol, smoothstep(10.0, 118.0, depth) * 0.88);
          // Sub-LSB dither: the glare and the steel falloff are both smooth
          // gradients over a lot of pixels, and this ships to OLED phones.
          col += (bmHashA(vWD.xy * 311.0 + vWD.z) - 0.5) * (1.4 / 255.0);

          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.crest = new THREE.Mesh(g, mat);
    this.crest.frustumCulled = false;
    // Before the crowd (-3) and before the beams (-4), after the bank (-5), so
    // its depth is already down when the crowd blends over it.
    this.crest.renderOrder = -4.2;
    this.crestMat = mat;
    this.group.add(this.crest);
  }

  /* ------------------------------------------------------------------ */
  _buildCrowd(theme, count) {
    const base = new THREE.PlaneGeometry(1, 1);
    base.translate(0, 0.5, 0);

    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    /* Seats, not scatter.
       This used to drop everyone at a random point inside the volume of the
       bank, which however many people you spent still read as a thin sprinkle:
       random points clump and leave holes, and the holes are what the eye
       picks up. A Bumbódromo terrace is rows, and the rows are full. So lay
       out an actual seating plan — one seat per place, small jitter so nobody
       is on a perfect line — and the same head count suddenly looks packed. */
    const rand = rng(0xb01);
    /* The plan fills the bank the stands geometry actually describes, which runs
       x 5.6..31, y 0.15..13.2, z 16..-100. It used to stop well short of that
       on every axis, which is why 4,000 people still looked like a half-empty
       terrace: the gaps were at the top and the back, exactly where the eye
       reads a crowd's size.

       Rows are close enough that each one occludes the shins of the row behind,
       which is what a full stand looks like from the floor — you see heads over
       shoulders, not whole people in tidy lines. */
    const ROWS = 40;
    const Z_NEAR = 15.4;
    const Z_FAR = -99.5;

    /* ---- baked per-seat shading constants ----------------------------
       The art review's complaint about this crowd was one sentence long and
       it was correct: "every figure receives the same light. No ambient
       occlusion by row depth, no darkening under the upper deck, no key/fill
       separation — so the crowd is uniformly bright and reads as wallpaper
       rather than thousands of bodies in a volume."

       All three of those are constants of the SEAT, not of the frame, so they
       are solved once here and read back as an attribute. Nothing in this file
       may loop over nine thousand people per frame; the phone budget is one
       instanced draw and a vertex shader. */

    // The same value noise the shaders use, so the pools of shade baked into
    // the crowd sit on the same field as the ones painted on the concrete
    // rather than looking like a second, unrelated effect.
    const h2 = (x, y) => {
      const s = Math.sin(x * 127.1 + y * 311.7) * 43758.5453123;
      return s - Math.floor(s);
    };
    const vnoise = (x, y) => {
      const ix = Math.floor(x), iy = Math.floor(y);
      const fx0 = x - ix, fy0 = y - iy;
      const fx = fx0 * fx0 * (3 - 2 * fx0), fy = fy0 * fy0 * (3 - 2 * fy0);
      const lo = h2(ix, iy) + (h2(ix + 1, iy) - h2(ix, iy)) * fx;
      const hi = h2(ix, iy + 1) + (h2(ix + 1, iy + 1) - h2(ix, iy + 1)) * fx;
      return lo + (hi - lo) * fy;
    };

    const seats = [];
    for (const s of [-1, 1]) {
      for (let r = 0; r < ROWS; r++) {
        const t = r / (ROWS - 1);
        const rowX = 6.1 + t * 24.4;
        const rowY = 0.3 + t * 12.75;

        /* How much of the lit cloud over the bowl this row can still see. The
           facade rises straight off the top of the rake at x=31, so the back
           rows lose the fill entirely — that IS the "darkening under the upper
           deck" the note asked for, and it is the term that separates fill
           from key, because the floodlights on the roof lip still reach them. */
        const deck = Math.max(0, (t - 0.55) / 0.45);
        const skyVis = 1 - deck * deck * 0.72;

        // Rows behind the first sit in forty rows of bodies. The near rows are
        // open to the bowl and to the highway; the deep ones are in a trench.
        const packAO = 0.60 + 0.40 * Math.pow(1 - t, 0.7);

        /* The last few rows have nothing behind them but sky, so they are the
           only bodies in the building that get a back light. Squared, so it is
           really only the top two or three that crest. */
        const cr = Math.max(0, (t - 0.86) / 0.14);
        const crest = cr * cr;

        // Rows higher up the rake are physically longer, so their seats sit a
        // little further apart; without this the top rows read denser than the
        // rail, which is backwards.
        const step = 0.80 + t * 0.30;
        // Offset every other row by half a seat and jitter hard along it.
        // A plan this regular otherwise shows through as diagonal stripes
        // running up the bank — obvious on the seated side, where nobody is
        // bouncing to break the pattern up.
        const stagger = (r % 2) * step * 0.5;
        for (let z = Z_NEAR - stagger; z > Z_FAR; z -= step) {
          const zz = z + (rand() - 0.5) * step * 0.7;

          /* World distance to the nearest aisle. The period and the phase are
             the ones the stands shader paints its aisle carpet on — if the two
             ever drift apart, the bright end-of-block seats stop lining up
             with the aisle underneath them and the whole thing reads as noise
             instead of as structure. (bmBand's window opens at fract == 0, so
             its centre is at 0.0525, hence the 0.4475.) */
          const au = zz / 11 + 0.4475;
          const af = au - Math.floor(au);
          const dAisle = Math.min(af, 1 - af) * 11;

          /* An end-of-block seat has an open lane beside it instead of a
             neighbour: no body eating the light, and the floods reach the
             riser. That is why a real terrace has bright vertical seams
             running up it, and it is the specific fix for "the figures, the
             risers and the aisle carpet all resolve to the same luminance". */
          const open = 1 - Math.min(1, dAisle / 2.4);

          /* Low-frequency patchiness. Per-person noise alone is salt and
             pepper and averages straight back to one value at any distance,
             which is the mechanism behind "the crowd flattens into a texture
             the moment it's more than ~15m out". Patches survive averaging. */
          const patch = 0.84 + 0.32 * vnoise(zz * 0.13, t * 3.1 + (s > 0 ? 17 : 0));

          /* The whole point of this term is the RANGE, not the average. The
             review measured the bank as one value; what widens a value range
             is a long dark tail and a small hot population, so the deck
             shadow is deep (0.42) and the aisle seats are allowed well over
             unity. Measured end to end this spans about 3.9:1. */
          const ao = Math.min(1.42,
            packAO * (1 - deck * deck * 0.42) * (1 + open * open * 0.45) * patch);

          seats.push([
            s * (rowX + (rand() - 0.5) * 0.42),
            rowY + (rand() - 0.5) * 0.20,
            zz,
            s,
            ao,
            skyVis,
            crest,
          ]);
        }
      }
    }

    /* Shuffle before writing the buffers. The quality tiers render a prefix of
       these instances, and an unshuffled prefix is a contiguous block of the
       plan — a low tier would show one side fully seated and the other bare.
       Shuffled, any prefix is an even thinning of the whole Bumbódromo.
       The baked shading terms travel INSIDE the seat tuple on purpose, so the
       shuffle can never separate a person from their own occlusion. */
    for (let i = seats.length - 1; i > 0; i--) {
      const j = (rand() * (i + 1)) | 0;
      const tmp = seats[i]; seats[i] = seats[j]; seats[j] = tmp;
    }

    const total = seats.length;
    this.maxCrowd = total;
    const aPos = new Float32Array(total * 3);
    const aSeed = new Float32Array(total * 3);
    const aOcc = new Float32Array(total * 3);
    const aSide = new Float32Array(total);
    for (let i = 0; i < total; i++) {
      const [x, y, z, s, ao, skyVis, crest] = seats[i];
      aPos[i * 3] = x; aPos[i * 3 + 1] = y; aPos[i * 3 + 2] = z;
      aSeed[i * 3] = rand(); aSeed[i * 3 + 1] = rand(); aSeed[i * 3 + 2] = rand();
      aOcc[i * 3] = ao; aOcc[i * 3 + 1] = skyVis; aOcc[i * 3 + 2] = crest;
      aSide[i] = s;
    }

    const ia = (arr, n) => new THREE.InstancedBufferAttribute(arr, n);
    geo.setAttribute('aPos', ia(aPos, 3));
    geo.setAttribute('aSeed', ia(aSeed, 3));
    geo.setAttribute('aOcc', ia(aOcc, 3));
    geo.setAttribute('aSide', ia(aSide, 1));
    // The seating plan is the real ceiling, not whatever budget was asked for:
    // an instanceCount past the end of the attributes is a draw three.js can
    // only save us from by clamping against a private field.
    this.maxCrowd = total;
    geo.instanceCount = Math.max(40, Math.min(total, count));

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uBeatPos: { value: 0 },
        uHype: { value: 0.5 },
        uBeat: { value: 0 },
        uUnison: { value: 0 },
        uMine: { value: theme.crowdA.clone() },
        uRival: { value: theme.crowdB.clone() },
        uMySide: { value: theme.key === 'garantido' ? -1 : 1 },
        uFlood: { value: theme.flood.clone() },
        uHaze: { value: theme.haze.clone() },
        uTrack: { value: theme.laneGlow.clone() },
      },
      transparent: true,
      depthWrite: false,
      vertexShader: /* glsl */ `
        ${ARENA_CHUNK}
        attribute vec3 aPos;
        attribute vec3 aSeed;
        attribute vec3 aOcc;   // baked: seat occlusion, sky visibility, crest
        attribute float aSide;
        // uTime is a SONG time and reaches 240s, which mediump quantises into
        // quarter-second steps. uHype is the one uniform read by both stages,
        // so it is pinned highp here and there or the program will not link.
        uniform highp float uTime;
        uniform highp float uHype;
        uniform float uBeatPos, uBeat, uUnison, uMySide;
        uniform vec3 uMine, uRival;
        varying highp vec2 vUv;
        varying vec3 vShirt, vSkinC;
        varying vec4 vBody;   // signed half-width (sign = mirror), head radius, arm angle, inward
        varying vec4 vLit;    // seat occlusion, lamp, seated, distance fade
        varying vec4 vProp;   // hat (-cap / +cocar), flag, flash, flag wave phase
        varying vec2 vRow;    // crest against the sky, sky visibility (the fill mask)
        void main(){
          vUv = uv;
          float mine = step(0.0, aSide * uMySide);

          /* Only the boi being played is on its feet. The rival torcida is
             still there, still its own colour, still half the Bumbódromo — but
             sitting the song out, which is what the other side actually does
             while your toada is playing. */
          float seated = 1.0 - mine;
          float hype = uHype * mine;

          /* The crowd jumps on the song's beat, not on a timer of its own.
             uBeatPos is the position in beats straight off the same tempo map
             the chart is built from, so the bank lands with the surdo instead
             of drifting past it.

             Half of them hop every beat and half every other, because a whole
             terrace hopping in unison reads as a machine — and each person is
             given a small lag so they are together, not sample-locked. That is
             what a real crowd looks like: roughly on it, never exactly.

             Except during a galera. uUnison collapses both the lag and the
             every-other-beat half, and for those few bars the stand really does
             move as one thing — which is the point of a chant, and why it has
             to look different from the crowd's ordinary bouncing. */
          float per = mix(1.0 + step(0.55, aSeed.z), 1.0, uUnison);
          float lag = (aSeed.x - 0.5) * 0.16 * (1.0 - uUnison);
          float f = fract(uBeatPos / per + lag);

          // Ballistic hop: leave the ground on the beat, land before the next
          // one. Scaled by the period so the every-other-beat half hangs in the
          // air for the same wall time rather than for twice as long.
          float air = 0.62 / per;
          float j = clamp(f / air, 0.0, 1.0);
          float hop = 4.0 * j * (1.0 - j);
          // A chant lifts a cold stand: it drives the jump on its own rather
          // than scaling whatever the Galera meter happens to be sitting at.
          float drive = max(hype, uUnison * mine);
          float bounce = hop * (0.02 + drive * 0.95) * (0.55 + aSeed.y * 0.6);

          vec3 wp = aPos;
          wp.y += bounce * mine;
          wp.y -= seated * 0.18;                       // down onto the bench

          float raise = mine * clamp(drive * (0.35 + aSeed.y * 0.9) + uBeat * 0.4, 0.0, 1.0);
          /* The rival is sitting, not absent. Its lamps do not follow your
             meter — they are not celebrating your run — but they keep a fixed
             level of their own, because half the Bumbódromo going dark reads as
             an empty stand rather than a seated one. */
          float lamp = step(0.80, aSeed.z) * (mine * (0.25 + drive * 0.8) + seated * 0.62);

          /* Four decorrelated draws off three seeds. aSeed.x already owns the
             jump lag, aSeed.y the height, and aSeed.z both the every-other-beat
             half and the lamps, so anything new has to be derived rather than
             read — reuse one directly and two unrelated properties end up
             perfectly correlated across nine thousand people, which is visible
             as diagonal structure in the stand even when each one is random. */
          float r1 = fract(aSeed.x * 7.31 + 0.137);
          float r2 = fract(aSeed.y * 11.17 + 0.613);
          float r3 = fract(aSeed.z * 5.73 + 0.291);
          float r4 = fract(aSeed.x * 3.11 + aSeed.y * 17.7);
          // Two more, for the colour jitter alone. They cannot borrow r1..r4:
          // those already carry build, mirror, hat and skin, and a shirt whose
          // hue tracks its owner's hat is a pattern the eye finds in a bank of
          // nine thousand even though every individual value is random.
          float r5 = fract(aSeed.z * 13.19 + aSeed.x * 3.77 + 0.451);
          float r6 = fract(aSeed.y * 23.31 + aSeed.z * 9.13 + 0.087);

          /* A torcida is not a solid block of one colour, and painting it as
             one is precisely why the stand read as red and blue noise. Around
             a fifth of Parintins wears white with the crest on it, a few wear
             the gold, everyone's shirt is a different age, and skin is its own
             range on top of that. Three selects here buy more "these are
             thousands of people" than any amount of extra geometry would.

             On top of that, per the review: plus/minus 10 degrees of HUE and
             plus/minus 25% of VALUE, per person. The measured failure was
             "value variance between instances is too low and hue variance is
             zero... this is one hue at one exposure with noise on top", and
             hue variance really was exactly zero — every shirt was the team
             colour times a scalar, so the whole bank differed in brightness
             only and the tone mapper crushed the saturated half of it onto one
             value. 0.35 rad is the plus/minus 10 degrees asked for. It is one
             sin/cos per PERSON in the vertex stage, not per pixel.

             The top of the value range came DOWN at the same time. Garantido's
             crowdA is (1.0, 0.03, 0.06) in linear: at the old 0.55..1.30 scale
             most of the bank pinned the red channel at 1.0 while green and blue
             stayed near zero, which is the whole mechanism behind "the entire
             left third sits in a saturated crush" and red mass / blue mass =
             2.58. A shirt is a REFLECTANCE; it does not get to exceed one. */
          vec3 team = bmHueTurn(mix(uRival, uMine, mine), (r6 - 0.5) * 0.35);

          /* No shirt reflects more light than lands on it, and the boi colours
             are not albedos. crowdA is (1.0, 0.03, 0.06) in linear on
             Garantido and (0.03, 0.32, 1.0) on Caprichoso: ONE channel pinned
             at unity with two at nothing. Every lit body on the player's bank
             therefore drove that single channel into the ceiling of the tone
             curve while the other two stayed dark, and a pixel with one
             saturated channel carries no value information at all — which is
             "the entire left third sits in a saturated crush where the
             figures, the risers and the aisle carpet all resolve to the same
             luminance", written as arithmetic.

             Normalising to a physical 0.78 costs the RIVAL bank nothing:
             crowdB's largest channel is 0.66, so max() leaves it alone
             entirely. Measured through the real exposure/ACES/sRGB chain it
             takes the player's bank from 27.8% of instances over the 0.74
             bright-pass threshold to 7.9%, while the rival's mean and spread
             move by less than a tenth of a 255th. */
          team /= max(1.0, max(max(team.r, team.g), team.b) / 0.78);

          float val = (0.44 + r2 * 0.62) * (1.0 + (r5 - 0.5) * 0.50);
          vec3 shirt = team * val;
          // The pale shirts are the salt in the salt-and-pepper and they own
          // the TOP of the value range: a white shirt under a floodlight is
          // the brightest thing in a stand, and a range only widens if
          // something occupies the top of it. They get their own, shallower
          // value spread rather than the team spread, because a white shirt in
          // shadow is still white. Held to 16% of the bank: everything over
          // the 0.74 bright-pass threshold is a bloom source, and fifteen
          // hundred of those in one frame turns the crowd to milk.
          shirt = mix(shirt, mix(team, vec3(1.0), 0.78) * (0.78 + val * 0.52), step(0.84, r1));
          shirt = mix(shirt, team * 0.26 * val + vec3(0.042), step(0.93, r4));
          vShirt = shirt;
          vSkinC = mix(vec3(0.30, 0.18, 0.12), vec3(0.72, 0.52, 0.38), r4);

          /* Build and mirror. A stand of identically-shaped billboards is a
             texture no matter how well it is lit; the shoulders have to vary
             and half of them have to face the other way, or the arms all reach
             the same direction and the whole bank shears.

             The mirror is drawn from r1+r3 and not from r3, which is the trap
             the block above describes and which this hit first time round: r3
             also picks the headwear, so keying the mirror off it directly put
             every single hat in the Bumbódromo facing the same way. */
          float build = 0.105 + r1 * 0.080;
          float mirror = mix(-1.0, 1.0, step(0.5, fract(r1 + r3)));

          /* Props are the entire silhouette budget. One in seven in a cocar,
             one in seven in a cap and one in fourteen of the standing side
             holding a flag is what turns a row of stick figures into a torcida,
             and all of it costs SDF taps that collapse to a constant for
             everyone who has neither. */
          float hat = 0.0;
          hat = mix(hat, -(0.60 + r2 * 0.40), step(0.72, r3) * step(r3, 0.86));
          hat = mix(hat,  (0.70 + r1 * 0.50), step(0.86, r3));
          float flag = step(0.93, r4) * mine;

          /* Camera flashes, hashed per instance per bucket of wall clock so it
             is one hash per vertex rather than one per pixel, and decayed
             inside the bucket so they pop and fade instead of strobing. At this
             threshold roughly two dozen are alive at once across the whole
             Bumbódromo, which is about what a real one looks like. */
          highp float fb = uTime * 3.3 + r1 * 17.0;
          float pop = step(0.9972, bmHashA(vec2(floor(fb), r4 * 97.0 + r2)))
                    * pow(1.0 - fract(fb), 4.0);

          /* Arms. The old pose was one angle for the whole stand driven purely
             by the meter; now each person has their own enthusiasm and their
             own phase against the beat, so on any given frame some are up,
             some are coming down and some never bothered. Flag-holders barely
             raise theirs — they have both hands on a pole — which is also what
             keeps the flag inside the billboard when the meter is full. */
          float pose = (0.30 + r1 * 1.25) * (1.0 - flag * 0.72);
          float ang = 0.42 + raise * 1.15 * pose - seated * 0.34
                    + sin(uBeatPos * 3.1416 + r2 * 6.2831) * 0.10 * mine;

          vBody = vec4(build * mirror, 0.096 + r2 * 0.038, ang, -aSide);
          /* The flag phase is WRAPPED before it crosses the varying. vProp is
             mediump on the other side, and a raw song-time phase reaches ~1080
             radians three minutes in, where fp16 resolves in half-radian steps
             — the wave would visibly ratchet, and only late in a song, which is
             the worst possible time to find out. Wrapping is free: sine does
             not care which turn it is on. */
          vProp = vec4(hat, flag, pop, fract(uTime * 0.7162 + r1) * 6.2831);

          /* Scale spread runs from children on the rail to adults. It used to
             be 0.62..0.86, which is close enough to one height that the bank
             read as a fence. */
          float sc = 0.54 + aSeed.y * 0.34;

          /* A flag does not fit in a person-shaped quad, so flag-holders get a
             wider one — and the fragment stage divides that width back out of
             its x, so the person inside is exactly the same size as everybody
             else and only the empty margin grew. Widening without that undo is
             the obvious version of this and it silently fattens one in
             fourteen people. */
          float wide = 1.0 + flag * 0.55;

          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          /* vLit.x used to carry raise, which the fragment stage never read.
             It now carries the baked seat occlusion — the row-depth, deck and
             aisle term solved once at build time — so the whole AO costs zero
             extra varyings and zero per-frame work. */
          vLit = vec4(aOcc.x, lamp, seated, smoothstep(18.0, 108.0, -mv.z));
          vRow = aOcc.zy;

          /* A terrace of perfectly upright billboards reads as a barcode. A
             couple of degrees of per-person lean plus a sway that follows the
             hop breaks it, and shearing about the feet is cheaper than a
             rotation and looks the same at this size. */
          float lean = (fract(r2 + r3) - 0.5) * 0.14 + sin(uBeatPos * 3.1416 + r1 * 6.2831) * 0.05 * mine * drive;
          vec2 pxy = vec2(position.x + position.y * lean, position.y);
          mv.xy += pxy * vec2(sc * 0.62 * (0.86 + r1 * 0.28) * wide, sc * 1.30 * (1.0 - seated * 0.16));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        ${SD_SEG}
        uniform highp float uHype;
        uniform vec3 uFlood, uHaze, uTrack;
        varying highp vec2 vUv;
        varying vec3 vShirt, vSkinC;
        varying vec4 vBody, vLit, vProp;
        varying vec2 vRow;
        void main(){
          float mirror = sign(vBody.x);
          float halfW = abs(vBody.x);
          float headR = vBody.y;
          float seated = vLit.z;
          float fade = vLit.w;

          vec2 q = vUv - vec2(0.5, 0.0);
          // Undo the extra width the vertex stage gave flag-holders, so every
          // body in the stand is drawn at the same scale in these coordinates.
          q.x *= mirror * (1.0 + vProp.y * 0.55);

          vec2 headC = vec2(0.0, 0.80);
          float head = length((q - headC) * vec2(1.14, 1.0)) - headR;
          float body = bmRoundRect(q - vec2(0.0, 0.36), vec2(halfW, 0.30), 0.11);
          vec2 shoulder = vec2(0.0, 0.56);
          vec2 dir = vec2(cos(vBody.z), sin(vBody.z)) * (0.30 - seated * 0.10);
          float arms = min(bmSeg(q - shoulder, vec2(0.0), dir),
                           bmSeg(q - shoulder, vec2(0.0), vec2(-dir.x, dir.y))) - 0.045;
          float limbs = min(head, arms);

          /* Cap or cocar, picked by the sign of vProp.x so the pair costs one
             select and no branch, with its magnitude carrying how big the
             thing is. The cocar is a scalloped half-disc: the cosine on its
             radius is the only thing making it read as feathers rather than as
             a bigger head at the twelve pixels it will ever get. */
          vec2 hq = q - headC;
          float cap = min(bmRoundRect(hq - vec2(0.0, headR * 0.58), vec2(headR * 1.05, headR * 0.34), 0.03),
                          bmRoundRect(hq - vec2(headR * 0.95, headR * 0.30), vec2(headR * 0.72, headR * 0.13), 0.02));
          float cocar = max(length(hq) - headR * abs(vProp.x) * (1.55 + 1.05 * cos(hq.x * 30.0)),
                            -(hq.y - headR * 0.25));
          float hatD = mix(1.0, mix(cap, cocar, step(0.0, vProp.x)), step(0.02, abs(vProp.x)));

          /* The flag waves on the phase the vertex stage handed down, which is
             built from song time — so a stand full of them ripples with the
             toada rather than against it. Travelling the wave along the cloth
             costs one sine and is the difference between a flag and a sticker.
             Everything is sized against the room actually left above the hand,
             because the hand moves: a fixed pole length pokes out of the top of
             the billboard and gets sliced flat the moment the meter fills. */
          vec2 hand = shoulder + dir * 1.02;
          float room = max(0.06, 0.95 - hand.y);
          vec2 fq = q - hand - vec2(0.0, room * 0.66);
          fq.x -= sin(vProp.w + fq.y * 14.0) * 0.045;
          float flagD = mix(1.0,
                            min(bmSeg(q, hand + vec2(0.0, -0.10), hand + vec2(0.0, room)) - 0.012,
                                bmRoundRect(fq - vec2(0.14, 0.0), vec2(0.13, min(0.085, room * 0.30)), 0.02)),
                            vProp.y);

          float d = min(min(body, limbs), min(hatD, flagD));

          /* Analytic LOD. A person a hundred units back is four pixels wide,
             and a crisp four-pixel silhouette crawls and sparkles the moment
             the camera shakes. Widening the edge with distance turns the far
             rows into the soft mush a crowd really is at that range, and the
             alpha that leaks out of the wider edge is also what keeps the far
             stand reading as solid instead of as a sprinkle. */
          float soft = 0.030 + fade * 0.14;
          float a = smoothstep(soft, -soft * 0.30, d);

          vec2 lampP = q - hand;
          float lampD = length(lampP);
          float lamp = smoothstep(0.085, 0.0, lampD) * vLit.y;
          float flash = vProp.z * exp(-length(q - vec2(0.0, 0.70)) * 8.0);

          // Early out before any shading: a person fills about a quarter of
          // their own quad, and there are nine thousand of the quads.
          if (a + lamp + flash < 0.008) discard;

          /* Shading, at last. Every one of these used to be flat colour times a
             single ramp — which is what the review meant by "no key/fill
             separation". A stadium has two sources and they do completely
             different jobs, so they are split here:

               KEY  — the floodlight rigs. High, outboard, warm on Garantido and
                      metal-halide cold on Caprichoso, and the only light in the
                      building with any direction to it. Heads and outboard
                      shoulders; shins get nothing.
               FILL — the lit cloud over the bowl and the bounce off the
                      concrete. Broad, weak, and BLOCKED by the facade for
                      anyone sitting under it, which is what the baked sky
                      visibility carries.

             Plus a cylindrical falloff across the torso so a body is a tube
             rather than a decal, and a rim on the edge facing the highway,
             because the track is the brightest thing in the building and it
             sits below and inboard of everybody. */
          float nx = q.x / (halfW + 0.06);
          float roundv = sqrt(max(0.0, 1.0 - min(1.0, nx * nx)));
          float up = smoothstep(-0.05, 0.95, vUv.y);
          float inb = nx * mirror * vBody.w;              // +1 toward the track
          float key = mix(0.24, 1.0, up) * mix(0.50, 1.0, roundv) * mix(1.0, 0.62, 0.5 + 0.5 * inb);
          float fill = (0.30 + 0.40 * up + 0.30 * roundv) * vRow.y;
          float rim = smoothstep(0.25, 1.0, inb) * (1.0 - roundv * 0.6);

          /* The row in front eats everyone's shins. That gradient is most of
             what says the rows are close together — without it even a full
             seating plan looks like separate people standing in open space —
             and it is now multiplied by the seat's own baked occlusion, so a
             body deep under the deck or in the middle of a block is genuinely
             darker than one on the end of a row by the aisle. That product
             spans about 4:1 across the bank. Before it existed the entire
             crowd shared one exposure, which is the "reads as wallpaper"
             finding in one number. */
          float shade = vLit.x * mix(0.18, 1.0, smoothstep(0.0, 0.42, vUv.y));

          float skinMix = smoothstep(0.012, -0.012, limbs - body);
          vec3 mat = mix(vShirt, vSkinC, skinMix);
          mat = mix(mat, mix(vShirt * 0.75 + uFlood * 0.10, mix(uFlood, vShirt, 0.40), step(0.0, vProp.x)),
                    smoothstep(0.012, -0.012, hatD - min(body, limbs)));
          mat = mix(mat, vShirt * 1.25 + uFlood * 0.10,
                    smoothstep(0.012, -0.012, flagD - min(body, limbs)));

          vec3 col = mat * (key * 0.60 + fill * 0.26) * shade;

          /* House light: the floods themselves, not the shirt reflecting them.
             This term is deliberately NOT tinted by the team colour and NOT
             scaled by whose side it is. The rival bank is nothing but a deep
             blue times a small number and it measured a mean of 18 out of 255
             — nearly black — while the red bank pinned its one hot channel.
             Light that is not the shirt is what lifts the dark half without
             touching the saturated half's peak, and it is also simply true:
             the same rig lights both halves of the Bumbódromo.

             It carries most of the key now, not a token 0.075 of it. The top
             of the range has to be occupied by something, and a hot pixel made
             of WARM WHITE is a hot pixel that still has three channels in it —
             where a hot pixel made of crowdA is one pinned red and two zeros,
             which is the crush itself. Widening the range this way widens it
             on both banks at once. */
          col += uFlood * (0.035 + key * 0.26) * shade * (0.72 + uHype * 0.42);
          col += mix(uTrack, vShirt, 0.35) * rim * (0.20 + uHype * 0.45) * shade;
          // The track spill is occluded too. It used to be the one unshaded
          // term in here, which put an identical bright floor on the shins of
          // all nine thousand people — a flat floor is a flat value, and it was
          // holding the bottom of the range up on both banks at once.
          col += uTrack * smoothstep(0.55, 0.0, vUv.y) * roundv * (0.05 + uHype * 0.12)
               * mix(0.35, 1.0, shade);

          /* The crest. The last two or three rows are the only bodies in the
             building with open sky behind them, so they are the only ones that
             get a back light — and they are exactly the ones standing on the
             "hard aliased diagonal" the review picked out. Lighting them
             instead of letting them fall off into the deck shadow turns that
             edge into a broken line of lit heads. */
          col += mix(uFlood, vShirt, 0.30) * vRow.x
               * smoothstep(0.45, 1.0, vUv.y) * (1.0 - roundv * 0.55) * (0.30 + uHype * 0.45);
          col += vec3(1.0, 0.90, 0.72) * (lamp * 1.7 + exp(-lampD * 11.0) * vLit.y * 0.35);
          col += vec3(1.0, 0.98, 0.94) * flash * 3.2;

          /* Everything at the far end sits in the same haze the stands and the
             backdrop dissolve into. Skip this and the crowd is the one layer in
             the frame still at full contrast a hundred units out, which reads
             as the stand being painted onto the sky.

             The haze target is modulated by the seat's own occlusion. Mixing
             every distant body toward ONE flat colour is the mechanism behind
             "there is no inter-row occlusion, so the crowd flattens into a
             texture the moment it's more than ~15m out": the rows were still
             there, they had simply all landed on the same value. Carrying the
             AO into the fog keeps the banding alive all the way to 100 units. */
          vec3 far = (uHaze * 1.55 + vShirt * 0.18) * mix(1.0, vLit.x, 0.55);
          col = mix(col, far, fade * 0.82);

          gl_FragColor = vec4(col, clamp(a * (0.86 + fade * 0.14) + lamp + flash * 0.6, 0.0, 1.0));
        }
      `,
    });

    this.crowd = new THREE.Mesh(geo, mat);
    this.crowd.frustumCulled = false;
    this.crowd.renderOrder = -3;
    this.crowdMat = mat;
    this.crowdGeo = geo;
    this.group.add(this.crowd);
  }

  /* ------------------------------------------------------------------ */
  _buildSpots(theme) {
    /* THREE shafts, not ten, and every one of them grows out of a floodlight
     * that is actually drawn in the frame.
     *
     * The art review: "Light shafts. Delete them or rebuild them. A real shaft
     * needs width divergence with distance, radial and longitudinal falloff,
     * source anchoring, and depth-aware fade so it doesn't cross the UI", and
     * separately "a fake volumetric draws on top of the UI".
     *
     * The previous pass rebuilt the profile maths and it changed almost
     * nothing on screen, because the fault was never in the fragment stage. It
     * was PLACEMENT. The rigs sat 20-50 units in front of the camera and aimed
     * 60-100 units past it, so a single shaft ran from a depth of about 30 to
     * a depth of about 150: the far end receded fivefold while the quad
     * widened fivefold, and the two cancel. That is a scratch by construction
     * — no taper can win an argument with perspective when it is only tied to
     * it. Worse, at those depths the lamp end was off the top of a 66-degree
     * portrait frame, so what was visible was the MIDDLE of the run: a bright
     * line with no source at either end, crossing the score, the COMBO counter
     * and the GALERA button.
     *
     * Both problems have one fix: root the shaft on the roof rig the backdrop
     * already paints, 120 units out. The whole shaft then lives at a nearly
     * constant depth (the tip measures 2.6% further away than the root), so
     * world-space divergence survives to the screen one-for-one, and the root
     * is anchored to a lens that is genuinely there.
     *
     * That rig is 44 bays around a cylinder of radius 120 centred on
     * (0, 22, -30), with a housing at fract(u * 44) = 0.5, so a bay INDEX is
     * enough to reconstruct a lens exactly — including that bay's own height
     * jitter, because the vertex stage below runs the same bmHashA the
     * backdrop does. Projecting bays 19..24 through the shipping camera
     * (eye 0,6.4,12.2 -> 0,0.9,-22, fov 65.9, 712x1490) puts them at x = 36,
     * 167, 294, 418, 545 and 676 px; measured off the capture the fixtures sit
     * at 30, 165, 290, 425, 545 and 680. Right to a few pixels — which also
     * tells us which bays are usable, given the DOM overlay:
     *
     *     bay 19 ->  5% of frame width   frame edge
     *     bay 20 -> 23%                  CLEAR
     *     bay 21 -> 41%                  CLEAR (the COMBO glyph starts at 45%)
     *     bay 22 -> 59%                  CLEAR (the COMBO glyph ends at 57%)
     *     bay 23 -> 77%                  15 px from the button stack
     *     bay 24 -> 95%                  underneath the button stack
     *
     * Three of the six visible fixtures stand in clean sky, so three shafts
     * get built. Bays 19, 23 and 24 are exactly the streaks the review picked
     * out, and there is no aim or length that keeps a shaft rooted there off
     * the HUD: a beam the screen guard has to erase is a draw call spent on
     * nothing. Fewer, better beams.
     */
    const bays = [20, 21, 22];
    const count = bays.length;
    const base = new THREE.PlaneGeometry(1, 1);
    const geo = new THREE.InstancedBufferGeometry();
    geo.index = base.index;
    geo.attributes.position = base.attributes.position;
    geo.attributes.uv = base.attributes.uv;
    const aSeed = new Float32Array(count * 3);
    const aBay = new Float32Array(count);
    const rand = rng(0x5907);
    for (let i = 0; i < count; i++) {
      aBay[i] = bays[i];
      // x: cone class and sweep rate, y: size class, z: lean and phase. No
      // world position rides in any more — the shader derives it from the bay,
      // so the root cannot drift off its housing if either end is retuned.
      aSeed[i * 3] = rand(); aSeed[i * 3 + 1] = rand(); aSeed[i * 3 + 2] = rand();
    }
    geo.setAttribute('aSeed', new THREE.InstancedBufferAttribute(aSeed, 3));
    geo.setAttribute('aBay', new THREE.InstancedBufferAttribute(aBay, 1));
    geo.instanceCount = count;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);

    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uColor: { value: theme.secondary.clone() },
        uFlood: { value: theme.flood.clone() },
        uHype: { value: 0.5 },
        uBeat: { value: 0 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${ARENA_CHUNK}
        attribute vec3 aSeed;
        attribute float aBay;
        uniform highp float uTime;
        uniform float uHype, uBeat;
        varying highp vec4 vClip;
        varying highp vec2 vUv;
        varying float vI, vT, vK, vG;
        void main(){
          vUv = uv;

          /* ---- where the lamp actually is -----------------------------
             These five lines are the backdrop's roof block, verbatim: same 44
             bays, same bmHashA, same per-bay height jitter, same mast length.
             The chunk is included here for exactly that reason — copying the
             FORMULA instead of baking a position on the CPU is what guarantees
             the shaft root and the housing can never drift apart. A housing is
             centred on fract(rigU) = 0.5, so bay n puts its lens at
             u = (n + 0.5) / 44. */
          const float HOR = 0.352;
          float bh1 = bmHashA(vec2(aBay * 0.371, 4.0));
          float bh2 = bmHashA(vec2(aBay * 0.911, 9.0));
          float bh3 = fract(bh1 * 7.13 + bh2 * 3.77);
          float roofY = (HOR + 0.088) + (bh1 - 0.5) * 0.011 + step(0.60, bh3) * 0.010;
          float rigV = roofY + mix(0.034, 0.058, bh3);
          // Cylinder to world: radius 120, geometry mirrored in x, 110 units
          // tall about its own centre, mesh parked at (0, 22, -30).
          highp float th = 6.2831853 * (aBay + 0.5) / 44.0;
          vec3 lens = vec3(-120.0 * sin(th), rigV * 110.0 - 33.0, 120.0 * cos(th) - 30.0);

          /* The shaft climbs out of it. It leans AWAY from the arena axis
             because the fixture is aimed inward at the floor, so the spill
             that lights the haze above the housing goes outward and back; and
             it sweeps a few units, because a stadium rig sweeps by TURNING and
             a column that stands perfectly still is the clearest tell of a
             fake one. The lean is also what walks the two centre shafts off
             the COMBO counter and the right-hand one off the button stack, so
             the screen guard in the fragment stage is a safety net rather than
             the design. */
          float rise = 21.0 + aSeed.y * 8.0;
          highp float ph = uTime * (0.09 + aSeed.x * 0.11) + aSeed.z * 6.2831853;
          vec3 tip = lens;
          tip.y += rise;
          tip.x += sign(lens.x) * (1.5 + aSeed.z * 2.0) + sin(ph) * 3.0;

          /* Both ends go to view space and the quad is laid out along the 2D
             line between them. The perpendicular is taken in view space rather
             than in clip space: it is an approximation, but a beam is a smear
             of light and the error is invisible, whereas doing it properly
             would need a per-vertex divide. */
          vec4 mvA = modelViewMatrix * vec4(lens, 1.0);
          vec4 mvB = modelViewMatrix * vec4(tip, 1.0);
          float t = 1.0 - uv.y;                       // 0 at the lens, 1 at the tip
          vec4 mv = mix(mvA, mvB, t);
          vec2 axis = mvB.xy - mvA.xy;
          vec2 nrm = normalize(vec2(-axis.y, axis.x) + vec2(1e-4, 0.0));

          /* The cone, in WORLD units, which is the only place a cone means
             anything. The old taper was a ratio on a quad whose far end was
             receding just as fast, so it bought nothing; this one is a radius
             in metres on a shaft that holds its depth, so it lands on screen
             at face value. At 155 units out one world unit is 7.4 px, which
             budgets the median instance at a 33 px root — the housing aperture
             measures 48 px — opening to 112 px over a 190 px run, i.e. 3.4x
             divergence. Squared-ish in t so it opens the way a cone does
             rather than linearly.
             1.75 radii of headroom on the billboard so the gaussian skirt has
             somewhere to land inside it and the quad's own edge never shows. */
          float r0 = 1.8 + aSeed.y * 0.7;
          float g = mix(1.0, 2.9 + aSeed.x * 1.0, t * (0.42 + 0.58 * t));
          mv.xy += nrm * position.x * 3.5 * (r0 * g);

          vI = (0.45 + 0.55 * (0.5 + 0.5 * sin(uTime * 1.3 + aSeed.x * 9.0)))
             * (0.30 + uHype * 0.95 + uBeat * 0.40);
          vT = t;
          vK = aSeed.z;
          vG = g;
          gl_Position = projectionMatrix * mv;
          vClip = gl_Position;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${ARENA_CHUNK}
        uniform vec3 uColor, uFlood;
        uniform highp float uTime;
        varying highp vec4 vClip;
        varying highp vec2 vUv;
        varying float vI, vT, vK, vG;
        void main(){
          /* ---- the HUD guard -------------------------------------------
             "A fake volumetric draws on top of the UI." It does, and no amount
             of world-space aiming fixes it on a portrait phone, because in
             this composition the sky IS the HUD: the score owns the top strip,
             the button stack owns the right edge and the COMBO counter sits
             dead centre at a quarter height. So the shaft fades out in screen
             space where it would collide, which is what a compositor would do
             and what the review asked for.

             Screen position comes back exactly, with no viewport uniform:
             clip.xy and clip.w are both affine in the vertex position, so the
             perspective-correct interpolator reproduces them, and this divide
             is the same one the rasteriser already did. sc is 0..1 across and
             up, uy counts DOWN from the top of the frame so the numbers below
             read the way the overlay was measured.

             Boxes measured off the 712x1490 capture, not guessed:
               score / title / pause   uy < 0.11    (content ends at 95 px)
               button stack            sc.x > 0.785, uy 0.086 .. 0.393
               COMBO glyph and label   sc.x 0.45 .. 0.57, uy 0.205 .. 0.301
             Each one is padded outward to where the fade should be complete
             and given a soft edge 0.05 to 0.09 wide — 35 to 65 px, which is
             several times the widest ramp in the beam itself, so the guard
             dissolves the shaft instead of cutting a hole in it. 6% is left
             behind on purpose: a term that reaches exactly zero pops at its
             own boundary every time the camera shakes, and 6% of a shaft body
             that reads under 50/255 is under one code value. Measured through
             the whole quad at peak hype, the worst value any beam puts inside
             those boxes is 0/255, 0/255 and 111/255 respectively — the last
             one a corner sliver, dealt with below. */
          highp vec2 sc = vClip.xy / vClip.w * 0.5 + 0.5;
          highp float uy = 1.0 - sc.y;
          float ui = smoothstep(0.185, 0.110, uy);
          ui = max(ui, smoothstep(0.700, 0.785, sc.x) * bmSlab(uy, 0.10, 0.46, 0.07));
          // The COMBO band is carried 40 px BELOW the label, to 0.34, because
          // the roof rig sits at uy 0.291..0.316 — the housings and the caption
          // already share a row of pixels, so the guard has to cover the row
          // the shafts are rooted in rather than stopping where the text does.
          // Measured: it takes the worst value inside the counter's box from
          // 126 to 111 of 255 at a full hype-plus-beat transient, and from 40
          // to 33 in normal play. Pushing it further buys nothing, because the
          // limiter is the horizontal ramp: bay 22's lens is 19 px from the
          // last letter, and a ramp steep enough to separate them would cut a
          // visible edge across the shaft.
          ui = max(ui, bmSlab(sc.x, 0.44, 0.58, 0.08) * bmSlab(uy, 0.17, 0.34, 0.05));
          // And the frame edges themselves, which are not HUD but are where a
          // shaft stops being a shaft and becomes a bar down the side of the
          // picture. This one is insurance for aspect ratios the bay table was
          // not measured on; at 712x1490 the beams never reach it.
          ui = max(ui, max(smoothstep(0.09, 0.015, sc.x), smoothstep(0.91, 0.985, sc.x)));
          float clear = 1.0 - min(ui, 1.0) * 0.94;

          float x = abs(vUv.x - 0.5) * 2.0;

          /* ---- radial profile -------------------------------------------
             The quad carries 1.75 beam radii, so the beam's own edge sits at
             x = 0.57 and the gaussian still has room to skirt out before the
             billboard runs out. Tighter near the lens and diffuse at the tip,
             because that is the one thing a cone does that a cylinder does
             not. Multiplying by (1 - x*x) makes the beam exactly zero AT the
             quad edge, so the billboard's own boundary can never show as a
             line however far the profile opens — the failure mode of simply
             widening a gaussian. */
          float sig = mix(0.46, 0.62, vT);
          float e = max(0.0, 1.0 - x * x);
          float beam = exp(-(x * x) / (sig * sig)) * e;
          float skirt = e * e;

          /* ---- falloff along the length ---------------------------------
             Two mechanisms, both real. The cone spreads a fixed flux over a
             section that grows with vG, so the line integral through it drops
             as 1/vG; and the air scatters the rest of it out exponentially.
             Then it ENDS, which the old one never did — it still carried 4% of
             its peak at the aim point and simply stopped, and on additive
             blending over a black sky a line terminating in mid-air is the
             whole tell. Ported to plain JS and run through exposure 0.74, the
             ACES fit and the sRGB encode, on axis at mid hype: 188/255 at the
             lens, 49 a fifth of the way up, 19 at half, 2 at four fifths, zero
             past 90%. It dissolves. */
          float fall = exp(-vT * 2.3) * smoothstep(0.98, 0.62, vT) / vG;
          float shape = (beam * 0.34 + skirt * 0.10 * (0.30 + vT)) * fall * vI;
          // Discard the empty part of the bounding quad, and everything the
          // guard has already taken, before touching the noise. These are big
          // billboards; the guard makes them cheaper, not dearer.
          if (shape * clear < 0.0010) discard;

          /* Haze is never uniform. Two scales: fine grain across the beam, and
             slow bands of density drifting DOWN it. The second is the term
             that makes intensity vary along the run instead of decaying like a
             formula, and it is the difference between a beam and a decal. */
          highp vec2 np = vec2(vUv.x * 3.0 + vK * 9.0 - uTime * 0.06, vT * 3.4 - uTime * 0.22);
          float grain = (0.62 + 0.55 * bmNoiseA(np))
                      * (0.74 + 0.46 * bmNoiseA(vec2(vK * 21.0, vT * 1.35 - uTime * 0.09)));

          /* The root. exp(-vT*vT*160) is about 13 px tall on a 190 px run, and
             it gets its OWN radial gaussian rather than riding on the cone's:
             a third of the quad instead of half puts the blooming core at
             16-18 px across instead of 34, which is both truer (a lens is hot
             at its centre, not across the whole mouth of the cone) and what
             keeps bay 22's root clear of the COMBO label 13 px to its left.
             Written linear it lands at 0.62 against a bright-pass cut-in of
             0.507, so this — and nothing else in the shaft — blooms, which is
             what makes the eye read a lens rather than a stripe. The far end is
             at 0.005, a hundredth of the threshold. */
          float src = exp(-vT * vT * 160.0) * exp(-x * x * 9.0) * e;

          float a = min(shape * grain + src * vI * 0.34, 0.72) * clear;
          // Colour temperature runs from the lamp's own white out to the boi's
          // colour down the shaft, because the far end is not the lamp, it is
          // the air the arena has already tinted.
          vec3 col = mix(uColor, uFlood, 0.35 + beam * 0.45) * (0.35 + vI * 0.35)
                   + uFlood * src * 0.75;
          gl_FragColor = vec4(col, a);
        }
      `,
    });
    this.spots = new THREE.Mesh(geo, mat);
    this.spots.frustumCulled = false;
    this.spots.renderOrder = -4;
    this.spotMat = mat;
    this.group.add(this.spots);
  }

  /* ------------------------------------------------------------------ */
  setTheme(theme) {
    this.theme = theme;
    const side = theme.key === 'garantido' ? -1 : 1;
    const b = this.backdropMat.uniforms;
    b.uSky.value.copy(theme.bg);
    b.uHorizon.value.copy(theme.deep);
    b.uMine.value.copy(theme.crowdA);
    b.uRival.value.copy(theme.crowdB);
    b.uFlood.value.copy(theme.flood);
    b.uHaze.value.copy(theme.haze);
    b.uHazeAmt.value = 0.55 + theme.hazeStrength;
    b.uMySide.value = side;

    const c = this.crowdMat.uniforms;
    c.uMine.value.copy(theme.crowdA);
    c.uRival.value.copy(theme.crowdB);
    c.uFlood.value.copy(theme.flood);
    c.uHaze.value.copy(theme.haze);
    c.uTrack.value.copy(theme.laneGlow);
    c.uMySide.value = side;

    const s = this.standsMat.uniforms;
    s.uMine.value.copy(theme.crowdA);
    s.uRival.value.copy(theme.crowdB);
    s.uConcrete.value.copy(theme.concrete);
    s.uFlood.value.copy(theme.flood);
    s.uHaze.value.copy(theme.haze);
    s.uMySide.value = side;

    const k = this.crestMat.uniforms;
    k.uMine.value.copy(theme.crowdA);
    k.uRival.value.copy(theme.crowdB);
    k.uConcrete.value.copy(theme.concrete);
    k.uFlood.value.copy(theme.flood);
    k.uHaze.value.copy(theme.haze);
    k.uMySide.value = side;

    this.spotMat.uniforms.uColor.value.copy(theme.secondary);
    this.spotMat.uniforms.uFlood.value.copy(theme.flood);
  }

  setCrowdBudget(n) {
    this.crowdGeo.instanceCount = Math.max(40, Math.min(this.maxCrowd, n | 0));
  }

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    this.crowdMat.uniforms.uBeatPos.value = beat;
    this.crowdMat.uniforms.uUnison.value = unison;
    this.crowdMat.uniforms.uTime.value = time;
    this.crowdMat.uniforms.uHype.value = hype;
    this.crowdMat.uniforms.uBeat.value = beatPulse;
    this.standsMat.uniforms.uTime.value = time;
    this.standsMat.uniforms.uHype.value = hype;
    /* A chant is supposed to change the room, not just the people in it. The
       same unison ramp that collapses the crowd's jump lag also lifts the
       concrete, the far bowl and the roof spill, so a galera reads as the
       building coming up rather than as one layer animating on its own. */
    this.standsMat.uniforms.uUnison.value = unison;
    this.crestMat.uniforms.uTime.value = time;
    this.crestMat.uniforms.uHype.value = hype;
    this.crestMat.uniforms.uUnison.value = unison;
    this.backdropMat.uniforms.uUnison.value = unison;
    this.spotMat.uniforms.uTime.value = time;
    this.spotMat.uniforms.uHype.value = hype;
    this.spotMat.uniforms.uBeat.value = beatPulse;
    this.backdropMat.uniforms.uTime.value = time;
    this.backdropMat.uniforms.uHype.value = hype;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}
