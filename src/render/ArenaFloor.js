import * as THREE from 'three';
import { BEND_CHUNK, NOISE_CHUNK } from './shaders.js';
import { highwayWidth, JUDGE_Z } from './layout.js';

/**
 * ============================================================================
 *  ARENA FLOOR — the lit sand apron the bois parade on
 * ============================================================================
 *
 *  In every photograph of the real Bumbódromo the arena floor is the brightest
 *  large surface in the building: a pale, scuffed, unevenly lit sand ellipse
 *  that bounces light up into the first rows and gives the whole bowl its
 *  legibility. The game had nothing there at all — a dead black wedge between
 *  the edge of the note highway and the front row of the crowd bank on both
 *  sides, and black again at the far end — so the stands read as if they were
 *  floating in a void.
 *
 *  This is that ground: ONE mesh, ONE draw call, no textures. Everything —
 *  flood pools, wear, broom marks, the perimeter wall, the haze — is procedural
 *  in the fragment stage off the shared noise chunk.
 *
 *  ---- world extent --------------------------------------------------------
 *  The seating banks start at (|x| = 5.6, y = 0.15) and rake up and out, and
 *  highwayWidth(4) / 2 = 3.79 is the road's half width, so the apron proper is
 *  a strip 1.81 units wide down each side of the road. Past the end of the road
 *  geometry (z = -86) the strip's inner edge collapses to x = 0, so the two
 *  strips meet on the centreline and the ground runs on as one sheet to the
 *  crest plane at z = -100.5. Measured against the real camera, the visible
 *  apron is 6.6% of the frame against the road's 41.6% — that ratio is what
 *  makes a highp fragment stage affordable here (see the precision note below).
 *
 *  ---- why the floor bends -------------------------------------------------
 *  The highway bends: every vertex of the road, the notes, the rings and the
 *  dust goes through bmBend() in shaders.js, and Game drives uCurveAmp with a
 *  slow sine while uCurveTwist rotates continuously, so the road physically
 *  sways sideways and lifts up to 9.5 units by the spawn plane. A ground plane
 *  that did not bend would slide under it every frame.
 *
 *  But the STANDS do not bend, and they never can — they are the building.
 *  Measured through the real camera, a fully bent apron edge at z = -82 lands
 *  120 px above the seating foot it is supposed to meet, and at that height it
 *  would cut across the bank at x = 24. So the bend is applied with a LATERAL
 *  WEIGHT: full at the road's own edge (welded, exactly, by construction —
 *  identical function, identical uniforms) and zero where the sand meets the
 *  seating. The 1.81-unit strip between them absorbs the difference, and the
 *  place where it does the absorbing is shaded as a berm going into shadow,
 *  which is exactly the low dark perimeter the photographs show anyway.
 *
 *  Draw order: the floor is ground. -6 puts it after the backdrop (-10) and
 *  before the stands (-5), the crest (-4.2), the spots (-4), the crowd (-3) and
 *  the road (0), which writes over the 0.3 units of apron deliberately tucked
 *  under its edge.
 */

const ROAD_HALF = highwayWidth(4) * 0.5;   // 3.79 — layout.js is the authority
const WELD_X = ROAD_HALF;                  // full bend inboard of here
const FREE_X = 5.6;                        // stands' inner foot: no bend at all
const OUTER_X = 5.78;                      // tucked under the foot, no hairline
const TUCK_X = 0.30;                       // and under the road's edge likewise

/* The apron sits a hand's width below the road because the road is a laid
   deck, not painted ground. It is also the cheapest possible insurance: the
   0.3-unit tuck under the road's edge is coplanar in x and would z-fight
   without it. At 90 units the depth buffer resolves about 0.0014 units on this
   near/far pair, so 0.06 is ~40x the margin it needs. */
const APRON_Y = -0.06;

const Z_NEAR = 9;        // past the bottom of frame at every camera sway
const Z_FAR = -100.5;    // the crest plane; the arena genuinely stops here
const Z_ROAD_END = -86;  // where the highway's own geometry runs out

/**
 * Segment counts. The bend is extremely gentle ALONG z — y = 9.5 * (z/80)^2
 * has a second derivative of 0.003 per unit squared, so a 1.14-unit segment
 * facets by a sagitta of 0.0005 world units, which is a ten-thousandth of a
 * pixel at any depth in this frame. 96 segments is therefore already deep into
 * diminishing returns; it is chosen so the inner-edge crossover at the end of
 * the road gets four segments to happen in rather than for the bend itself.
 */
const SEG_Z = 96;
const SEG_U = 6;

export class ArenaFloor {
  constructor(theme) {
    this.theme = theme;

    const geo = this._buildGeometry();

    this.uniforms = {
      // The bend chunk's three, byte for byte the same names the road uses.
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.0 },
      uCurveTwist: { value: 0 },

      /* theme.floor is DELIBERATELY NOT HERE. It is a per-boi colour and the
         arena floor is not a per-boi surface — see the material block in the
         fragment stage. What arrives from the theme is the LIGHTING RIG
         (flood, haze) and the two other materials this mesh happens to draw:
         the perimeter concrete and the track's own spill. */
      uFlood: { value: theme.flood.clone() },
      uHaze: { value: theme.haze.clone() },
      uConcrete: { value: theme.concrete.clone() },
      uLaneGlow: { value: theme.laneGlow.clone() },

      uHype: { value: 0.5 },
      uBeat: { value: 0 },
      uDetail: { value: 1 },

      uWeldX: { value: WELD_X },
      uFreeX: { value: FREE_X },
      uJudgeZ: { value: JUDGE_Z },
    };

    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: false,
      depthWrite: true,
      /* The lateral bend weight can invert the strip's Jacobian: at the spawn
         plane uCurveAmp reaches 4.6 and the inner edge slides 4.6 units while
         the outer edge stays put, which is further than the strip is wide. The
         ribbon stays continuous and still joins road to seating, but it winds
         backwards while it does it, and a culled backface there would open a
         hole in the ground. Double-siding an opaque floor costs nothing. */
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        uniform float uWeldX, uFreeX;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying float vBerm;
        varying vec3 vView;

