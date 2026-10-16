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

/* Rescale a colour so its WRITTEN luminance is exactly l, leaving its hue and
   saturation alone. Everything in this game is graded in display-referred
   written values (see the calibration table in the notes), and the response
   runs PER CHANNEL through the tone curve, so a saturated colour normalised on
   its peak channel lands nowhere near a neutral one at the same nominal value:
   Caprichoso's cold steel at peak 0.50 measures roughly half the luminance of
   a neutral 0.50. Normalising on luminance instead is the only way the warm
   rig and the cold rig can sit on ONE value ladder and differ only in hue,
   which is exactly the invariant that keeps the two bois reading as two
   different buildings rather than as one building at two exposures. */
vec3 bmAtLuma(vec3 c, float l){
  return c * (l / max(dot(c, vec3(0.2126, 0.7152, 0.0722)), 1e-4));
}

/* A soft ceiling on the MAX CHANNEL: identity below the knee, asymptotic to
   top above it, and it scales all three channels by ONE factor. The single
   factor is the whole point — a per-channel clip walks Garantido's warm steel
   toward cyan exactly as it brightens, which is the one thing a colour-graded
   surface must never do. Used wherever a term is driven by the Galera meter
   AND the chant, because those two sum to nearly twice the resting drive and a
   surface that was correctly placed under the bright pass at rest will sail
   straight through it during a galera. */
