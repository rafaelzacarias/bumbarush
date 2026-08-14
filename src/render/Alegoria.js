import * as THREE from 'three';
import { NOISE_CHUNK, SDF_CHUNK } from './shaders.js';

/**
 * ============================================================================
 *  ALEGORIA — the allegorical floats at the far end of the arena
 * ============================================================================
 *
 *  ONE draw call. Two billboards, one either side of the corridor, each one a
 *  caboclo standing on a carro — head, neck, shoulders, two arms and a cocar —
 *  built entirely from SDFs and lit from the inside.
 *
 *  THIS IS THE THIRD SHAPE IN THIS FILE, and the two before it were both
 *  rejected by an art review for the same reason, so the reason is worth
 *  writing down properly.
 *
 *  Round one carried four floats — two caboclos, a plumed serpent and a
 *  leaping fish — plus three banks of procedural smoke, in two draw calls, and
 *  read as "a grey-blue crab/lizard with a spiky crest and a curled tail" and
 *  "a segmented ovoid with a pineapple crown — a woodlouse". Three overlapping
 *  silhouettes sharing eighty pixels of visible height do not read as three
 *  sculptures, they read as one insect. The measurement agreed with the eye:
 *  over the module's own footprint the frame measured p90 105 with it drawn
 *  and p90 132 with it hidden on caprichoso, 92 against 115 on garantido —
 *  turning twelve metres of illuminated carving ON made the far end of the
 *  room DARKER.
 *
 *  Round two fixed the levels and kept failing on the shape: "a round cobalt
 *  head with two round highlighted EYES, a fan of pointed petals behind it and
 *  two long tapering leaf-wings. That is a MOTH." The direction was exact and
 *  it is the specification this version is built to. What made it a moth was
 *  not colour and it was not brightness:
 *
 *    1. TWO ROUND HIGHLIGHTS ON A BULBOUS HEAD is an arthropod face, and no
 *       amount of hue beats it. There are no eyes here at all now.
 *    2. NO HUMAN PROPORTION. A head wider than it was tall, no neck, no
 *       shoulders under it, no arms, so nothing set the scale.
 *    3. THE SILHOUETTE HAD NO AIR IN IT. Arms leaving the shoulder
 *       horizontally merge with the shoulder yoke into one bar two hundred
 *       pixels wide, and a bar either side of a body is a pair of wings. The
 *       single most valuable thing in this file is now the sixty-seven pixels
 *       of empty sky under each arm.
 *    4. NO GROUND CONTACT. It floated. It stands on a carro now, with a lit
 *       deck and two plinth steps under its feet.
 *    5. THE PAIR WERE IDENTICAL. Mirroring does not fix that on its own — the
 *       two floats face each other across the corridor, so a pose flipped
 *       between them arrives on screen IDENTICAL rather than mirrored, which
 *       is the trap round two fell into by trying to avoid it. Every joint is
 *       an independent pose, and WHICH ARM IS UP is chosen in screen space.
 *       See the arms block in ALEG_SHAPES.
 *
 *  ROUND FOUR PASSED THE SILHOUETTE AND FAILED THE SHADING, which is what the
 *  current version is. "A stranger would call it a person, not an insect" —
 *  and then: "the float is a flat fill... it reads as a cut-out sticker rather
 *  than a 15 m illuminated lantern", "the pair still raise the same screen-side
 *  arm", "the far LED ring cuts the figure at exactly waist height". Nothing in
 *  the silhouette, the head, the neck, the arms or the carro was touched to fix
 *  any of the three; they are, in order, a light rig built on the distance
 *  field's own gradient (see NEPS in the fragment), a swap of which arm chain
 *  each float raises (see the arms block), and one world unit of lift (see
 *  FLOATS). Each is written up where it lives.
 *
 *  The draw call the smoke used to spend has been handed back to the frame
 *  budget and has not been taken again — the shading rebuild costs two more
 *  taps of the silhouette per fragment over 1.3% of the frame, and no draw.
 *
 *  THE SMOKE, specifically, because deleting a feature deserves a reason. It
 *  was measured over the note-spawn band (uy 0.35..0.43) at mean 75 / p90 123
 *  with it drawn against 97 / 152 without: three full-width quads of grey
 *  standing exactly where the player reads the notes, taking light OUT of the
 *  frame. It was also invisible — the reviewer could not find it in any
 *  capture. A plume that only subtracts is a dirty window, and the honest
 *  choices were to make it a genuinely lit volume or to delete it and give the
 *  draw back. The atmosphere it was supposed to provide is now carried by the
 *  sculptures' own halo (see HALO_R below), which costs no draw call at all
 *  because it lives inside the billboard that was already being drawn.
 *
 *  HOW THE SHAPE WAS BUILT, because it is not possible to do this by eye in a
 *  browser. The fragment's silhouette was ported to plain JS, rasterised at
 *  the TRUE device footprint with the seating rake's occlusion applied and the
 *  composite's measured response applied on top, and printed as ASCII and as a
 *  contact sheet. Every trap listed at ALEG_SHAPES was found there, for
 *  nothing, before a single frame was rendered — including the one that cost
 *  the most: the first rebuilt cocar photographed as a SOMBRERO.
 *
 *  WHERE THEY ARE, and why (measured against the shipping camera: eye
 *  (0, 6.4, 12.2) toward (0, 0.9, -22), portrait fov 65.9, 712x1490 at dpr 2 —
 *  uy counts DOWN from the top of the frame):
 *
 *    - THE SEATING RAKE IS THE WHOLE LAYOUT CONSTRAINT. The stands run from
 *      (5.6, 0.15) to (31, 13.2) and are extruded down the entire arena, so
 *      the sight line from this camera to a far point grazes the ramp at
 *      t = 9.127 / (6.4 + 0.5138x - y): a point is visible only if
 *      y > 0.5138|x| - 2.727, and the crowd standing on it adds about 1.7.
 *      Roughly half of every float is legitimately behind that line.
 *    - which dictates the SHAPE, not just the position. A wing that reaches
 *      outward must also climb FASTER than 0.514 in y per unit of x or the
 *      bank swallows it as it goes; these climb at 0.88. The figure is
 *      designed to read from the shoulders up, because at the centre line of
 *      the float the rake cuts it at 47% of its height and at the outer wing
 *      tip at 75%.
 *    - the float tops out at uy 0.327 and its feet land at 0.405, both
 *      measured off the shipping frame rather than derived. The far crest is
 *      at uy 0.327 and the opaque boi sign panels run 0.284..0.326, so the
 *      crown tip clears the signage by four device pixels: these are always
 *      seen against the packed far bank, never against the sky, and they never
 *      clip a sign. That four pixels is the constraint that decides the
 *      vertical lift documented at FLOATS — it is the reason the pair went up
 *      by exactly one unit and not by two. They do cross the LED ring board's
 *      band (measured 0.3574..0.3648), because a twelve-metre float standing
 *      in front of a ring board hides part of it — and that is bought
 *      properly, by writing depth, so the board is occluded rather than
 *      blended over. WHERE it crosses is the whole art of it: on the saia,
 *      whose only seam is a chevron, and not on the peitoral, whose seam is a
 *      horizontal bar that the eye happily reads as a continuation of the
 *      board's own line of type.
 *    - the note highway spawns at z = -82 dead centre, so the middle of the
 *      frame is left empty. The innermost geometry here is a wing tip at
 *      |x| = 6.7 world, which is ux 0.604 — outside the road's own far end at
 *      ux 0.435..0.565.
 *
 *  DO THEY BEND? No, and the decision is not close. The world bends: bmBend
 *  lifts the road by HORIZON_LIFT * (z/-80)^2 and sways it by uCurveAmp, and
 *  at z = -90 that is a 9.5-unit lift and up to 4.6 units of lateral sway. But
 *  everything these are seen AGAINST and everything that occludes them — the
 *  stands, the crest, the ring board, the signage, the painted far bowl — is
 *  static geometry. A float that bent would rise nine metres off its own feet
 *  and slide sideways across the seating every few seconds. The bend belongs
 *  to the ROAD and to the things that travel down it; these are architecture.
 *  The only thing here that follows the curve is the halo, because lit air has
 *  no edges to slide.
 *
 *  ---------------------------------------------------------------------
 *  THE LEVELS, WHICH ARE THE WHOLE POINT OF THE REBUILD
 *
 *  gl_FragColor here goes into post.sceneRT, which is UnsignedByte +
 *  SRGBColorSpace. The GPU encodes on write and decodes on sample, so the
 *  composite receives EXACTLY the number written and that number is
 *  DISPLAY-REFERRED. The composite then does toLinear -> vignette -> x0.74 ->
 *  ACES -> toSrgb, and the ACES toe at the bottom of that is savage.
 *  Calibrated end to end against readPixels in the live frame:
 *
 *    written    0.10 0.15 0.20 0.25 0.30 0.35 0.40 0.50 0.60 0.74
 *    on screen     6   15   28   42   57   74   90  123  152  183
 *
 *  Anything written under about 0.15 is LITERAL ZERO on screen, and the
 *  bright pass cuts in at 0.74 written / 189 on screen.
 *
 *  THESE ARE EMITTERS, NOT REFLECTANCES, and that is the single change that
 *  fixed the review's first pass on the levels. The old model wrote a paint
 *  value and then graded the INTERIOR of the mass down toward a near-black
 *  "thickness" term, which is what a big matte object under a flood rig does —
 *  and it is why a sculpture that is supposed to be glowing from within
 *  measured darker than the crowd standing behind it. The mass is BRIGHT and
 *  the structure is cut INTO it.
 *
 *  AND THEN IT WENT TOO FAR THE OTHER WAY, which is the third review and the
 *  reason for the shading rebuild. The verdict was one sentence: "nearly
 *  uniform gold/turquoise with a few narrow darker seams; no internal volume,
 *  no falloff, no glow — a cut-out sticker rather than a 15 m illuminated
 *  lantern." The cause was ARITHMETIC, not taste, and it is worth spelling out
 *  because it is a trap any emissive surface in this project can fall into.
 *  uCore's max channel is 0.712, which IS the soft ceiling's knee. The body
 *  was that colour multiplied by a chain of five shading factors each within
 *  about 15% of one — and five such factors compound to a product that peaked
 *  at 1.37. So the whole middle of the figure arrived ABOVE the knee, and the
 *  ceiling maps everything from 0.712 to 0.98 into 0.712..0.7357: a 37% range
 *  of written value squeezed into FIVE display values. The shading was not too
 *  subtle. There was nowhere for shading to live.
 *
 *  The rebuild is therefore two decisions, not a retune:
 *
 *  1. THE BODY RUNS UNDER THE KNEE. Only the rim and the lamps go near it.
 *     Written max channel, and the display LUMINANCE it lands on (garantido /
 *     caprichoso, which the colour maths deliberately matches):
 *
 *       the lit face of a panel, chest       written max ~0.700  display L ~150
 *       the same panel turned away                     ~0.400          ~ 85
 *       the shadow side of an arm                      ~0.330          ~ 65
 *       the same panels inside a seam                  ~0.240          ~ 40
 *       the deep colour of the face mask                0.380           18/ 17
 *       the rim, lit edge / shadowed edge         0.738 / ~0.62     ~158 / ~120
 *       a lamp core, after the ceiling                  0.738          166/168
 *       the halo of lit air outside the edge           ~0.430           95/ 98
 *         ...at its own alpha of 0.27, so it lifts a crowd at 45 to about 58
 *       the air the whole tableau veils toward          0.260           28/ 28
 *
 *  2. LIGHT IS SUMMED, NOT MULTIPLIED. Four added terms — the shell's own
 *     emission, its thickness, one key and one bounce — have an arithmetic
 *     floor and an arithmetic ceiling, which five multiplied ones do not.
 *     The whole rig is written out at the fake-normal block in the fragment.
 *
 *  TWO CONSEQUENCES SHAPE EVERY COLOUR CONSTANT IN HERE.
 *
 *  1. Perceived luminance is 0.2126R + 0.7152G + 0.0722B and the tone curve
 *     runs per channel, so a SATURATED colour cannot be bright. Caprichoso's
 *     boi blue is the worst case in the game: written 0.70 on its BLUE channel
 *     is display 175 on a channel the eye weights at seven percent, so a pure
 *     blue driven right up to the bloom threshold still measures display
 *     luminance 82. The answer is leadGreen below — spend the ceiling on the
 *     channel that actually buys luminance. It turns caprichoso's blue into a
 *     turquoise and garantido's red into an amber, which is not a compromise:
 *     it is what the reference photograph shows, a blue-and-GREEN figure on
 *     one side and a red-and-GOLD one on the other, both glowing.
 *  2. The composite's highlight chroma ceiling makes "bright AND saturated"
 *     unbuildable — a saturated fill has already graded to S 0.71 by display
 *     0.77. So the chroma lives in the body and the value lives in the rim and
 *     a handful of small lamps that are nearly white. It is also why the cold
 *     boi is measurably the flatter of the two and always will be: over the
 *     same box of torso, garantido's amber holds an interquartile range of 77
 *     display values and caprichoso's turquoise only 58, because the split
 *     tone cuts the blue channel by 4.5% just as the amber gains it.
 *
 *  NOTHING HERE BLOOMS. The whole summed colour goes through ONE soft ceiling
 *  on its max channel, identity below 0.712 and asymptotic to 0.738 — under
 *  the bright pass's 0.74 cut-in — so no pixel of this module can cross it in
 *  any state, at any hype, on either boi. The ceiling scales all three channels
 *  by a single factor, because a per-channel clip walks garantido's amber
 *  toward cyan exactly as it gets bright enough to look at.
 *
 *  ---------------------------------------------------------------------
 *  MEASURED IN THE FRAME, which is the only place any of this is checked.
 *  readPixels on the real composited image, 1424x2980 at dpr 2, galera 92,
 *  hype 0.98, both bois, the module's own pixels found by toggling
 *  group.visible and keeping only pixels that move by 3 or more on any
 *  channel. Every WITH value is quoted next to its WITHOUT value, because a
 *  peak on an antialiased silhouette edge belongs to whatever is behind it.
 *
 *                            garantido            caprichoso
 *                          with    without      with    without
 *    % of frame            1.38        —        1.29        —
 *    footprint p90          167        90        155       104
 *    footprint p50           72        21         81        24
 *    footprint mean        84.0      32.2       85.6      37.5
 *    corridor peak          228       228        227       227
 *    frame % over 189     0.600     0.599      0.602     0.602
 *    draw calls              27        26         27        26
 *
 *  The p90 line is the acceptance test and it is met on both bois — 167 and
 *  155 against a backdrop of 90 and 104, where the shape review signed off 169
 *  and 152 against 106 and 109. The module ADDS more light relative to what it
 *  covers than it did (a ratio of 1.86 and 1.49, against 1.58 and 1.39), which
 *  is the honest form of that test: the float moved up a unit, so the "without"
 *  number is measured over a different and darker piece of bank.
 *
 *  DID THE VOLUME COST THE LEVEL? No, and this is the number the brief was
 *  most worried about. Over the module's own BODY (pixels it moves by 120 or
 *  more, which excludes the halo and the armpits full of crowd) the display
 *  luminance now runs p10 85 / p25 117 / p50 161 / p90 170 on garantido and
 *  89 / 118 / 147 / 157 on caprichoso. The top of the distribution is where it
 *  was; the bottom two quartiles opened up under it. Measured over a fixed box
 *  31 x 113 device pixels entirely inside the torso and saia, the SAME box
 *  before and after:
 *
 *                     caprichoso            garantido
 *                   before   after       before   after
 *    p50               147     131          155     132
 *    p90               152     156          170     169
 *    interquartile      38      58           54      77
 *
 *  That is the whole change in three numbers: the peak did not move, the
 *  median came down off the ceiling, and the spread between them roughly
 *  doubled. A flat fill has a narrow distribution. A lit object does not.
 *
 *  IS THE BOARD READING THROUGH IT? No, and the test has to be built carefully
 *  or it answers the wrong question. A mask of "pixels the module moves"
 *  includes the HALO, and a halo lying across the armpit gap is contiguous
 *  with the body, so eroding that mask never removes it and the board
 *  legitimately seen in the gap gets counted as see-through. Gate on the
 *  module's OWN delta instead — a pixel where |with - without| >= 120 is body,
 *  not air — and hiding Ribbons moves under 1% of those pixels, all of it
 *  boundary. The torso is opaque and always was; what the review kept reading
 *  was the board's line LANDING ON the belt seam, which is fixed by the lift
 *  documented at FLOATS rather than by anything to do with alpha.
 *
 *  AND THE NOTES STILL WIN. The corridor peak (uy 0.34..0.97, ux 0.30..0.70)
 *  is 228 on both bois with this group drawn, IDENTICAL with it hidden and
 *  IDENTICAL with the arena, the floor and the ribbons hidden as well, so the
 *  tokens own the corridor outright.
 *
 *  That number needs the MASK TRAP applied to it or it will lie by one. The
 *  floats' inner edges genuinely reach into the corridor rectangle — 28k of
 *  the module's own pixels are inside it — and its peak among THOSE pixels is
 *  225 on garantido and 197 on caprichoso, against 224 and 192 at the same
 *  pixels with the module hidden. They are antialiased crowd and board edges
 *  that the float is drawn over, moved by one and by five; the module's own
 *  light in the corridor tops out around 170. A run that reports 229 with and
 *  228 without has found one of those edge pixels, not a bright float.
 *
 *  THE TWO STATES THAT MOVE THIS MODULE'S UNIFORMS were measured too, because
 *  a budget that only holds at rest is not a budget. Under a full chant
 *  (unison damped to 1.00, hype 1.00) the footprint goes to p90 168 / 155 and
 *  mean 92.8 / 91.1, the corridor peak is still 228 with and without, and the
 *  frame is 0.86% / 0.77% over the cut against a ceiling of 2.5. On the LOW
 *  tier — 17 draws, 712x1490, no bloom pyramid, uDetail 0 so no grain and no
 *  seams — p90 is 165 / 154 and the corridor peak is 225 with and without.
 *
 *  THE ONE NUMBER THIS PASS DID NOT FIX is the bright pass on the warm boi.
 *  The cause is the composite's split tone and the fix costs thirty display
 *  values of p90; it is written up in full at THE SOFT CEILING below, with the
 *  swept table, rather than taken quietly. It matters less than it did, since
 *  the body no longer sits pinned against the ceiling: the frame now measures
 *  0.600% (gar) and 0.602% (cap) over the cut WITH this module and 0.599% and
 *  0.602% without it, i.e. the module's net contribution to the bloom is
 *  within the measurement noise of zero.
 */