        void main(){
          vec3 p = position;

          /* How much of the highway's bend this vertex is allowed to take.
             1 everywhere inboard of the road's edge, 0 at the seating. The
             weld is exact rather than approximate: at |x| <= uWeldX this is
             literally bmBend(), the same function off the same uniforms, so
             the sand cannot slide against the road however hard Game drives
             the curve. */
          float ax = abs(p.x);
          float t = clamp((ax - uWeldX) / (uFreeX - uWeldX), 0.0, 1.0);
          float w = 1.0 - t * t * (3.0 - 2.0 * t);

          vec3 disp = bmBend(p) - p;
          p += disp * w;

          /* The slope that weighting just introduced, analytically: the
             derivative of the smoothstep times the lift it is spreading. This
             is the only thing the fragment stage needs to know about the
             taper, and it is what turns the transition from a rendering
             artefact into the low shadowed berm the reference photographs have
             between the sand and the front row. Sampled here rather than from
             the geometry because a normal recomputed per vertex would be
             quantised by the mesh, and this term has to be smooth. */
          float wp = 6.0 * t * (1.0 - t) / (uFreeX - uWeldX);
          vBerm = clamp(disp.y * wp * 0.115, 0.0, 1.0);

          vW = position;                  // PRE-bend: see the fragment header
          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          vDepth = -mv.z;
          // Normalised here, not per pixel: the vector out to the far end is
          // ~110 units long and only its direction is ever used.
          vView = normalize(cameraPosition - (modelMatrix * vec4(p, 1.0)).xyz);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        /* highp, and not the mediump every other big surface in the game uses.
           This is the most edge-on plane in the frame: by the far end one
           device pixel spans several metres of ground, so the noise arguments
           are large exactly where the surface is most compressed, and fp16
           quantises them into the flat blocks that once made a roof rib
           pattern look like broken hardware. The cost is bounded by area — the
           apron measures 6.6% of the frame against the road's 41.6% — and it
           also removes any chance of a cross-stage precision mismatch on
           uSongTime, which is highp in the shared bend chunk. */
        precision highp float;
        ${NOISE_CHUNK}
        uniform vec3 uFlood, uHaze, uConcrete, uLaneGlow;
        uniform highp float uSongTime;
        uniform float uHype, uBeat, uDetail, uWeldX, uFreeX, uJudgeZ;
        varying highp vec3 vW;
        varying highp float vDepth;
        varying float vBerm;
        varying vec3 vView;

        void main(){
          /* Everything is painted in PRE-bend coordinates. The road draws its
             lanes, its beat grid and its rails in the same unbent space, so a
             scuff mark placed here stays over the same patch of road forever,
             whatever the curve is doing. Painting in bent space instead would
             make the ground crawl sideways under a stationary player. */
          float ax = abs(vW.x);
          highp float z = vW.z;

          /* One antialiasing width for the whole surface, in the same shape
             the stands use: a stand-in for a screen-space derivative that is
             linear in depth. A real fwidth() blows up on a plane this oblique
             and would mush the near rows along with the far ones. */
          float aa = clamp(vDepth * 0.012, 0.04, 0.62);
          float near = 1.0 - smoothstep(16.0, 74.0, vDepth);
          /* A second, slower depth gate. The tooth of this surface used to be
             carried entirely by the near ramp above, which is spent by 50
             units, so past mid field the only thing modulating the sand was a
             map whose features are twenty metres across — i.e. the far half of
             the floor had weather on it and no texture at all. This one holds
             a middle octave a good deal further up the arena, and still lets
             go of it while its cells are ~8 device pixels rather than at the
             point where they would start beating against the pixel grid. */
          float mid = 1.0 - smoothstep(38.0, 100.0, vDepth);
          float lift = uHype * 0.9 + uBeat * 0.35;

          /* Only the part of the strip that actually runs alongside the road
             gets the deck's shadow. Past z = -86 the road geometry stops and
             the apron's inner edge collapses to the centreline, and a contact
             shadow at |x| = 3.79 out there would be a stripe down the middle
             of open ground. Same crossover the geometry uses. */
          float underRoad = smoothstep(-88.0, -84.0, z);

          /* ---- the rig on the ground -----------------------------------
             Two light sources, both taken from somewhere else on purpose.

             The static one is the fixture row: floods every 13 units down the
             length of the bowl, which on the ground is a chain of overlapping
             pools. Squared because a luminaire's pool falls off much faster
             than a cosine does, and because the square is what leaves real
             darkness BETWEEN the pools — an evenly lit floor is a piece of
             paper, and the review's whole complaint about this area is that it
             has no light in it to be uneven.

             The moving one is lifted verbatim from the two beam sweeps in
             Arena's stands shader (periods 0.41 and 0.29, the same phases, the
             same exponential falloffs). The bank and the sand are lit by the
             same two rigs, so a beam crossing the floor and the pool it leaves
             on the concrete above it are one light rather than two effects. */
          float rig = 0.5 + 0.5 * cos((z - 2.0) * 0.483322);
          rig *= rig;
          /* Flattened toward its own mean with distance, for the reason every
             repeating feature on the road is widened with distance: by 90
             units the fixture spacing is a couple of pixels, and a pool chain
             that keeps full contrast up there can only strobe against the
             pixel grid. It also happens to be what makes the floor come UP as
             it recedes instead of down, which is the relationship the note
             tokens need — the road fogs toward black and the sand must not
             follow it, or the far end goes back to being a void. */
          rig = mix(rig, 0.40, smoothstep(30.0, 92.0, vDepth));
          highp float p1 = sin(uSongTime * 0.41) * 46.0 - 34.0;
          highp float p2 = sin(uSongTime * 0.29 + 2.1) * 40.0 - 40.0;
          float sweep = exp(-abs(z - p1) * 0.055) + exp(-abs(z - p2) * 0.045) * 0.7;

          /* ---- what has been walked on ---------------------------------
             Four scales, each doing one job, and THE WHOLE LADDER WAS MOVED UP
             BY ABOUT FOUR OCTAVES. What was here before was a wear map whose
             cells are 2.5 by 19.2 world units, and a floor plane is not a wall
             — projected through the real camera that cell covers 197 by 394
             DEVICE pixels at the near end of the strip and 79 by 88 at forty
             units. A soft feature a hundred screen pixels across, on ground,
             is not grain: it is weather. The art review read it exactly as
             that, as cloud or haze lying on the floor, and it was right; that
             map was doing the job of a sky.

             So the map that was the texture is now the BASE ONLY — four and a
             half times the frequency and two thirds of the amplitude, the very
             slow variation in how packed the ground is — and the actual tooth
             comes from three layers under it that are at the scale of a floor:

               map     cell (world)   device px at z = -8 / -20 / -40
               wear    0.67 x 3.57      73x116   47x50   29x21
               mott    0.23 x 1.16      26x43    17x18   10x7
               broom   0.22 x 6.67      25x198   16x89   10x37
               grit    0.11 x 0.38      12x14     8x6     -

             mott is the one that carries the read. It is the mid-frequency
             mottle of a swept sand floor — patches a hand's width to a stride
             across — and at 26 by 43 device pixels near the camera it is
             something the eye resolves as surface rather than as light.

             broom is stretched hard along z into the long sweep marks a floor
             this size gets between presentations, and its lateral pitch came
             in from 0.48 to 0.22 units: at half a unit there were only three
             or four marks across the whole strip, which reads as banding, and
             at 0.22 it reads as what it is. grit is the tooth, flattened out
             with distance for exactly the reason the road flattens its own
             brush: at 70 units it is finer than a pixel and all it can do is
             boil. */
          float wear  = bmNoise(vec2(ax * 1.50 + z * 0.090, z * 0.280));
          float mott  = bmNoise(vec2(ax * 4.30 + z * 0.230, z * 0.860));
          float broom = bmNoise(vec2(ax * 4.60, z * 0.150));
          float grit  = bmNoise(vec2(ax * 9.20, z * 2.60));

          /* ---- perimeter --------------------------------------------------
             In the photographs there is a hard dark line where the sand meets
             the front of the seating: a low wall with the first row of the
             crowd right above it. Without it the bank appears to stand ON the
             sand and stops reading as raised, which is most of what the dark
             line is for. It is painted rather than built — a 0.36-unit face is
             six device pixels at the near end and less further up, and no
             geometry survives being that thin.

             The AO reaching inboard of it is the other half: a wall with no
             shadow at its foot is a line drawn on a floor. */
          float wallFace = smoothstep(uFreeX - 0.36 - aa * 0.5, uFreeX - 0.04, ax);
          float wallAO = smoothstep(uFreeX - 0.68 - aa * 0.7, uFreeX - 0.26, ax);

          /* And the same argument at the other edge: the highway is a laid
             deck 0.06 above the sand with a lit rail along it, so it drops a
             tight contact shadow outboard of that rail. This one earns its
             place twice, because it is also the term that keeps the sand from
             competing with the note tokens exactly where the player is
             reading them.

             Both of these had to come up WITH the body. An occlusion is a
             ratio, so a fixed one keeps its proportion when the surface
             brightens - but the eye does not read ratios, it reads the step
             across an edge, and 0.46 of a floor at 17 of 255 is a step of 8
             while 0.46 of a floor at 42 is a step of 19 sitting against a rail
             that has not moved.

             The deck's shadow also stopped being one number, because the thing
             casting it is not one brightness. Measured along the road, the
             rail's p90 runs at 47 to 114 on the scanlines around the judgment
             line and falls to 11 to 29 by mid field, so a shadow deep enough
             to hold the near seam is far too deep out where the road has
             already gone to haze. It runs 0.76 at the judgment line and 0.46
             past 34 units - deeper where the deck is legible and shallower
             where it is not.

             BOTH OF THEM ARE NOW SHALLOWER AND NARROWER THAN THEY WERE, and
             that is what made the level fix possible at all. The strip between
             the road's edge and the seating is 1.81 units wide. The old ramps
             spent 0.58 of it on the deck's shadow and 0.86 on the wall's, so
             the two overlapped and there was no fully lit sand anywhere on the
             surface: the module's median sat 40% below its own ninetieth
             percentile because the median pixel was in a shadow. Photographed,
             that reads as a dark gutter with a bright seam in it rather than
             as ground. A floor this bright, in a bowl this full of bounce,
             does not have deep contact shadows anyway - the sand either side
             of a shadow is the biggest light source pointing into it. */
          float deckAO = smoothstep(uWeldX + 0.46 + aa * 0.5, uWeldX + 0.02, ax) * underRoad;
          float deckDeep = 0.46 + 0.30 * smoothstep(-34.0, 0.0, z - uJudgeZ);

          /* ---- the lit surface -------------------------------------------
             Occlusion first and multiplying, emission afterwards and adding —
             the same order the road uses, and for the same reason: once a glow
             has been added, nothing downstream can take it back out of the
             places that are supposed to be dark.

             THE LEVELS HERE WERE ONCE SET FROM A JS PORT OF THE POST CHAIN
             RATHER THAN FROM THE FRAME, and the port was out by a factor of
             14. What it left out is most of what actually happens to this
             surface: the distance fade toward the haze, the composite's
             elliptical vignette — which bites hardest in the bottom corners,
             i.e. exactly where the apron lives — and the ACES toe under an
             exposure of 0.74. What this shader writes is a DISPLAY-REFERRED
             number: gl_FragColor goes into the sRGB-encoded scene target raw,
             with no colorspace chunk, and the composite linearises it again
             before exposing it. Measured end to end in the real frame, with
             the vignette this surface actually sees, the chain is:

               written    0.10  0.15  0.20  0.25  0.30  0.35  0.40  0.50  0.60
               on screen     6    15    28    42    57    74    90   123   152

             The old body wrote about 0.155 and arrived on screen at 17 of 255,
             against a frame mean of 12 and note tokens at 224. The dead black
             wedge between the road and the crowd that this module exists to
             fill was, measurably, still black. Lifting it to a written 0.25
             fixed the wedge and produced the NEXT complaint, which is the one
             these numbers answer: at a measured p50 of 44 (Caprichoso) and 35
             (Garantido) the apron read as churned mud, not as the pale packed
             sand every photograph of the Bumbódromo shows. The floor of that
             building is the brightest large surface in it, and 35 of 255 is
             not a bright surface under any grade.

             So the target moved again, to a written median near 0.45 — which
             the table above puts at about 105 on screen — and 0.45 is still
             comfortably under the 0.74 the bright pass cuts at.

             THE MODULATION HAD TO COME DOWN AS THE LEVEL WENT UP, and that is
             not a compromise, it is arithmetic. The pools used to swing about
             1.5:1 around their own median. At a median of 0.235 written that
             put the top of the swing at 0.35, nowhere near anything; at a
             median of 0.45 the same ratio puts it at 0.68, i.e. hard into the
             bright pass's knee, on a surface covering 6% of the frame. The
             swing is therefore about 1.28:1 now. Packed sand under a chain of
             overlapping floods is genuinely a low-contrast surface — the
             unevenness that sells it is the pool CHAIN and the broom marks,
             both of which are still here at their old proportion of the
             modulation; what went away is only the amplitude that the old,
             much darker body could afford.

             The other half of the change is that these numbers are now quoted
             DIRECTLY in written luminance. See the material block below: the
             surface colour is normalised to a luminance of exactly 1, so
             litAmt is not a coefficient of some coloured base any more, it IS
             what the sand writes. That is why the constants LOOK like they
             fell by half while the surface got twice as bright — the old base
             colour was carrying a luminance of 0.42 and eating most of them.

             AND THE TEXTURE IS NOW MEAN PRESERVING, WHICH IS WHY THESE THREE
             CONSTANTS FELL AGAIN WITHOUT THE SURFACE GETTING DARKER. Every
             modulation below used to be written as (1 - map * amount), which
             has a mean of (1 - amount/2): the two of them together multiplied
             the whole surface by 0.874 before anything else touched it, so
             LEVEL AND TEXTURE AMPLITUDE WERE THE SAME KNOB, and retuning the
             grain moved the median. Each layer is now written so that it is
             exactly 1.0 at the noise's own mean of 0.5, and that 0.874 has
             been folded into these three numbers once and for all. The median
             this surface writes is therefore unchanged — which is the point.
             The review accepted the level and asked only for the grain, and a
             texture fix that moves the level is a texture fix that has to be
             argued about twice.

             The bookkeeping got it to within 4%, not to zero, and the last 4%
             is here as a measured correction rather than as a better argument.
             Folding the old 0.874 in is right in WRITTEN space, but the median
             pixel is not the mean pixel and the composite's response between
             them is steep: taking a twenty-metre-wide darkening out of the map
             removes more from the bottom of the distribution than from the
             top, so at an unchanged written mean the surface photographed with
             its median up 3 to 5 and its ninetieth percentile up 10. That last
             number is the one that mattered — the note tokens beat the floor's
             p90 on their own scanline by 1.5x and it had fallen to 1.36x — so
             these three are trimmed a further 2.4% against the capture. */
          float pools = 0.538 + 0.090 * rig + 0.047 * sweep;
          /* The galera gain is deliberately small. Everything else in the room
             is allowed to jump when the crowd chants; this surface is the
             largest one in the lower half of the frame, and a blur preserves
             the mean, so 20% on the floor is 20% on the whole picture. It is
             also the term with the least to gain now that the body sits an
             octave higher: the toe that used to swallow the modulation is
             behind us, so 0.15 of written value is worth about 20 on screen
             where it used to be worth 8. */
          float litAmt = pools * (0.92 + 0.13 * lift);
          /* The ladder, quietest first. The base wear map is down from a swing
             of +-0.065 to +-0.040 as well as being four and a half times finer
             — it is now the slow statement that one part of the arena is more
             trodden than another, and nothing else. The two middle layers
             carry the surface, and the total swing of the four together is
             within a couple of percent of what the three used to be: this is
             the same amount of unevenness, moved off the scale of clouds and
             onto the scale of a floor. */
          litAmt *= 0.960 + 0.080 * wear;
          litAmt *= mix(1.0, 0.940 + 0.120 * mott, mid);
          litAmt *= 0.935 + 0.130 * broom;
          litAmt *= mix(1.0, 0.915 + 0.170 * grit, near * uDetail);
          litAmt *= 1.0 - wallAO * 0.34;
          litAmt *= 1.0 - wallFace * 0.72;
          litAmt *= 1.0 - deckAO * deckDeep;
          /* The berm. Where the lateral bend weight is doing real work the
             ground is genuinely tilted away from the rig, so it goes into
             shadow on its own terms rather than by decree. Note WHERE that
             is: a smoothstep's derivative is zero at both ends and peaks in
             the middle, so the shading is darkest across the centre of the
             strip and returns to full value at the road edge and at the wall
             — which is what a bank rising out of flat ground actually does,
             and it is why the term can be left on at full strength without
             putting a second dark line beside the perimeter's own. */
          litAmt *= 1.0 - vBerm * 0.30;

          /* ---- the material ----------------------------------------------
             ONE GROUND, TWO LAMPS. That sentence is the whole block.

             This is the same physical arena in both bois — the reference
             photographs are of one building — and the previous version made
             the floor a mirror of the boi instead. The reflectance was
             theme.floor, which is 0xcbb9a6 on Garantido and 0xa9bccf on
             Caprichoso, so the sand changed MATERIAL when the player changed
             side. Measured in the frame, the module's own pixels averaged
             (119, 95, 82) on one side and (90, 105, 118) on the other: a warm
             grey-tan against a cold blue-grey slate whose largest channel was
             BLUE, which is a thing sand is not, at any level, under any lamp,
             anywhere. theme.floor is not read by this module any more, and
             setTheme cannot reach a single number on this line.

             SAND IS A CONSTANT, AND IT IS QUOTED DIRECTLY IN WRITTEN SPACE
             rather than as a hex. That is not a style choice. A hex goes
             through THREE.Color and arrives colour-managed to LINEAR, and the
             sRGB transfer function stretches ratios hard on the way: the
             entirely reasonable cream 0xdccfba has a blue-to-red ratio of 0.85
             as a designer reads it and 0.69 by the time a shader sees it, so
             picking sand by eye in hex lands it two thirds of the way to
             terracotta. Written space is also the space the calibration table
             at the top of this block is indexed on, so these three numbers can
             be reasoned about with it instead of guessed.

             AND THE CREAM IS WRITTEN ALMOST NEUTRAL, ON PURPOSE. The
             composite does not stop at the tone curve. It finishes with a
             saturation of 1.14 and a split-tone gain of (1.045, 1.005, 0.955)
             — a 9.4% warm bias in the red-to-blue ratio applied to everything
             in the frame after the grade — so a surface written at a
             believable cream photographs as tan, which is most of how the old
             warm side got where it was. Written at (1.000, 0.978, 0.940) it
             photographs at a blue-to-red ratio near 0.83, and that IS cream.
             Green sits 63% of the way from blue up to red, where green sits
             in every real cream; it is not a free parameter, it is what stops
             the surface going pink one way and olive the other.

             THE RIG IS A DESATURATION, NOT A HUE MIX. That is the second half
             of the fix and it is what makes the result provable rather than
             hopeful. The old code mixed the surface toward theme.flood, and a
             mix toward a blue-white lamp can REORDER the channels — that is
             precisely how a floor became blue-dominant. Here the lamp is
             reduced to one number, how warm it is, and that number may only
             scale the cream's distance from its own luminance:

               tungsten 0xffd9a8 -> lamp r-b +0.82 -> wash 0.06 -> B/R 0.94
               halide   0xd6e8ff -> lamp r-b -0.41 -> wash 0.80 -> B/R 0.99

             wash is clamped into [0, 0.85], so tone is a convex combination of
             SAND and a grey; and a convex combination of two vectors that both
             satisfy R >= G >= B satisfies it too. Caprichoso's floor is not
             clamped back from blue, it is never blue, and no lamp colour that
             could ever be put in Themes.js can make it so. What the cold rig
             gets instead is what a cold rig actually does to a cream floor: it
             takes the gold out and leaves the pale. Measured, the two bois'
             sand lands at a blue-to-red ratio of about 0.80 and 0.95 against
             0.69 and 1.30 before — a modest warm/cool cast over one material,
             which is what the building looks like.

             The flood is normalised to unit luminance before it is asked how
             warm it is, so a rig that is merely BRIGHTER than the other cannot
             read as a rig that is warmer. */
          vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
          const vec3 SAND = vec3(1.000, 0.978, 0.940);
          vec3 lamp = uFlood / max(dot(uFlood, LUMA), 0.0001);
          float wash = clamp(0.55 - (lamp.r - lamp.b) * 0.60, 0.0, 0.85);
          vec3 tone = mix(SAND, vec3(dot(SAND, LUMA)), wash);

          /* And then normalise the result to a written luminance of exactly 1,
             so this surface's COLOUR and its LEVEL are two independent numbers.
             It costs almost nothing now that the wash is luminance-preserving
             by construction, and it is kept because it is what every level
             below is quoted against — litAmt IS what the sand writes, and 0.45
             means 105 on screen. It also keeps the two bois equal-luminance BY
             CONSTRUCTION rather than by a coincidence of hand-picked constants
             that the ACES toe would then break. */
          tone /= max(dot(tone, LUMA), 0.0001);

          vec3 col = tone * litAmt;

          /* The concrete of the perimeter wall itself, swapped in under the
             sand rather than added over it. The wall is a different material
             and it is the one place on this surface that should read cold on
             the warm side of the arena.

             Two terms, because a wall in front of a lit sand floor is mostly
             lit BY the sand. The bounce is taken off pools rather than off
             litAmt on purpose: litAmt has already been cut 72% by wallFace and
             another 42% by wallAO by the time it gets here, so using it would
             have the wall shadow itself with its own shadow.

             The coefficient on uConcrete looks enormous and is not: theme
             colours are colour-managed, so 0x1b2230 — which a designer picks
             as a dark slate at 0.13 of an 8-bit code — reaches this shader as
             0.016 LINEAR, and this shader writes display-referred values. At
             the old 0.42 the wall wrote 0.011 and rendered at 0.3 of 255, i.e.
             a hole rather than a wall, which stops separating anything from
             anything the moment the sand beside it is bright.

             Both halves came up again with the sand, and by LESS than the sand
             did, which is the whole point of the term. A dark line at the foot
             of the bank is read as a ratio against the ground beside it, but
             it stops reading as concrete and starts reading as a slot cut in
             the floor once it falls far enough that its own material has no
             tone left. Against sand at 105 this lands near 35: still
             emphatically the dark line the reference photographs have, still
             about a third of the ground's value, but made of something.

             THE CONCRETE IS NOW 55% DESATURATED AND LEANS HARDER ON THE
             BOUNCE, at the same luminance. This is inside the floor's own
             attributed mask and it was a fifth of it, so it was a fifth of the
             hue the review measured: theme.concrete is 0x1b2230 on the cold
             side, which reaches this shader with blue at 2.7 times red, and
             multiplying it by seven put a saturated navy kerb along the foot
             of the pale sand. A kerb in front of a floor that bright is mostly
             lit BY the floor, so the honest fix is also the one that cools the
             hue: the concrete's own coefficient comes down (2.34 + 4.6 rig
             from 3.3 + 6.5 rig) and the sand's bounce goes up (0.30 from
             0.24), which lands the same written luminance with the blue to red
             ratio of the cold side's wall down from 1.50 to 1.10. */
          vec3 conc = mix(uConcrete, vec3(dot(uConcrete, LUMA)), 0.55);
          col = mix(col, conc * (2.34 + 4.6 * rig) * (0.7 + 0.5 * lift)
                       + tone * pools * 0.30,
                    wallFace * 0.88);

          /* ---- what the room throws back ---------------------------------
             The highway is a strip light lying on this floor. theme.laneGlow
             is a fully saturated primary — one linear channel at 1.0 — so this
             is deliberately small AND deliberately desaturated. Red is the
             channel the bloom measures on the Garantido side, and it is also
             the channel that made the review call this strip rust: a saturated
             red laid on the sand exactly where the sand meets the road is the
             worst possible place to put more warmth. Pulling it 40% toward its
             own luminance keeps it recognisably the track's own light and
             stops it tinting the one part of the apron the player looks at.

             It falls off over the 2.25 units nearest the deck, squared, so it
             is most of the width of the strip near the camera and almost
             nothing at the wall, and it is the term that ties the sand to the
             track instead of leaving them as two unrelated surfaces meeting at
             a line. Its amplitude did NOT double with the body: a coloured
             spill on a ground twice as bright is half as strong in proportion,
             which is precisely the direction this one needed to move.

             IT MOVED AGAIN, AND FOR THE SAME REASON THE BODY DID. Measured by
             zeroing it in an offline port of this whole fragment, the spill
             was the single largest remaining source of per-boi hue in the
             floor's attributed pixels — worth 0.04 of blue-to-red on its own,
             more than the perimeter wall and the far haze put together —
             because it is a saturated theme primary spread over most of the
             width of the strip in the part of the frame where the sand is
             biggest. It is now pulled 72% toward its own luminance rather than
             40%, and its amplitude is down by a quarter. It is still visibly
             the track's light on the ground, which is its job; what it has
             stopped being is a second statement of which boi you picked, on
             the one surface that is supposed to be the same in both. */
          float spill = smoothstep(uWeldX + 2.3, uWeldX + 0.05, ax) * underRoad;
          spill *= spill;
          col += mix(uLaneGlow, vec3(dot(uLaneGlow, LUMA)), 0.72)
               * spill * (0.040 + 0.030 * lift) * (1.0 - wallFace);

          /* Grazing sheen. A floor of packed sand is not a mirror, but it is
             not matt either once it has been walked on for three hours, and
             the light it does return arrives along the length of the arena —
             which is the direction the camera is looking. Free, as on the
             road: the ground's normal is world up, so the cosine is already
             sitting in the view vector's y.

             It is also the one term that pushes BACK against distance. Its
             ramp runs from 0.09 of peak at the judgment line to 0.69 at 70
             units, so it partly offsets the arena's haze, which is what keeps
             the far half of the apron from collapsing back into the void this
             module exists to fill. It does not offset it completely and it is
             not allowed to: measured against the bank foot at the same z, the
             sand tracks the concrete to within 25 display values all the way
             to the crest plane, and anything more would put the ground above
             the building it is standing in.

             Its colour is the surface's OWN tone taken a third of the way to
             white rather than the raw flood, for the same reason the body
             stopped being multiplied by the flood: this is the sand returning
             the room's light, and if it is allowed to be more saturated than
             the sand it lands on the warm side of the arena as a second orange
             wash over the brightest part of the strip. Because tone carries a
             written luminance of exactly 1, the coefficient below IS the
             luminance this term adds. */
          float graze = 1.0 - clamp(vView.y, 0.0, 1.0);
          float sheen = graze * graze;
          sheen = sheen * sheen;
          col += mix(tone, vec3(1.0), 0.35) * sheen * (0.070 + 0.050 * lift)
               * (1.0 - wallFace) * (0.45 + 0.55 * rig);

          /* Scuffs. The ONLY thing on this surface allowed anywhere near the
             bright pass, and it is allowed there only because it has no area:
             a hard threshold on the wear map keeps it to a scatter of small
             marks, and it is gated on the grazing term so it exists at all
             only where the ground is turning edge-on. A sheet of this instead
             of a scatter would be a pedestal. */
          float scuff = smoothstep(0.63, 0.90, wear) * smoothstep(0.42, 0.78, grit);
          col += vec3(1.0, 0.98, 0.95) * scuff * sheen * 0.150 * uDetail * (1.0 - wallFace);

          /* ---- distance ---------------------------------------------------
             The same ramp the stands, the crowd and the crest all use, with
             the same 0.88 ceiling, because the whole point of that ramp is
             that the far end of the building lands on ONE colour. A floor that
             kept its value out there would punch a bright hole straight
             through the atmosphere every other surface is dissolving into.

             The second term is the floor's alone and it is not a fudge: this
             plane is nearly parallel to the sight line at the far end, so a
             pixel up there is looking through several times as much loaded air
             as the pixel of bank above it. It is also what quietly disposes of
             the berm ribbon, which by z = -82 is a 22 px sliver leaning over
             the seating and has no business being legible.

             The haze COLOUR matters as much as the ramp. The stands mix toward
             uHaze * 1.25 plus a torcida term worth 0.05 to 0.15 of a saturated
             primary, so a floor that mixed toward uHaze alone would end the
             arena on a value the bank does not share and the far end would go
             back to being a hole - a dark one this time. The rig's own colour
             is the honest source of that lift for a floor.

             These two numbers had to come up WITH the body, and by the same
             factor. By the crest plane the mix is about 89% haze, so the haze
             colour is very nearly the only thing the far apron is made of:
             lifting the lit surface and leaving the haze where it was would
             have brightened the near third of the strip and left the far two
             thirds exactly as black as the review found them. uHaze itself is
             tiny once colour-managed (0.002 to 0.028), which is why almost all
             of the far end's value comes from the other term.

             That other term is now the surface's own tone rather than the raw
             flood, so the air over the sand is the same colour as the sand and
             the far end of the arena cannot drift toward the rig's hue as it
             dissolves. Since tone carries a written luminance of 1, the far
             apron lands at a written 0.24 or so — about 43 on screen — which
             is a long way below the mid-field's 105 and must stay there. This
             plane runs right through the note SPAWN band at uy 0.38 to 0.43,
             and nothing bright is allowed to sit behind a note the instant it
             appears.

             The split between the two terms shifted slightly (0.185 and 0.9
             from 0.175 and 1.4) at the same total written luminance, for the
             third time the same argument: uHaze is the one remaining theme
             colour in this mix and it is a saturated one on both sides —
             maroon at 0x2c0a13, navy at 0x08192f. Taking a third of its share
             and handing it to the surface's own tone changes the far apron's
             LEVEL by under 3% and takes the last of the per-boi hue out of the
             end of the arena, which is where the two floors have to agree
             most: it is the part of the ground that is nearly all air. */
          vec3 hazeCol = tone * (0.185 + lift * 0.062) + uHaze * 0.9;
          col = mix(col, hazeCol, smoothstep(10.0, 118.0, vDepth) * 0.88);
          col = mix(col, hazeCol, smoothstep(72.0, 112.0, vDepth) * 0.55);

          /* The judgment line is where the player is actually looking, and the
             rule the note tokens were tuned against is that nothing beside the
             road may beat the p90 of the ROAD on the same scanline. Measured
             in the frame, the road's near rail runs at a p90 of 46 to 114 on
             the scanlines either side of the judgment line while the apron
             beside it, once lifted, came within 3 to 5 display values of the
             rail across the antialiased seam - close enough that a handful of
             pixels of sand were reading as part of the rail. So the last nine
             units are pulled down by 52% rather than 40%. It costs nothing
             where it matters: the dead wedge the review objected to sits
             between z = -6 and z = -25, and this is already back to full value
             by z = -6. */
          col *= 1.0 - smoothstep(-6.0, 3.0, z - uJudgeZ) * 0.52;

          /* Everything nearer than the judgment line is dead screen space, and
             the road already fades it by 93% for that reason. The sand beside
             it has to fade by the same amount or the bottom corners of the
             frame become the brightest thing in the picture and the eye is
             dragged straight off the notes. */
          col *= 1.0 - smoothstep(0.9, 4.6, z - uJudgeZ) * 0.93;

          /* ---- the ceiling -------------------------------------------------
             One soft knee on the MAX CHANNEL, and it is what lets every level
             above be raised without ever handing the bloom a pedestal.

             The bright pass thresholds max(r, g, b) of the written value at
             0.74 with a 0.22 knee, so anything below 0.52 contributes exactly
             nothing to the pyramid. This curve is the identity below 0.545 and
             asymptotic to 0.640: no pixel this module can write, at any hype,
             any beat, any pool and any scuff, can reach the hard cut, and the
             most it can ever put into the knee is 0.120 above where the knee
             starts, which the pass's own quadratic soft term turns into a
             weight of 2.5% before it has even box-filtered it. A blur
             preserves the mean, so a surface covering 6% of the frame crossing
             the cut does not glow, it lifts the whole picture - this makes
             that arithmetically impossible rather than merely unlikely, which
             is the only kind of guarantee worth having on a surface this
             large. Measured in the frame at all three quality tiers, the
             module's own brightest pixel is 159 to 189 of 255 against a cut-in
             at 189, and the frame's percentage over that cut-in moves by at
             most 0.001 between this mesh visible and hidden - on garantido it
             goes DOWN with the floor shown, because the sand occludes crowd
             that is hotter than it is.

             BOTH NUMBERS MOVED WITH THE BODY and they had to move by less than
             it did. The old pair (0.50 / 0.545) was set against a median of
             0.235 and sat two and a half stops above it; against the new
             median of 0.45 the same pair is only a quarter of a stop up, which
             would have taken the pools, the sweeps, the grit and the scuffs
             and pressed them all flat into one value - the surface would have
             gone from too dark to a sheet of card. The knee is therefore set
             just above where the p90 falls, so the BODY of the sand still
             never touches this curve and only the pool crests and the scuff
             scatter are compressed at all.

             AND THEN THEY CAME DOWN AGAIN (0.545 / 0.640 from 0.58 / 0.665)
             WHEN THE GRAIN WAS REBUILT, which is the same argument running the
             other way. Taking the twenty-metre cloud out of the wear map makes
             this surface genuinely more uniform, so its ninetieth percentile
             climbs toward its median even at an unchanged median: measured, it
             went from 151 to 164 while the median held. The note tokens are
             required to beat the floor's p90 on their own scanline and that
             margin had gone from 1.50x to 1.38x, so the knee follows the
             distribution down. It costs the median nothing - the median pixel
             writes about 0.50 and this curve does not begin until 0.545 - and
             it hands the margin back at 1.43x.

             It scales all three channels by ONE factor instead of clamping
             each, because a per-channel clip on a warm floor takes red away
             first and slides Garantido's sand toward cyan exactly as it gets
             bright. Hue and saturation pass through untouched; only the level
             is limited. */
          float capHi = max(col.r, max(col.g, col.b));
          float capEx = max(capHi - 0.545, 0.0) * (1.0 / 0.095);
          col *= (min(capHi, 0.545) + 0.095 * capEx / (1.0 + capEx))
               / max(capHi, 0.0001);

          /* A ramp this smooth banded visibly in 8 bits on the backdrop and it
             would band here too — same fix, one hash, sub-LSB and static. */
          col += (bmHash2(vW.xz * 64.0) - 0.5) * (1.0 / 255.0);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    // The bend moves vertices up to 9.5 units up and 4.6 sideways out of the
    // bounding sphere computed from the unbent positions, so three's cull test
    // is answering the wrong question. Same reason every other arena mesh is
    // marked this way.
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -6;
    this.group = this.mesh;
  }

  /* ------------------------------------------------------------------ */
  /**
   * Two strips, left and right, in ONE indexed buffer. Each is a regular grid
   * in (u across, v along z); the inner edge follows the road out to the end
   * of the road geometry and then collapses to the centreline, so past z = -86
   * the two strips meet exactly on x = 0 and the ground continues as a single
   * sheet to the crest plane. They meet at x = 0 to the bit, and the bend is a
   * function of position alone, so that join cannot crack.
   */
  _buildGeometry() {
    const pos = [];
    const idx = [];
    const rowStride = SEG_U + 1;

    for (const s of [-1, 1]) {
      const base = pos.length / 3;
      for (let iv = 0; iv <= SEG_Z; iv++) {
        const z = Z_NEAR + (Z_FAR - Z_NEAR) * (iv / SEG_Z);
        // smoothstep(-88, -84, z), straddling the end of the road geometry
        const t = Math.min(1, Math.max(0, (z - (Z_ROAD_END - 2)) / 4));
        const inner = (ROAD_HALF - TUCK_X) * (t * t * (3 - 2 * t));
        for (let iu = 0; iu <= SEG_U; iu++) {
          const u = iu / SEG_U;
          pos.push(s * (inner + (OUTER_X - inner) * u), APRON_Y, z);
        }
      }
      for (let iv = 0; iv < SEG_Z; iv++) {
        for (let iu = 0; iu < SEG_U; iu++) {
          const a = base + iv * rowStride + iu;
          const b = a + 1, c = a + rowStride, d = c + 1;
          idx.push(a, c, b, b, c, d);
        }
      }
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setIndex(idx);
    g.computeBoundingSphere();
    return g;
  }

  /* ------------------------------------------------------------------ */
  setTheme(theme) {
    this.theme = theme;
    const u = this.uniforms;
    /* Note what is NOT assigned: the sand's own reflectance. It is a constant
       in the fragment stage, so switching sides cannot change what the ground
       is made of — only what is shining on it. */
    u.uFlood.value.copy(theme.flood);
    u.uHaze.value.copy(theme.haze);
    u.uConcrete.value.copy(theme.concrete);
    u.uLaneGlow.value.copy(theme.laneGlow);
  }

  update(songTime, hype, beatPulse, curveAmp, curveTwist) {
    const u = this.uniforms;
    u.uSongTime.value = songTime;
    u.uHype.value = hype;
    u.uBeat.value = beatPulse;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;
  }

  /**
   * The geometry is 2.3k triangles and does not move, so there is nothing
   * worth stripping out of it on a slow phone. What costs is the fragment
   * stage, and what costs there is the fine grit and the scuff scatter —
   * both of them detail that a 60% render scale cannot resolve anyway.
   *
   * They used to own the whole of this module's bloom exposure. They no
   * longer own any of it: the soft ceiling in the fragment stage bounds every
   * channel below the bright pass's hard cut, so dropping them changes what
   * the surface looks like and not what it costs the pyramid. Measured in the
   * real frame on the low tier, the module's own peak is 159 of 255 against a
   * cut-in at 189, and the frame's percentage over the cut-in is identical to
   * three decimals with this mesh visible and hidden, in both themes.
   *
   * Note that low is very slightly BRIGHTER, not darker: the grit is a
   * darkening term, so switching it off gives back the ~5% it was taking.
   * That is the right direction for a phone, and the ceiling still bounds it.
   */
  setQuality(tier) {
    this.uniforms.uDetail.value = tier === 'low' ? 0 : 1;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