vec3 bmSoftCap(vec3 c, float knee, float top){
  float mx = max(max(c.r, c.g), c.b);
  float cap = knee + (top - knee) * (1.0 - exp(-max(0.0, mx - knee) / (top - knee)));
  return c * min(1.0, cap / max(mx, 0.0001));
}
`;

function steelColor(theme, color = new THREE.Color()) {
   color.copy(theme.roof).lerp(theme.flood, 0.24);
   const luminance = color.r * 0.2126 + color.g * 0.7152 + color.b * 0.0722;
   return color.setRGB(
      luminance + (color.r - luminance) * 0.25,
      luminance + (color.g - luminance) * 0.25,
      luminance + (color.b - luminance) * 0.25,
   );
}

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
        uRoof: { value: steelColor(theme) },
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
        /* Clip space, carried across so the roof can find out where it landed
           on the SCREEN. There is no viewport uniform in here, but clip.xy and
           clip.w are both affine in the vertex position, so the
           perspective-correct interpolator reproduces them exactly and the
           divide on the other side is the one the rasteriser already did. The
           roof now covers the whole top of the frame, which is precisely where
           the score, the button stack and the combo counter live, so its hot
           terms have to be able to see the HUD to get out of its way. */
        varying highp vec4 vClip;
        void main(){
          vUv = uv;
          vClip = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
          gl_Position = vClip;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${ARENA_CHUNK}
        uniform vec3 uSky, uHorizon, uMine, uRival, uFlood, uHaze, uRoof;
        uniform highp float uTime;
        uniform float uHype, uMySide, uHazeAmt, uUnison;
        varying highp vec2 vUv;
        varying highp vec4 vClip;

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
             bank whose aSide is -1, hence the sign.

             u = 0.5 is dead ahead — the bay grid puts bay 21.5 at world
             (0, y, -150) — so the joint between the two torcidas landed on the
             exact screen column the notes spawn on, and a hard saturated
             red-to-blue edge is the worst possible thing to put behind a note.
             SEAM_U moves it four and a half metres of arc off the centreline,
             which is 46 screen pixels at this distance: enough that the eye
             stops reading it as the middle of the picture, small enough that
             the far bowl still lines up with the banks in front of it. The
             pier below then stands ON the joint, which is the half of the fix
             that actually matters. */
          const float SEAM_U = 0.4940;
          highp float seamS = sin((u - SEAM_U + 0.5) * 6.2831853);
          float sideSign = 1.0 - 2.0 * smoothstep(-0.22, 0.22, seamS);
          float mine = clamp(sideSign * uMySide * 0.5 + 0.5, 0.0, 1.0);
          vec3 torcida = mix(uRival, uMine, mine);
          /* AND A SECOND, MUCH SHARPER SPLIT FOR THE SEATING. The 0.22 window
             above is 0.0706 of the ring, which sounds small and is FIFTY-SIX
             PERCENT OF THE FRAME WIDTH at this distance — so more than half of
             the far bowl was a red-to-blue lerp, i.e. purple, i.e. exactly the
             desaturation the review is objecting to, arrived at from the other
             direction. The reference photograph's whole point is that the split
             is absolute: one half of the room is blue and the other is red,
             with nothing in between.

             Light does blend, so the sky glow, the roof mass and the fascia
             keep the wide window. PEOPLE do not: there is a barrier between the
             two sectors and the shirts change colour across it in the width of
             a gangway. 0.028 is 0.0089 of the ring, which is a hundred device
             pixels — about the width of the stair core standing on the joint,
             so the transition is essentially covered by the one object that
             exists to cover it. */
          float seatSign = 1.0 - 2.0 * smoothstep(-0.028, 0.028, seamS);
          float mineSeat = clamp(seatSign * uMySide * 0.5 + 0.5, 0.0, 1.0);
          vec3 torSeat = mix(uRival, uMine, mineSeat);
          /* uUnison is the chant, and it used to be worth half of what the
             Galera meter is worth to every term in this shader. Measured with
             a chant live, the frame mean moved 29.9 to 32.1 — seven percent,
             which is not an eruption, it is a rounding error. A galera is the
             loudest thing that happens in the Bumbódromo and the building is
             supposed to answer it, so unison is now worth nearly as much as a
             full meter on its own: the far bowl comes up, the towels in it
             surge, the fascia lights, the shafts sweep and the rigs flare. */
          float lift = uHype + uUnison * 0.95;

          /* ---- sky ------------------------------------------------------
             A clear ramp is the giveaway of a cheap backdrop. Parintins in
             June is humid, so there is always low cloud over the arena, and
             that cloud is lit from BELOW by the building — which is also how
             the sky gets any colour at all at night. */
          vec3 col = mix(uHorizon, uSky, pow(smoothstep(HOR, 1.0, h), 1.4));

          /* NIGHT IS NIGHT IN BOTH BUILDINGS, and getting that wrong is what
             made Garantido's sky brown.

             The sky is the whole top of the frame again, seen through and
             around an open steel rig, and every additive term in this block
             lands in it. Those terms were all built out of torcida and uFlood,
             and on Garantido BOTH of those are warm: a saturated red torcida
             times a tungsten flood. Two warm terms in a product, run through a
             per-channel tone curve, do not make a warm grey, they make an
             orange stain — the same arithmetic that once turned the sand apron
             into wet mud. Measured off the frame, the surviving sky band read
             rgb (26.8, 2.0, 2.0): all of its luminance in one channel, i.e.
             brown. Caprichoso's identical code path read (6.9, 3.7, 18.6),
             which is night, because its two colours happen to be cold.

             So the sky's colour is no longer either of them. NIGHT_SPILL is
             the colour of humid air over a lit stadium — nearly neutral,
             biased cold, because that is what the sky IS at midnight — and the
             boi's colour is a 20% TINT on it rather than the whole of it. Both
             bois then land within 3% of the same luminance (0.402 vs 0.417
             written) with the same cold cast, and the difference between the
             two skies becomes the stars and the roof line, which is where a
             difference belongs.

             skyAmt is the other half. hazeStrength is deliberately different
             between the two rigs (0.55 against 0.35) and it belongs on the
             shafts and the horizon veil — but applied to the SKY it handed
             Garantido 22% more of every one of these terms on top of the hue
             problem. Up here it is worn down to a third of its throw, so the
             two buildings' skies are within 7% of each other by construction. */
          const vec3 NIGHT_SPILL = vec3(0.34, 0.44, 0.78);
          vec3 spill = mix(NIGHT_SPILL, torcida, 0.20);
          float skyAmt = mix(1.0, uHazeAmt, 0.35);

          highp vec2 cl = vec2(u * 26.0 + uTime * 0.010, h * 7.0);
          float cloud = bmNoiseA(cl) * 0.66 + bmNoiseA(cl * 2.07 + 11.0) * 0.34;
          cloud = smoothstep(0.40, 0.86, cloud);
          float lowLit = smoothstep(0.98, HOR + 0.02, h);
          /* The coefficients came down with the colour change and they had to.
             NIGHT_SPILL carries a written luminance of 0.40 against the old
             mix(uHaze, torcida, 0.5)'s 0.12-0.16, so holding the old numbers
             would have made the sky three times brighter in the act of fixing
             its hue. These land the cloud at 0.061 of luminance against
             Caprichoso's old 0.100 — i.e. the boi whose sky was already right
             gets a slightly deeper one, and the boi whose sky was wrong gets
             the same sky rather than its own. The stars carry the band now,
             which is what the review asked for and what a night sky does. */
          col += spill * cloud * lowLit * (0.060 + lift * 0.100);

          // The dome of spill the building throws into that cloud. This is the
          // one term that stops the top of the frame being pure black. Same
          // treatment: the flood is a quarter-strength tint on the night, not
          // a second saturated colour multiplied into the first.
          float dome = pow(smoothstep(0.95, HOR, h), 2.2);
          col += mix(spill, uFlood, 0.22) * dome * (0.055 + lift * 0.090) * skyAmt;

          /* Stars, before anything bright, so the spill washes them out the way
             it really does over a lit stadium.

             THE FIELD NOW RUNS ALL THE WAY TO THE TOP OF THE FRAME, because
             the arena is open to the sky again. While a fabric canopy owned
             everything above h 0.61, the only sky in the picture was the band
             between the far stand's roof and that edge and the ramp had to be
             squeezed into it; now the ramp opens at h 0.50 and is at full
             value by 0.557, which is the top of the far roof, and everything
             above that is night. The rig is composited over this, so the steel
             masks the stars behind it for free and the gaps in the lattice do
             not — which is most of why an open truss reads as open.

             The FIELD's scale was solved for that narrow band and it is still
             right, but the reason has changed: 220 by 96 cells on this cylinder
             is 26 screen pixels wide by 7 tall — horizontal streaks, not points
             — because the ratio of pixels-per-unit between the two axes here is
             8.4 to 1. 700 by 90 is what makes a cell square: eight pixels each
             way, about ninety across the frame and thirty up the sky the rig
             now sits in, which is a couple of thousand cells rather than the
             seven hundred the canopy left.

             AND THEN THERE WERE STILL NO STARS, because the field was drawn
             with step() on VALUE NOISE and value noise cannot reach its own
             extremes. bmNoiseA is a bilinear blend of four corner hashes, so
             for a sample to exceed 0.982 essentially all four corners have to,
             and the measured occupancy of that threshold is a few hundredths
             of a percent of cell area rather than the 1.8% the number looks
             like. Over the whole visible sky band that is well under ONE star.
             It is now built the way a star field has to be: one hash per CELL
             decides whether that cell has a star at all, two more place it
             inside the cell, and the star is a radial falloff around that
             point. Same cost to within a hash, and the threshold now means
             exactly what it says. */
               if (h > HOR + 0.150) {
                  highp vec2 stC = vUv * vec2(700.0, 90.0);
                  highp vec2 stI = floor(stC);
                  vec2 stF = fract(stC);
                  float sHash = bmHashA(stI);
                  vec2 stP = vec2(0.26 + 0.48 * fract(sHash * 41.37),
                                          0.26 + 0.48 * fract(sHash * 97.11 + 0.317));
                  float star = step(0.9720, sHash) * smoothstep(0.30, 0.045, length(stF - stP));
                  float twk = 0.52 + 0.48 * sin(uTime * 2.1 + sHash * 90.0);
                  col += vec3(0.78, 0.85, 1.0) * star
                         * smoothstep(HOR + 0.150, HOR + 0.205, h) * twk * (1.0 - cloud * 0.80) * 0.64;
               }

          /* ---- the far end of the bowl ----------------------------------
             The stands geometry stops at z -100. Everything past that is
             painted here, and it is the whole reason the arena reads as
             enclosed instead of as two banks in a void. */
          float deckTop = HOR + 0.088;
          float bowl = smoothstep(HOR - 0.078, HOR - 0.048, h)
                     * smoothstep(deckTop + 0.012, deckTop - 0.020, h);
          if (bowl > 0.0) {
          float rowT = (h - (HOR - 0.062)) / 0.152;          // 0..1 up the far bank

          /* THIS IS A SEATING PLAN NOW, NOT A NOISE FIELD, and that is the
             whole of the "gingham wall" fix.

             What was here was bmBand(rowT * 26) for the rows crossed with
             value noise at u * 3400 for the people. Both of those are PERIODIC
             ON A PERFECT LATTICE: the row band is a ruled horizontal every 9.3
             device pixels along its entire 754-unit run, and value noise puts
             its extrema exactly on integer cell corners, so its second octave
             at u * 9180 — 1.2 device pixels per cell, i.e. under Nyquist —
             beat against the pixel grid into a second, coarser lattice. A
             regular grid crossed with a regular grid is gingham, and that is
             precisely what the art review photographed: "a perfectly regular
             checkerboard across x 0.15-0.75". It sat next to the instanced
             crowd, which is built on the real seating plan and does not do
             this, and the break was the first thing the reviewer's eye went to.

             So the far bowl is built the way the stands' painted crowd field
             is built, because that one measured correct: explicit rows,
             explicit seats, ALTERNATE ROWS OFFSET HALF A SEAT, a per-row
             lateral wander on top of that, and a per-seat hash displacing the
             body in BOTH axes. There is no lattice left for the eye to lock
             on to — the columns are broken by the half-seat stagger, the rows
             are broken by the wander, and every individual seat is off its own
             grid point by up to a fifth of a cell in each direction.

             The counts are not free parameters, and the first pass got them
             wrong by inheriting them from the noise field it replaced. 3400
             seats around the ring is 2.1 DEVICE PIXELS per seat against a row
             pitch of 9.3, i.e. a cell three and a half times taller than it is
             wide — so every body came out as a vertical capsule, the half-seat
             stagger between rows was one pixel and therefore invisible, and the
             field re-formed into ruled columns of pills. A far terrace is the
             other way round: the ROWS are the structure you can see, because
             the rake compresses them and the shadow of each row falls on the
             one behind. 1700 gives 4.2 pixels per seat, which makes the
             half-seat stagger a legible two pixels, and the body is then held
             to 0.30 of the cell in height so a real gap of shadowed deck
             survives between rows.

             It is also cheaper than what it replaces: three bilinear value
             noise taps (twelve hashes) become four hashes and one noise tap
             for the lighting blotch. */
          const float FB_ROWS = 26.0;
          const float FB_SEATS = 1700.0;
          /* AND THE ROWS DO NOT RULE. A row at constant h on this cylinder is
             a perfectly horizontal line across the whole frame, which is the
             failure this backdrop has already been rebuilt for twice (the roof
             lip, the fascia). It is also wrong: the far bowl is a CURVE seen
             from one end of the arena, so its rows do not land on constant
             screen rows — they rise and fall as the bank turns away. One slow
             wave, about a 400 pixel wavelength and plus or minus five pixels
             of throw, is enough that the eye stops finding the grid, and it is
             continuous everywhere so nothing steps across it. */
          highp float fbRowF = rowT * FB_ROWS + (bmNoiseA(vec2(u * 18.0, 3.0)) - 0.5) * 1.15;
          float fbRowI = floor(fbRowF);
          float rowH = bmHashA(vec2(fbRowI * 0.7193, 5.0));
          highp float fbSeatF = u * FB_SEATS + fract(fbRowI * 0.5) + (rowH - 0.5) * 0.66;
          highp float fbSeatI = floor(fbSeatF);
          float fbh1 = bmHashA(vec2(fbSeatI, fbRowI * 3.13 + 11.0));
          float fbh2 = fract(fbh1 * 41.31 + 0.173);
          float fbh3 = fract(fbh1 * 91.77 + 0.611);

          /* One body per seat, jittered off its own grid point in both axes.
             THE ROWS ARE NOT DRAWN AS GAPS. That was the second thing this
             block got wrong: a blob at half coverage in each axis comes back as
             a bead curtain, and a blob that fills the width but not the height
             comes back as red stripes on black — measured, the body sat at 182
             of 255 on its top channel against a deck at 56, a ratio of three
             and a quarter, which is a strip light and not a stand. A packed
             terrace at two hundred units is a CONTINUOUS field of colour with
             the row structure written into its SHADING: each row in shadow at
             its feet where the row in front covers it, and lit at its heads.

             So the body now covers about ninety percent of its cell in both
             axes — seats merge sideways into a run and rows merge upward into
             a field — and rowShade below puts the separation back at a ratio
             the eye reads as depth rather than as hardware. The soft edge is
             3.7 device pixels vertically, which is also what stops the field
             sparkling when the camera shakes; that is the one thing the
             bilinear noise this replaces did get right. */
          vec2 fbq = vec2(fract(fbSeatF) - 0.5 + (fbh2 - 0.5) * 0.34,
                          fract(fbRowF) - 0.42 + (fbh3 - 0.5) * 0.26);
          float person = smoothstep(0.62, 0.20, length(fbq * vec2(0.42, 1.05)));

          /* Gangways. A bowl this size is cut into sectors, and the vertical
             breaks are the one feature that runs the other way to the rows —
             the same argument the near stands' aisles are built on. They are
             deliberately NOT evenly spaced: the aisle sits at a per-sector
             hashed position inside its own sector and carries a per-sector
             depth, so a run of them reads as a bowl that was laid out by
             somebody rather than as another ruled grid. */
          highp float fbSect = fbSeatF / 29.0;
          float sectH = bmHashA(vec2(floor(fbSect) * 1.31, 21.0));
          float aisle = smoothstep(0.052, 0.016, abs(fract(fbSect) - 0.18 - sectH * 0.62))
                      * (0.45 + 0.55 * sectH);
          person *= 1.0 - aisle * 0.92;

          /* HOW THE ROW IS LIT. A per-row hash alone would be a ruled band of
             constant value across the whole frame — the thing this block is
             being rebuilt to stop — so it is multiplied by a low-frequency
             blotch along the run (twelve cells across the visible arc, about
             120 device pixels each). That is what an uneven fill light on a
             far terrace actually looks like, and it means no two points on the
             same row share a value. */
          float fbLit = (0.78 + 0.24 * rowH)
                      * (0.76 + 0.48 * bmNoiseA(vec2(u * 90.0, fbRowI * 0.37)));

          /* THE HOUSE LIGHT ON THE FAR BOWL IS SIDE-AWARE, for the same reason
             the near banks' is — see the crowd fragment. On your own half the
             rig is simply the rig. On the rival's half a full-strength flood
             in the opposite colour temperature is a second reflectance laid
             over their shirts, and the composite's highlight chroma ceiling
             then finishes the job: their half of the bowl goes pastel. Here it
             is their own colour with the flood as a 28% tint, at about 55% of
             the flood's luminance, which is quieter AND still theirs. The tint
             is not optional and 0.15 was too little: a saturated primary times
             a number is ONE channel with two at zero, and a pixel with one
             channel carries no value information at all — the crowd shader
             already paid for that lesson once. 0.28 puts real tone back into
             the other two channels while leaving R:B at 2.6. */
          vec3 fbLampAway = mix(torSeat * 1.5, uFlood, 0.28);
          vec3 fbLamp = mix(fbLampAway, uFlood, mineSeat);

          /* The far curve of the bowl used to dissolve into near-black, and in
             every photograph of the real place it does the opposite: it is the
             most PACKED thing in frame, brightly lit, and legible as thousands
             of people even though not one of them resolves. Measured through
             the real chain the old mix landed at 54/255 of luminance in normal
             play, which is under the unlit concrete in front of it — so the eye
             had nothing to separate them with and read the far end as a void.

             Those numbers originally came out of a JS port of the post chain
             and they were WRONG — not by a little, by an order of magnitude.
             Read back off the actual composited frame with gl.readPixels, this
             band was sitting at a mean of 15 and a median of 3, i.e. black. The
             port had modelled exposure and the tone curve and nothing else, and
             the chain the frame really runs has a response so steep down here
             that a written radiance of 0.14 lands on 9 of 255 while 0.32 lands
             on 60. Everything in this file is graded against a sweep taken
             THROUGH THE REAL FRAME instead: hold one term, step it, read the
             band back, fit. Nothing else is trustworthy at these levels.

             The split between the terms is the part worth keeping from that
             pass. The lift is spent where it buys LUMINANCE rather than
             saturation — the deck's ambient and the rig — because piling on a
             saturated primary drives one channel to the ceiling and leaves the
             perceived brightness where it was. The bodies carry the colour.

             The DECK is not a void. It is the band of shadow the row in front
             throws onto the one behind plus the terrace itself, so it runs at
             about half a body rather than at a fifth of one: cut it lower and
             the field stops being a packed stand and becomes stripes. */
          vec3 fbDeck = uHaze * 2.35 + fbLamp * (0.190 + fbLit * 0.145) * (1.0 - aisle * 0.30);

          /* Same colour recipe as both crowds: the team colour turned a few
             degrees per seat and capped as a reflectance, with a wide value
             spread. A torcida is not one hue at one exposure, and painting it
             as one is what makes a stand read as coloured noise. */
          vec3 fbTeam = bmHueTurn(torSeat, (fbh3 - 0.5) * 0.35);
          fbTeam /= max(1.0, max(max(fbTeam.r, fbTeam.g), fbTeam.b) / 0.78);
          vec3 fbBody = fbTeam * (0.46 + fbh2 * 0.64) * (0.54 + lift * 0.38) * fbLit
                      + fbLamp * (0.140 + lift * 0.105) * fbLit;

          /* THE ROW SHADOW, which is where the row structure lives now. The
             row in front covers the feet of the row behind it — that is the
             only reason a raked stand reads as raked — and it is a 40% shade
             over the bottom third of a cell rather than a hole between two.
             It carries the deck with it, so an aisle and a shadowed row are
             the same darkness and the field has one tonal system. */
          float rowShade = 1.0 - 0.40 * smoothstep(0.20, -0.30, fbq.y);

          vec3 stand = mix(fbDeck, fbBody, person) * rowShade;

          /* And the towels. Reference photo 2 is a solid sea of red with
             thousands of white cloths being waved over it, and that shimmer is
             the single most alive thing in the picture — more than the colour,
             more than the light. At this distance a towel is about a pixel, so
             it is one per seat rather than geometry, hoisted up-slope of its
             own body, near-white so it lands in the top of the band's histogram
             where a saturated primary physically cannot. Denser on your own
             side, because the rival is sitting your toada out.

             THE PHASE IS A PER-SEAT HASH AND THAT IS THE OTHER HALF OF THE
             REVIEW'S NOTE. What was here took its twinkle phase from the
             CONTINUOUS noise value that had just selected the towel —
             sin(uTime * 3.1 + fw * 61.0) with fw ranging over the 0.30-wide
             smoothstep window — so the phase swept eighteen radians ACROSS
             each blob and drew three concentric sine fringes along the
             iso-contours of the noise. Those fringes are the "pale unfilled
             outline glyphs (loops, hooks, ovals)" the reviewer read as chalk
             doodles: they were never a shape, they were the level set of a
             noise field made visible by putting a fast oscillator on it. A
             hash is constant across a seat, so a towel is now filled and its
             neighbour twinkles at a different time — which was the whole
             intent of the phase decorrelation in the first place. */
          float towelSeat = step(0.80 - uUnison * 0.07, fract(fbh1 * 17.13 + 0.41))
                          * mix(0.42, 1.0, mineSeat);
          float towelTw = 0.34 + 0.66 * (0.5 + 0.5 * sin(uTime * (3.1 + uUnison * 2.2) + fbh1 * 43.0));
          float towelA = smoothstep(0.44, 0.16, length((fbq - vec2((fbh2 - 0.5) * 0.30, 0.34))
                                                       * vec2(0.90, 1.75)))
                       * towelSeat * (1.0 - aisle * 0.92);
          stand = mix(stand, vec3(0.95, 0.96, 0.97) * (0.34 + lift * 0.46) * towelTw, towelA * 0.90);

          /* ONE soft ceiling on the whole far bowl, on its max channel, with
             the asymptote parked under the bright pass's 0.74 cut-in. The top
             of the body's value spread lands at 0.885 written on Garantido at
             full meter — over the cut, on a band that runs the full width of
             the frame directly behind the note spawn line. The knee sits at
             0.680, which is above a typical lit body (0.70 is only just into
             it), so the field's tone is untouched and only the top of the
             spread and the towel crests are compressed. All three channels by
             ONE factor, as everywhere else in this game: a per-channel clip
             walks Garantido's red toward orange exactly as it brightens. */
          float fbMx = max(max(stand.r, stand.g), stand.b);
               float fbCap = 0.700 + 0.038 * (1.0 - exp(-max(0.0, fbMx - 0.700) / 0.038));
               stand *= min(1.0, fbCap / max(fbMx, 0.0001));
          col = mix(col, stand, bowl);

          /* Camera flashes. A night stadium is measured by them — a couple of
             dozen popping at any moment is the difference between a crowd and
             a painted wall. Bucketed per SEAT per beat of wall clock, and
             decayed inside the bucket so they pop and fade rather than strobe.
             Keying them to the seat grid rather than to a cell count of their
             own is free now that there is a seat grid, and it puts the flash on
             a person instead of between two of them. 1.45 rather than 1.8 for
             the same reason the crowd's own flashes came down: this band is
             2.3x brighter than it was and the flash sits on top of it, so
             keeping the old amplitude pushed the sum past the note tokens in
             the strip just behind the note spawn. */
          highp float fCell = fbSeatI + fbRowI * FB_SEATS;
          highp float fPhase = uTime * 4.0;
          float pop = step(0.9986, bmHashA(vec2(fCell * 0.017, floor(fPhase))))
                    * pow(1.0 - fract(fPhase), 4.0);
          col += vec3(1.0, 0.97, 0.92) * pop * bowl * 1.45;
          }

          /* ---- THE PIER OVER THE JOINT ----------------------------------
             Two torcidas meeting is not a gradient — the segregation is real
             and it is wanted — but a saturated red running straight into a
             saturated blue with nothing in between is a colour edge, not an
             architectural one, and it was landing within a few percent of the
             note spawn column. Every stadium has a stair and lift core where
             two sectors meet, so this is one: a narrow concrete tower with lit
             landings, standing on the joint and rising past the roof line so
             it also breaks the horizontal the fascia rules across the frame.

             It is DARK against the far bowl on purpose. The bowl behind it is
             the most packed, most lit thing in the picture, so a dark vertical
             reads instantly and hides the hue transition inside its own
             silhouette, where a lit one would have to compete with the crowd
             and would just be a second bright edge. Sixty-six thousandths of
             the ring's u is forty-six screen pixels at this distance, which is
             about what a real core measures against a 20,000-seat bowl.

             DARK IS NOT THE SAME AS EMPTY, and the first version got that
             wrong: the review read it as "a heavy black diagonal wedge cutting
             the bank... a hole rather than structure". Two things made it a
             hole. Its body wrote 0.155 of radiance, which this chain resolves
             to sixteen code values — no interior detail can survive that — and
             its silhouette had a SEVENTEEN pixel soft edge (a smoothstep 0.0016
             of u wide, where one device pixel is 0.000093), so it did not have
             an edge at all, it had a smudge. A structure is read from its
             edges and from the light on its faces; this now has both.

             What is in it: two faces at different exposures with a lit arris
             between them, a flight of stairs zigzagging up behind the glazing
             with its nosings catching the rig, a landing slab every six
             treads, and a handrail running the height of the flight. All of it
             is drawn as light ADDED to a dark body rather than as more body,
             so the core still silhouettes against the bowl and still hides the
             joint — it is just no longer a rectangle of nothing. */
          highp float pierS = fract(u - SEAM_U + 0.5) - 0.5;      // signed, across the core
          float pierU = abs(pierS);
          const float PIER_HW = 0.0042;      // half-width in ring u = 46 screen px
          /* 0.00012 of u is 2.6 device pixels of soft edge. The old 0.0016 was
             seventeen, which on a 46-pixel object is a third of its width spent
             on each side dissolving into the crowd behind it. */
          float pierBody = smoothstep(PIER_HW + 0.00012, PIER_HW - 0.00012, pierU);
          if (pierBody > 0.0) {
          float pierX = clamp(pierS / PIER_HW * 0.5 + 0.5, 0.0, 1.0);   // 0..1 across the face
          float pierTop = deckTop + 0.118;
          float pierA = pierBody * smoothstep(HOR - 0.090, HOR - 0.070, h)
                      * smoothstep(pierTop, pierTop - 0.008, h);

          /* TWO FACES. A tower lit from one side by the rig is not one value,
             and a single flat value is most of what made this read as a
             cut-out. The near face is in its own shadow at 0.55 of the light
             and the return catches it at 1.15, which is the 2:1 a box needs
             before the eye will call it a box. */
          float pierFace = 0.55 + 0.60 * pow(pierX, 1.6);
          /* The light on it is the flood pushed most of the way to white
             before the boi's colour is added. Two warm terms in a product make
             an orange stain, not warm concrete — uHaze times uFlood on
             Garantido came out as varnished wood, and with the flight drawn
             over it the whole core read as a packing crate — and this is a
             poured concrete tower, the most nearly neutral surface in the
             building. */
          vec3 pierLit = mix(mix(uFlood, vec3(1.0), 0.55), torcida, 0.14);
          vec3 pierC = uHaze * 2.4 + pierLit * (0.075 + lift * 0.066) * pierFace;
          col = mix(col, pierC, pierA * 0.94);

          /* A STAIR ON ONE SIDE AND A LIFT ON THE OTHER, which is what stops
             it reading as a crate. A shear applied evenly across the whole
             width is a stack of slats; a flight that occupies the left two
             thirds, a handrail down its outer edge and a glazed lift shaft in
             the remaining third is a building.

             pierStep climbs with h and shears with pierX, so a run of treads
             leans across the shaft the way a real flight does, and since the
             shear is a whole number of steps across the zone the pattern still
             tiles vertically. One tread per hundred-and-fourth of h is 8.2
             device pixels, which is the smallest pitch that survives as steps
             rather than as a hatch. The landing slab every 39 pixels gives the
             flight somewhere to turn, and the handrail is a continuous three
             pixel vertical: one unbroken lit line down a dark object is the
             cheapest thing in the picture that says "structure". */
          highp float pierStep = h * 104.0 - pierX * 3.4;
          float stairZ = smoothstep(0.03, 0.11, pierX) * smoothstep(0.63, 0.53, pierX);
          float liftZ = smoothstep(0.68, 0.76, pierX) * smoothstep(0.99, 0.92, pierX);
          float nosing = bmBand(pierStep + 0.36, 0.22, 0.17) * stairZ;
          float landing = bmBand(h * 22.0 + 0.42, 0.12, 0.05);
          float rail = smoothstep(0.048, 0.016, abs(pierX - 0.585));
          float glaze = bmBand(h * 26.0 + 0.34, 0.44, 0.09) * liftZ;
          col += mix(uFlood, vec3(1.0), 0.45) * pierA
               * (nosing * 0.058 + landing * 0.078 + rail * 0.075 + glaze * 0.046)
               * (0.55 + lift * 0.55);

          // The lit vertical arris where the two faces meet. A single bright
          // line down one edge is what gives the object a thickness.
          col += mix(uFlood, torcida, 0.35) * pierA
               * smoothstep(0.055, 0.0, abs(pierX - 0.985)) * (0.050 + lift * 0.065);
          // The core carries its own rig, so its head is the one bright thing
          // on it and the eye stops there rather than on the joint.
          col += mix(uFlood, torcida, 0.30) * pierBody
               * exp(-abs(h - pierTop) * 330.0) * (0.10 + lift * 0.13);
         }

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

          /* ---- THE LIGHT POLLUTION OVER THE FAR ROOF --------------------
             The band of open night sky immediately above the far bank's roof.
             It is the feature that gives the building a horizon: without it
             the lit roof line simply stops dead against black and the eye
             reads a cut rather than an edge.

             THIS TERM IS WHY THERE WAS NO SKY IN THE PICTURE, and the way it
             failed is worth writing down because the algebra said it was fine.
             It decayed as exp(-gapH * 10), i.e. over a tenth of h, and the gap
             is about nine hundredths of h tall — so it did not glow OVER the
             roof line, it filled the entire gap, at 0.34 of written radiance
             in a colour that was 45% torcida. Read back off the frame the band
             sat at a median of 50 in exactly the hue of the wall below it, and
             the art review called it correctly from the picture alone: the
             structure overhead appeared to land directly on the far stand's
             upper wall, dark red on one half and dark blue on the other. It
             was not the wall. It was this, painted the same colour as the wall.

             So: a THIRD of the amplitude, a decay three and a half times
             tighter, and the colour pushed most of the way to the floods. It
             is now a halo hugging the roof line, half gone twenty thousandths
             of h up and a thirtieth left by ninety; everything above it is
             night. The band still varies along the run: each bay throws its own
             glow, scaled by that bay's lamp health, scalloped so it bulges over
             the fixture, and modulated by the same cloud field the rest of the
             sky uses.

             AND THEN IT WAS STILL THE BROWN. The amplitude was right and the
             colour was not: mix(torcida, uFlood, 0.74) on Garantido is a warm
             red lerped toward a tungsten white, which is warm all the way
             along — R:B 3.27 — and this term is the single largest thing in
             the surviving sky band, so it set the band's hue on its own. It is
             the light pollution over a stadium, and light pollution reads as a
             cold grey-white with the building's colour in it, not as the
             building's colour. It is now the same NIGHT_SPILL the rest of the
             sky uses with the flood as a 30% tint (R:B 1.12 on Garantido,
             0.63 on Caprichoso — a hue difference of a quarter rather than of
             five times), it is 30% lower, it carries skyAmt rather than the
             full hazeStrength, and the decay is tightened again from 26 to 34
             so it stays a rim on the roof line instead of a wash in the gap. */
          float gapH = max(0.0, h - (roofY + 0.086));
          float gapGlow = exp(-gapH * 34.0) * smoothstep(roofY + 0.050, roofY + 0.088, h);
          float gapBay = mix(0.44, 1.32, bh2 * bh2)
                       * (0.60 + 0.40 * pow(max(0.0, 1.0 - abs(fract(rigU) - 0.5) * 2.0), 1.3))
                       * (0.72 + 0.46 * cloud);
          col += mix(spill, uFlood, 0.30) * gapGlow * gapBay * (0.115 + lift * 0.175) * skyAmt;

          /* ---- THE RIG OVER THE ARENA -----------------------------------
             THERE IS NO ROOF OVER THE ARENA. The aerial photograph of the real
             Bumbódromo settles it: the two seating banks carry their own
             pitched sheet-metal roofs, and the strip of ground between them —
             the bit the bois actually perform on, the bit this game is looking
             down — is OPEN TO THE SKY. What spans that gap is not a membrane,
             it is a piece of exposed steel engineering whose only job is to
             hold up lights and speakers: a big lattice ARCH springing from
             ground level on both sides, horizontal BOX TRUSSES crossing at
             high level with their webbing showing, and hung off those, runs of
             stage lanterns and speaker cabinets. Tall lattice towers in the
             corners carry the whole thing.

             What used to be here was a pale tensile canopy filling the top of
             the frame, and it was built for a real reason: that third of the
             picture was a dead black void and the game read as "a road in a
             dark room". So deleting the fabric cannot be the whole change —
             the STEEL has to carry the frame instead, and it carries it with a
             completely different histogram. A canopy is a large mid-value
             surface: median high, peak low. A rig is the opposite: most of
             what you see is night sky between the members, and the value lives
             in a small number of very bright things — chords catching the
             floods from below, and lamp lenses pointed straight down at the
             floor, which means straight at the camera's half of the sky. The
             band this has to carry is uy 0.03..0.21, and the shape of the
             answer is a much LOWER median with a much HIGHER p90. If the p90
             does not go up, the rig is not reading.

             The hard part is unchanged: this is a CYLINDER 42 units in front
             of the camera, not a ceiling, so anything painted on it in raw uv
             is a flat band on a wall, and any term at constant h is a
             perfectly horizontal line across all 754 units of it. The fake
             perspective the canopy was built on is kept in full, because it
             was solved from the real camera and it is exactly what stops a
             horizontal truss from ruling:

               pf  — an inverse-depth factor. For a horizontal plane above the
                     eye, screen height above the horizon and screen width from
                     the centre are BOTH proportional to 1/distance, so one
                     number drives both. Solved from the actual rig — eye
                     (0, 6.4, 12.2) toward (0, 0.9, -22), 65.9 deg portrait —
                     it is (54.2h - 19.4)/(9.55 - h). The zero of that
                     expression is h = 0.358, i.e. y = 6.38, i.e. EYE HEIGHT:
                     the vanishing point falls exactly where it should, which
                     is the check that the fit is the real camera and not a
                     curve that happens to look right.
               sCell — lateral position TIMES dp, so a line of constant sCell
                     fans outward as it climbs. The LONGITUDINAL truss runs are
                     literally these lines: they converge on the vanishing
                     point, which is the single strongest depth cue available
                     up here and the reason the rig cannot read as wallpaper.
               cdT — equal steps in dp are equal steps in real DEPTH, so the
                     TRANSVERSE box trusses crowd together toward the far end
                     and open out to a hand's width directly overhead. That
                     compression is the second depth cue and it is free. It
                     also carries the small genuine perspective droop of a
                     level line seen by a camera below it (the ends of a
                     transverse truss really are further away than its middle,
                     by 4.7% at this frame's edge) plus a slow bow, because a
                     ruled horizontal is the one failure this backdrop has
                     already been rebuilt for twice.

             The datum the whole rig hangs off is a SMOOTH function of the ring
             angle, not roofY. roofY steps by up to ten thousandths of h at
             every bay boundary — it is meant to, it is a stepped concrete
             fascia — and anything that inherits that grid propagates a
             floor(rigU) cell boundary into the tone of everything above it.
             Last time that cost two dead vertical full-height steps of four to
             eight code values, which is exactly the size that bands on a cheap
             phone panel and is invisible on a good one. Two slow sines
             instead: no cell boundary anywhere, nothing to step across.

             The branch is not decoration. The rig is a contiguous block at the
             top of the frame, so it is perfectly coherent in screen space and
             a tiled mobile GPU skips the whole thing for every fragment below
             the fascia, which is most of them. */
          highp float rigRef = deckTop + 0.100
                             + 0.0075 * sin(rigU * 0.4488 + 4.26)
                             + 0.0045 * sin(rigU * 1.0175 + 4.10);
          if (h > rigRef - 0.030) {
            highp float pf = clamp((54.2 * h - 19.4) / (9.55 - h), 0.92, 4.30);
            highp float dp = 1.0 / pf;               // relative distance, 1 far .. 0.23 overhead
            /* TWO antialiasing widths, not one, because the two axes of this
               space compress at different rates. A lateral feature shrinks as
               1/depth; a depth feature shrinks as 1/depth SQUARED, because the
               screen height per unit of depth carries the extra power. Measured
               against the shipping capture, one CSS pixel is 0.0285 of a truss
               spacing at the bottom of the rig and 0.0098 at the top — a ratio
               of 2.9, which dp*dp tracks to within eight percent and dp does
               not track at all. One shared width either mushes the chords
               overhead or leaves the far ties crawling. */
            float aaL = dp;
            float aaD = dp * dp;
            /* TWO fade-ins, and the split is the whole of the composition.

               The ARCH springs from ground level, so it comes down as far as
               the bank roofs and disappears behind them — that descent is what
               makes it read as an arch rather than as a curved beam. But it is
               a CURVE: by the time it is that low it is out at frame x 0.09 and
               0.91, nowhere near the middle of the picture.

               The TRUSSES are level, so anything they are allowed to occupy
               they occupy right across the frame, and the COMBO glyph's box
               runs from uy 0.205 down. It is measured on near-black and it has
               no scrim of its own, so the trusses start at h 0.662, which is
               uy 0.2063 — two CSS pixels below the box. Everything between the
               top of the bank roofs and there is open night sky with the star
               field running through it, which is both the correct reading of
               the photograph and the thing that gives the glyph its contrast
               back. */
            float archIn = smoothstep(rigRef - 0.022, rigRef + 0.026, h);
            float rigIn = smoothstep(0.662, 0.700, h);

            /* THE HUD GUARD, hoisted to the top of the block because almost
               everything below it is now an ADDITIVE hot term rather than a
               large continuous surface. The score and the song title own
               everything above uy 0.11, the button stack owns the right edge
               down to 0.393, and the COMBO counter sits dead centre at a
               quarter height — which is precisely where a run of lamps on a
               truss wants to be. There is no viewport uniform in this shader,
               so the screen position comes from gl_Position carried across as
               a highp varying and divided by its own .w: clip.xy and clip.w
               are both affine in the vertex position, so the
               perspective-correct interpolator reproduces them exactly and
               the divide is the one the rasteriser already did.

               THREE strengths, and the COMBO box is separated from the other
               two because it is the only one measured on near-black. hudK is
               for the genuinely bright things — lens cores, glare, beam cones.
               It leaves 6% inside the COMBO slab, which is the box the brief
               is strictest about, but HALF outside it: the score and the
               button stack are DOM elements with their own backing, and a
               lamp lens killed to 8% everywhere left the rig with no visible
               lamps at all across two thirds of the frame, which is most of
               what the rebuild is for. hudS (0.75) is for the lit chords and
               hudG (0.60) for the air glow, and both numbers are set by what
               the frame ALREADY carried: with the canopy in place the strip
               above uy 0.11 measured mean 23 / p90 56 / max 132, so steel
               arriving at 60-75 in the same box is the same picture with
               structure in it instead of cloth. Guarding them harder was tried
               and measured: it took the top eighth of the frame to a p50 of
               zero, which is the dead black void this rebuild is specifically
               not allowed to reintroduce, and a member that vanished at a box
               boundary reads as a rectangle cut out of the rig. */
            highp vec2 sc = vClip.xy / vClip.w * 0.5 + 0.5;
            highp float uy = 1.0 - sc.y;
            float hudBox = smoothstep(0.185, 0.110, uy);
            hudBox = max(hudBox, smoothstep(0.700, 0.785, sc.x) * bmSlab(uy, 0.10, 0.46, 0.07));
            float hudCmb = bmSlab(sc.x, 0.42, 0.60, 0.05) * bmSlab(uy, 0.19, 0.34, 0.06);
            float hud = max(hudBox, hudCmb);
            float hudK = (1.0 - hudBox * 0.50) * (1.0 - hudCmb * 0.94);
            float hudS = (1.0 - hudBox * 0.25) * (1.0 - hudCmb * 0.55);
            float hudG = 1.0 - hud * 0.40;

            /* THE STEEL, IN THREE VALUES, NORMALISED TO WRITTEN LUMINANCE.
               Against fabric the members had to be drawn as a RATIO to
               whatever they crossed, because the cloth's own lighting swung
               three to one. Against night sky that problem is gone and the
               opposite one appears: the background is at or near zero, so the
               members are the only thing carrying value, and a saturated
               reflectance cannot carry value at all (display luma weights
               G 0.7152, B 0.0722 — Caprichoso's cold steel at a peak channel
               of 0.5 measures barely half of what a neutral 0.5 measures).
               bmAtLuma is therefore not a nicety: it is what makes the warm
               rig and the cold rig land on the SAME luminance ladder with
               different hue, which is the invariant that keeps the two bois
               reading as two buildings rather than as two exposures.

               uRoof carries the CPU-prepared steel tint: mostly neutral,
               with a little tungsten warmth or metal-halide coolness. The
               flood mix is already included, without recolouring the painted
               bank roofs or changing this light/dark ladder.

                 steelLt — a chord catching the floods square. Display ~100.
                 steelMd — the top chords and the far side of a tube, which see
                           only the sky and the general spill. Display ~55.
                 steelDk — webbing, housings, the shadowed side. Display ~27:
                           four times the sky it is drawn against, which is the
                           least a lattice can be and still read as lattice.

               The ladder is roughly 4:2:1 and every rung was moved UP after the
               first measurement, which put the whole rig at a band p90 of 34
               against a target of 75-115. Against a pale canopy the steel was
               allowed to be dark because the canopy carried the value; against
               night sky the steel IS the value and there is nothing else in
               the top of the frame to carry it. The vignette is the other half
               of why the first numbers came out low: it is 0.55-0.86 up here,
               so a written 0.43 that should read 99 arrives at 73.

               The pair is what reads. A member drawn at ONE value against a
               near-black sky is a stripe; a lit chord with a dark chord beside
               it and lattice showing sky between them is a truss.

               AND THE WHOLE LADDER IS CAPPED. lift is uHype + 0.95 uUnison, so
               a galera very nearly DOUBLES it, and measured with a chant live
               the lit chord went from a written peak of 0.70 to 0.99 — over
               the bright pass, all three channels clipped, colour gone, on a
               structure that covers the top of the frame. The soft ceiling
               keeps the resting grade untouched (it trims it by 2%) and turns
               the chant into a 15% lift instead of a 40% one, which is what a
               rig being pushed actually looks like: the LAMPS surge, the steel
               they are bolted to barely moves. */
            vec3 steelHue = uRoof;
            vec3 steelLt = bmSoftCap(bmAtLuma(steelHue, (0.300 + lift * 0.235) * hudS),
                                     0.640, 0.730);
            vec3 steelMd = bmSoftCap(bmAtLuma(steelHue, (0.190 + lift * 0.115)
                                              * mix(1.0, hudS, 0.55)), 0.640, 0.730);
            vec3 steelDk = bmAtLuma(steelHue, 0.130 + lift * 0.075);

            highp float sCell = (rigU - 22.07) * dp + 22.0;
            highp float latP = (rigU - 22.07) * dp;

            /* ---- the air the rig hangs in --------------------------------
               A rig this size over a lit arena is never seen against clean
               black: there is twenty thousand people's worth of light coming
               up through humid June air, and it pools around the structure
               because that is where the fixtures are. Without it the gaps
               between members go to LITERAL ZERO out of this chain (anything
               written below about 0.15 does) and the rig reads as a decal on
               a black card rather than as steel in air.

               It is a BELT, not a ramp, and both ends of the belt are load
               bearing. The low end is cut hard at h 0.655..0.720 because the
               COMBO glyph's box runs from h 0.494 to 0.664 and it is measured
               on near-black; letting a glow of twelve code values slide into
               it would cost the one HUD element that has no scrim of its own.
               The high end falls away because the top of the frame is the part
               of the sky furthest from the building, and because the score
               lives there. */
            float airBelt = exp(-pow((h - 0.82) * 4.0, 2.0)) * smoothstep(0.662, 0.726, h)
                          * (0.82 + 0.30 * sin(rigU * 0.62 + 1.7));
            col += mix(spill, uFlood, 0.50) * airBelt
                 * (0.100 + min(lift, 1.45) * 0.152) * skyAmt * hudG;

            /* ---- the longitudinal runs -----------------------------------
               Lines of constant sCell, i.e. lines that converge on the
               vanishing point. Physically these are the two main runs the
               transverse trusses are bolted to, plus their neighbours; on
               screen they are the element that makes the whole top of the
               frame read as receding rather than as a wall, and they are the
               reason none of this needs a horizon line to sit on.

               Constant width in sCell is constant width in ROOF space —
               sCell is already lateral-over-depth — so a run thickens toward
               the camera entirely on its own: 19 device pixels wide at the
               bottom of the rig, 38 directly overhead. Nothing has to be told
               to do that, which is the whole reason this parameterisation was
               worth keeping when the fabric it was invented for went away.

               There are THREE of them across the bottom of the rig and barely
               one at the top, and that is deliberate. The first pass had five,
               and five converging runs crossed with six ties is a grid with no
               holes in it — which photographs as a dark ceiling, i.e. as the
               exact thing this rebuild exists to delete, only in steel instead
               of fabric. A rig is mostly SKY. */
            highp float runU = sCell * 1.2;
            highp float runI = floor(runU + 0.5);
            float rn = (runU - runI) / 0.045;
            float rsf = 0.020 + 0.190 * aaL;
            float runIn = smoothstep(0.34 + rsf, 0.34 - rsf, abs(rn + 0.80));
            float runOut = smoothstep(0.34 + rsf, 0.34 - rsf, abs(rn - 0.80));
            /* The web, keyed to DEPTH so it converges along the run the way
               the run itself does. A triangle wave against the cross-section
               coordinate is a W of diagonals between the chords, which is
               what a lattice girder is. The per-run phase offset is not
               cosmetic: dp is a pure function of h, so without it every run
               in the frame would put its lattice nodes on the SAME screen row
               and four converging trusses would resolve into one horizontal
               dotted line, which is the failure this whole block is written
               to avoid, arrived at sideways. */
            float rzig = abs(fract(dp * 44.0 + runI * 2.3) * 2.0 - 1.0) * 2.0 - 1.0;
            float rWeb = smoothstep(0.26 + 0.5 * aaL, 0.09, abs(rn - rzig * 0.60))
                       * smoothstep(1.14, 0.92, abs(rn));
            col = mix(col, steelMd * 0.80, rWeb * 0.80 * rigIn);
            col = mix(col, steelMd, runIn * 0.94 * rigIn);
            col = mix(col, steelLt, runOut * 0.90 * rigIn);

            /* ---- the transverse box trusses ------------------------------
               These are the ones the brief is right to be nervous about: a
               level line across the arena, painted on a cylinder, is a ruled
               horizontal across the entire frame unless three separate things
               are true of it.

               (1) IT HAS TO CONVERGE. Spacing in cdT is spacing in real depth,
                   so the four visible ties land at uy 0.058, 0.126, 0.160 and
                   0.193 — 101, 51 and 49 CSS pixels apart. A set of parallel
                   rules does not do that, and neither does anything periodic
                   in screen space.
               (2) IT HAS TO HAVE DEPTH. A truss is not a line, it is a bottom
                   chord, a top chord and a lattice between them showing sky.
                   The pair is drawn at two different values (lit from below,
                   dark against the sky) so the eye gets a solid to hold on to,
                   and the lattice pitch is set to the truss's OWN depth — 18
                   device pixels at the far end against a depth of 17 — because
                   a lattice stretched to twice its depth reads as a fence.
                   THE CHORD PAIR MUST NOT MEET. The first pass had them at an
                   offset of 0.80 with a half-width of 0.55, which overlaps in
                   the middle: the section closed up and every truss in the rig
                   photographed as a solid plate with a zigzag drawn on it. The
                   gap between the chords is where the sky comes through, and
                   the sky coming through is the entire difference between a
                   lattice girder and a beam.
               (3) IT MUST NOT BE STRAIGHT. Two things bend it, and one of them
                   is real: the ends of a level transverse line are genuinely
                   further from the camera than its middle, which drops them,
                   by 4.7% of depth at this frame's edge — that is the sqrt.
                   The other is a slow bow off the same pair of sines the datum
                   uses, worth about a quarter of a spacing across the frame,
                   which is what finally kills the ruled look. Both are smooth
                   functions of the ring angle, so there is no cell boundary
                   anywhere in them and no bay seam can appear.

               FOUR, not the six the first pass drew. Six ties over three runs
               is a closed grid and it photographed as a ceiling. */
            highp float cdT = dp * 14.0 * sqrt(1.0 + latP * latP * 0.10)
                            + 0.22 * sin(rigU * 0.4488 + 4.26)
                            + 0.12 * sin(rigU * 1.0175 + 4.10);
            highp float tieI = floor(cdT + 0.5);
            highp float tOff = cdT - tieI;             // signed, -0.5 .. 0.5
            float tn = tOff / 0.155;
            float tsf = 0.024 + 0.40 * aaD;
            /* The BOTTOM chord is drawn thicker than the top one on purpose,
               and it is not a cheat. The bottom boom of a truss lit from below
               shows its whole underside plus the lit half of its round; the
               top boom shows only the sliver its own bottom boom does not
               shade. Two different widths at two different values is a lot of
               what makes a pair of parallel lines read as one solid object
               seen from underneath. It is also where this band's p90 lives. */
            float tieBot = smoothstep(0.46 + tsf, 0.46 - tsf, abs(tn - 0.88));
            float tieTop = smoothstep(0.34 + tsf, 0.34 - tsf, abs(tn + 0.88));
            highp float tWeb = sCell * 14.0 + tieI * 1.7;
            float tzig = abs(fract(tWeb) * 2.0 - 1.0) * 2.0 - 1.0;
            float tWebA = smoothstep(0.24 + 0.8 * aaD, 0.08, abs(tn - tzig * 0.62))
                        * smoothstep(1.30, 1.02, abs(tn));
            float tPost = smoothstep(0.11, 0.035, abs(fract(tWeb + 0.5) - 0.5))
                        * smoothstep(1.30, 1.02, abs(tn));
            col = mix(col, steelMd * 0.80, max(tWebA, tPost * 0.85) * 0.84 * rigIn);
            col = mix(col, steelMd, tieTop * 0.95 * rigIn);
            col = mix(col, steelLt, tieBot * 0.94 * rigIn);

            /* ---- what hangs off them -------------------------------------
               Stage lanterns and speaker cabinets, one per cell of a lattice
               that is five to a truss bay, hashed so the runs have gaps in
               them and no two bays carry the same kit. A lantern is a small
               dark housing with a blazing lens on its underside, because
               every one of them is pointed down at the floor and the floor is
               below the camera — you are looking into the lamps. A speaker is
               a taller, wider, heavier block hung lower, with no lens at all,
               which is most of how the two read apart at fifteen pixels.

               fxa is not a fudge. The two axes of this local frame are a
               fifth of a truss bay across and one truss spacing down, and
               their screen aspect runs from 1.9:1 at the bottom of the rig to
               1.2:1 overhead — so without it every fixture would be a
               horizontal smear at one end of the rig and a vertical one at
               the other. The linear fit in dp is measured, not guessed.

               BOTH WINDOWS ARE MANDATORY. The hash changes identity at a cell
               boundary in each axis and the glare is a wide exponential, so
               without them the halo would step by a third of itself along
               every truss in the rig — the bay-seam failure, arrived at from
               a new direction. sin(pi * x) over the unit cell is zero at both
               boundaries, so a fixture physically cannot light the cell next
               door. */
            float fxa = 0.520 + 0.669 * dp;
            highp float fixU = sCell * 5.5;
            highp float fixI = floor(fixU);
            float fixF = fract(fixU);
            float fh1 = bmHashA(vec2(fixI * 0.7313 + tieI * 5.17, 31.0));
            float fh2 = fract(fh1 * 37.19 + 0.41);
            float spk = step(0.860, fh1);
            float fWin = smoothstep(0.0, 0.30, sin(fixF * 3.1415927))
                       * smoothstep(0.0, 0.34, sin((tOff + 0.5) * 3.1415927));
            float hasFx = step(0.24, fh1) * rigIn * fWin;
            vec2 fsz = mix(vec2(0.100, 0.062), vec2(0.125, 0.160), spk);
            float fDrop = mix(0.112 + fh2 * 0.022, 0.235, spk);
            vec2 fp = vec2((fixF - 0.5) * fxa, tOff - fDrop);
            float fSoft = 0.10 + 0.80 * aaD;
            float fBox = smoothstep(1.0 + fSoft, 1.0 - fSoft,
                                    max(abs(fp.x) / fsz.x, abs(fp.y) / fsz.y)) * hasFx;
            float fStem = smoothstep(0.022 + 0.20 * aaD, 0.007, abs(fp.x))
                        * bmSlab(fp.y, -fDrop, -fsz.y * 0.85, 0.010 + 0.30 * aaD) * hasFx;
            col = mix(col, steelDk * 0.50, fBox * 0.96);
            col = mix(col, steelDk * 0.72, fStem * 0.88);
            // Speaker cabinets are stacks of driver boxes, and the seams
            // between them are the only thing that says so at this size.
            col = mix(col, steelDk * 0.90,
                      fBox * spk * bmBand(fp.y / fsz.y * 2.4 + 0.5, 0.10, 0.06 + 0.5 * aaD) * 0.70);

            /* ---- THE ARCH ------------------------------------------------
               The one shape in the photograph you could pick out of a lineup:
               a lattice arch springing from ground level either side and
               carrying the whole rig over the arena. It is drawn as a real
               curve rather than as anything periodic, so it has nothing in
               common with a band and cannot alias into one.

               ax is the offset from the centre of the frame in roof bays, and
               the frame is 5.56 bays wide (measured: bays 19..24 land at
               frame x 0.050, 0.235, 0.412, 0.588, 0.765, 0.950, which is
               linear to within a pixel). The parabola is fitted so the crown
               sits at uy 0.063 and the springings land at frame x 0.068 and
               0.932 right on the bank roofs — i.e. the legs come down INSIDE
               the picture, which is what makes it read as an arch and not as
               a curved beam.

               The distance to the curve is normalised by the local slope, so
               the arch keeps a CONSTANT perpendicular depth of about 29 device
               pixels all the way round instead of fattening out where it goes
               vertical. 0.854 is the slope of the parabola expressed in screen
               units — the ratio between one bay of frame x and one unit of h
               is 6.74, and that conversion is the only thing standing between
               a correct arch and a lozenge.

               The webbing is phased on ARC LENGTH, not on ax, or the panels
               bunch up at the crown and stretch at the legs — the cubic
               correction is a two-term series for the true arc length of this
               parabola and is accurate to 0.4% over the visible span.

               And the two chords are held APART. At an offset of 0.78 with a
               half-width of 0.44 they overlapped in the middle and the arch
               came out as one solid ribbon 52 pixels across — the same failure
               the transverse trusses had, and for the same reason. The section
               is now a 12-pixel chord, 20 pixels of open lattice, and a
               12-pixel chord, so you can see night sky through the middle of
               the arch, which is the whole point of building it out of steel
               rather than out of concrete. */
            highp float ax = rigU - 22.0;
            float archY = 0.905 - 0.0634 * ax * ax;
            float aslope = 0.854 * ax;
            float an = (h - archY) * inversesqrt(1.0 + aslope * aslope) / 0.0140;
            float archBot = smoothstep(0.30 + 0.10, 0.30 - 0.10, abs(an + 0.85)) * archIn;
            float archTop = smoothstep(0.22 + 0.10, 0.22 - 0.10, abs(an - 0.85)) * archIn;
            highp float aPh = ax * (1.0 + 0.085 * ax * ax) * 4.6;
            float azig = abs(fract(aPh) * 2.0 - 1.0) * 2.0 - 1.0;
            float archWeb = smoothstep(0.28, 0.09, abs(an - azig * 0.58))
                          * smoothstep(1.14, 0.92, abs(an)) * archIn;
            float archPost = smoothstep(0.075, 0.026, abs(fract(aPh + 0.5) - 0.5))
                           * smoothstep(1.14, 0.92, abs(an)) * archIn;
            float archA = max(max(archBot, archTop), max(archWeb, archPost));
            col = mix(col, steelMd * 0.78, archWeb * 0.84);
            col = mix(col, steelMd * 0.90, archPost * 0.84);
            col = mix(col, steelMd, archTop * 0.96);
            col = mix(col, steelLt, archBot * 0.95);
            // The hot underside of the bottom chord. A tube lit from below has
            // one bright line on it and that line is most of what says "round".
            col += uFlood * smoothstep(0.13, 0.02, abs(an + 1.08)) * archIn * hudS
                 * (0.030 + lift * 0.040);

            /* ---- the lamps themselves ------------------------------------
               The only things in this block allowed anywhere near the bloom
               cut-in, and they are a handful of device pixels each, so the
               bright pass takes a rounding error rather than a pedestal. A
               lens pointed at you is a small hard disc at close to the
               brightest value this target holds; everything else about a
               lantern is dark. The glare is three terms because that is what
               a lens does with a source this bright — a tight core, a wide
               veil, and the vertical spike off the aperture — and it is
               attenuated over the arch, because a halo that paints straight
               through the steel in front of it turns the arch into a decal. */
            vec2 gq = fp - vec2(0.0, fsz.y * 0.62);
            float gr = length(gq);
            float lensA = smoothstep(1.0, 0.55,
                                     length(vec2(gq.x / (fsz.x * 0.60), gq.y / (fsz.y * 0.34))))
                        * hasFx * (1.0 - spk);
            float glare = (exp(-gr * 11.0) * 0.55 + exp(-gr * 3.6) * 0.17
                           + exp(-abs(gq.x) * 30.0 - abs(gq.y) * 6.0) * 0.11)
                        * hasFx * (1.0 - spk);
            float beamA = hasFx * (1.0 - spk)
                        * exp(-gq.x * gq.x / (0.0022 + 0.012 * max(0.0, gq.y)))
                        * smoothstep(0.0, 0.035, gq.y) * smoothstep(0.40, 0.12, gq.y);
            float fFlick = (0.90 + 0.10 * sin(uTime * 6.1 + fixI * 2.3 + tieI * 1.7))
                         * (1.0 + uUnison * 0.18);
            float overSteel = 1.0 - archA * 0.80;
            /* The lens is the ONE thing in this shader deliberately parked
               just under the target's ceiling, and it has to be clamped there
               rather than allowed to sum past it. At full meter plus a chant
               the unclamped product reached 1.4, which does not photograph as
               a brighter lamp — all three channels clip to 1.0, the lamp turns
               pure white, it loses the tungsten-against-halide difference that
               is half of why the two bois read as two buildings, and it beats
               the note tokens, which is the one invariant that outranks all
               art. Clamped, it lands at a peak channel of 0.80 (display ~197)
               with its colour intact. */
            vec3 lampC = bmAtLuma(mix(uFlood, vec3(1.0), 0.60), 0.76);
            col += lampC * lensA * min(0.78 + lift * 0.24, 1.10) * fFlick * hudK * overSteel;
            col += mix(uFlood, vec3(1.0), 0.30)
                 * (glare * (0.22 + min(lift, 1.50) * 0.24) + beamA * 0.085)
                 * fFlick * hudK * overSteel;
          }

          /* ---- THE FAR BANK'S ROOF --------------------------------------
             The band between the top of the far bowl and the open sky. It used
             to be uHaze * 0.28, which for either boi is a written luminance of
             0.003 — LITERAL ZERO out of this chain — so the frame had a black
             band under a black gap, the two ran together, and the building had
             no horizon at all. It was then rebuilt as a lit concrete flank.

             IT IS NOT A FLANK, IT IS A ROOF, and that is what changed here.
             The photograph is unambiguous: each seating bank carries its own
             pitched sheet-metal roof over its own crowd — high at the outer
             edge, falling toward the arena, in the bank's boi colour with
             strong white stripes running down the slope — and it STOPS at the
             arena edge. Nothing covers the ground the bois perform on. This
             band is the far bank's roof seen across two hundred units, and it
             is the roof the player actually reads: the near banks' own roofs
             are off the side of a 66-degree portrait frame for all but the
             last ten units of their length.

             The point of the level is RELATIVE, not absolute. The sky above it
             has to be the darkest thing in this part of the frame — that is
             what makes it read as night — so the roof carries the boundary.
             It runs at rather more than twice the old flank's value, because
             painted steel catching the whole bowl's light is not raw concrete
             catching a bounce, and because it now has to hold its own against
             a lit rig sitting above it rather than against a dark canopy. */
          float mass = smoothstep(roofY - 0.006, roofY + 0.004, h)
                     * smoothstep(roofY + 0.088, roofY + 0.062, h);
          float pyl = bmBand(u * 132.0, 0.30, 0.12);
          if (mass > 0.0) {
          float wallUp = clamp((h - roofY) / 0.088, 0.0, 1.0);
          /* THE SHADING GRADIENT HANGS OFF A SMOOTH DATUM, NOT off roofY, and
             this is the bay-seam trap all over again in a new place. roofY
             steps by up to sixteen thousandths of h between neighbouring bays
             — it is meant to, it is a stepped roof line — so a gradient
             measured from it steps by 18% of its own range at every bay
             boundary. With the old low-contrast concrete flank that was three
             code values and invisible; with a roof sheet at more than twice
             the level and a steeper fall across its slope it measured 6.2,
             which is over the whole roof's worst-adjacent-column budget. The
             MASK still uses roofY, because the roof line genuinely does step
             and that step is a vertical offset of an edge rather than a value
             step along a row (a fourteen-pixel notch, which averages out to
             0.6 of a code value over the scan band). Only the shading is
             detached, and deckTop is a constant, so it cannot step at all.

             A sheet-metal roof falling toward the arena is brightest at its
             LOW edge, where the whole lit bowl is shining up into it. */
          float wallUpS = clamp((h - (deckTop - 0.002)) / 0.088, 0.0, 1.0);
          float wallLit = 0.66 + 0.42 * pow(1.0 - wallUpS, 1.5);
          float wallGrime = 0.86 + 0.24 * bmNoiseA(vec2(u * 310.0, wallUp * 6.0));
          /* Corrugation. 1100 ribs around the ring is 2.4 device pixels each,
             which is under Nyquist for a hard edge and exactly right for a
             sinusoid — it is a TEXTURE, not a feature, and drawing it with a
             band instead of a sine is how the old roof ribs became rendering
             damage on a phone. Shallow amplitude for the same reason. */
          float corr = 0.90 + 0.20 * sin(u * 6912.0);
          /* THE WHITE STRIPES, which are the roofs' signature in the reference
             and the only thing on this band that is not horizontal. They run
             DOWN the slope, i.e. toward the arena, i.e. straight at the camera,
             so on screen they are a regular vertical comb across the band: 38
             of them over the frame at about 19 CSS pixels each. That is the
             point of putting them here rather than on the near banks' facade,
             which is off the side of a 66-degree portrait frame for all but the
             last ten units of its length. A vertical comb on a horizontal band
             is also the cheapest possible insurance against the band reading as
             a ruled line, which is the failure this backdrop has been rebuilt
             for twice.

             The sheet takes torSeat, not torcida — the SHARP side split the
             seating uses rather than the wide one the sky uses. A roof is
             painted steel: it does not blend from red to blue across half the
             frame, it changes at the joint between the two sectors, and the
             stair core standing on that joint rises past this band and covers
             the transition.

             A COMB OF STRIPES IS THE ONE PLACE IN THIS FILE WHERE A LARGE
             ADJACENT-COLUMN STEP IS CORRECT, and it is worth saying so because
             the whole backdrop is policed for exactly that number. Measured
             over its own band the stripe edge is a step of 31 of 255 between
             neighbouring columns; over the rig above it the worst step is 2.0.
             The difference is that one is a painted edge on a real surface and
             the other would be a cell boundary leaking into a gradient. What
             the stripe DOES need is an edge wide enough not to crawl (four
             device pixels on a stripe thirty-seven wide) and a per-stripe value
             jitter, because a comb of identical stripes is a machine-perfect
             lattice and every one of those in this file has eventually had to
             be rebuilt. */
          highp float stU = u * 300.0 + 0.11;
          float stripe = bmBand(stU, 0.34, 0.110)
                       * (0.74 + 0.42 * bmHashA(vec2(floor(stU) * 0.613, 13.0)));
          vec3 sheetHue = mix(uFlood, torSeat, 0.55);
          vec3 massC = uHaze * 3.2
                     + bmAtLuma(sheetHue, 1.0) * wallLit * wallGrime * corr
                       * (0.150 + lift * 0.098);
          massC = mix(massC,
                      uHaze * 2.0 + bmAtLuma(mix(sheetHue, vec3(1.0), 0.84), 1.0)
                                    * wallLit * corr * (0.188 + lift * 0.104),
                      stripe * 0.76);
          col = mix(col, massC, mass * 0.94);
          col = mix(col, massC * 0.42 + uHaze * 0.6, mass * pyl * 0.72);
          col += uFlood * mass * pyl * 0.030;
          }

          /* How much light this stretch of fascia is getting. The rigs stand ON
             it, so it SCALLOPS — brightest directly under a fixture, falling
             away between them — and bh2 is that bay's lamp health, squared so
             most bays are dim and only a few are fully lit. With the pylon
             notches and the per-bay height that is four uncorrelated sources of
             variation along a run that previously had none. It never reaches
             zero: a fascia that went dark between fixtures would be the same
             ruled line with gaps chopped in it. */
          /* The profile. Asymmetric on purpose: a soft drip edge at the bottom
             and an exponential decay UP the face, rather than two smoothsteps
             meeting at a plateau. The plateau is what made it read as blown —
             every pixel of the line sat at the same value, so the bright pass
             took the whole length of it in one bite. This peaks 1.6 px above
             the drip edge and is down to a twentieth 25 px up. */
          float face = (h - roofY) / 0.019;
          float fascia = smoothstep(-0.16, 0.16, face) * exp(-max(0.0, face) * 3.0);
          float wash = exp(-max(0.0, roofY - h) * 150.0)
                     * smoothstep(roofY + 0.006, roofY - 0.001, h);
          if (fascia > 0.0 || wash > 0.0) {
          float scallop = 0.32 + 0.68 * pow(max(0.0, 1.0 - abs(fract(rigU) - 0.5) * 2.0), 1.5);
          float grime = 0.74 + 0.40 * bmNoiseA(vec2(u * 240.0, 7.0));
          float run = mix(0.30, 1.0, bh2 * bh2) * scallop * grime * (1.0 - pyl * 0.55);
          // The concrete is always there; only the LIGHT on it scallops.
          col = mix(col, uHaze * 0.80, fascia * 0.60);
          col += mix(uFlood, torcida, 0.45) * fascia * run * (0.13 + lift * 0.20);

          /* And it throws light DOWN onto the top rows of the far bowl. Without
             this the lit edge simply stopped dead against dark seating, which
             is the other half of what made it a seam: the eye reads a boundary
             with nothing on either side of it as a cut. */
          col += mix(uFlood, torcida, 0.62) * wash * run * (0.030 + lift * 0.055);
          }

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
          float flick = (0.90 + 0.10 * sin(uTime * 7.3 + bayI * 2.7)) * (1.0 + uUnison * 0.45);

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
          /* A chant SWEEPS them. Each bay swings on its own phase, so the roof
             line reads as a rig being worked rather than as a row of static
             cones, and it only happens during a galera — which is exactly when
             a real operator would be doing it. The throw is capped at 0.13 of
             a bay for a structural reason, not a taste one: the gaussian is
             what lets neighbouring shafts meet at the same value on the cell
             boundary and merge into general glow, and an offset large against
             the spread breaks that symmetry into a visible seam. At 0.13 the
             worst mismatch measures under two hundredths of the shaft's own
             amplitude. */
          float sweep = sin(uTime * 0.85 + bayI * 1.13) * uUnison * 0.13;
          highp float sx = lp.x - sweep;
          float shaft = exp(-(sx * sx) / (spread * spread)) * (0.055 / spread)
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
        /* What FRACTION of the seating plan the instanced crowd is actually
           drawing this frame. 1.0 on the top tier, 0.61 on med, 0.27 on low.
           The bank paints its own crowd underneath the instances and leans on
           it in inverse proportion — see the block in the fragment stage. */
        uDensity: { value: 1 },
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
        uniform float uMySide, uHype, uUnison, uDensity;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying float vSide;

        void main(){
          float mine = step(0.0, vSide * uMySide);
          vec3 tint = mix(uRival, uMine, mine);
          // A chant lifts the concrete too. See the backdrop for why this is
          // worth nearly as much as a full Galera meter rather than half of it.
          float lift = uHype + uUnison * 0.85;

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

          /* ---- THE PAINTED CROWD ----------------------------------------
             The instanced billboards are the crowd that MOVES. This is the
             crowd that is simply there, painted straight onto the bank, and it
             exists because of one measurement: on the low quality tier the
             renderer draws 2,600 of the 9,780 seats and the band collapses
             from mean 51.6 / p50 30 to mean 28.9 / p50 7. On screen that is a
             packed Bumbódromo turning into a sparse scatter of individually
             countable figurines with large black gaps — a half-empty
             lower-league terrace — and it is the tier most phones get.

             It costs NOTHING to draw. This surface was already being shaded
             for every pixel of both banks; the seat field is a handful of
             hashes inside a fragment that was running anyway, and there is no
             new geometry, no new material and no new draw call. That was the
             hard constraint: draws are at 28 with no headroom.

             It is laid out on the REAL seating plan rather than on noise —
             40 rows, rowX = 6.1 + t * 24.4, the seat pitch widening from 0.80
             to 1.10 up the rake, alternate rows offset half a seat — because
             the billboards on top of it are on that plan too, and a painted
             layer on a different grid reads as a second, unrelated texture
             showing through the first. Sharing the plan means the painted
             people sit in the same seats as the missing ones.

             uDensity is what makes it a fix rather than a permanent change to
             the art. At the top tier the paint runs at a third of its opacity
             and the instances cover nearly all of it; at the bottom tier it
             runs at four fifths and carries the bank on its own. The gaps
             between billboards fill with people instead of with concrete. */
          float ct = clamp((rake * 25.4 - 0.5) / 24.4, 0.0, 1.0);
          highp float rowF = ct * 39.0;
          float rowI = floor(rowF + 0.5);
          float sStep = 0.80 + (rowI / 39.0) * 0.30;
          highp float seatF = (15.4 - vW.z) / sStep - fract(rowI * 0.5);
          float sh1 = bmHashA(vec2(rowI * 1.7, floor(seatF)));
          float sh2 = fract(sh1 * 41.31 + 0.173);
          float sh3 = fract(sh1 * 91.77 + 0.611);

          /* One blob per seat. It is squashed across the rows and offset
             up-slope because this is a body seen against the RAKE, not a
             billboard: what shows between the people in front is head and
             shoulders, which on this plane is a short wide smear rather than a
             figure. The softness grows with depth on the same aa the terraces
             use, so the far half of the bank melts into packed colour instead
             of sparkling.

             COVERAGE is the number that matters and the first pass had it at
             about 35% of each cell, which fills a third of the gaps and leaves
             the other two thirds reading as bare terrace — the near rows still
             showed the risers straight through. A real terrace at this angle
             is 75-85% bodies, so the blob is now nearly cell-sized and the
             dark that is left is the shadow between shoulders rather than
             empty seating. What stops it becoming a flat sheet is the per-seat
             colour below, not gaps. */
          vec2 sq = vec2(fract(seatF) - 0.5, fract(rowF + 0.5) - 0.5);
          float pd = length((sq - vec2((sh2 - 0.5) * 0.18, 0.05)) * vec2(1.22, 1.02));
          float person = smoothstep(0.60 + aa * 0.45, 0.22, pd);

          /* And their towels. The painted layer has to carry the white cloth
             for the same reason it has to carry the bodies: on the bottom tier
             the instances that own it are two thirds absent, and the shimmer
             of white over red is the single most alive thing in the reference
             photographs. One in five painted seats, held up-slope of its own
             body, near-white so it lands in the top of the band's histogram
             where a saturated red physically cannot. */
          float pTow = step(0.79, fract(sh1 * 17.13 + 0.41)) * mine;
          float td = length((sq - vec2((sh3 - 0.5) * 0.26, 0.34)) * vec2(1.15, 2.10));
          float towelA = smoothstep(0.36 + aa * 0.40, 0.12, td) * pTow;

          /* Same colour recipe the billboards use, for the same reason: a
             torcida is not one hue at one exposure. Team colour turned a few
             degrees per seat, capped as a reflectance, a wide value spread and
             one shirt in six pale — that last group is what stops the painted
             layer being a flat sheet of boi colour where the instances are
             missing. */
          vec3 pTeam = bmHueTurn(tint, (sh3 - 0.5) * 0.35);
          pTeam /= max(1.0, max(max(pTeam.r, pTeam.g), pTeam.b) / 0.78);
          vec3 pShirt = mix(pTeam * (0.42 + sh2 * 0.62),
                            mix(pTeam, vec3(1.0), 0.78) * 0.66,
                            step(0.84, fract(sh1 * 7.31 + 0.09)));
          float pLit = (0.52 + 0.40 * ct) * (1.0 - riser * 0.32);
          /* The LEVEL is the whole game here, and the first attempt got it
             wrong by a factor of two: at the coefficients the concrete uses
             this painted a crowd at a written luminance of 0.14, which this
             chain resolves to twelve code values against an instanced body's
             forty-five. Filling the gaps with something four times too dark is
             not filling them. These numbers put a painted seat within about
             ten code values of a billboard at the same depth, which is what
             makes the two layers read as one crowd.

             The house light on it is side-aware for exactly the reason the
             instanced crowd's is — see that block. This layer carries the
             whole bank on the bottom quality tier, so if it took the full
             opposite-temperature flood the rival's stand would go pastel on
             precisely the phones that cannot afford enough instances to argue
             with it. Their own hue at unit peak with the flood as a 15% tint. */
          vec3 pHue = pShirt / max(0.02, max(max(pShirt.r, pShirt.g), pShirt.b));
          vec3 pLamp = mix(mix(pHue * 0.92, uFlood, 0.15), uFlood, mine);
          vec3 pCol = pShirt * pLit * (1.42 + 1.00 * lift * mine)
                    + pLamp * pLit * (0.132 + lift * 0.108);
          pCol = mix(pCol, vec3(0.88, 0.89, 0.90) * pLit * (1.55 + 0.55 * sh2), towelA * 0.92);
          /* Soft ceiling on the max channel, asymptote well under the bright
             pass's 0.74 cut-in. One in six painted seats wears a pale shirt
             and one in five waves a towel, and either at this exposure reaches
             past 0.9 on its top channel — over the cut, on a surface that
             covers most of two banks, which is a bloom pedestal on half the
             frame. Scaling all three channels by ONE factor, as everywhere
             else in this game: a per-channel clip walks Garantido's red toward
             orange exactly as it brightens. */
          float pMx = max(max(pCol.r, pCol.g), pCol.b);
               float pCap = 0.460 + 0.180 * (1.0 - exp(-max(0.0, pMx - 0.460) / 0.180));
               pCol *= min(1.0, pCap / max(pMx, 0.0001));

          // Nobody sits in the gangway. The aisle band is the one the terraces
          // above already paint, so the painted seats stop exactly where the
          // carpet starts and the bright vertical seams stay legible.
          /* THE NEAR ROWS GET THE PAINT AT FULL TIER TOO.
             uDensity alone makes this a low-tier prop: at the top tier the
             instances cover the bank everywhere except in front of the camera,
             where the seat plan's on-screen pitch has opened up by a factor of
             six (the arithmetic is in the seating-plan block) and the riser
             shows between neighbours. The painted layer is the one thing here
             that costs nothing to widen — this surface is already being shaded
             for every pixel of both banks — so the front of the bank gets it at
             more than twice the strength the back does, and the sliver of red
             step between two near bodies is filled with a painted third body
             instead of with concrete.

             It is a level, not a switch: the ramp is 30 units of depth long, so
             there is no line across the bank where the paint arrives. And it is
             a SUM with the tier term rather than a max, which is what keeps the
             bottom tier's near rows (already the worst case in the game) from
             coming out thinner than its far ones. The 0.92 ceiling is there so
             the concrete never disappears completely: a fully opaque painted
             crowd loses the terrace shadow the bodies are supposed to be
             sitting in, and the bank goes flat. */
          float nearPaint = 1.0 - smoothstep(22.0, 52.0, vDepth);
          float paintA = max(person, towelA) * (1.0 - facade) * (1.0 - aisle * 0.88)
                       * smoothstep(0.004, 0.020, rake) * smoothstep(1.00, 0.955, rake)
                       * clamp(1.0 - 0.68 * uDensity + nearPaint * 0.46, 0.0, 0.92);
          col = mix(col, pCol, paintA);

          /* The board along the rail. It is the one horizontal in the arena at
             the player's own eye height, so it is where the eye actually
             measures how far away the far end is. Without it the bank just
             tapers to a point and the stadium has no length. */
          float board = smoothstep(0.055, 0.028, rake) * (1.0 - facade);
          col = mix(col, uConcrete * 0.32, board * 0.80);
          col += tint * board * (0.20 + lift * 0.55) * bmBand(vW.z / 6.5 + 0.5, 0.62, 0.10);

          /* ---- THE BANK'S OWN ROOF --------------------------------------
             The strip above the rake used to be a "facade": a dark concrete
             wall with lit concourse windows behind it. It is not a wall. In
             the reference the upper deck carries a pitched sheet-metal roof
             over the crowd, high at the outer edge and falling toward the
             arena, in the bank's boi colour with strong white stripes running
             down the slope; the roof covers the PEOPLE and stops dead at the
             arena edge, which is why the playing surface is under open sky.

             It reuses this quad rather than adding one. The quad already runs
             from (31, 13.2) out and up to (33.6, 21.5) along the whole arena,
             so |x| across it is exactly the up-slope parameter a roof needs,
             and nothing new is drawn. That matters more than it sounds:
             measured through the real camera, |x| = 31 is off the side of a
             66-degree portrait frame for all but the last ten units of the
             bank's length, so this surface is a handful of pixels in the two
             outer columns of the frame. It is worth being right and it is not
             worth a single extra triangle. The roof the player actually READS
             is the far bank's, painted on the backdrop cylinder.

             Stripes run down the slope, so they are lines of constant z, so
             they are a periodic band in vW.z \u2014 the one axis of this quad that
             is not the slope. Ribs are the same thing four times finer, kept
             as a sinusoid because at this depth a rib is under six pixels and
             a hard band there is the moire the arena has already been burned
             by twice. */
          float fUp = clamp((abs(vW.x) - 31.0) / 2.6, 0.0, 1.0);
          float sheetLit = 0.62 + 0.46 * pow(1.0 - fUp, 1.5);
          float ribs = 0.90 + 0.20 * sin(vW.z * 11.4);
          float sBand = bmBand(vW.z / 5.2 + 0.5, 0.32, 0.06 + aa * 0.06);
          vec3 sheetC = mix(uFlood, tint, 0.55);
          col = mix(col, bmAtLuma(sheetC, 1.0) * sheetLit * ribs * (0.118 + lift * 0.088),
                    facade * 0.92);
          col = mix(col, bmAtLuma(mix(sheetC, vec3(1.0), 0.84), 1.0) * sheetLit * ribs
                         * (0.170 + lift * 0.110),
                    facade * sBand * 0.82);
          /* The eaves. The lit lower edge where the whole bowl shines up into
             the underside of the sheet is the line that says "this thing is
             over the crowd and it ends here", and without it the roof runs
             into the top row of seating with no edge at all. */
          col += mix(uFlood, tint, 0.30) * facade
               * smoothstep(0.14, 0.0, fUp) * (0.045 + lift * 0.055);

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
          float lift = uHype + uUnison * 0.85;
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
    const basePos = base.attributes.position.array;
    const baseUv = base.attributes.uv.array;
    const baseIdx = base.index.array;

    const geo = new THREE.BufferGeometry();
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

    /* ---- the near-camera infill --------------------------------------
       "I want the crowd near the camera to be as packed as the crowd far from
       the camera." It is worth writing down WHY the far crowd is packed and
       the near crowd is not, because the answer decides what the fix is
       allowed to be.

       Work in units of (focal / depth) so the projection drops out. A body is
       then a constant 0.26 wide and 0.92 tall whatever its distance. Stepping
       one seat ALONG a row moves you (pitch*x/d, pitch*(y-6.4)/d); stepping one
       row UP the rake moves you (0.626, 0.327). The area of that lattice cell
       is pitch/d * |0.327x - 0.626y + 4.01|, and on this rake 0.327x - 0.626y
       is 1.807 for EVERY row — the two terms in t cancel — so the cell is
       simply 5.82 * pitch / d.

       Coverage is therefore proportional to d / pitch and to nothing else.
       That is the whole problem in one line: the seat plan is uniform in z, so
       a seat twenty units away gets a sixth of the on-screen density of the
       identical seat a hundred and twenty units away, and the missing five
       sixths is the red riser the eye picks out.

       Matching the far end exactly would need a 6-9x density ramp and tens of
       thousands of instances, which is not on the table. But the deficit is
       bounded and it is local: measured off the frame, the bank is already at
       99.8% coverage by depth 45 and it only falls apart inside about 35. So
       this INTERLEAVES one extra seat between two of the plan's own over a
       window of depth, doubling the along-row density exactly where the rows
       have come apart and nowhere else. Costs about a fifth more instances.

       The window is in DEPTH and not in row, even though the top rows at these
       depths are off the side of a portrait frame and their infill seats will
       never be seen. Gating on the row as well would save two thirds of the
       cost, but it would bake this canvas's aspect ratio into the seating
       plan: the same building in a landscape window shows the bank from depth
       5 outward, and the seats that are wasted here are the only ones on
       screen there. A fifth of the instance budget is cheaper than a plan that
       is only correct in portrait. */
    const CAM_Z = 12.2;                 // the rig's eye, (0, 6.4, 12.2)
    // Nothing of the bank clears the near edge of a portrait frame inside ~19
    // units, so the ramp in is only there to stop a wide window finding a hard
    // edge in the plan; the ramp out is sized off the measured coverage.
    const sstep = (a, b, x) => {
      const u = Math.min(1, Math.max(0, (x - a) / (b - a)));
      return u * u * (3 - 2 * u);
    };
    const infillAt = (d) => sstep(10.0, 16.0, d) * (1.0 - sstep(29.0, 44.0, d));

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
    /* The near-camera infill lives in its OWN list and is appended after the
       shuffle, so it is the tail of the instance array rather than a fifth of
       every prefix. That is the whole reason it can be afforded: the quality
       tiers render a prefix, and a low tier drawing 2,600 instances out of a
       plan that grew by a fifth would draw a fifth fewer of them in the far
       bank — which is the half of the building the low tier is already
       weakest in. Measured, that cost the bottom tier 5-11 points of far-bank
       coverage for a near bank it does not have the budget to fill anyway.
       Tail-loaded, low and med draw exactly the plan they drew before and the
       extra seats are spent only once the renderer has asked for all of them.
       Both lists are shuffled, so any prefix is still an even thinning. */
    const infill = [];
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

        /* One person, at a given place along this row. Everything in here is a
           property of the SEAT rather than of the row, so it has to be solved
           per seat and not per row — which is why it is a function now: the
           near-camera infill below puts two of them between places the plan
           used to leave one. */
        const seatAt = (zz, into) => {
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

          into.push([
            s * (rowX + (rand() - 0.5) * 0.42),
            rowY + (rand() - 0.5) * 0.20,
            zz,
            s,
            ao,
            skyVis,
            crest,
          ]);
        };

        for (let z = Z_NEAR - stagger; z > Z_FAR; z -= step) {
          /* The coin is tossed for every seat in the building, not just the
             ones inside the window, so that the RNG stream — and with it every
             position, every jitter and every per-person seed downstream — does
             not depend on where the window happens to be. Retuning the ramp
             then moves the near rows and leaves the rest of the Bumbódromo
             exactly where it was, which is the only way to compare two
             captures of the far bank. */
          const twin = rand() < infillAt(CAM_Z - z) && z - step > Z_FAR;
          // Halve the jitter where the spacing has halved, or the pair
          // collapses onto one body and the infill buys nothing.
          seatAt(z + (rand() - 0.5) * step * (twin ? 0.30 : 0.70), seats);
          if (twin) {
            /* Not at the exact half step. Alternate rows are already offset by
               half a seat, so a fixed half-step twin would put every infill
               seat in an even row on the same z as the base seats of the odd
               rows either side of it and re-phase the whole near bank onto one
               lattice — the diagonal striping the stagger exists to prevent. */
            const off = 0.38 + rand() * 0.24;
            seatAt(z - step * off + (rand() - 0.5) * step * 0.22, infill);
          }
        }
      }
    }

    /* Shuffle before writing the buffers. The quality tiers render a prefix of
       these instances, and an unshuffled prefix is a contiguous block of the
       plan — a low tier would show one side fully seated and the other bare.
       Shuffled, any prefix is an even thinning of the whole Bumbódromo.
       The baked shading terms travel INSIDE the seat tuple on purpose, so the
       shuffle can never separate a person from their own occlusion.
       Both lists are shuffled, and then the near-camera infill is appended
       whole: prefixes shorter than the base plan are an even thinning of the
       building exactly as before, and longer ones are the whole building plus
       an even thinning of the infill. */
    const mix = (arr) => {
      for (let i = arr.length - 1; i > 0; i--) {
        const j = (rand() * (i + 1)) | 0;
        const tmp = arr[i]; arr[i] = arr[j]; arr[j] = tmp;
      }
    };
    mix(seats);
    mix(infill);

    /* The DENSITY REFERENCE is the base plan, not the full one. uDensity is
       "how much of the bank is the renderer covering", and the answer at 2,600
       instances did not change because the plan grew a tail of extra seats in
       front of the camera — measuring against the larger number would quietly
       fatten every billboard on the low tier and lean harder on the painted
       bank for a deficit that is not there. High tier asks for everything and
       clamps to 1. */
    const nBase = seats.length;
    const all = seats.concat(infill);
    const total = all.length;
    this.maxCrowd = total;
    this.baseCrowd = nBase;
    const vTotal = total * 4;
    const pos = new Float32Array(vTotal * 3);
    const uv = new Float32Array(vTotal * 2);
    const aPos = new Float32Array(vTotal * 3);
    const aSeed = new Float32Array(vTotal * 3);
    const aOcc = new Float32Array(vTotal * 3);
    const aSide = new Float32Array(vTotal);
    const index = vTotal > 65535 ? new Uint32Array(total * 6) : new Uint16Array(total * 6);
    for (let i = 0; i < total; i++) {
      const [x, y, z, s, ao, skyVis, crest] = all[i];
      const s0 = rand(), s1 = rand(), s2 = rand();
      const v0 = i * 4;
      for (let c = 0; c < 4; c++) {
        const v = v0 + c;
        const v3 = v * 3, c3 = c * 3, v2 = v * 2, c2 = c * 2;
        pos[v3] = basePos[c3]; pos[v3 + 1] = basePos[c3 + 1]; pos[v3 + 2] = basePos[c3 + 2];
        uv[v2] = baseUv[c2]; uv[v2 + 1] = baseUv[c2 + 1];
        aPos[v3] = x; aPos[v3 + 1] = y; aPos[v3 + 2] = z;
        aSeed[v3] = s0; aSeed[v3 + 1] = s1; aSeed[v3 + 2] = s2;
        aOcc[v3] = ao; aOcc[v3 + 1] = skyVis; aOcc[v3 + 2] = crest;
        aSide[v] = s;
      }
      const i6 = i * 6;
      index[i6] = v0 + baseIdx[0];
      index[i6 + 1] = v0 + baseIdx[1];
      index[i6 + 2] = v0 + baseIdx[2];
      index[i6 + 3] = v0 + baseIdx[3];
      index[i6 + 4] = v0 + baseIdx[4];
      index[i6 + 5] = v0 + baseIdx[5];
    }
    base.dispose();

    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aPos', new THREE.Float32BufferAttribute(aPos, 3));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(aSeed, 3));
    geo.setAttribute('aOcc', new THREE.Float32BufferAttribute(aOcc, 3));
    geo.setAttribute('aSide', new THREE.Float32BufferAttribute(aSide, 1));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
    const want = Math.max(40, Math.min(total, count));
    geo.instanceCount = want;
    geo.setDrawRange(0, want * 6);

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
        // Fraction of the seating plan actually being drawn. See setCrowdBudget.
        uDensity: { value: 1 },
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
        uniform float uBeatPos, uBeat, uUnison, uMySide, uDensity;
        uniform vec3 uMine, uRival;
        varying highp vec2 vUv;
        varying vec3 vShirt, vSkinC;
        varying vec4 vBody;   // signed half-width (sign = mirror), head radius, arm angle, inward
        varying vec4 vLit;    // seat occlusion, lamp, seated, distance fade
        varying vec4 vProp;   // hat (-cap / +cocar), flag, flash, flag wave phase
        varying vec2 vRow;    // crest against the sky, sky visibility (the fill mask)
        void main(){
          vec4 mv0 = modelViewMatrix * vec4(aPos, 1.0);
          float d0 = -mv0.z;
          if (d0 <= 0.35 || abs(projectionMatrix[0][0] * mv0.x) > d0 + 1.8 || projectionMatrix[1][1] * mv0.y < -d0 - 3.2 || projectionMatrix[1][1] * mv0.y > d0 + 1.8) {
            vUv = vec2(0.0); vShirt = vec3(0.0); vSkinC = vec3(0.0);
            vBody = vec4(0.0); vLit = vec4(0.0); vProp = vec4(0.0); vRow = vec2(0.0);
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }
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
          // And one more for the cloth. It CANNOT be r4: r4 already picks the
          // skin tone and the one-in-fourteen dark shirt, so keying the towels
          // off it would have put a towel in the hands of every single person
          // in the building wearing black, and given every flag-waver the same
          // complexion. In a bank of nine thousand that is not a coincidence,
          // it is a visible diagonal.
          float r7 = fract(aSeed.x * 5.13 + aSeed.z * 19.71 + 0.733);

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
          // The ceiling came down from 1.47 to 0.98 when the crowd's exposure
          // was doubled: a reflectance over one is a fiction the bright pass
          // pays for twice, and these were the pixels sitting past the note
          // tokens in the finished frame. The POPULATION came down too, 16% to
          // 11%, as part of keeping the red bank red at full drive: a pale
          // shirt is a neutral surface, so one in six of them is one in six of
          // the bank contributing no chroma at all before the tone mapper has
          // even started taking chroma out of the highlights.
          shirt = mix(shirt, mix(team, vec3(1.0), 0.78) * (0.58 + val * 0.30), step(0.89 + (1.0 - mine) * 0.05, r1));
          shirt = mix(shirt, team * 0.26 * val + vec3(0.042), step(0.93, r4));

          /* THE RIVAL BANK IS QUIETER, NOT GREYER, and this is the shirt half
             of that. Measured on the caprichoso stage, Garantido's bank came
             back at rgb (136, 98, 98) — R:B 1.39, i.e. rose-grey — against
             Caprichoso's own bank at (90, 120, 161), B:R 1.79. The reference
             photograph's single defining feature is that the left half of the
             room is blue and the right half is red, both fully saturated, and
             half of that was gone. Most of the cause is additive and lives in
             the fragment stage, but two things start here.

             A pale shirt carries no chroma at all, and the tone mapper is
             going to take more chroma out of whatever survives, so the rival
             bank gets a sixth fewer of them (one in sixteen against one in
             nine). And every rival shirt is then pushed OUT from its own
             luminance by 60%, which is a saturation floor in the only form
             that is safe here: it is luminance-preserving by construction, so
             it cannot brighten the bank, and it does nothing at all to the
             pale shirts (a neutral is already at its own luminance). The 0.90
             on the end is the "quieter" half — a flat 10% off the rival's
             value, spent knowing the chroma is now protected. */
          float shL = dot(shirt, vec3(0.2126, 0.7152, 0.0722));
          shirt = mix(max(vec3(0.0), shirt + (shirt - vec3(shL)) * 0.60) * 0.90, shirt, mine);
          vShirt = shirt;
          vSkinC = mix(vec3(0.30, 0.18, 0.12), vec3(0.64, 0.45, 0.33), r4);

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

          /* Props are the entire silhouette budget. One in seven in a cocar and
             one in seven in a cap is what turns a row of stick figures into a
             torcida, and all of it costs SDF taps that collapse to a constant
             for everyone who has neither. */
          float hat = 0.0;
          hat = mix(hat, -(0.60 + r2 * 0.40), step(0.72, r3) * step(r3, 0.86));
          hat = mix(hat,  (0.70 + r1 * 0.50), step(0.86, r3));

          /* THE CLOTH. Reference photo 2 is a solid sea of red with thousands
             of WHITE towels over it, and that shimmer is the most alive thing
             in the picture. One in fourteen of the standing side holding a
             small flag, which is what this used to be, is not that — it is a
             sprinkle. So it goes to roughly a third of your own bank and a
             tenth of the rival's, because the other torcida is sitting your
             toada out, not absent.

             The threshold MOVES with the drive: a galera does not just make the
             people already waving wave harder, it gets more of them off their
             seats and puts something in their hands. Cheapest possible surge —
             one subtraction — and it is monotonic, so nobody's towel ever
             blinks out as the meter climbs.

             Sign carries the KIND, the way the hat above does: negative is a
             towel held overhead in two hands, positive is a flag on a short
             pole. Two silhouettes, one varying, and the fragment stage picks
             between them with two mixes rather than a branch.

             The cost of all this is a bloom question, not a fill one. Measured
             through the real chain over every seat in the plan, weighted by
             each billboard's true screen area: cloth goes from 5.4% to 89% of a
             frame's worth of crowd pixels — sixteen times as much white — while
             the crowd's total area OVER the bright-pass cut-in rises only 6% at
             rest and 8-13% during a galera, because the fold shading below
             holds the per-pixel value under what the old flag was already
             running at. */
          float clothT = mix(0.900, 0.745, mine) - drive * mine * 0.075;
          float flag = step(clothT, r7);
          /* vProp.y carries THREE things and it has to, because the crowd is
             out of varying slots and a fifth vec4 would cost more than every
             hash in this shader put together. Its SIGN is the kind (negative =
             a towel held two-handed, positive = a flag on a pole), its
             magnitude ABOVE ONE is that seat's own tilt, and zero means no
             cloth at all. The fragment reads them back with a step, a sign and
             a subtract.

             The tilt is the specific answer to the review's "the reviewer sees
             raised pale ARMS, not cloth, at any zoom". A rectangle held at the
             same angle by every person in the bank is a row of identical
             horizontal bars, which at twelve pixels is indistinguishable from
             a row of raised forearms. A rectangle at a DIFFERENT angle per
             seat is unmistakably cloth, because nothing else in a crowd is
             rectangular and randomly rotated. */
          float clothTilt = fract(r7 * 29.17 + r2 * 3.31);
          float clothKind = flag * mix(1.0, -1.0, step(0.45, fract(r7 * 13.71 + r2 * 3.31)))
                          * (1.0 + clothTilt);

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
          /* Arms. The old pose was one angle for the whole stand driven purely
             by the meter; now each person has their own enthusiasm and their
             own phase against the beat, so on any given frame some are up,
             some are coming down and some never bothered. Cloth carriers keep
             their arms low at rest — both hands are on the pole — but a chant
             takes most of that back, because the whole point of a galera is the
             towels going UP. At full drive they raise within a quarter of
             everybody else. */
          float pose = (0.30 + r1 * 1.25) * (1.0 - flag * 0.72 * (1.0 - drive * 0.65));
          float ang = 0.42 + raise * 1.15 * pose - seated * 0.34
                    + sin(uBeatPos * 3.1416 + r2 * 6.2831) * 0.10 * mine;

          vBody = vec4(build * mirror, 0.096 + r2 * 0.038, ang, -aSide);
          /* The flag phase is WRAPPED before it crosses the varying. vProp is
             mediump on the other side, and a raw song-time phase reaches ~1080
             radians three minutes in, where fp16 resolves in half-radian steps
             — the wave would visibly ratchet, and only late in a song, which is
             the worst possible time to find out. Wrapping is free: sine does
             not care which turn it is on. */
          vProp = vec4(hat, clothKind, pop, fract(uTime * 1.0472 + r1) * 6.2831);

          /* The seat has to be in view space before its size is chosen: the
             near-camera width below and the distance fade in vLit are both
             functions of how far away this person is. */
          vec4 mv = modelViewMatrix * vec4(wp, 1.0);
          float depth = -mv.z;

          /* Scale spread runs from children on the rail to adults. It used to
             be 0.62..0.86, which is close enough to one height that the bank
             read as a fence.

             The uDensity term is the second half of the low-tier fix. When the
             renderer is drawing 2,600 of 11,700 seats, each survivor covers
             four seats' worth of bank, and a body sized for one seat leaves
             the other three as a hole. Growing the footprint by the SQUARE ROOT
             of the thinning would cover it exactly, but that is 1.94x at the
             bottom tier and a Bumbódromo full of giants is a worse artefact
             than a sparse one. A fifth is as far as this can go before the
             heads start reading as too big against the terrace rows they are
             standing on; the painted bank underneath takes the rest. */
          float sc = (0.54 + aSeed.y * 0.34) * mix(1.28, 1.0, uDensity);

          /* And the near-camera half of the packing fix. The seating plan puts
             more bodies in the front of the bank (see the infill block in the
             build); this makes each of them a little broader so that
             neighbours actually touch instead of leaving a sliver of riser
             between them. It is a WIDTH and not a scale on purpose: these are
             the biggest, most-scrutinised figures on screen, and a body that
             grows in both axes near the camera reads as a giant standing at
             the rail. Widening alone reads as a shoulder turned toward you,
             which is what half a packed terrace is doing anyway.

             Twelve per cent is the whole budget. At the near band a person is
             about fifteen device pixels across, so this is under two pixels —
             invisible as a proportion, but it closes about a tenth of the gap
             between bodies, and it is spent on the one part of the bank where
             the gaps are wide enough to see. */
          float nearW = 1.0 + 0.12 * (1.0 - smoothstep(20.0, 46.0, depth));

          /* Cloth does not fit in a person-shaped quad, so its carriers get a
             wider and TALLER one — and the fragment stage divides both back
             out of its coordinates, so the person inside is exactly the same
             size as everybody else and only the empty margin grew. Widening
             without that undo is the obvious version of this and it silently
             fattens a quarter of the Bumbódromo.

             The height is the new half and it is what makes the cloth read.
             The old towel was anchored under the top of a person-height quad,
             which left it 0.048 of a body tall — one or two screen pixels, a
             pale horizontal dash directly above a pair of raised arms. There
             is no value or colour that rescues a silhouette that small. A 45%
             taller quad buys room to hoist the cloth a quarter of a body above
             the hands, at three times the height, clear of every head in the
             row. It is only paid for by the third of the bank that carries
             cloth, and the fragment stage's early-out throws the empty margin
             away before any shading runs. */
          float wide = 1.0 + flag * 0.55;
          float tall = 1.0 + flag * 0.45;
          /* vLit.x used to carry raise, which the fragment stage never read.
             It now carries the baked seat occlusion — the row-depth, deck and
             aisle term solved once at build time — so the whole AO costs zero
             extra varyings and zero per-frame work. */
          vLit = vec4(aOcc.x, lamp, seated, smoothstep(18.0, 108.0, depth));
          vRow = aOcc.zy;

          /* A terrace of perfectly upright billboards reads as a barcode. A
             couple of degrees of per-person lean plus a sway that follows the
             hop breaks it, and shearing about the feet is cheaper than a
             rotation and looks the same at this size. */
          float lean = (fract(r2 + r3) - 0.5) * 0.14 + sin(uBeatPos * 3.1416 + r1 * 6.2831) * 0.05 * mine * drive;
          vec2 pxy = vec2(position.x + position.y * lean, position.y);
          mv.xy += pxy * vec2(sc * 0.62 * (0.86 + r1 * 0.28) * wide * nearW,
                              sc * 1.30 * (1.0 - seated * 0.16) * tall);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        ${SD_SEG}
        uniform highp float uHype;
        /* uUnison is read in BOTH stages now, so its precision has to match in
           both. The vertex stage has no precision statement, which makes its
           float default highp; declaring it plainly here would make it mediump
           and the program would fail to LINK with no useful message. */
        uniform highp float uUnison;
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

          /* Unpack the cloth. vProp.y is zero for the two thirds of the bank
             carrying nothing, and otherwise its sign is the kind and its
             magnitude less one is that seat's own tilt. */
          float cloth = step(0.5, abs(vProp.y));
          float towel = cloth * step(vProp.y, 0.0);
          float tilt = clamp(abs(vProp.y) - 1.0, 0.0, 1.0);
          // Whose bank this is, recovered from the seated flag rather than
          // from uMySide, which the fragment stage does not carry. drv is the
          // meter as the PLAYER'S side feels it; the rival's lighting must not
          // move with a run it is not part of.
          float mineF = 1.0 - seated;
          float drv = uHype * mineF;

          /* Undo the extra width AND height the vertex stage gave the cloth
             carriers, so every body in the stand is drawn at the same scale in
             these coordinates and only the empty margin around it grew. qy is
             then the height up the BODY, which runs past 1.0 into the margin
             where the cloth is hoisted — everything below that used to read
             vUv.y directly reads qy instead, or a cloth carrier's shins would
             be shaded as if they were their chest. */
          float tallF = 1.0 + cloth * 0.45;
          float qy = vUv.y * tallF;
          vec2 q = vec2(vUv.x - 0.5, qy);
          q.x *= mirror * (1.0 + cloth * 0.55);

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
               float hatD = 1.0;
               if (abs(vProp.x) >= 0.02) {
                  vec2 hq = q - headC;
                  float cap = min(bmRoundRect(hq - vec2(0.0, headR * 0.58), vec2(headR * 1.05, headR * 0.34), 0.03),
                                          bmRoundRect(hq - vec2(headR * 0.95, headR * 0.30), vec2(headR * 0.72, headR * 0.13), 0.02));
                  float cocar = max(length(hq) - headR * abs(vProp.x) * (1.55 + 1.05 * cos(hq.x * 30.0)),
                                             -(hq.y - headR * 0.25));
                  hatD = mix(cap, cocar, step(0.0, vProp.x));
               }

          /* ---- the cloth ------------------------------------------------
             THE REVIEW: "no white flags or towels... the reviewer sees raised
             pale ARMS, not cloth, at any zoom. Cloth needs a distinct
             silhouette (a rectangle on a pole, held above head height, at a
             different angle per seat) and must be near-white against the boi
             colour, not the same value as a head."

             All four of those were wrong and the geometry was the worst of
             them. The towel was a rounded rect whose HALF-HEIGHT was
             clamp((0.965 - hand.y) * 0.42, 0.045, 0.14), and the hand climbs
             to 0.86 of a body under drive, so at exactly the moment a galera
             is supposed to make the towels surge the shape collapsed to 0.048
             of a body: one or two screen pixels of pale, immediately above a
             pair of raised pale arms. It was not a towel that was too dim, it
             was a towel that was not there.

             So it is now a real object. The quad is 45% taller for anyone
             carrying cloth (see the vertex stage), the cloth is HOISTED a
             quarter to a third of a body above the hands on a pole, and it is
             a rectangle ROTATED by that seat's own tilt — up to +-30 degrees,
             plus the wave. The rotation is the single cheapest thing that
             separates cloth from limbs at twelve pixels: a crowd contains
             nothing else that is rectangular and randomly angled, so the eye
             classifies it instantly even when it cannot resolve it.

             Both kinds are the same three ops with different constants: a
             towel is wide, low and centred over the head; a flag is squarer,
             offset outboard and hangs off a longer pole. surge is the chant
             reaching the cloth — bigger wave, wider towel, a little more
             hoist. The rival bank gets a third of it, because the same rig
             lights both halves of the Bumbódromo but only one of them is
             singing. */
          vec2 hand = shoulder + dir * 1.02;
               float wv = 0.0;
               float flagD = 1.0;
               if (cloth > 0.5) {
                  float surge = clamp(uHype * 0.55 + uUnison * 0.85, 0.0, 1.0) * (1.0 - seated * 0.62);
                  wv = sin(vProp.w + tilt * 4.0);
                  float hoist = mix(0.26, 0.32, towel) + surge * 0.055;
                  vec2 cCen = vec2(mix(0.15, 0.0, towel) * sign(mirror), hand.y + hoist);
                  float cAng = (tilt - 0.5) * 1.05 + wv * (0.09 + 0.15 * surge);
                  float cc = cos(cAng), ss = sin(cAng);
                  vec2 cq = q - cCen;
                  cq = vec2(cq.x * cc + cq.y * ss, cq.y * cc - cq.x * ss);
                  vec2 cHalf = mix(vec2(0.150, 0.115), vec2(0.235 + 0.040 * surge, 0.140), towel);
                  float clothD = bmRoundRect(cq, cHalf, 0.022);
                  // The pole. A flag with no pole beside it reads as a sticker
                  // floating next to somebody's ear, and a hoisted towel needs the two
                  // arms under it or it looks like it is levitating.
                  flagD = min(clothD, bmSeg(q, hand, cCen - vec2(0.0, cHalf.y * 0.35)) - 0.013);
               }
          // Which pixels ARE cloth. Hoisted out of the material mix below
          // because the lighting needs it too, not just the colour.
          float onCloth = smoothstep(0.012, -0.012, flagD - min(body, limbs));

          float d = min(min(body, limbs), min(hatD, flagD));

          /* Analytic LOD. A person a hundred units back is four pixels wide,
             and a crisp four-pixel silhouette crawls and sparkles the moment
             the camera shakes. Widening the edge with distance turns the far
             rows into the soft mush a crowd really is at that range, and the
             alpha that leaks out of the wider edge is also what keeps the far
             stand reading as solid instead of as a sprinkle. */
          float soft = 0.030 + fade * 0.14;
          float a = smoothstep(soft, -soft * 0.30, d);

               float lampD = 99.0;
               float lamp = 0.0;
               if (vLit.y > 0.0) {
                  lampD = length(q - hand);
                  lamp = smoothstep(0.085, 0.0, lampD) * vLit.y;
               }
               float flash = 0.0;
               if (vProp.z > 0.0) flash = vProp.z * exp(-length(q - vec2(0.0, 0.70)) * 8.0);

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
          /* Cloth is a flat panel, not a tube, and it is held out past the
             shoulders — so nx runs well past 1 over it and the cylindrical
             term collapses to zero, which took the key light off exactly the
             surface that is supposed to be the brightest thing in the bank.
             Pinning it high over cloth is one mix and it is the difference
             between a lit towel and a grey one. */
          roundv = mix(roundv, 0.74, onCloth);
          float up = smoothstep(-0.05, 0.95, qy);
          float inb = nx * mirror * vBody.w;              // +1 toward the track
          float key = mix(0.24, 1.0, up) * mix(0.50, 1.0, roundv) * mix(1.0, 0.62, 0.5 + 0.5 * inb);
          float fill = (0.30 + 0.40 * up + 0.30 * roundv) * vRow.y;
          /* The rim is a BODY term and it was written as one: inb is the torso
             coordinate, so anything sticking out past the shoulders runs inb
             past 1 and the smoothstep pins at full strength over the whole
             prop. A one-in-fourteen pole flag barely showed that; a towel twice
             the width of a person turns it into a large panel of pure laneGlow,
             and laneGlow has a linear channel at 1.0. Measured, it was putting
             0.38 of red on every towel pixel and taking half of them over the
             bright pass. A towel held over someone's head is also simply not
             where the track's light lands — it is the furthest part of them
             from it. The crest back light is trimmed for the same reason,
             less hard, because that one comes from behind and above and a
             raised towel really does catch it. */
          float rim = smoothstep(0.25, 1.0, inb) * (1.0 - roundv * 0.6) * (1.0 - onCloth * 0.78);

          /* The row in front eats everyone's shins. That gradient is most of
             what says the rows are close together — without it even a full
             seating plan looks like separate people standing in open space —
             and it is now multiplied by the seat's own baked occlusion, so a
             body deep under the deck or in the middle of a block is genuinely
             darker than one on the end of a row by the aisle. That product
             spans about 4:1 across the bank. Before it existed the entire
             crowd shared one exposure, which is the "reads as wallpaper"
             finding in one number.

             The floor is 0.23 rather than 0.18 because it is the only lever in
             this shader that touches the BOTTOM of the crowd's range and
             nothing else: it dies out entirely above qy 0.42, so it lifts
             shins and misses every head. That is what bought the last couple of
             code values of band mean without moving the ninetieth percentile a
             single step. */
          float shade = vLit.x * mix(0.23, 1.0, smoothstep(0.0, 0.42, qy));

          float skinMix = smoothstep(0.012, -0.012, limbs - body);
          vec3 mat = mix(vShirt, vSkinC, skinMix);

          /* HAIR, and it is worth more than it sounds. A head is about a
             seventh of a body's silhouette here and the arms another sixth, so
             painting all of it as skin put a pale patch on thirty percent of
             every one of nine thousand people. That is most of why the red
             bank photographs as PINK rather than as red at high drive: the
             shirts are as saturated as they ever were — written (0.55, 0.12,
             0.08) resolves to (139, 10, 6), which is deep crimson — but a
             third of the crowd's pixels are a neutral pale, and the eye
             averages a stand it cannot resolve.

             A head at twenty metres is mostly hair, and hair is dark. The
             parting sits at a per-person height off the head radius, so the
             bank does not grow a ruled horizontal across it, and the colour is
             the wearer's own skin at a fifth, which keeps warm and cool
             complexions from all going to the same black. It costs one
             smoothstep on an SDF that has already been evaluated. */
          float part = headC.y + headR * (0.44 - 0.56 * fract(headR * 263.0));
          float hair = smoothstep(-0.014, 0.010, q.y - part) * smoothstep(0.014, -0.006, head);
          mat = mix(mat, vSkinC * (0.19 + 0.15 * fract(headR * 617.0)), hair * 0.92);

               mat = mix(mat, mix(vShirt * 0.75 + uFlood * 0.10, mix(uFlood, vShirt, 0.40), step(0.0, vProp.x)),
                              smoothstep(0.012, -0.012, hatD - min(body, limbs)));
          /* Cloth is PALE, because the thing you see from the far side of the
             Bumbódromo is thousands of white towels, not thousands of red ones.
             It keeps a seventh of its owner's shirt so the sea is not a uniform
             sheet of paper, and the rest of its value spread comes from the
             FOLD rather than from a per-person scalar: cloth in motion is half
             in shadow, so the same sine that bends the silhouette also shades
             it. That is what buys the shimmer AND the bloom budget at the same
             time — only the crest of a fold is ever near the bright pass, and a
             crest is a few pixels wide, so a third of the bank can carry one
             without the crowd turning to milk.

             The fold range came up from 0.30..0.70 to 0.46..0.82 and the base
             from 0.88 to 0.91, which is the "must be near-white against the boi
             colour, not the same value as a head" half of the note. Measured
             through the real chain a fold now runs 97 to 155 of 255 against a
             head at 34 to 48 — three to four times the value, where before it
             was within a code value or two and the eye had nothing to separate
             them with. */
               vec3 clothC = mix(vec3(0.91, 0.92, 0.93), vShirt * 1.20, 0.14)
                                 * (0.46 + 0.36 * (0.5 + 0.5 * wv));
               mat = mix(mat, clothC, onCloth);

          /* THE LEVELS. Every coefficient from here to the haze fade is a
             little over twice what it was, and the reason is the same one the
             backdrop's roof block carries at length: measured off the REAL
             composited frame rather than off a JS port of the post chain, this
             crowd was writing about 0.12 of radiance for a typical lit body,
             and this chain resolves 0.12 to SIX code values. The band the
             crowd owns came back at a mean of 20 and a median of 8 — a dark
             smudge, in a game whose reference photographs are thousands of lit,
             packed people. A typical body needs to write around 0.26 to land
             near 45, and that is what these numbers now do.

             The split between the terms is NOT unchanged, and that is the
             interesting half. A flat 2.3x on everything put the band's mean
             where it belongs and its ninetieth percentile at 183 of 255 —
             brighter than the note tokens, which is disqualifying, and 10% of
             the band over the bright pass on its own. The population up there
             is the pale shirts and the towels, and they are driven by KEY. So
             the key came back down and the money went into FILL and into the
             house light instead: both are broad, low-contrast terms that lift
             every body in the bank rather than putting a hot crest on the few
             already at the top. Same mean, ninetieth percentile down by a
             third. */
          vec3 col = mat * (key * 0.505 + fill * 0.625) * shade * (1.0 + drv * 0.22);

          /* THE RIVAL BANK'S SHARE OF THE RIG, and this is the fix for "the
             away bank desaturates to pastel, destroying the red/blue
             segregation".

             Everything additive below was written in the arena's own light —
             uFlood for the house rig, uTrack for the highway spill, uHaze for
             the veil at the far end. That is physically right and it is also
             why half the room lost its colour. On the caprichoso stage uFlood
             is metal halide at (0.67, 0.83, 1.00) and it was landing at FULL
             STRENGTH on Garantido's red bank: measured, the house light alone
             contributed (0.144, 0.177, 0.214) of radiance against a shirt term
             of (0.303, 0.009, 0.017), so the light was as big as the surface it
             was lighting and it was the wrong colour. Add the composite's
             highlight chroma ceiling on top of a sum that is already half
             neutral and the bank reads rose-grey at 1x. It happens in both
             directions — on the garantido stage Caprichoso's bank measured R:B
             exactly 1.00, a perfect neutral.

             The instrument is the one the sand apron already needed: A LIGHT
             THAT IS NOT THE SURFACE'S COLOUR HAS TO BE A TINT, NOT A SECOND
             REFLECTANCE. awayLamp is the rig as it reaches the rival — their
             own hue, normalised to unit peak so a pale shirt and a deep one
             get the SAME level rather than the same multiplier, with the flood
             as a 15% tint. Its luminance is a little over half the flood's, so
             the rival bank comes down in value at the same time as it holds its
             hue, which is what the note asks for: the other boi is sitting this
             toada out, so it should be quieter — and quiet is not colourless.

             The divide is a real cost in a shader that runs over both banks,
             but the alternative (carrying a second varying) costs a varying
             slot the crowd does not have — it is at eight of eight. */
               vec3 sHue = vShirt / max(0.02, max(max(vShirt.r, vShirt.g), vShirt.b));
               vec3 awayLamp = mix(sHue * 0.92, uFlood, 0.15);

          /* House light: the floods themselves, not the shirt reflecting them.
             The rival bank is nothing but a deep blue times a small number and
             it measured a mean of 18 out of 255 — nearly black — while the red
             bank pinned its one hot channel. Light that is not the shirt is
             what lifts the dark half without touching the saturated half's
             peak, and it is also simply true: the same rig lights both halves
             of the Bumbódromo.

             THE TINT ON IT IS THE FIX FOR "GARANTIDO WASHES TO CREAM AT HIGH
             DRIVE", and the mechanism is worth stating because the obvious
             reading is wrong. Nothing here desaturates anything: the shirt
             term is as red as it ever was. What happens is that the composite
             has a HIGHLIGHT CHROMA CEILING — swept through the real chain, a
             saturated fill grades to S 0.93 at a display peak of 0.45, 0.87 at
             0.66 and 0.71 at 0.77 — so a flat neutral term that scales with
             the meter walks the whole bank UP that curve and the tone mapper
             takes the colour out at the top. At the game's peak moment the
             red boi's crowd has to still be RED, so the meter's share of this
             light is mixed 62% toward the wearer's own shirt on the player's
             side only, and the flat multiplier it rides on came down from
             0.42 to 0.30 with the difference moved into the shirt term above.
             Same band mean, chroma held, and less of the bank sitting in the
             part of the curve that bleaches.

             uUnison gets its own share on top. A galera is supposed to make
             the room erupt, and the measured response to a chant was the frame
             mean moving 2.2 code values, seven percent, which is nothing. */
          vec3 house = mix(awayLamp, mix(uFlood, vShirt, drv * 0.55), mineF);
          col += house * (0.076 + key * 0.28) * shade
               * (0.72 + uHype * 0.42 - drv * 0.17 + uUnison * 0.34 * mineF)
               * (1.0 - onCloth * 0.42);
          /* The highway is a strip light at the foot of both banks, and on the
             rival's side it was the second wrong-coloured flood: uTrack is the
             lane glow, cyan on Caprichoso and ember on Garantido, and the shin
             term below was PURE uTrack with no shirt in it at all. Both are
             now three-quarters the rival's own light with the track as the
             minority, which keeps the strip reading as a strip without
             painting the far bank in the near boi's colour. */
          col += mix(mix(awayLamp, uTrack, 0.30), mix(uTrack, vShirt, 0.35), mineF)
               * rim * (0.22 + uHype * 0.48) * shade;
          // The track spill is occluded too. It used to be the one unshaded
          // term in here, which put an identical bright floor on the shins of
          // all nine thousand people — a flat floor is a flat value, and it was
          // holding the bottom of the range up on both banks at once.
          col += mix(mix(awayLamp, uTrack, 0.30) * 0.66, uTrack, mineF)
               * smoothstep(0.55, 0.0, qy) * roundv * (0.111 + uHype * 0.266)
               * mix(0.35, 1.0, shade);

          /* The crest. The last two or three rows are the only bodies in the
             building with open sky behind them, so they are the only ones that
             get a back light — and they are exactly the ones standing on the
             "hard aliased diagonal" the review picked out. Lighting them
             instead of letting them fall off into the deck shadow turns that
             edge into a broken line of lit heads. */
          col += mix(awayLamp, mix(uFlood, vShirt, 0.30), mineF) * vRow.x
               * smoothstep(0.45, 1.0, qy) * (1.0 - roundv * 0.55) * (0.34 + uHype * 0.50)
               * (1.0 - onCloth * 0.45);
          /* Phone lamps, and the same additive-on-a-brighter-base problem the
             flashes have. Hunted down by dumping every corridor pixel over the
             tokens' 225 and hiding one mesh at a time: at 1.7 the lamps held
             the six hottest pixels in the note corridor at 230-231, warm white
             at uy 0.425 where the near bank converges on the spawn line. 1.35
             puts them back under the tokens with room to spare and they are
             still the brightest small thing in either bank. 1.18 and 2.25 are
             what it takes AFTER this pass: measured by hiding the whole Arena
             group and re-reading the corridor in the same JS task, the tokens
             peak at 227 and the Arena was reaching 231 — four code values, but
             on the one object in the game that is not allowed to be out-shone
             by anything. */
          col += vec3(1.0, 0.90, 0.72) * (lamp * 1.18 + exp(-lampD * 11.0) * vLit.y * 0.30);
          // A flashgun is additive, so its amplitude has to come down when the
          // body under it goes up: at 3.2 on the doubled crowd a half-decayed
          // flash measured 233 of 255 inside the note corridor, i.e. brighter
          // than a note token, which is the one thing in the frame that is not
          // allowed to be out-shone. 2.5 still saturates its own centre.
          col += vec3(1.0, 0.98, 0.94) * flash * 2.25;

          /* Everything at the far end sits in the same haze the stands and the
             backdrop dissolve into. Skip this and the crowd is the one layer in
             the frame still at full contrast a hundred units out, which reads
             as the stand being painted onto the sky.

             The haze target is modulated by the seat's own occlusion. Mixing
             every distant body toward ONE flat colour is the mechanism behind
             "there is no inter-row occlusion, so the crowd flattens into a
             texture the moment it's more than ~15m out": the rows were still
             there, they had simply all landed on the same value. Carrying the
             AO into the fog keeps the banding alive all the way to 100 units.

             The haze itself had to be rebuilt around the same measurement. The
             old target was uHaze * 1.55 plus a sixth of the shirt, which is
             0.038 of written radiance — ZERO code values out of this chain. So
             every row past about sixty units resolved to black and the far half
             of both banks was a silhouette rather than a crowd, which is most
             of why the band read as a smudge. The target is now a proper lit
             veil: the room's ambient at four times the strength, plus the flood
             the haze is genuinely full of, tinted toward the wearer's own shirt
             so the two torcidas keep their colour into the distance instead of
             both fogging to the same grey. It lands the far rows around 40 of
             255, which is deliberately UNDER the far bowl painted behind them —
             the seating still silhouettes against the lit far curve, which is
             the depth cue this whole ramp exists for.

             vLit.x is CLAMPED here and it is not clamped anywhere else. The
             seat occlusion runs to 1.42 for an end-of-row seat with an open
             aisle beside it, which is right for a body being lit — but this
             term is a FOG, and fog does not get 42% brighter because the
             person behind it is sitting next to a gangway. Left uncapped it
             was the single hottest thing the Arena put inside the note
             corridor: found by dumping every corridor pixel over the tokens'
             225 and then zeroing one crowd uniform at a time, the peak sat at
             231 on the spawn line and only came down when uFlood, uHaze AND
             uMine were all removed — i.e. it was this expression, at its top,
             on a pale shirt. 1.10 keeps all of the row-to-row banding the
             occlusion buys and none of the overshoot. The occlusion's WEIGHT in
             here came 0.55 -> 0.44 at the same time, which is a pure NARROWING
             of the term: the top loses 4% and the deeply occluded rows that
             carry the band's median gain 4%. That is the trade this whole pass
             is made of — the frame has enormous headroom in its middle and
             none at all at its top, where the note tokens live.

             AND THE RIVAL BANK GETS ITS OWN VEIL, which is where most of the
             pastel actually came from. Look at the old target on the caprichoso
             stage: uHaze * 9.5 is (0.021, 0.087, 0.289) — a night-blue veil at
             nine and a half times strength — plus 40% of a cold flood, landing
             on a bank of RED shirts at (0.471, 0.334, 0.594). The far half of
             Garantido's bank was not being fogged, it was being repainted blue,
             and on the garantido stage the same expression repainted
             Caprichoso's bank warm maroon. That is exactly what the zoom crops
             show: near rows correct, far rows mauve.

             Air light really is the room's colour, so this is a deliberate
             departure — but the reference's red-versus-blue split is the one
             thing the picture cannot lose, and a veil is not worth it. The
             rival's veil is built from awayLamp instead: their own hue with the
             flood as a tint, over a third of the room's ambient rather than all
             of it. It measures B:R 2.8 against the old 0.75, at 60% of the old
             luminance — so the far rows still fall away from the near ones and
             still sit under the lit far bowl behind them, which is the depth
             cue the whole ramp exists for, they just stay their own colour
             while they do it. */
          vec3 far = mix(uHaze * 3.2 + awayLamp * 0.60,
                         uHaze * 9.5 + mix(uFlood, vShirt, 0.60) * 0.725, mineF)
                   * mix(1.0, min(vLit.x, 1.02), 0.44);
          col = mix(col, far, fade * 0.82);

          /* One soft ceiling on the max channel, and it exists for exactly one
             pixel in the frame: the core of a phone lamp. Everything additive
             in here (the lamp, its halo, a flashgun) lands on top of a body
             that is already lit, and the sum was clipping every channel at
             1.0 — which is not "a bright lamp", it is PURE WHITE, the highest
             luminance an 8-bit target can hold. Measured by hiding the Arena
             group and re-reading the note corridor in the same JS task, the
             tokens peak at 227 and those clipped cores were reaching 231.
             Four code values, but the note tokens are the one thing in this
             game that is not allowed to be out-shone by scenery.

             A ceiling is the right instrument rather than turning the lamps
             down, because clipping was also destroying their COLOUR: a warm
             tungsten phone screen at (1.0, 0.90, 0.72) times anything over one
             arrives as neutral white. Holding the max channel at 0.94 keeps
             the ratio between the three, so the lamp stays warm and lands
             around 205 — comfortably the brightest small thing in either bank
             and comfortably under a note. The knee sits at 0.80, above every
             shirt, every towel crest and every lit head in the building, so
             nothing else in the shader moves by a code value. */
          float cMx = max(max(col.r, col.g), col.b);
               float cCap = 0.80 + 0.14 * (1.0 - exp(-max(0.0, cMx - 0.80) / 0.14));
               col *= min(1.0, cCap / max(cMx, 0.0001));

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
    const basePos = base.attributes.position.array;
    const baseUv = base.attributes.uv.array;
    const baseIdx = base.index.array;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 4 * 3);
    const uv = new Float32Array(count * 4 * 2);
    const aSeed = new Float32Array(count * 4 * 3);
    const aBay = new Float32Array(count * 4);
    const index = new Uint16Array(count * 6);
    const rand = rng(0x5907);
    for (let i = 0; i < count; i++) {
      const s0 = rand(), s1 = rand(), s2 = rand();
      const bay = bays[i];
      const v0 = i * 4;
      for (let c = 0; c < 4; c++) {
        const v = v0 + c;
        pos[v * 3] = basePos[c * 3]; pos[v * 3 + 1] = basePos[c * 3 + 1]; pos[v * 3 + 2] = basePos[c * 3 + 2];
        uv[v * 2] = baseUv[c * 2]; uv[v * 2 + 1] = baseUv[c * 2 + 1];
        aSeed[v * 3] = s0; aSeed[v * 3 + 1] = s1; aSeed[v * 3 + 2] = s2;
        aBay[v] = bay;
      }
      for (let k = 0; k < 6; k++) index[i * 6 + k] = v0 + baseIdx[k];
    }
    base.dispose();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aSeed', new THREE.Float32BufferAttribute(aSeed, 3));
    geo.setAttribute('aBay', new THREE.Float32BufferAttribute(aBay, 1));
    geo.setIndex(new THREE.BufferAttribute(index, 1));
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
      steelColor(theme, b.uRoof.value);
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
    const want = Math.max(40, Math.min(this.maxCrowd, n | 0));
    this.crowdGeo.instanceCount = want;
    this.crowdGeo.setDrawRange(0, want * 6);
    /* Tell the bank and the billboards how thin the crowd just got. The low
       tier draws 2,600 seats, and measured off the frame that took the crowd
       band from mean 51.6 / p50 30 to mean 28.9 / p50 7: visually a packed wall
       becoming a scatter of countable figurines with black gaps between them,
       which is the tier most phones get. Two things ride on this number — the
       bank paints a static crowd of its own underneath (no new draw call; that
       surface was already being shaded) and leans on it in inverse proportion,
       and each surviving billboard grows a little so a shuffled prefix still
       covers its share of the bank.
       Measured against the BASE plan, not the full one: the near-camera infill
       is a tail the lower tiers never reach, so counting it here would report a
       thinning that has not happened. See _buildCrowd. */
    const d = Math.max(0.08, Math.min(1, want / Math.max(1, this.baseCrowd || this.maxCrowd)));
    this.standsMat.uniforms.uDensity.value = d;
    this.crowdMat.uniforms.uDensity.value = d;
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