/* --------------------------------------------------------------------------
 *  THE TABLEAU — two floats, one per side of the corridor.
 *
 *  x/z/h are the truck's world position and the float's total height. The
 *  FRAME is mirrored: the sculpture is authored in units of h with +u pointing
 *  OUTWARD on both sides and the mirror baked into the vertex, so one table
 *  drives both, and the single lateral lighting gradient turns both halves of
 *  the tableau toward the middle of the arena rather than reading as two
 *  independent decals on the back wall.
 *
 *  THE POSE IS MIRRORED AND THE SCULPTURE IS NOT, and the two facts together
 *  are the trap. Because the FRAME is already mirrored, a pose flipped between
 *  the floats arrives on screen IDENTICAL — the same figure printed twice,
 *  which is strictly worse than a mirrored pair and is what the second attempt
 *  shipped. The third attempt then over-corrected: it raised opposite arms IN
 *  THE SCULPTURE, which the frame's mirror handed back as the same screen-left
 *  arm on both, and the review caught it. Both floats now raise the SAME arm
 *  in local space, which is a genuine mirrored pair on screen — one left arm
 *  up, one right — while every joint below the choice of arm stays an
 *  independent mix() on V, so they are not each other's reflection past the
 *  big read.
 *
 *  THE CENTRE IS DELIBERATELY EMPTY and the two reasons agree with each other.
 *  The reference photograph has open floor down the middle because that is
 *  where the performers parade; and the note highway spawns at z = -82 dead
 *  centre, so anything bright there competes with the tokens at the exact
 *  moment the player is trying to read them.
 *
 *  h is solved from the camera, not chosen. A crown tip at
 *  y = 6.4 + 0.0535 * (12.2 - z) lands on uy 0.333, and the crown tip of this
 *  sculpture — the centre quill of the cocar — is at v = 1.068, hence
 *  12.055/1.068 = 11.29 at z -93.5 and 12.125/1.068 = 11.35 at z -94.8. The two
 *  z values differ so the pair does not read as one object drawn twice; the h
 *  values follow so their crowns still land on the same scanline.
 *
 *  y IS THE THIRD ART-REVIEW FIX and it is the one number here that was moved
 *  by a measurement rather than by an eye. The far LED ring board runs across
 *  the frame at uy 0.3560..0.3638 (measured, by hiding Ribbons and diffing —
 *  the brief's 0.358..0.365 to within a pixel). The float's peitoral, which is
 *  a horizontal lit band across the chest, landed at uy 0.3567..0.3618: the
 *  board's line and the figure's belt seam were the same line, the lettering
 *  ran up to the silhouette on both sides, and the eye kept assembling a
 *  sentence written across the figure's belly. The body is opaque — that was
 *  verified twice, hiding Ribbons moves 0.00% of the eroded body mask — so the
 *  defect was never transparency, it was COMPOSITION.
 *
 *  One world unit is 0.0077 of frame height here, so lifting the pair by 1.0
 *  moves the peitoral clear to 0.3489..0.3540 and drops the board's line onto
 *  the saia instead, whose only seam is a CHEVRON: a diagonal cannot continue
 *  a horizontal line of type, which is the whole trick. The lift is bounded
 *  above by the boi signage at uy 0.285..0.324 — at 1.0 the crown tip sits at
 *  0.326, still below the sign panels, and at 1.25 it starts to clip them.
 * -------------------------------------------------------------------------- */
const FLOATS = [
  { s: -1, x: 13.0, y: 1.0, z: -93.5, h: 11.29, seed: 0.17 },
  { s: 1, x: 13.0, y: 1.0, z: -94.8, h: 11.35, seed: 0.54 },
];

const VERTS_PER_QUAD = 6;

/* The quad, sized to the sculpture and no larger — every fragment inside it
 * evaluates the whole silhouette before the discard, so the extents are a real
 * cost and 0.585 was 40% air. u runs to 0.470 because the widest thing is the
 * extended hand at 0.392 plus its 0.032 of fist plus the halo's 0.022 of reach;
 * V_TOP clears the centre quill at 1.068 by the same margin. The bottom sits
 * half a unit under the floor — the trucks are buried in the bank anyway, and a
 * quad that stops exactly at y = 0 puts its own edge on the note-spawn
 * scanline. */
const U_HALF = 0.470;
const V_TOP = 1.098;
const Y_BOTTOM = -0.5;

/* --------------------------------------------------------------------------
 *  Written targets. Every one is a WRITTEN LUMINANCE plus a max-channel
 *  ceiling, and the ceiling is the thing that decides how saturated a colour
 *  is allowed to be: asking a pure hue for a high luminance would put one
 *  channel past the bright pass, so the cap is what forces the hue toward
 *  something that can carry the value.
 *
 *  These are quoted BEFORE the aerial mix, which at this depth moves the body
 *  17% of the way to the lit air and a lamp core only 6%.
 * -------------------------------------------------------------------------- */
const CORE_LUMA = 0.52, CORE_CAP = 0.712;   // the lit panels — the whole mass
const DEEP_LUMA = 0.22, DEEP_CAP = 0.380;   // the face mask, and only that
const RIM_LUMA = 0.66, RIM_CAP = 0.720;     // the hard line just inside the edge
const LAMP_LUMA = 0.74, LAMP_CAP = 0.745;   // bulbs; the ceiling is what lands them
const AIR_LUMA = 0.20, AIR_CAP = 0.400;     // the lit air the tableau veils toward

/**
 * THE SOFT CEILING, and a measured caveat on it that this pass did NOT act on.
 *
 * Staying under the bright pass's 0.74 cut on the written max channel is not
 * the same as staying under 189 on screen, because the composite's split tone
 * runs AFTER the tone curve and its gain is (1.045, 1.005, 0.955): the warm
 * boi's dominant channel gets lifted four and a half per cent and the cold
 * boi's gets cut by the same, and uSat 1.14 then pushes the dominant channel
 * of a saturated colour further out again.
 *
 * Measured with every other group hidden, so the number is the module's alone:
 * at this ceiling garantido puts 0.38% of the frame over 189 and caprichoso
 * 0.014% — a factor of twenty-seven between two floats the colour maths had
 * landed within six display values of each other. Swept live (uCeil made a
 * uniform for the run, then reverted), garantido reads:
 *
 *     ceiling top   0.738  0.714  0.700  0.686  0.672  0.658  0.644
 *     deep body >189  65%    62%    53%    39%    17%   2.5%   1.2%
 *     module's own %  .384   .369   .311   .221   .077   .001   .000
 *     footprint p90    169    160    155    150    144    139    134
 *
 * So it IS fixable, and the fix is a per-theme ceiling around 0.658 warm /
 * 0.672 cold — but it costs thirty display values of p90 on garantido, and
 * p90 167 (gar) / 151 (cap) against a backdrop of 109/108 is a number this
 * module was signed off against and told not to move. The levels here are the
 * verified ones. The trade is written down rather than taken.
 */

const LUMA_R = 0.2126, LUMA_G = 0.7152, LUMA_B = 0.0722;

/**
 * LUMINANCE-EFFICIENT SATURATION — lend the peak channel's height to green.
 *
 * This is the one operation that makes an emissive boi colour possible at all.
 * Display luminance weights green at 0.7152 and blue at 0.0722, so a saturated
 * blue driven right up to the bloom threshold still measures display luminance
 * 82 while a neutral at the same number measures 183. A float that has to be
 * LIGHTER than the crowd behind it therefore cannot be built out of
 * caprichoso's blue as it stands, and the choice is between washing the hue
 * out toward white — which is how the last version ended up silver-grey — and
 * rotating it toward the channel that pays.
 *
 * Rotating is the right answer and it is also the truthful one: the same
 * operator turns caprichoso's blue into the turquoise and garantido's red into
 * the amber that photographs of a lit carro alegórico actually show. The
 * amount is 0.62 and not 1.0 because at 1.0 garantido's amber goes lemon —
 * green reaches the same height as red and the hue stops being warm. 0.62 also
 * happens to land the two bois within six display values of each other, where
 * 0.72 had garantido nine values ABOVE caprichoso: the warm hue gains
 * luminance from the rotation faster than the cold one does, so the least
 * rotation that still works is also the most even.
 */
function leadGreen(c, amt) {
  const m = Math.max(c.r, c.g, c.b, 1e-4);
  return new THREE.Color(c.r, c.g + (m - c.g) * amt, c.b);
}

/**
 * Scale a hue to a target WRITTEN LUMINANCE, then pull it back if that put a
 * channel over `cap`. Normalising on the PEAK channel — which is what this
 * module used to do — makes a red and a blue of the same nominal peak differ
 * by 40% in what the player actually sees, because the composite tone maps
 * each channel separately and then luminance weights green at ten times blue.
 * Normalising on luminance lands the two bois within a couple of display
 * values of each other at every step of the ladder, and the cap is what stops
 * a saturated hue buying that luminance with a channel that would reach the
 * bloom threshold.
 */
function atLuma(c, luma, cap) {
  const l = Math.max(c.r * LUMA_R + c.g * LUMA_G + c.b * LUMA_B, 1e-4);
  let s = luma / l;
  const m = Math.max(c.r, c.g, c.b) * s;
  if (cap && m > cap) s *= cap / m;
  return new THREE.Color(c.r * s, c.g * s, c.b * s);
}

/** Blend two theme colours and land the result on a written luminance. */
function mixLuma(a, b, t, luma, cap) {
  return atLuma(new THREE.Color(
    a.r + (b.r - a.r) * t,
    a.g + (b.g - a.g) * t,
    a.b + (b.b - a.b) * t,
  ), luma, cap);
}

/* The five colours, in one place so setTheme and the constructor cannot drift.
 *
 * uCore — the boi's own light, seen through the panels of the sculpture. Built
 *   from primary mixed 0.62 toward secondary (garantido's crimson toward its
 *   ember orange, caprichoso's blue toward its ice cyan) and then rotated
 *   toward green by leadGreen so it can carry display 129 without any channel
 *   reaching the bloom cut. This is the colour of the whole object.
 * uDeep — the ONLY dark colour in the module, used for exactly one thing: the
 *   face mask. A dark oval inside a lit head is what makes a head read as a
 *   head at forty pixels; used any wider it is the mistake the last version
 *   made across the entire mass.
 * uRim  — the hard line just inside the silhouette. 0.60 of the way to white,
 *   because this is a VALUE term and value cannot be bought in a saturated
 *   highlight (see the header).
 * uLamp — the bulbs. Nearly white on purpose: an arc lamp on a real carro is
 *   white, and the colour of the thing is the paint it lights.
 * uAir  — the lit air at the far end, built from haze -> flood -> the arena's
 *   own floor colour so it belongs to the same room as the far bowl. This is
 *   what the aerial mix targets and what the halo is made of. It is display
 *   luminance 28 against theme.haze's 0 — mixing a surface toward haze at this
 *   distance is not aerial perspective, it is deletion.
 */
function floatColours(theme) {
  const neon = leadGreen(new THREE.Color(
    theme.primary.r + (theme.secondary.r - theme.primary.r) * 0.62,
    theme.primary.g + (theme.secondary.g - theme.primary.g) * 0.62,
    theme.primary.b + (theme.secondary.b - theme.primary.b) * 0.62,
  ), 0.62);
  const airHue = new THREE.Color(
    theme.haze.r + (theme.flood.r - theme.haze.r) * 0.55,
    theme.haze.g + (theme.flood.g - theme.haze.g) * 0.55,
    theme.haze.b + (theme.flood.b - theme.haze.b) * 0.55,
  );
  return {
    core: atLuma(neon, CORE_LUMA, CORE_CAP),
    deep: mixLuma(theme.primary, theme.haze, 0.35, DEEP_LUMA, DEEP_CAP),
    rim: mixLuma(neon, new THREE.Color(1, 1, 1), 0.60, RIM_LUMA, RIM_CAP),
    lamp: mixLuma(theme.accent, new THREE.Color(1, 1, 1), 0.55, LAMP_LUMA, LAMP_CAP),
    air: mixLuma(airHue, theme.floor, 0.35, AIR_LUMA, AIR_CAP),
  };
}

/* --------------------------------------------------------------------------
 *  Module-local GLSL. Two primitives, which is everything the sculpture needs
 *  on top of the shared rounded box.
 * -------------------------------------------------------------------------- */
const ALEG_CHUNK = /* glsl */ `
// A capsule whose radius tapers along its length. Every limb, the neck, the
// shoulders and the lanca are one of these: a segment distance minus an
// interpolated radius. It is not a metric SDF where the taper is steep, which
// costs nothing because the only thing done with the result is a smoothstep
// across the zero crossing.
float algCone(vec2 p, vec2 a, vec2 b, float ra, float rb){
  vec2 ba = b - a;
  float h = clamp(dot(p - a, ba) / dot(ba, ba), 0.0, 1.0);
  return length(p - a - ba * h) - mix(ra, rb, h);
}

// atan(y, x) is undefined when both arguments are zero, and the cocar
// evaluates it at its own pivot. One pixel of undefined behaviour is one
// pixel of possible NaN, and a NaN survives every multiply and every mix
// after it, including a multiply by zero. Nudging x by a ten-thousandth ONLY
// when it is exactly zero keeps the branch-free form and cannot produce one.
float algAngle(vec2 v){
  return atan(v.y, v.x + step(abs(v.x), 0.0) * 1e-4);
}
`;

/* O CABOCLO NO CARRO — the hero, and the only sculpture in the file.
 *
 * Authored in a space where y = 0 is the arena floor, y = 1 is the nominal top
 * of the float and x = 0 is the truck's centre line, with +x pointing OUTWARD
 * on both sides of the corridor. It is evaluated on the SIGNED x, which the
 * last two versions were not: symmetry-for-free is what made a head with two
 * highlights on it read as an arthropod, and the two floats have to differ
 * from each other or the pair reads as a badge rather than as two machines.
 *
 * THE LAYOUT IS SOLVED FROM THE RAKE, not chosen. The sight line grazes the
 * extruded seating at y = 0.5138|x| - 2.727, plus about 1.7 for the crowd
 * standing on it, so at these floats a point is visible only above
 *
 *      v > 0.4945 + 0.5138 u
 *
 * — a hard diagonal across the billboard: at the inner edge (u -0.5) it cuts
 * at v 0.238, at the centre line at v 0.495, at the outer edge at v 0.751.
 * Two consequences run through every number below.
 *
 *   1. NOTHING at the centre column below v 0.50 is ever seen, which is why
 *      the figure does not stand on the arena floor. It stands on a CARRO:
 *      a lit deck at v 0.42 with a plinth on it, and the sculpture proper
 *      occupies v 0.66..1.055. The figure is then about 90% visible instead
 *      of the 47% the last version got, which is the whole reason there is
 *      now room for a neck, a jaw and two arms. It is also what a carro
 *      alegórico actually is: the wheels are always behind somebody's head.
 *   2. The deck reads BECAUSE the cut is a diagonal. Its top at v 0.44 is
 *      above the line for u < -0.11, so the inner ninety device pixels of it
 *      stand clear of the crowd with the rest correctly buried — a lit
 *      horizontal bar under the figure's feet, which is the scale cue and
 *      the ground contact the review asked for.
 *
 * WHAT EACH PART IS FOR, at the size it is really seen (the whole billboard is
 * 236 x 288 device pixels at dpr 2, one local unit is 251 device pixels, and
 * the figure inside it is about 155 pixels tall):
 *
 *   - the HEAD is 23 x 29 device pixels and TALLER THAN IT IS WIDE, because
 *     the single loudest insect cue is a round head. It is a cranium plus a
 *     narrower jaw box under it, so there is a chin.
 *   - it has NO EYES. Two circular highlights on a head is a face no amount
 *     of colour can rescue; the face is one CONTINUOUS dark band across the
 *     whole width of the head plus a mouth line, which is a blindfold mask —
 *     and a band deliberately not split by a nose, because two dark patches
 *     side by side are eyes again by another route.
 *   - the NECK is 13 pixels wide and 22 tall between the shoulder line and
 *     the jaw, with thirty pixels of air either side of it.
 *   - the SHOULDERS are 73 pixels across against a 23-pixel head and they
 *     SLOPE, so the join at the neck is a V and not a slot.
 *   - the ARMS are the widest thing in the tableau, wider than the cocar,
 *     which is what stops it reading as a cap badge. Both are bent at the
 *     elbow and end in a fist. What matters more than the arms themselves is
 *     the AIR UNDER THEM: at u 0.20 the gap between the underside of an arm
 *     and the top of the carro is 67 device pixels, of which 50 are above the
 *     rake. A silhouette with daylight through it is not an insect.
 *   - the TORSO is a rounded box 47 pixels wide running v 0.658..0.786 with
 *     a peitoral across it. The far LED ring board crosses this float at
 *     world y 7.90..8.78 = v 0.700..0.777, so the ring meets solid sculpture
 *     over its whole height and there is no notch anywhere in that band for
 *     the board's lettering to appear through.
 *   - the COCAR is a fan of quills radiating from a pivot at v 0.900, BELOW
 *     the crown of the head at 0.973, over a headband. Its radius is
 *     proportional to sin(angle) raised to a power, so it goes to ZERO at the
 *     horizontal: it has no brim. That is the whole difference between a
 *     head-dress and a hat, and the first version of this fan — a constant
 *     radius plus an upward term, clipped by a straight line — photographed
 *     as a sombrero.
 *
 * THE TRAPS, all found by rasterising the shape offline at its true device
 * footprint with the rake occlusion applied and the composite's response
 * applied, because SDF sculpture built blind is a blob:
 *   - a CONE for a torso puts a hemisphere of its end radius on top of the
 *     chest and swallows the neck. Rounded boxes have flat tops.
 *   - ARMS THAT LEAVE THE SHOULDER HORIZONTALLY are wings. Two tapering
 *     shapes either side of a body at the same height merge with the shoulder
 *     yoke into one bar 200 pixels wide and 15 tall, and no amount of elbow
 *     rescues it. One arm goes up at 80 degrees and the other down at 35, and
 *     they differ between the two floats.
 *   - a cocar drawn as a fan CENTRED on the skull eats the head; drawn as a
 *     wide annulus it becomes a sunflower with the head floating in it; drawn
 *     with a constant radial term and a straight lower clip it is a hat.
 *   - a scalloped cape hung from the shoulders is the moth's wings again
 *     under another name. There is no cape. The reach belongs to the arms and
 *     the width below the waist belongs to the carro.
 *   - MIRRORING IS NOT VARIATION. The two floats sit on opposite sides of the
 *     corridor, so a pose that is flipped between them arrives on screen
 *     IDENTICAL, not mirrored — which is how the second attempt at this pair
 *     ended up looking like one sculpture drawn twice. Every joint below is
 *     an independent mix() between two poses, not a sign flip.
 *   - at this size TEXTURE BELONGS IN THE SHADING AND STRUCTURE IN THE
 *     SILHOUETTE. Every attempt to carve feathers into the outline came back
 *     as fur.
 */
const ALEG_SHAPES = /* glsl */ `
/* THE SILHOUETTE ALONE, plus the handful of intermediates the rest of the
   module needs from inside it.
 *
 * It used to be the first half of algFigure and it is a function of its own
 * now for exactly one reason: the form shading reads the FIELD'S OWN GRADIENT,
 * and a gradient costs two more taps of the chain. Taking them of the whole of
 * algFigure would drag the seams, the lamps and the face along for nothing,
 * and writing a second, cheaper copy of the min-chain to tap would let that
 * copy drift away from the shape that was signed off. Everything the callers
 * need out of the middle of it comes back through the parameter list.
 */
float algSolid(vec2 p, float V, out float hx, out float crown, out float skull,
               out float quill, out float bandD, out vec2 tip){
  /* V is 0 on one float and 1 on the other, and every asymmetry between the
     pair is a mix() on it: which arm goes up, what each hand carries, how the
     head is turned, how the cocar leans and how many quills it has. The two
     are the same sculpture in two attitudes, not one sculpture drawn twice —
     the review called the mirrored pair out by name. */
  float lean = mix( 0.032, -0.028, V);
  float tilt = mix( 0.20,  -0.17,  V);
  float qn   = mix(21.0,   25.0,   V);
  float qph  = mix( 0.0,    1.3,   V);
  hx = mix(0.014, -0.017, V);
  float d;

  /* ---- O CARRO: chassis, fascia, deck, two plinth steps. Only the inner run
     of each clears the crowd; the rest is correctly buried, which is what
     makes the thing stand in the arena instead of hovering in it. Because the
     rake cuts on a DIAGONAL, four stacked slabs of decreasing width read as a
     flight of terraces going back — a base with steps in it, seen from the
     side, which is exactly what a carro looks like from the far stand. */
  d = bmRoundRect(p - vec2(mix(-0.022, 0.024, V), 0.250), vec2(0.300, 0.112), 0.030);
  d = min(d, bmRoundRect(p - vec2(0.0, 0.358), vec2(0.322, 0.034), 0.012));
  d = min(d, bmRoundRect(p - vec2(0.0, 0.400), vec2(0.344, 0.020), 0.008));
  d = min(d, bmRoundRect(p - vec2(0.0, 0.468), vec2(0.210, 0.054), 0.022));
  d = min(d, bmRoundRect(p - vec2(0.0, 0.550), vec2(0.152, 0.042), 0.020));

  /* ---- THE BODY: saia, torso, peitoral, shoulders. An hourglass and not a
     trapezoid — 63 device pixels across the skirt, 47 at the chest, 73 at the
     shoulders, 23 at the head. The shoulders are two CONES sloping down and
     out from the base of the neck rather than a flat yoke, because a flat top
     edge beside a vertical neck is a slot and a pair of slopes is a pair of
     shoulders. The torso spans v 0.658..0.786 with no gap in it: the far LED
     ring board crosses at v 0.700..0.777 and the review read its lettering
     apparently THROUGH the last version's silhouette. */
  d = min(d, bmRoundRect(p - vec2(0.0, 0.620), vec2(0.126, 0.050), 0.044));
  d = min(d, bmRoundRect(p - vec2(0.0, 0.722), vec2(0.094, 0.064), 0.046));
  d = min(d, bmRoundRect(p - vec2(0.0, 0.752), vec2(0.098, 0.030), 0.024));
  d = min(d, algCone(p, vec2(0.0, 0.788), vec2( 0.146, 0.762), 0.042, 0.030));
  d = min(d, algCone(p, vec2(0.0, 0.788), vec2(-0.146, 0.762), 0.042, 0.030));

  /* ---- THE ARMS, and the air under them. Upper arm, forearm and a fist, so
     the elbow is a real joint.

     WHICH ARM IS UP IS THE SECOND THING THE REVIEW SENT THIS BACK FOR, and it
     is worth being precise about why, because the fix looks like the mistake.
     The frame is authored with +u pointing OUTWARD on both sides, and the two
     floats sit on opposite sides of the corridor, so +u is screen LEFT on one
     and screen RIGHT on the other. The previous pair raised the a-chain on
     float A and the b-chain on float B — i.e. opposite arms in the SCULPTURE,
     which is what "not mirrored" was supposed to mean — and the mirror in the
     frame then handed both of them back to the viewer with the same screen-
     left arm in the air. Two figures in the same attitude at ninety metres are
     one figure printed twice.
     Both floats now raise the a-chain, which arrives on screen as a genuine
     mirrored PAIR: one has its left arm up, the other its right. They are not
     each other's reflection past that — different shoulder heights, different
     elbows, different reach, different props, a different head lean and a
     different cocar — but the big read, the one that survives to eighty
     pixels, is now two people facing each other rather than one sticker. */
  vec2 aS = vec2(mix( 0.128,  0.126, V), mix(0.784, 0.784, V));
  vec2 aE = vec2(mix( 0.252,  0.258, V), mix(0.862, 0.846, V));
  vec2 aH = vec2(mix( 0.300,  0.348, V), mix(0.996, 0.936, V));
  d = min(d, algCone(p, aS, aE, 0.034, 0.027));
  d = min(d, algCone(p, aE, aH, 0.027, 0.023));
  d = min(d, length(p - aH) - 0.032);
  vec2 bS = vec2(mix(-0.128, -0.130, V), mix(0.776, 0.778, V));
  vec2 bE = vec2(mix(-0.240, -0.272, V), mix(0.700, 0.742, V));
  vec2 bH = vec2(mix(-0.322, -0.392, V), mix(0.766, 0.786, V));
  d = min(d, algCone(p, bS, bE, 0.034, 0.027));
  d = min(d, algCone(p, bE, bH, 0.027, 0.023));
  d = min(d, length(p - bH) - 0.032);

  /* ---- and what the hands carry, which is most of what says PERSON: float A
     grips a lança mid shaft and plants its butt on the deck, float B holds a
     maracá out on a short haft. A thing that holds things has hands. Both are
     kept OUTBOARD of the forearm — a prop that crosses its own arm draws a
     figure four, which the first version did. The maracá travelled with the
     arm when the poses were swapped, so it is on the a-chain now and the two
     props end up on opposite screen sides as well, which is free variation. */
  tip = vec2(mix(-0.352, 0.366, V), mix(1.016, 0.994, V));
  float lanca = min(algCone(p, vec2(-0.392, 0.545), vec2(-0.352, 1.016), 0.014, 0.010),
                    length(p - vec2(-0.352, 1.016)) - 0.024);
  float maraca = min(length(p - vec2(0.366, 0.994)) - 0.038,
                     algCone(p, aH, vec2(0.366, 0.994), 0.014, 0.011));
  d = min(d, mix(lanca, maraca, V));

  /* ---- NECK, JAW, CRANIUM. The jaw is its own narrower box under the
     cranium so the head has a chin; together they are 23 x 29 device pixels
     with the long axis vertical, and the neck is 13 wide and 22 tall between
     the shoulders and the jaw with thirty pixels of air either side. */
  d = min(d, algCone(p, vec2(hx * 0.35, 0.784), vec2(hx, 0.872), 0.026, 0.022));
  skull = min(bmRoundRect(p - vec2(hx, 0.880), vec2(0.034, 0.022), 0.016),
              bmRoundRect(p - vec2(hx, 0.928), vec2(0.045, 0.045), 0.032));
  d = min(d, skull);

  /* ---- O COCAR. A headband, and above it a fan of quills radiating from a
     pivot at v 0.900 — BELOW the crown of the head at 0.973 — leaning and
     rotated, so it is a head-dress worn on a head and not a halo concentric
     with a skull.

     THE RADIUS GOES TO ZERO AT THE HORIZONTAL, which is the whole design.
     R is proportional to sin(angle) to the 0.55, so the fan has no width at
     band level and swells to its maximum at about thirty-five degrees above
     it: the lower edge is a curve tucking back toward the pivot instead of a
     straight cut. The previous fan was a constant radius plus an upward term
     clipped by a straight line, and a wide shape with a flat bottom edge on
     top of a head is a HAT — it photographed as a sombrero, which is a worse
     failure than the moth it was fixing. 21 quills on one float and 25 on the
     other, tips ragged by a second cosine at an irrational ratio to the
     first, so the two fans are not the same object and neither is a flower.
     The head runs on below the band and is carved in front of the feathers
     above it by the ink line in the seams, which is what a relief does and
     what a silhouette gap cannot. */
  vec2 pv = vec2(hx + lean, 0.900);
  bandD = bmRoundRect(p - vec2(pv.x, 0.950), vec2(0.058, 0.010), 0.008);
  d = min(d, bandD);
  vec2 q = vec2((p.x - pv.x) / 1.46, p.y - pv.y);
  float a = algAngle(q) - tilt;
  float up = max(0.0, sin(a));
  quill = cos(a * qn + qph);
  float rag = 0.90 + 0.10 * cos(a * qn * 0.41 + 2.1 + qph);
  float R = 0.168 * pow(up, 0.55) * (0.84 + 0.16 * quill) * rag;
  crown = max(length(q) - R, 0.930 - p.y);
  d = min(d, crown);
  return d;
}

/* The distance and nothing else, for the two gradient taps. The out-parameters
 * cost nothing — they are registers the compiler was going to allocate anyway
 * — and this wrapper is what keeps the tap honest: it evaluates the SAME chain
 * the silhouette is drawn from, so the normal it produces cannot disagree with
 * the shape it is shading. */
float algDist(vec2 p, float V){
  float hx, crown, skull, quill, bandD; vec2 tip;
  return algSolid(p, V, hx, crown, skull, quill, bandD, tip);
}

/* Everything the shading needs on top of the silhouette: where the panel seams
 * fall, where the lamps are, where the light INSIDE the shell reaches, which
 * way each panel is turned, and the face. */
void algFigure(vec2 p, float V, out float d, out float seam, out float lamp,
               out float face, out float bleed, out float panel){
  float hx, crown, skull, quill, bandD; vec2 tip;
  d = algSolid(p, V, hx, crown, skull, quill, bandD, tip);

  /* ---- SEAMS, each following the PART it is on: quills radiating from the
     cocar's own pivot, ribs across the chest, a chevron on the saia, panel
     joints down the carro. One comb across the whole billboard reads as
     venetian blinds laid over a bird, which is what the first attempt was.
     They DARKEN the core rather than mixing toward another colour: a seam is
     a shadow between two lit panels, and mixing toward a dark saturated hue
     put hard red lines across garantido's gold. */
  seam = (1.0 - smoothstep(-0.004, 0.004, crown))
       * (1.0 - smoothstep(0.04, 0.50, 1.0 + quill))
       * smoothstep(-0.004, 0.012, skull);
  float rib = abs(fract(p.y * 17.0) - 0.5) * 2.0;
  seam = max(seam, (1.0 - smoothstep(0.14, 0.38, rib))
                 * smoothstep(0.130, 0.085, abs(p.x))
                 * smoothstep(0.652, 0.686, p.y)
                 * smoothstep(0.790, 0.762, p.y) * 0.70);
  float chev = abs(fract(p.y * 12.0 + abs(p.x) * 6.0) - 0.5) * 2.0;
  seam = max(seam, (1.0 - smoothstep(0.16, 0.42, chev))
                 * smoothstep(0.146, 0.100, abs(p.x))
                 * smoothstep(0.572, 0.590, p.y)
                 * smoothstep(0.668, 0.648, p.y) * 0.45);
  float pj = abs(fract(p.x * 7.0 + 0.5) - 0.5) * 2.0;
  seam = max(seam, (1.0 - smoothstep(0.09, 0.30, pj))
                 * smoothstep(0.606, 0.586, p.y)
                 * smoothstep(0.300, 0.340, p.y) * 0.55);

  /* ---- LAMPS: a rail along the deck's leading edge, a row along the top of
     each plinth step, a peitoral on the chest, a bulb at every quill tip, a
     soft one along the headband and one on whatever is held aloft. NONE ON
     THE FACE. Two round highlights on a head is the single strongest
     arthropod cue there is and it is what sank the last version; the lamps
     are the machine, the face is a mask. Each one is an exponential, so none
     of them has an edge of its own to alias. */
  lamp = 0.66 * exp(-abs(p.y - 0.418) * 300.0) * step(abs(p.x), 0.340)
       * (0.16 + 0.84 * pow(abs(cos(p.x * 46.0)), 6.0));
  lamp += 0.54 * exp(-abs(p.y - 0.522) * 320.0) * step(abs(p.x), 0.206)
        * (0.16 + 0.84 * pow(abs(cos(p.x * 46.0 + 1.7)), 6.0));
  lamp += 0.50 * exp(-abs(p.y - 0.592) * 320.0) * step(abs(p.x), 0.148)
        * (0.16 + 0.84 * pow(abs(cos(p.x * 52.0 + 0.6)), 6.0));
  vec2 pc = vec2(p.x, p.y - 0.752);
  lamp += exp(-(pc.x * pc.x * 2.4 + pc.y * pc.y) * 1500.0);
  lamp += 0.95 * max(0.0, 1.0 - abs(crown + 0.008) * 190.0)
        * (0.25 + 0.75 * pow(abs(quill), 4.0));
  lamp += 0.85 * exp(-dot(p - tip, p - tip) * 900.0);
  lamp += 0.44 * exp(-abs(bandD) * 150.0);

  /* ---- THE LIGHT INSIDE THE SHELL, which is the term this module never had
     and which is most of why fifteen metres of illuminated lantern
     photographed as a sticker. The lamps above are the DEVICES: every one of
     them is a tight exponential, because at ninety metres a bulb is one device
     pixel across. A real carro alegórico is a fibreglass skin stretched over
     those devices, and what the audience actually sees is the skin GLOWING
     around each of them.

     So: the same rails, in the same places, at a tenth of the falloff rate.
     1/26 of a local unit is about ten device pixels of spread, which is a
     fifth of the torso's width and the length of a whole quill — wide enough
     to be a light source and narrow enough that the rails are still separate
     objects. The peitoral is the widest because it is the biggest lamp on the
     float and it sits in the middle of the chest, where the thing needs to
     look like it is lit from the inside out. */
  bleed = 0.62 * exp(-abs(p.y - 0.418) * 26.0) * step(abs(p.x), 0.360)
        + 0.46 * exp(-abs(p.y - 0.522) * 30.0) * step(abs(p.x), 0.226)
        + 0.42 * exp(-abs(p.y - 0.592) * 30.0) * step(abs(p.x), 0.168)
        + 0.86 * exp(-dot(pc, pc) * 42.0)
        + 0.60 * exp(-abs(bandD) * 22.0);
  bleed = min(bleed, 1.30);

  /* ---- PANEL FACING, the signed partner of the seams. A carro is not a
     smooth surface, it is a few hundred flat panels on a steel frame, and the
     ones turned toward the arena catch the floods while the ones beside them
     do not. A seam is the dark crease BETWEEN two panels; this is the lit face
     OF one, at the same frequency and on the same parts, which is what makes a
     fold read as a fold rather than as a scratch. 106.8 is the rib band's own
     17 cycles per local unit taken round the circle. */
  float onCocar = 1.0 - smoothstep(-0.004, 0.012, crown);
  float onChest = smoothstep(0.652, 0.686, p.y) * smoothstep(0.790, 0.762, p.y)
                * smoothstep(0.130, 0.085, abs(p.x));
  panel = quill * onCocar * 0.85 + cos(p.y * 106.8) * onChest * 0.55;

  /* ---- THE FACE: ONE continuous dark band across the whole width of the
     head plus a mouth line, plus the ink line that carves the head out of the
     cocar behind it. The band is 20 x 3 device pixels and the mouth 8 x 2,
     which at this distance is exactly as much face as there is room for.
     It is deliberately NOT split by a nose: two dark patches side by side on
     a head are eyes again by another route, and eyes are what sank the last
     two versions. A single band is a blindfold, which is a MASK. */
  float inHead = 1.0 - smoothstep(-0.002, 0.006, skull);
  float brow = (1.0 - smoothstep(0.005, 0.011, abs(p.y - 0.920)))
             * (1.0 - smoothstep(0.032, 0.040, abs(p.x - hx)));
  float mouth = (1.0 - smoothstep(0.003, 0.008, abs(p.y - 0.886)))
              * (1.0 - smoothstep(0.013, 0.020, abs(p.x - hx)));
  float ink = (1.0 - smoothstep(0.000, 0.006, abs(skull + 0.004)))
            * (1.0 - smoothstep(-0.002, 0.004, crown));
  face = max(inHead * max(brow, mouth * 0.80), ink * 0.60);
}
`;

export class Alegoria {
  constructor(theme) {
    this.group = new THREE.Group();
    this.theme = theme;
    this.quality = 'high';
    this._drift = 0;
    this._last = 0;

    this._buildFloats(theme);
  }

  /* ------------------------------------------------------------------ */
  _buildFloats(theme) {
    const pos = [];
    const local = [];
    const seed = [];

    /* One quad per float, in one buffer, one draw. They write depth, so where
       the two of them overlap on screen the depth test sorts them; the order
       here only keeps the soft alpha edges honest. */
    for (const f of FLOATS) {
      const vB = Y_BOTTOM / f.h;
      const corner = (u, v) => {
        pos.push(f.s * (f.x + u * f.h), v * f.h + f.y, f.z);
        local.push(u, v);
        seed.push(f.seed);
      };
      for (const [u, v] of [
        [-U_HALF, vB], [U_HALF, vB], [U_HALF, V_TOP],
        [-U_HALF, vB], [U_HALF, V_TOP], [-U_HALF, V_TOP],
      ]) corner(u, v);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('aLocal', new THREE.Float32BufferAttribute(local, 2));
    g.setAttribute('aSeed', new THREE.Float32BufferAttribute(seed, 1));
    g.computeBoundingSphere();
    this.floatGeo = g;
    this.floatVerts = pos.length / 3;

    const c = floatColours(theme);
    const mat = new THREE.ShaderMaterial({
      uniforms: {
        uCore: { value: c.core.clone() },
        uDeep: { value: c.deep.clone() },
        uRim: { value: c.rim.clone() },
        uLamp: { value: c.lamp.clone() },
        uAir: { value: c.air.clone() },
        uTime: { value: 0 },
        uDrift: { value: 0 },
        uCurve: { value: 0 },
        uHype: { value: 0.5 },
        uBeat: { value: 0 },
        uUnison: { value: 0 },
        uDetail: { value: 1 },
      },
      transparent: true,
      /* Depth ON, and the shader discards anything that is not really there.
         The crowd is a later transparent pass that does NOT write depth, and
         at the far end there are people on the bank both in front of and
         behind these floats; without a depth write the ones behind would paint
         straight through twelve metres of solid sculpture. The same reason the
         crest rig and the ring boards turn it on.

         The honest cost of that decision, measured: about 12% of the float's
         own pixels are repainted by crowd instances that are genuinely NEARER
         than z -93.5 and therefore pass the depth test. That is correct
         occlusion — people in the stands standing in front of a float — and
         the only reason it used to read as the FLOAT being transparent is that
         the float was darker than the people in front of it. It is not any
         more, so the same pixels now read as a crowd silhouetted against a lit
         sculpture, which is what every photograph of the place looks like. */
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec2 aLocal;
        attribute float aSeed;
        varying vec2 vP;
        varying float vSeed;
        varying highp float vDepth;
        varying highp vec4 vClip;
        void main(){
          vP = aLocal;
          vSeed = aSeed;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
          vClip = gl_Position;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${SDF_CHUNK}
        ${NOISE_CHUNK}
        ${ALEG_CHUNK}
        ${ALEG_SHAPES}
        uniform vec3 uCore, uDeep, uRim, uLamp, uAir;
        uniform highp float uTime, uDrift;
        uniform float uCurve, uHype, uBeat, uUnison, uDetail;
        varying vec2 vP;
        varying float vSeed;
        varying highp float vDepth;
        varying highp vec4 vClip;

        /* One antialiasing width for the whole module, in local units. Both
           quads sit within 1% of the same depth and neither rotates, so a
           constant is exactly as good as a derivative here and does not need
           the standard-derivatives extension. 0.0045 of an 11.5-unit float is
           5 cm, a little over one device pixel at dpr 2 — as hard as an edge
           can be without crawling, because the previous version's deliberately
           soft edge is part of what made these read as decals. */
        const float AA = 0.0045;

        /* THE SHELL HAS A THICKNESS, and this is where the module gets it.
         *
         * The art review passed the silhouette and failed the shading in one
         * sentence: "nearly uniform gold/turquoise with a few narrow darker
         * seams; no internal volume, no falloff, no glow — a cut-out sticker
         * rather than a 15 m illuminated lantern." The cause was arithmetic,
         * not taste. The old body was uCore (max channel 0.712, which IS
         * CEIL_KNEE) multiplied by a chain of five terms whose product peaked
         * at 1.37, so the whole middle of the figure arrived at the soft
         * ceiling and the ceiling mapped everything from 0.712 to 0.98 into
         * 0.712..0.7357 — a 37% range of written value squeezed into FIVE
         * display values. It was not that the shading was too subtle; it was
         * that there was nowhere for shading to live. Everything below now
         * runs UNDER the knee and only the rim and the lamps go near it.
         *
         * What builds the volume is that a signed distance field carries more
         * than an outline. Its GRADIENT is the outward normal of whichever
         * part the fragment landed on, and its VALUE is how far into that part
         * the fragment sits — so two extra taps of algDist buy a fake
         * three-dimensional normal that lies in the billboard plane at the
         * edge of a part and turns to face the camera in the middle of it.
         *
         * It being PER-PART is the whole value. The torso rounds about its own
         * axis, each arm about its own, every quill of the cocar about its
         * own, and the concave notch under an arm goes dark by itself because
         * the field really is shallow there. No billboard-wide gradient can do
         * that, and a billboard-wide gradient is exactly what the flat fill
         * was made of.
         *
         * NEPS is two device pixels at this footprint. Smaller and a forward
         * difference of two mediump distances is quantisation noise; larger
         * and the normal of a quill is the normal of the gap beside it.
         * SHELL is the half-thickness a part is assumed to have: a little
         * under the torso's own half-width, so the chest saturates across its
         * middle third while every limb — none thicker than 0.034 — rounds
         * over its whole width and reads as a tube. */
        const float NEPS = 0.008;
        const float SHELL = 0.105;

        /* The rig, in the billboard's own frame: +x is OUTWARD from the
           corridor on both sides, +y is up, +z is toward the camera.
           KEY comes from the corridor and above, because that is where the
           floor floods, the machines and the entire show actually are, and
           because the arena's roof ring rakes down into the bowl. FILL comes
           from below and outboard at a third of the strength: the carro's own
           deck rails throwing light back up onto the figure standing on them.
           Both are unit length — a normalize() here would be two inverse
           square roots per fragment for constants. */
        const vec3 L_KEY = vec3(-0.470, 0.618, 0.630);
        const vec3 L_FILL = vec3(0.560, -0.470, 0.683);

        /* The halo: lit air standing around the sculpture, and the reason this
           module can delete three quads of ground fog and still look like the
           reference photograph. It rides on the billboard that was already
           being drawn, so it costs no draw call and no overdraw beyond its own
           0.030 of local reach — about seven device pixels.

           It has compact support (a squared falloff to exactly zero at HALO_R)
           rather than an exponential tail, for a reason that is about the
           DEPTH BUFFER and not about the look: this material writes depth, so
           every fragment the halo keeps alive is a fragment of far crowd that
           gets rejected behind it. An exponential would have to be discarded
           at some arbitrary threshold and would quietly reach twice as far; a
           compact one is exactly as wide as it says it is.

           HALO_A came DOWN from 0.45 to 0.22 after looking at a capture rather
           than at the numbers. At 0.45 the halo of a wing and the halo of the
           torso met across the notch between them, and a translucent wash
           bridging every gap in a figure is precisely the thing the art review
           called out: the sculpture went back to reading as a decal with the
           LED board legible through it. A halo has to be visible against the
           crowd and invisible across a gap, and 0.22 over five device pixels
           is where that lands.

           It is 0.27 now, which is the "modest glow" the shading review asked
           for and is still well short of the 0.45 that failed. It buys two
           things at once: a lantern standing in humid air, and — where the far
           LED ring passes behind the float — a soft unlit band between the
           board's lettering and the silhouette, which is half of what stops
           the eye assembling a sentence across the figure's belly. */
        const float HALO_R = 0.022;
        const float HALO_A = 0.27;

        /* The frame's bright pass keys on the WRITTEN MAX CHANNEL: cut-in 0.74
           with a 0.22 knee. Every term below is summed freely and the SUM is
           put through one soft ceiling — identity under CEIL_KNEE, asymptotic
           to CEIL_TOP. Two reasons it is done this way rather than by budgeting
           each term separately. It makes "this module can never reach the
           bright pass" arithmetic instead of a hope about which terms overlap;
           and it scales all three channels by ONE factor, where a per-channel
           clip would slide garantido's amber toward cyan exactly as it got
           bright enough to look at.

           THE CEILING IS UNDER THE CUT ON THE WRITTEN VALUE, which is what the
           bright pass keys on, so this module cannot feed the bloom pyramid at
           more than a seventh of full weight in any state. What it does NOT
           buy is a guarantee about the FINAL frame, because the split tone
           runs after the curve — see the note on CEIL_KNEE's neighbours at the
           top of the file for the measured asymmetry and the swept table. The
           knee sits just ABOVE the body's own resting max channel (0.712,
           which is where CORE_CAP puts it on both bois), so it only ever
           compresses the rim, the lamps and the beat — a knee UNDER the
           resting value spends the whole frame squeezing the surface to buy
           headroom for a term that is only on for a twentieth of it. */
        const float CEIL_KNEE = 0.712;
        const float CEIL_TOP = 0.738;

        void main(){
          /* SIGNED, not abs(). The last two versions evaluated the sculpture
             on |u| because a mirror is half the shapes for the same picture,
             and that is exactly how the module ended up with a symmetrical
             head carrying two symmetrical highlights — an arthropod face —
             and with two floats that were pixel-identical mirrors of each
             other. The variant flag comes off the per-float seed, so one
             branchless step() buys two different attitudes. */
          vec2 p = vP;
          float V = step(0.35, vSeed);
          float d, seam, lamp, face, bleed, panel;
          algFigure(p, V, d, seam, lamp, face, bleed, panel);

          float mask = 1.0 - smoothstep(-AA, AA, d);
          float outer = max(d, 0.0) / HALO_R;
          float halo = max(0.0, 1.0 - outer);
          float alpha = min(1.0, mask + HALO_A * halo * halo * (1.0 - mask));
          // Nothing to draw, and — more importantly — nothing to write into
          // the depth buffer, which is what keeps the crowd visible through
          // the two thirds of every billboard that is empty air.
          if (alpha < 0.006) discard;

          /* ---- the HUD guard ------------------------------------------
             Screen position with no viewport uniform: clip.xy and clip.w are
             affine in the vertex position, so the perspective-correct
             interpolator reproduces them and this divide is the one the
             rasteriser already did. Only the two HOT terms are attenuated —
             the rim and the lamps. The body is mid-value scenery that a HUD
             number reads over comfortably, and fading a whole float under a
             button would leave a hole in the tableau; only the outer wing tip
             reaches the button stack's column at all. */
          highp vec2 sc = vClip.xy / vClip.w * 0.5 + 0.5;
          highp float uy = 1.0 - sc.y;
          float guard = smoothstep(0.700, 0.790, sc.x)
                      * smoothstep(0.060, 0.110, uy) * smoothstep(0.430, 0.390, uy);
          float clear = 1.0 - guard * 0.80;

          float lift = uHype * 0.6 + uUnison * 0.4;

          /* ---- THE FAKE NORMAL. Two forward differences of the silhouette,
             which is the only new work in the whole rebuild. See the note at
             NEPS for why it is worth it and what it replaces. */
          vec2 g2 = vec2(algDist(p + vec2(NEPS, 0.0), V),
                         algDist(p + vec2(0.0, NEPS), V)) - d;
          /* normalize() of a zero vector is a NaN, and a NaN survives every
             multiply after it including a multiply by zero — no screenshot
             will ever show it, it just eats a pixel. The field really is flat
             at the medial axis of every part and at the centre of every disc,
             so this is not a hypothetical case. */
          g2 *= inversesqrt(max(dot(g2, g2), 1e-8));
          float bulge = sqrt(clamp(-d * (1.0 / SHELL), 0.0, 1.0));
          vec3 nrm = vec3(g2 * sqrt(max(0.0, 1.0 - bulge * bulge)), bulge);
          float ndl = max(dot(nrm, L_KEY), 0.0);
          float ndf = max(dot(nrm, L_FILL), 0.0);

          /* GLOWING FROM WITHIN, which is the brief in one line, and it is a
             SUM of light sources now rather than a product of shading factors.
             The distinction is not academic: five multiplied terms each within
             +-15% of one compound to a 3:1 range with no way to bound either
             end, which is how the body ended up pinned against the ceiling
             with its dark side still too bright to read as shadow. Four added
             terms have an arithmetic floor and an arithmetic ceiling.

               0.42  the shell's own emission. An emitter is never black, and
                     this floor is what keeps the shadow side of an arm above
                     the crowd standing behind it.
               0.25  THICKNESS. A lantern is brightest where there is most of
                     it between the lamp and the eye, so the emission scales
                     with how deep into the part the fragment is (bulge) and
                     with a broad swell centred on the FIGURE rather than on
                     the middle of the billboard — chest brightest, falling off
                     down into the carro and out along the arms.
               0.38  the arena key, off the fake normal, so each part is lit
                     around its own axis. Raked up the object because the
                     roof ring aims down into the bowl. It is the largest of
                     the four on purpose: the key is what makes a shape turn.
               0.12  the deck rails bouncing back up onto the figure.

             The beat and the galera ride on the whole thing at 5% and 4%,
             small enough that the module's p90 does not swing with the drums. */
          float rad = p.x * p.x * 2.2 + (p.y - 0.755) * (p.y - 0.755);
          float swell = 0.46 + 0.54 * exp(-rad * 4.0);
          float rake = 0.84 + 0.22 * smoothstep(0.24, 1.00, p.y);

          /* And ONE lateral gradient, on the SIGNED u, which is authored as
             OUTWARD on both sides of the arena. A single term therefore lights
             every float FROM THE CORRIDOR — which is where the floor floods,
             the machines and the entire show actually are — so both halves of
             the tableau turn toward the middle instead of reading as two
             independent decals on the back wall. */
          float turn = 1.0 - 0.13 * smoothstep(-0.10, 0.50, vP.x);

          float lit = 0.42 + 0.25 * bulge * swell + 0.38 * ndl * rake + 0.12 * ndf;
          /* The lamps bleeding through the skin, added as a FILL rather than
             as a level: it is worth 0.25 on the shadowed underside of an arm
             and almost nothing on a chest that is already at the ceiling,
             which is what light does when it arrives somewhere already lit. */
          lit += 0.40 * bleed * max(0.0, 1.16 - lit);
          lit *= turn * (1.0 + 0.13 * panel) * (1.0 + 0.05 * uBeat + 0.04 * lift);

          /* Surface break-up, two octaves. The swing is only +-8%: the body
             sits where the curve is steep, and anything more punches holes in
             a surface that is supposed to read as one lit object. The second
             octave is at 21 and not the 27 it was — a value noise is built on
             an axis-aligned lattice, and at 27 its cell was 9 device pixels,
             which stopped reading as surface and started reading as a PLAID
             laid over the sculpture. Coordinates are kept local and small so
             the mediump default in here is not an issue: the shared noise
             takes mediump arguments and at |p| < 1 that is three decimal
             places more than this needs. */
          float grain = bmNoise(vP * 7.0 + vSeed * 13.0) * 0.68
                      + bmNoise(vP * 21.0 - vSeed * 7.0) * 0.32;
          grain = mix(1.0, 0.92 + 0.16 * grain, uDetail);

          /* THE CARRO IS NOT THE SCULPTURE, and this is the one term that is
             here for the bloom budget as much as for the picture. The bright
             pass has a SOFT KNEE: its weight is nonzero from a display value
             of 0.52, not from the 0.74 cut-in, so a large flat surface held
             just under the cut still feeds the pyramid and — over a slab as
             big as the plinth — hands back enough to put a 230 into the note
             corridor. Measured, on garantido: 59 of the module's pixels over
             189 and its own peak beating the tokens.

             Grading the chassis, the deck and the plinth to 0.73 of the body
             puts their max channel comfortably under the FOOT of that knee, so
             the largest flat surface in the module contributes literally
             nothing to the bloom. It is also the right picture: on a real
             carro the truck is a dark mass carrying lamps and the sculpture is
             the thing that glows. The lamp rails are applied after this and
             keep their full value. */
          float carro = 1.0 - smoothstep(0.560, 0.602, p.y);
          float mass = mix(1.0, 0.73, carro);

          vec3 col = uCore * lit * grain * (1.0 - 0.46 * seam * uDetail) * mass;

          // the face mask: the one place a dark colour is allowed to exist
          col = mix(col, uDeep, face * 0.80);

          /* Rim. A band just inside the silhouette, and at this size it is
             worth more than any amount of interior modelling: an outline is
             what makes an eighty-pixel shape read as a creature. The band is
             0.034 local = 0.39 world = about eight device pixels, graded up
             the object because the floods rake across the top of the bowl.
             It is also where most of the module's top decile lives, which is
             the whole reason it is as wide as it is: the acceptance test for
             this rebuild is a p90 over the module's own footprint above 150
             against a backdrop of 78-96, and a saturated body alone lands at
             about 125. Value has to come from somewhere that is nearly white.

             It is DIRECTIONAL now, and the amplitude was chosen to keep the
             MEAN where it was and widen the spread around it, not to lift it:
             everything at or over CEIL_KNEE is flattened into three display
             values by the soft ceiling, so a rim that is uniformly hot arrives
             as a uniform stroke around a cut-out no matter what is written.
             0.62 + 0.72 puts the shadowed edges back UNDER the knee, where the
             tone curve can still tell them apart, and leaves the lit ones
             pinned at the top. The rim sits where bulge is small and the fake
             normal is therefore almost entirely in-plane, so ndl swings its
             whole range along the outline. */
          float rim = smoothstep(-0.040, -0.006, d) * (1.0 - smoothstep(-0.010, -0.001, d))
                    * (0.55 + 0.45 * smoothstep(0.10, 0.85, p.y));
          col += uRim * rim * (0.68 + 0.74 * ndl) * clear * mix(1.0, 0.82, carro);

          /* Lamp flicker. Arc lamps on a generator on a moving truck are never
             steady, and the rig comes up on the beat with the batucada. Per
             float phase off the seed so the pair never blinks together. It
             multiplies the lamp COLOUR rather than the lamp field: the field
             saturates the bulb test long before the flicker does, so
             modulating the field left the cores rock steady. */
          float flick = 0.88 + 0.12 * sin(uTime * 6.3 + vSeed * 41.0) + 0.10 * uBeat;
          vec3 lampC = uLamp * flick;

          /* The lamps, in two parts, and the split matters.

             The SPILL is the light a lamp throws on its own housing. It is
             driven through a soft knee rather than the raw field because every
             lamp here is a tight exponential — at ninety metres a bulb is one
             pixel, and a one-pixel bulb is not what makes a float read as lit.
             The knee lifts the tails, which spreads each lamp's visible glow
             to two or three times its radius for no extra evaluation.

             The CORE is mixed rather than added, because a bulb is not "paint
             plus a light". Adding it and letting the ceiling scale the sum by
             one factor pulls the hot pixel back toward the body's hue, which
             on the warm boi turns an arc lamp into an amber one. */
          float la = min(lamp, 1.6);
          col += lampC * (la / (la + 0.30)) * (0.30 + 0.10 * lift) * clear;
          /* and the wide bleed, added in the LAMP's colour rather than folded
             into the level. Under the soft ceiling a brighter chest is barely
             a brighter chest — everything at the knee lands within three
             display values — but a chest that goes WHITER reads as a lamp
             behind a panel at any level, because the ceiling scales all three
             channels by one factor and cannot take the hue shift back out. */
          col += lampC * bleed * 0.10 * clear;
          col = mix(col, lampC, smoothstep(0.5, 1.2, la) * 0.90 * clear);

          /* Aerial perspective, on the same ramp the stands, the crowd, the
             crest and the far bowl all use — but toward LIT AIR, not toward
             theme.haze, which is a black hole at this end of the room. It
             takes 0.17 of the ramp and not the 0.44 the paint version took:
             this is a light source, and distance takes a surface long before
             it takes a light. */
          float veil = smoothstep(24.0, 132.0, vDepth);
          col = mix(col, uAir, veil * mix(0.17, 0.06, clamp(la * 1.4, 0.0, 1.0)));

          /* Outside the silhouette every term above is meaningless — what is
             out there is the halo, which is the sculpture's own light in the
             air around it at a little under half strength, breathing on a slow
             noise that leans with the highway's curve. The floats cannot bend
             with the world (see the header) but the air over the arena can,
             and this is the one place in the module where the track is felt.

             It carries a share of the LAMP BLEED as well, and it POOLS on the
             side the key is on: outside the silhouette bulge is zero, so the
             fake normal is the pure outward direction and ndl is exactly how
             far this piece of air is round the lit side. Air that glows evenly
             all the way round a shape is a stroke on a sticker; air that piles
             up on one side of it is weather.

             The colour is pulled a fifth of the way to the lamp white, which
             matters more than it sounds: the halo is a 27% wash and the thing
             behind it is the OTHER boi's packed bank, so a saturated turquoise
             laid over a red crowd blends to a violet-grey smudge and reads as
             dirt on the lens. Lit air is pale. */
          float breath = 0.92 + 0.08 * bmNoise(vec2(vP.x * 2.2 + uDrift * 0.35 + uCurve * 0.06,
                                                    vP.y * 1.6 - uDrift * 0.12));
          vec3 haloC = (mix(uCore, uLamp, 0.22) * (0.50 + 0.16 * lift) * rake * breath
                     + lampC * min(bleed, 1.0) * 0.16) * (0.72 + 0.78 * ndl);
          col = mix(haloC, col, mask);

          /* And the ceiling. See the note by CEIL_KNEE for why the cap is on
             the max channel and why the correction is one scale for all three.
             min() rather than a branch: below the knee the excess is zero, the
             second argument is the knee itself, and the knee is above m — so
             the identity case falls out of the same expression. */
          float m = max(col.r, max(col.g, col.b));
          float over = max(m - CEIL_KNEE, 0.0);
          float capped = min(m, CEIL_KNEE
                        + (CEIL_TOP - CEIL_KNEE) * over / (over + (CEIL_TOP - CEIL_KNEE)));
          col *= capped / max(m, 1e-4);

          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    this.floats = new THREE.Mesh(g, mat);
    this.floats.frustumCulled = false;
    /* After the stands (-5) and the ring boards (-4.6), before the crest rig
       (-4.2) and the crowd (-3) — which is exactly where they physically
       stand: on the floor at the far end, in front of the board, behind the
       people on the near banks. */
    this.floats.renderOrder = -4.5;
    this.floatMat = mat;
    this.group.add(this.floats);
  }

  /* ------------------------------------------------------------------ */
  setTheme(theme) {
    this.theme = theme;
    const c = floatColours(theme);
    const f = this.floatMat.uniforms;
    f.uCore.value.copy(c.core);
    f.uDeep.value.copy(c.deep);
    f.uRim.value.copy(c.rim);
    f.uLamp.value.copy(c.lamp);
    f.uAir.value.copy(c.air);
  }

  /**
   * There is no float left to drop — the tableau is a symmetrical pair and
   * removing one of them leaves a lopsided arena, which is a worse frame on a
   * slow phone than a slightly more expensive one. What a tier buys instead is
   * FRAGMENT work, which is where the entire cost of this module lives: 'high'
   * runs the surface grain and the panel seams, 'med' and 'low' do not. The
   * three full-width quads of ground fog that used to be the thing a low tier
   * turned off no longer exist at any tier, which is a bigger saving on a slow
   * phone than anything a draw range could have bought here.
   *
   * The two gradient taps that build the form shading are NOT gated, and that
   * is deliberate. They are the whole reason the object has volume, and volume
   * is what the shape reads as at eighty pixels — a phone that got the flat
   * fill back would be getting the version the art review rejected. The cost
   * is two more evaluations of a twenty-primitive min-chain over 1.3% of the
   * frame; measured on the low tier the module still lands p90 165 (gar) /
   * 154 (cap) with the corridor peak identical shown and hidden.
   */
  setQuality(tier) {
    this.quality = tier;
    this.floatGeo.setDrawRange(0, FLOATS.length * VERTS_PER_QUAD);
    this.floatMat.uniforms.uDetail.value = tier === 'high' ? 1 : 0;
  }

  update(songTime, hype, beatPulse, beat = 0, unison = 0, curveAmp = 0, curveTwist = 0) {
    /* dt clamped for the same reason Ribbons clamps its scroll: a seek, a
       stall or a pause must not fling the air across the arena. The drift is
       INTEGRATED rather than being a time multiplied by a rate, because the
       rate moves with the galera and changing a rate on a t*k phase would
       teleport the whole field sideways. It is not wrapped: over a five-minute
       toada it reaches about 15 units, which a highp uniform carries exactly
       and which the mediump noise resolves an order of magnitude finer than
       one device pixel of this billboard. */
    const dt = Math.min(0.1, Math.max(0, songTime - this._last));
    this._last = songTime;
    this._drift += dt * (0.42 + hype * 0.22 + unison * 0.35);

    const f = this.floatMat.uniforms;
    f.uTime.value = songTime;
    f.uDrift.value = this._drift;
    /* The curve, sampled where the highway's far end actually is (d = 1, so
       the bend's own sin(2.6 + twist) term), scaled to a lean rather than to a
       translation. The sculptures do not move; only the air around them does.
       `beat` is the bar-relative beat index and this module deliberately does
       not use it: a twelve-metre carro does not know what a downbeat is, and
       everything here that pulses does so off beatPulse, which is continuous
       and cannot make the pair strobe. */
    f.uCurve.value = Math.sin(2.6 + curveTwist) * curveAmp;
    f.uHype.value = hype;
    f.uBeat.value = beatPulse;
    f.uUnison.value = unison;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
  }
}
