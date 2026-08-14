import * as THREE from 'three';
import { THEMES } from './Themes.js';

/**
 * ============================================================================
 *  RIBBONS — the LED boards that ring the bowl, and the boi signage above the
 *  far stands.
 * ============================================================================
 *
 *  Two draw calls:
 *    1. boards — five long thin quads carrying TWO scrolling LED strips, one
 *       per bank: the front edge of the seating down both banks, the ring
 *       board across the far end, and the crest run along the top of each bank
 *    2. signs  — two illuminated panels above the far stands
 *
 *  Every photograph of the real Bumbódromo has these in it and the game had
 *  none of them. They matter for three reasons. They are the only pure
 *  EMITTERS in the room, so they are the one thing that is allowed to cross
 *  the bloom threshold and therefore the one thing that says "this building is
 *  full of light" rather than "this building is lit". They are continuous
 *  lines that follow the bowl, so in perspective they hand the eye a pair of
 *  converging rails that measure how long the arena is — the same job the
 *  crest board does, one storey lower and a great deal brighter. And they are
 *  the only surface in the arena that can SAY something.
 *
 *  WHAT EACH BOARD SAYS, AND WHAT COLOUR IT IS. This is now a function of the
 *  boi the player picked in the menu, and it swaps live on setTheme:
 *
 *    - the bank the player's own torcida sits in keeps that boi's colour and
 *      reads ONLY that boi's name, repeated, with the boi's own emblem between
 *      the repeats (a heart for garantido, a star for caprichoso). Nothing
 *      else is written on it — not the town, not the building, and above all
 *      not the rival.
 *    - the bank OPPOSITE turns GREEN and reads FESTIVAL DE PARINTINS.
 *    - the far ring crosses both halves, so it does both: it changes colour
 *      and message at the centre line like everything else here.
 *
 *  Green is the one board colour in this room that belongs to neither boi, and
 *  it is not invented: the sponsor ribbon boards in the reference photographs
 *  of the real Bumbódromo are a vivid green. That is what makes the away bank
 *  readable as "the festival's board" rather than as "the rival's board with
 *  the wrong words on it".
 *
 *  This SUPERSEDES the previous policy, which pinned each board's colour to
 *  the stand it was bolted to and gave the whole ring one shared message
 *  naming both bois, the town and the building. That policy existed to stop an
 *  amber board reading CAPRICHOSO, and the rule it was protecting still holds
 *  — a board is never lettered in a colour that contradicts what it says — but
 *  it holds for free now: the boi board carries only its own boi's name in its
 *  own colour, and the green board carries only the festival's.
 *
 *  A stadium with no lettering in it is a stadium in no particular country.
 *
 *  The text is drawn ONCE into a canvas at construction and scrolled by moving
 *  a UV offset, which is exactly how the real boards work and costs one float
 *  per frame. Building glyphs in GLSL would cost a great deal more and read
 *  worse: at the far end a board is nine pixels tall and all that survives is
 *  the rhythm of bright and dark, which a texture gives away for free.
 *
 *  WHERE THINGS ARE, and why (all measured against the shipping camera: eye
 *  (0, 6.4, 12.2) toward (0, 0.9, -22), portrait fov 65.9, 712x1490):
 *
 *    - the bank tops at |x| = 31 are off the SIDE of the frame for all but the
 *      last ten units of their length, so a run along the side banks is only
 *      ever seen as a line converging into the bottom corners. That is a
 *      feature, not a problem: it is the strongest depth cue in the frame.
 *    - the ground plane's horizon lands at uy 0.376 and the notes spawn at
 *      uy 0.429. NOTHING bright of ours may sit between those two, or it sits
 *      directly behind the note spawn and eats token contrast. That single
 *      constraint is why the far ring board is at y 8.0 (uy 0.358..0.364) and
 *      not at floor level, where a real ring board would also be: at floor
 *      level across the far end it would land at uy 0.417, right on top of the
 *      spawn line.
 *    - above that: the far crest at uy 0.327, the painted far deck at 0.332,
 *      the roof rig's lamp row at 0.291..0.316. The signage therefore lives in
 *      the 60 px between the crowd and the roof, at uy 0.284..0.324.
 *    - the COMBO counter owns frame x 0.45..0.57 at exactly that height. Two
 *      sign panels with a gap between them (world |x| < 5.2, frame x 0.426 to
 *      0.574) is a better answer than a screen-space hole punched through the
 *      middle of the boi's name — the HUD then sits in a dark window in the
 *      signage instead of on top of it. The screen guard is still there for
 *      the button stack and for aspect ratios this was not measured on.
 *
 *  BRIGHTNESS. There is only one table that matters and this is it, measured
 *  end to end with readPixels rather than predicted by a port of the post
 *  chain. A raw ShaderMaterial writes into an SRGB8 render target, so what a
 *  shader writes is DISPLAY-REFERRED, and the composite then does toLinear ->
 *  vignette -> x0.74 -> ACES -> toSrgb on top of it:
 *
 *    written    0.10 0.15 0.20 0.25 0.30 0.35 0.40 0.50 0.60 0.74
 *    on screen     6   15   28   42   57   74   90  123  152  183
 *
 *  Anything written under about 0.15 resolves to literal zero. The bright pass
 *  cuts in at 0.74 written, on the MAX CHANNEL of the display value, so a
 *  saturated colour blooms on the strength of its one live channel.
 *
 *  THE MODULE USED TO BE NET-DARK AND THAT WAS THE WHOLE PROBLEM. Toggling
 *  group.visible and diffing, the footprint measured display luminance mean
 *  46.7 / p90 121 with the module SHOWN against 47.3 / p90 130 with it hidden:
 *  switching the LED boards on made their own footprint darker than the crowd
 *  they occlude. The far ring was the worst of it — p50 26 against seating at
 *  55 above and 85 below, i.e. a dark navy strip with five pixels of pale text
 *  in it, which is painted fascia and not an emitter.
 *
 *  Three things were wrong and only one of them was a level:
 *
 *    1. THE FIELD WAS NORMALISED ON ITS PEAK CHANNEL. Written 0.600 in a
 *       saturated blue is display luminance 47; the same number as a neutral
 *       is 152. Every colour here is now normalised on LUMINANCE and capped on
 *       the peak channel instead (atLuma), with the hue first rotated toward
 *       green (leadGreen) so that it can carry value at all. The two bois then
 *       land within one display value of each other at every step.
 *    2. THE VEIL TARGETED theme.haze, which is display luminance 0. Mixing
 *       45% of the way toward it at the far end is not aerial perspective, it
 *       is deletion. It targets the room's LIT AIR now, at a third the amount.
 *    3. THE CHASE AND THE CHANT SCALED THE FIELD, so the field had to be held
 *       low enough that x1.75 of it would not bloom, and a soft ceiling on the
 *       max channel spent the rest. They mix toward a near-white HOT colour
 *       now, which is what an over-driven LED cell actually does, and the
 *       bound is then a constant computed on the CPU rather than a curve.
 *
 *  MEASURED (readPixels, 712x1490 dpr2, galera 92, both bois in ONE page
 *  session so the second one is a live setTheme swap, toggling group.visible
 *  and diffing; display luminance unless stated):
 *
 *                            garantido             caprichoso
 *    module, with            mean 89  p90 165     mean 88  p90 165
 *    module, without         mean 40  p90  87     mean 47  p90 131
 *
 *  BOARD AGAINST CROWD on matched scanlines — board pixels against UNCHANGED
 *  pixels in the SAME ROW and within 60 device px of the board, because a band
 *  average sweeps in road, sky and apron and means nothing. Split by bank,
 *  because the two banks are now two different boards:
 *
 *                          the boi's own board      the festival green
 *    gar night, uy .46-.60      87 vs  82               98 vs  44
 *    gar night, uy .60-.75      79 vs 110               81 vs  35
 *    gar night, far ring        97 vs  47              108 vs   9
 *    cap night, uy .46-.60      87 vs  95               96 vs  39
 *    cap night, uy .60-.75      51 vs 124               87 vs  36
 *    cap night, far ring       100 vs  47              111 vs  10
 *
 *    far ring against the seating in its OWN columns, above / below:
 *      gar night   own  97 vs 32 / 72      green 108 vs 17 / 17
 *      cap night   own 100 vs 43 / 75      green 111 vs 19 / 25
 *
 *    board mean RGB, which is the colour claim stated as a number:
 *      gar night   left bank (142, 76, 48)   right bank ( 40, 111,  61)
 *      cap night   left bank ( 46,106, 50)   right bank ( 46,  92, 135)
 *
 *  THE GREEN BOARD CLEARS THE CROWD IT SITS OVER BY 2.2x TO 11x on every row
 *  of both nights, which is the thing to watch: it is an emitter, and the last
 *  review's whole complaint was that these boards were net-dark. It has an
 *  easier job than it looks, because the bank it is on is always the AWAY
 *  bank, and Arena.js runs the away torcida at half the home one's band mean.
 *
 *  The one row where a board loses is the player's OWN near lower ring, and it
 *  is not this change: those boards' colour uniforms are the same numbers they
 *  have always been (written peak 0.730, the field quoted below), and what
 *  moved under them is the crowd — Arena's near-camera packing put 20% more
 *  bodies in exactly that band and took its mean up with them. The board is
 *  bright; the people three metres in front of the camera, lit and hyped, are
 *  brighter. That is the correct order for those two things to be in.
 *
 *  BUDGET. The note corridor (uy 0.55..0.97, x 0.28..0.72) peaks at 228 with
 *  the module shown and 228 with it hidden on both bois at the high tier, and
 *  225/225 and 224/224 at the low one; the module owns between 0 and 48 pixels
 *  inside it, all antialiasing at its own boundary, and its hottest pixel
 *  there measures 141 against 140 at the same pixel with the module HIDDEN.
 *  The frame's area over the 189 bright cut goes DOWN when the module is shown
 *  (0.57 vs 0.68 gar, 0.56 vs 0.63 cap) because the boards occlude crowd
 *  hotter than they are; a live chant takes it to 0.68, against a budget of
 *  2.5. Two draw calls at both tiers, 26 draws and 52.8k triangles in the
 *  frame at high, 16 and 34.5k at low.
 *
 *  The composite's highlight chroma ceiling still forbids "bright AND
 *  saturated" in one pixel — a saturated fill grades to S 0.71 by display 0.77
 *  and S 0.35 by 0.88. What changed is where the two live. Colour is in the
 *  FIELD, which is the subject; value is in the GLYPHS, which sit only 1.5x
 *  above it because that is what an LED wall looks like; and the legibility
 *  that ratio costs is bought back by NOT DRIVING THE CELLS around a letter
 *  (see SHADE) rather than by pushing either level. The signage runs the
 *  opposite way round — a white light box with the boi's ink cut out of it —
 *  because that is what the sign on the real building is.
 */


/* --------------------------------------------------------------------------
 * Canvas layout constants. Both textures are power-of-two so they can carry
 * mipmaps and repeat wrapping on a WebGL1 phone; both are at or under 1024
 * wide as budgeted. Together they are 2 MB of texture memory before mips.
 * -------------------------------------------------------------------------- */
const RIB_TEX_W = 1024;
const RIB_ROW_H = 128;      // ~2.5x the tallest the board ever draws on screen

/* TWO STRIPS, STACKED. The ring has to carry two different messages at once —
 * the player's boi on their own bank, FESTIVAL DE PARINTINS on the bank
 * opposite — and the cheapest way to do that inside one draw call and one
 * texture is an atlas ROW PER BANK, selected in the fragment by the very same
 * world-x test that already picks between the two colour palettes.
 *
 * CanvasTexture flips y, so canvas rows 0..127 are texture v 0.5..1.0 and
 * belong to bank A (world x < 0), and canvas rows 128..255 are v 0.0..0.5 and
 * belong to bank B (x > 0). A board's own v still runs 0..1 across its height;
 * the fragment scales it into the half it wants.
 *
 * Mipmaps cannot leak one row into the other at any level this ships at. A
 * board is nine device pixels tall at the far end and about fifty in the
 * bottom corner of the frame, which selects mip 3 or 4, where one row is still
 * eight to sixteen texels; and each row carries about twenty-four rows of
 * black margin above and below its type, so the first level that could mix
 * across the join is mixing black with black. */
const RIB_TEX_H = RIB_ROW_H * 2;
const RIB_ROW_V = RIB_ROW_H / RIB_TEX_H;   // what fraction of the atlas one row is
const RIB_V_A = 0.5;        // bank A: board v 0..1 -> texture v 0.5..1.0
const RIB_V_B = 0.0;        // bank B: board v 0..1 -> texture v 0.0..0.5

const SIGN_TEX_W = 1024;
const SIGN_TEX_H = 256;
const SIGN_PANEL_W = 512;   // one panel per half of the sign texture
const SIGN_PANEL_H = 200;   // 512 x 200 == the panels' world aspect, 13.8 x 5.4
const SIGN_PANEL_TOP = 28;

// Texture v of the panel band, in three's UV convention (CanvasTexture flips
// y, so canvas row 0 is v = 1).
const SIGN_V1 = 1 - SIGN_PANEL_TOP / SIGN_TEX_H;
const SIGN_V0 = 1 - (SIGN_PANEL_TOP + SIGN_PANEL_H) / SIGN_TEX_H;

/* The sentence is CONDENSED to fit its tile, and the condense is then undone
 * in world space. This is the whole trick that makes the strip legible.
 *
 * The naive fit — shrink the type until the sentence fits 1024 px — put the
 * cap height at 32 of the 128 rows, i.e. a quarter of the board, and on screen
 * that is a 12 px letter on a 50 px board: nobody reads it and the board looks
 * like a pinstripe. So the type is drawn at a FIXED cap height (61 rows, just
 * under half the strip, which is what a real ribbon board carries) and
 * squeezed horizontally by whatever factor makes it fit. The board then
 * stretches its pass over MORE world units by exactly the same factor, so the
 * letters come back out at their natural proportions, only bigger.
 *
 * The cost is horizontal texture resolution — about 48 texture pixels per
 * world unit against 136 vertically — and it is a cost worth paying, because
 * one board pixel is never more than about 1.3 screen pixels even at the
 * closest point the run is still in frame.
 *
 * It also means the message can grow a word without the letters shrinking:
 * a longer sentence makes the board's PASS longer instead. That is why a
 * nine-letter name and a twenty-one-letter sentence can share a ring at the
 * size the first version was measured at, and they must share a letter size
 * in any case — it is the same building, and half of it is in shot next to
 * the other half. */
const CAP_ROWS = 61;
// Past this the letters stop being letters. A message long enough to need it
// gives up cap height instead, because the tile is a fixed 1024 px and there
// is no margin to overflow into — the next pass starts there. Neither of the
// two messages gets anywhere near it (see RIB_CONDENSE).
const CONDENSE_FLOOR = 0.30;
const SIGN_CONDENSE_FLOOR = 0.45;

/* The condense both rows are AIMED at, and the reason the aim exists at all.
 *
 * The two rows of the atlas hold different sentences but they are one texture
 * with one pass-length uniform, so they must come out at ONE condense factor:
 * two rows at different factors would mean two letter sizes and, worse, two
 * scroll speeds in world units, which the far ring would show off by running
 * both of them past the same point at once.
 *
 * So each row is REPEATED whatever whole number of times brings it closest to
 * this width, the tighter of the two then sets the shared factor, and the
 * looser row spends the difference on its gaps rather than on its letters.
 * 0.42 is where the message this replaced landed (0.41), which is the whole
 * point of quoting it: the letters keep the size they were measured and
 * reviewed at. In practice the name repeats four times per pass and the
 * festival sentence twice, and they land within 8% of each other. */
const RIB_CONDENSE = 0.42;

/* SIGN TYPE, in panel rows. The panel is 512 x 200 for a 145 x 59 px footprint
 * on the shipping frame, so one panel row is 0.296 screen px and a cap height
 * converts straight across: 84 rows = 24.9 px, 58 rows = 17.2 px.
 *
 * The first pass set these at 66 and 30. The name at 66 rows (19.5 px) was
 * fine. The line under it at 30 rows was 8.9 SCREEN PIXELS, through a texture
 * that is being minified 3.5:1, condensed to 0.58 on top of that — and that is
 * not small type, it is a grey smear with a word-shaped rhythm in it. Nobody
 * read "Brinquedo do Povo" and nobody was ever going to.
 *
 * The fix is two-thirds layout and one-third arithmetic. The old panel spent
 * 41 rows above its first line and 50 below its last, i.e. 45% of the tile on
 * padding; taking that back pays for both lines to grow. What is left over
 * after that is the width, and width is the constraint that cannot be
 * argued with: 145 px across 23 characters is 5.5 px per character, so
 * "O REINO DO ENCANTAMENTO" is not a small sentence, it is an unbuildable one.
 * It is gone. What sits under PARINTINS now is AMAZONAS, at eight characters
 * and 17 px of cap — a civic nameplate, which is what the second panel always
 * was. The boi's own motto is 14-17 characters and survives at that size, so
 * the panel the reference photograph is actually about keeps its second line.
 *
 * Rule for anything added later: a line only earns its place at 6 px of
 * advance per character or better. Count the characters first. */
const SIGN_BIG_CAP = 84;
const SIGN_SMALL_CAP = 58;
const SIGN_BIG_BASE = 108;    // baseline, panel rows from the panel's top
const SIGN_SMALL_BASE = 181;
// The second line never sets more than this much looser than the name above
// it. A name is condensed to fit and a short subtitle is not, so without this
// AMAZONAS came out at its natural width and ended up WIDER than the PARINTINS
// it belongs to — two different typefaces on one sign, with the subtitle in
// charge of it. Clamping the condense fixes the letterforms and the hierarchy
// in one number, and it never bites on a long line, which is already tighter
// than the name by the time it fits at all.
const SIGN_SMALL_LOOSE = 1.15;

/* Board runs. Order matters: setQuality('low') draws only the first three, so
 * the two least visible runs (the crest returns, which show in the outermost
 * 5% of frame for their last ten units and nowhere else) are the ones that go.
 *
 *   lower ring  x +/-5.55, y 0.22..1.16  — the front edge of the seating,
 *               standing on the apron exactly where the stands' rake begins at
 *               x 5.6. Runs z +14 to -98; it only enters frame past z = -6,
 *               where it comes in at the bottom corner and converges to within
 *               28 px of the highway's edge at the far end.
 *   far ring    z -100.35, y 8.00..9.15  — across the far end, behind the last
 *               seat row (-99.5) and in front of the crest plane (-100.5). It
 *               is naturally cut off at |x| = 21.85 by the near banks' own
 *               rake, which is where the sight line to it grazes the ramp, so
 *               it ends by disappearing behind the seating rather than in air.
 *   crest ring  x +/-30.88, y 13.40..14.26 — just inboard of the crest rail at
 *               30.95, so it reads as the crest board being lit.
 */
const RUNS = [
  { axis: 'z', s: 1, x: 5.55, y: 0.22, h: 0.94, a: 14, b: -98, i: 1.00 },
  { axis: 'z', s: -1, x: 5.55, y: 0.22, h: 0.94, a: 14, b: -98, i: 1.00 },
  { axis: 'x', z: -100.35, y: 8.00, h: 1.15, a: -26, b: 26, i: 0.86 },
  { axis: 'z', s: 1, x: 30.88, y: 13.40, h: 0.86, a: -70, b: -100.3, i: 0.92 },
  { axis: 'z', s: -1, x: 30.88, y: 13.40, h: 0.86, a: -70, b: -100.3, i: 0.92 },
];
const LOW_TIER_RUNS = 3;

/* The sign panels, in the 60 px of frame between the top of the far crowd and
 * the roof rig. z = -99.0 puts them in front of the crest masts, whose tops
 * cross this height between x 13 and x 25 — the sign is mounted on the front
 * of the towers, so it draws over them. The outer edge stops at x 19.0
 * (frame 0.780) because the button stack owns everything past 0.785, and the
 * inner edge at 5.2 (frame 0.577) because the COMBO counter owns 0.45..0.57. */
const SIGN_Z = -99.0;
const SIGN_Y = 13.6;
const SIGN_H = 5.4;
const SIGN_X0 = 5.2;
const SIGN_X1 = 19.0;

/* The halo, in world units of quad grown outside the panel on every edge. It
 * costs no draw call and no triangle — the two panels were already quads, they
 * are simply bigger than the thing painted on them now, and the shader knows
 * where the panel stops because the margin is passed to it.
 *
 * 0.78 is about eight device pixels at this depth. The falloff has COMPACT
 * SUPPORT (a squared ramp that reaches exactly zero at the quad edge) and the
 * fragment discards below 3% alpha, which matters more than it looks: this
 * material writes depth, so every surviving halo fragment rejects whatever is
 * behind it, and an exponential tail would put a rectangle of rejection around
 * each panel. Nothing that reads as a glow may be allowed to reach the edge. */
const SIGN_HALO = 0.95;
const HALO_ALPHA = 0.55;


/* Written values, and the one operator that makes them possible.
 *
 * EVERY colour in this file is normalised to a WRITTEN LUMINANCE and then
 * capped on its peak channel — never normalised on the peak channel itself,
 * which is what the first version did and what made caprichoso's boards fail.
 * The composite grades each channel separately and display luminance then
 * weights green at 0.7152 and blue at 0.0722, so a saturated blue written at
 * peak 0.60 measures display luminance 47 while the identical number as a
 * neutral measures 152. The board was not dark because it was written low; it
 * was dark because it was blue. See leadGreen and atLuma below.
 *
 * The ladder, computed through the calibration table at the top of this file
 * and confirmed with readPixels in the frame:
 *
 *                          written            display L / max channel
 *   board field, rest      0.730 peak           109-112 / 181
 *   board field, chant     mix 0.46 to hot      146-148 / 189
 *   board field, chase     mix 0.70 to hot      163-164 / 194   crosses the cut
 *   board bezel            field x 0.30          11     /  25
 *   board glyph            0.825 peak           182-185 / 202   crosses the cut
 *   board emblem           0.790 peak           132-135 / 194
 *   far ring, veiled       field mixed to air   100-101 / 163
 *   sign plate             0.725 peak           168-169 / 180
 *   sign keyline           0.850 peak           176-180 / 207   crosses the cut
 *   sign ink (boi)         0.400 peak            16-20  /  90
 *   lit air (the veil)     0.520 peak            71     / 103
 *
 * The two bois land within three display values of each other on every term,
 * which is the point of normalising on luminance: they are the same building
 * with a different rig in it.
 *
 * The FIELD is where the colour lives and the field is what got raised. The
 * glyphs sit only 1.5x above it, which is what a real LED wall does — a board
 * whose text is six times its field is a road sign — and the legibility that
 * costs is bought back by the unlit cells around each letter rather than by
 * moving either level. What the field can never do is carry both saturation
 * and value past the composite's highlight chroma ceiling, so the extra value
 * at the chase and at the chant is bought by mixing toward HOT (a near-white
 * at the same hue) rather than by scaling the field, which is also what an LED
 * cell driven past its rated current actually does. That mix has a hard bound
 * built into it: nothing can be brighter than uHot, so the soft ceiling the
 * old version needed is gone.
 *
 * THE FESTIVAL GREEN runs through the same operators and the same ceilings,
 * and it needs its own LUMINANCE TARGETS for one arithmetic reason: display
 * luminance weights green at 0.7152, so green is the one hue that reaches the
 * ceiling before it reaches its target. Both bois' fields end up CAPPED at
 * peak 0.730 and land at display 109-112, which is why they match each other.
 * A green asked for the same written luminance 0.62 arrives at display 145 —
 * a third brighter than either boi's board, on the away bank, which is the
 * quieter half of the room. So the green asks for less written luminance
 * instead, and lands next to them:
 *
 *                       written peak     display L / max channel
 *   green field, rest       0.604          121 / 153
 *   green field, chant      0.678          150 / 169
 *   green field, chase      0.724          168 / 179   still UNDER the cut
 *   green glyph             0.781          186 / 192   crosses the cut
 *   green emblem            0.615          136 / 155
 *
 * Note the third line. The boi field crosses the 0.74 bright cut on a chase
 * (0.769) and the green field never does, because green buys its luminance in
 * the channel the eye is most sensitive to rather than by driving one channel
 * at the ceiling. The green board is therefore CHEAPER for the bloom budget
 * than the board it replaces, at a display luminance 10% higher. */
const LUMA_R = 0.2126, LUMA_G = 0.7152, LUMA_B = 0.0722;

const FIELD_LEAD = 0.38, FIELD_WHITE = 0.28, FIELD_LUMA = 0.62, FIELD_CAP = 0.730;
const HOT_WHITE = 0.86, HOT_LUMA = 0.80, HOT_CAP = 0.815;
const GLYPH_WHITE = 0.86, GLYPH_LUMA = 0.78, GLYPH_CAP = 0.825;
const NEON_LEAD = 0.42, NEON_WHITE = 0.34, NEON_LUMA = 0.70, NEON_CAP = 0.790;
const PLATE_WHITE = 0.90, PLATE_LUMA = 0.74, PLATE_CAP = 0.725;
const KEY_WHITE = 0.78, KEY_LUMA = 0.84, KEY_CAP = 0.850;
const SINK_LUMA = 0.14, SINK_CAP = 0.400;
const EMB_LEAD = 0.25, EMB_LUMA = 0.22, EMB_CAP = 0.520;
const AIR_LUMA = 0.34, AIR_CAP = 0.520;

/* The festival board's hue, quoted DIRECTLY IN WRITTEN SPACE rather than as a
 * hex. THREE.Color colour-manages a hex from sRGB into the linear working
 * space and that stretches the ratios between the channels — 0x33ff55 does not
 * arrive as the green a designer picked — and what this shader writes goes
 * straight into an SRGB8 target, so the numbers below ARE the ones the display
 * sees graded. A pure-ish 525 nm LED green with a little blue in it, which is
 * what the boards in the photographs are, plus a chartreuse for the emblems so
 * a heart or a star reads as a mark on the field rather than as a hole in it.
 *
 * Neither of these is either boi's colour and neither can be mistaken for one:
 * that is the entire requirement. leadGreen is a NO-OP on both of them (it
 * lends the peak channel's height to green and green is already the peak),
 * which is the same fact as the luminance note above, seen from the other end. */
const FEST_LED = new THREE.Color(0.10, 1.00, 0.34);
const FEST_PRIMARY = new THREE.Color(0.55, 1.00, 0.10);
const FEST_TUNE = { field: 0.50, hot: 0.740, glyph: 0.755, neon: 0.55 };
const BOI_TUNE = { field: FIELD_LUMA, hot: HOT_LUMA, glyph: GLYPH_LUMA, neon: NEON_LUMA };

/* The bezel the lit field is set into, as a fraction of the field, and where
 * the lit band starts and ends across the board. A board with no bezel is a
 * glowing stripe rather than an object bolted to concrete; a board with too
 * much of one is a dark strip with a line in it, which is what the far ring
 * was. 0.105 either side is about two device pixels at the far end. */
const BEZEL = 0.30;
const V_LIT_LO = 0.105, V_LIT_HI = 0.895;

/* How far the lit field is knocked down in the unlit cells immediately around
 * a letter, and how wide that surround is drawn into the canvas as a fraction
 * of the cap height. This is the whole answer to "bright type on a bright
 * field is not legible": raising the glyph does not help, because the glyph is
 * already within one step of the bright pass and the field has to stay where
 * the review put it. A real board solves it the same way — the cells around a
 * character are simply not driven — and it costs one canvas shadow, painted
 * once, in the channel the boards were not using. */
const SHADE = 0.50;
const SHADE_BLUR = 0.12;

/* Which boi's TORCIDA sits on which bank. This part is not ours to choose and
 * has not changed: Arena.js paints the crowd with
 * `mine = step(0, aSide * uMySide)` and uMySide is -1 for garantido, so the
 * bank at x < 0 is garantido's people and the bank at x > 0 is caprichoso's,
 * on both nights. The red half of the room and the blue half of the room stay
 * where they are.
 *
 * What the boards do with that is the thing the player asked for and it is a
 * different rule from the crowd's. A board takes its boi's colour and its
 * boi's NAME only on the bank the player's own torcida is in; the bank
 * opposite goes green and carries the festival. So these two constants are
 * still the map from world x to a bank, but the palette that bank gets is
 * chosen per run, in boardPalettes() \u2014 not fixed here.
 *
 * SEAM is the half-width, in world units, of the crossfade between the two.
 * It only ever bites on the far ring, which runs the whole way across; the
 * side runs are wholly one side or the other. At the far end one world unit is
 * about ten device pixels, so 1.6 is a 30 px transition \u2014 short enough to read
 * as a join between two boards and long enough not to alias.
 *
 * WIPE is the same join for the LETTERING, and it is deliberately much tighter
 * than the colour's. Thirty pixels is a good length to change colour over and
 * a terrible one to change sentence over: two messages at half strength on top
 * of each other for thirty pixels is a smudge, not a transition. At 0.15 of
 * the seam the words change over about ten device pixels, which at nine pixels
 * of board height is one letter \u2014 it reads as the butt joint between two
 * boards, which is what it is. It cannot alias, because both rows are sampled
 * unconditionally with their own smooth derivatives and only the BLEND between
 * them is sharp. */
const LEFT_BOI = 'garantido';
const RIGHT_BOI = 'caprichoso';
const SEAM = 1.6;
const WIPE = 0.15;


/* The canvas is a MASK ATLAS, not a picture, and it now carries three separate
 * masks in the three channels:
 *
 *   R  TYPE    the lettering. On the boards the shader paints it near-white;
 *              on the signage it paints it in the boi's own ink, because the
 *              signage runs the opposite polarity (see _paintPanel).
 *   G  MOTIF   the stars, hearts and bulls.
 *   B  LAMP    the light box's own frame. Only the signage uses it, and it is
 *              the one thing in the module written over the bright pass cut,
 *              so the bloom builds the sign a halo out of its own keyline.
 *
 * Drawing the actual colours into the canvas instead would mean re-painting
 * both textures on every theme change for no gain, would put the ink's value
 * beyond the reach of the hype and beat terms, and would premultiply alpha
 * into the anti-aliasing of every glyph edge. */
const INK_TYPE = '#ff0000';
const INK_MOTIF = '#00ff00';
const INK_LAMP = '#0000ff';


/* A bold, slightly condensed system stack. This project bundles Permanent
 * Marker for the HUD, but a marker face is wrong for an LED board and a
 * webfont that has not finished loading when the canvas is painted would bake
 * the fallback in permanently — a CanvasTexture is drawn once, at
 * construction, and never repainted per frame. Nothing here is fetched. */
const BOARD_FONT = '800 %PXpx "Arial Narrow", "Helvetica Neue", Helvetica, Arial, sans-serif';

/* The boi's own epithet, which is what the real signage actually carries. Not
 * in Themes.js, and Themes.js is not ours to edit.
 *
 * Garantido's is 22 characters against Caprichoso's 17, which is why the
 * second line below sizes itself instead of trusting one constant: at a fixed
 * cap height the condense needed to fit this in would take the letters under
 * six screen pixels wide and the line would stop being readable. */
const MOTTO = {
  garantido: 'PORTAL DO ENCANTAMENTO',
  caprichoso: 'BRINQUEDO DO POVO',
};

/* What the two rows of the ring say.
 *
 * The player's own bank gets THE BOI'S NAME AND NOTHING ELSE. That is the
 * instruction and it is also the better board: a torcida's ribbon is a chant
 * written down, and a chant is one word. The emblem between the repeats is not
 * decoration, it is the beat \u2014 without a mark the wrap reads GARANTIDOGARANTIDO
 * and with one it reads as a rhythm, which is the only thing that survives at
 * the far end anyway, where a letter is four device pixels wide.
 *
 * The bank opposite gets the festival, because that is the one thing said in
 * this building that is not either boi's to say. Its separators ALTERNATE the
 * heart and the star: the festival belongs to both bois equally, and a green
 * board carrying only one of the two marks would be quietly taking a side. */
const FEST_TEXT = 'FESTIVAL DE PARINTINS';
const BOI_MOTIF = { garantido: 'heart', caprichoso: 'star' };

const font = (px) => BOARD_FONT.replace('%PX', String(Math.round(px)));

/** Cap height of the current font, measured rather than assumed. */
function capOf(ctx, px) {
  const m = ctx.measureText('H');
  return m.actualBoundingBoxAscent || px * 0.72;
}

/**
 * LUMINANCE-EFFICIENT SATURATION — lend the peak channel's height to green.
 *
 * Display luminance weights green at 0.7152 and blue at 0.0722, so caprichoso's
 * blue driven all the way to the bloom threshold still measures display
 * luminance 82 where a neutral at the same number measures 183. An LED board
 * that has to be BRIGHTER than the crowd behind it cannot be built out of that
 * blue as it stands, and the choice is between washing it out toward white —
 * which is how a board ends up looking like painted fascia — and rotating it
 * toward the channel that pays for luminance.
 *
 * Rotating is the right answer and it is what the reference photographs show:
 * an LED wall driven hard reads turquoise where it is blue and amber where it
 * is red, because the cells clip toward their own white point. 0.38 here
 * rather than the 0.62 the floats use, because a board is a large flat surface
 * that has to stay recognisably the boi's colour from across the arena — at
 * 0.45 garantido's field came out sandy against its own red crowd — and
 * because the rest of the value is bought by FIELD_WHITE instead.
 */
function leadGreen(c, amt) {
  const m = Math.max(c.r, c.g, c.b, 1e-4);
  return new THREE.Color(c.r, c.g + (m - c.g) * amt, c.b);
}

/**
 * Scale a hue to a target WRITTEN LUMINANCE, then pull it back if that put a
 * channel over `cap`. Normalising on the PEAK channel — which is what this
 * module used to do — makes a red and a blue of the same nominal peak differ
 * by 40% in what the player sees. Normalising on luminance lands the two bois
 * within a display value of each other at every step of the ladder, and the
 * cap is what stops a saturated hue buying that luminance with a channel that
 * would reach the bright pass.
 */
function atLuma(c, luma, cap) {
  const l = Math.max(c.r * LUMA_R + c.g * LUMA_G + c.b * LUMA_B, 1e-4);
  let s = luma / l;
  const m = Math.max(c.r, c.g, c.b) * s;
  if (cap && m > cap) s *= cap / m;
  return new THREE.Color(c.r * s, c.g * s, c.b * s);
}

const mixCol = (a, b, t) => new THREE.Color(
  a.r + (b.r - a.r) * t, a.g + (b.g - a.g) * t, a.b + (b.b - a.b) * t);
const WHITE = new THREE.Color(1, 1, 1);

/**
 * One board's whole palette.
 *
 * `tune` carries the four LUMINANCE TARGETS, because they are the one thing
 * that cannot be shared between a boi's hue and the festival green: the
 * operators below normalise WRITTEN luminance and the display response then
 * weights green at 0.7152, so the same target lands a red board and a green
 * board 36 display values apart. The ceilings (*_CAP) are NOT tunable and are
 * the same numbers for every palette \u2014 they are the bloom contract, and the
 * whole point of them is that no colour in this module gets to negotiate.
 *
 *  field  the lit LED field. This is the module's subject and where all the
 *         colour is; everything else is measured against it.
 *  hot    what the field mixes toward under the chase and the chant. Near
 *         white at the same hue, and it is the hard upper bound on anything
 *         the field can become.
 *  glyph  the board lettering. Near white, 1.5x the field \u2014 an LED wall, not
 *         a motorway sign.
 *  neon   the emblems between the words on the boards.
 *  plate  the SIGN's field. This is the polarity flip the review asked for:
 *         the sign is a white light box, so its field is nearly neutral and
 *         sits at display 168, three times what the old blue enamel plate did.
 *  key    the light box's frame, and the only thing in the module deliberately
 *         written over the bright pass. The bloom turns it into the halo.
 *  sink   the sign's INK. Deep, fully saturated boi colour on a white box:
 *         display luminance 16-20 against a plate at 168.
 *  emb    the sign's emblems, a step up from the ink so a star reads as a mark
 *         rather than as a hole.
 *
 * The last four are the SIGNAGE's, and the signage is built from the two bois
 * and never from the festival palette, so a green plate/key/sink/emb is
 * computed and never sampled. Four multiplies at construction is a cheaper
 * price than a second function that could drift out of step with this one.
 */
function bankPalette(theme, tune) {
  const T = tune || BOI_TUNE;
  const led = theme.led, primary = theme.primary;
  return {
    field: atLuma(mixCol(leadGreen(led, FIELD_LEAD), WHITE, FIELD_WHITE), T.field, FIELD_CAP),
    hot: atLuma(mixCol(led, WHITE, HOT_WHITE), T.hot, HOT_CAP),
    glyph: atLuma(mixCol(led, WHITE, GLYPH_WHITE), T.glyph, GLYPH_CAP),
    neon: atLuma(mixCol(leadGreen(primary, NEON_LEAD), WHITE, NEON_WHITE), T.neon, NEON_CAP),
    plate: atLuma(mixCol(led, WHITE, PLATE_WHITE), PLATE_LUMA, PLATE_CAP),
    key: atLuma(mixCol(led, WHITE, KEY_WHITE), KEY_LUMA, KEY_CAP),
    sink: atLuma(led, SINK_LUMA, SINK_CAP),
    emb: atLuma(leadGreen(primary, EMB_LEAD), EMB_LUMA, EMB_CAP),
  };
}

/**
 * The two palettes the BOARDS run on, as a pair indexed by bank: A is the bank
 * at world x < 0 and B the bank at x > 0, which is the order the fragment
 * picks them in.
 *
 * One of the two is always the festival green and the other is always the
 * player's own boi, and which is which is the whole of the change: garantido's
 * torcida sits at x < 0, so playing garantido puts the boi's palette on A and
 * the green on B, and playing caprichoso does the opposite. Neither bank ever
 * gets the RIVAL's palette, which is what makes it impossible to letter a
 * board in a colour that contradicts what it says \u2014 there is no rival colour
 * in the boards at all any more.
 */
function boardPalettes(theme) {
  const key = theme && THEMES[theme.key] ? theme.key : LEFT_BOI;
  const mine = bankPalette(THEMES[key]);
  const fest = bankPalette({ led: FEST_LED, primary: FEST_PRIMARY }, FEST_TUNE);
  return key === RIGHT_BOI ? { A: fest, B: mine } : { A: mine, B: fest };
}

/* Which member of a palette feeds which uniform. This is where the two
 * polarities live: a board is a bright coloured field with near-white type on
 * it, and the signage is a white light box with the boi's ink cut out of it. */
const boardRoles = (p) => ({ field: p.field, ink: p.glyph, motif: p.neon, hot: p.hot, lamp: p.glyph });
const signRoles = (p) => ({ field: p.plate, ink: p.sink, motif: p.emb, hot: p.key, lamp: p.key });

/**
 * The lit air the whole module veils toward with distance. It belongs to the
 * PLAYER's theme, because it is the room's own atmosphere rather than either
 * bank's identity.
 *
 * This is the single change that fixes the far ring. Aerial perspective must
 * target the radiance of the air, never theme.haze — haze is display luminance
 * 0 on caprichoso, so mixing 45% of the way toward it at the far end was not
 * distance, it was deletion, and it is why a board written at display 152 was
 * measuring 65 by the time it reached the far wall.
 */
function airFor(theme) {
  const hue = mixCol(mixCol(theme.haze, theme.flood, 0.55), theme.floor, 0.35);
  return atLuma(hue, AIR_LUMA, AIR_CAP);
}


/* --------------------------------------------------------------------------
 *  Canvas ink. The motifs are PATHS, not glyphs: a star and a heart exist in
 *  most system faces but not all of them, they land on different baselines in
 *  each, and on iOS a couple of the candidates are emoji-presentation by
 *  default, which would put a full-colour bitmap into what has to be a
 *  single-channel mask. Two dozen lines of bezier is the cheaper certainty.
 * -------------------------------------------------------------------------- */
function starPath(ctx, cx, cy, r) {
  ctx.beginPath();
  for (let i = 0; i < 10; i++) {
    const a = -Math.PI / 2 + (i * Math.PI) / 5;
    const rr = i % 2 ? r * 0.44 : r;
    const x = cx + Math.cos(a) * rr;
    const y = cy + Math.sin(a) * rr;
    if (i) ctx.lineTo(x, y); else ctx.moveTo(x, y);
  }
  ctx.closePath();
  ctx.fill();
}

function heartPath(ctx, cx, cy, r) {
  ctx.beginPath();
  ctx.moveTo(cx, cy + r * 0.92);
  ctx.bezierCurveTo(cx - r * 1.42, cy + r * 0.02, cx - r * 0.64, cy - r * 1.12, cx, cy - r * 0.28);
  ctx.bezierCurveTo(cx + r * 0.64, cy - r * 1.12, cx + r * 1.42, cy + r * 0.02, cx, cy + r * 0.92);
  ctx.closePath();
  ctx.fill();
}

/* The boi himself, front on, as a silhouette: horns, ears, skull, muzzle. At
 * the size this ships — about 11 screen px — nothing survives except the HORN
 * SPREAD, so the horns carry twice the width of the head and sweep OUT before
 * they turn up. The first pass had them rising nearly vertically off a small
 * skull and read as a jester's cap. */
function bullPath(ctx, cx, cy, s) {
  const P = (x, y) => [cx + x * s, cy + y * s];
  for (const m of [-1, 1]) {
    // horn: out and up to a point, then back along the underside
    ctx.beginPath();
    ctx.moveTo(...P(m * 0.32, -0.22));
    ctx.quadraticCurveTo(...P(m * 0.80, -0.30), ...P(m * 1.00, -0.70));
    ctx.quadraticCurveTo(...P(m * 0.82, -0.34), ...P(m * 0.34, 0.00));
    ctx.closePath();
    ctx.fill();
    // ear, tucked under it
    ctx.beginPath();
    ctx.moveTo(...P(m * 0.34, -0.02));
    ctx.quadraticCurveTo(...P(m * 0.76, 0.02), ...P(m * 0.40, 0.24));
    ctx.closePath();
    ctx.fill();
  }
  ctx.beginPath();
  ctx.moveTo(...P(-0.40, -0.14));
  ctx.quadraticCurveTo(...P(0.0, -0.40), ...P(0.40, -0.14));
  ctx.lineTo(...P(0.30, 0.22));
  ctx.quadraticCurveTo(...P(0.22, 0.58), ...P(0.0, 0.62));
  ctx.quadraticCurveTo(...P(-0.22, 0.58), ...P(-0.30, 0.22));
  ctx.closePath();
  ctx.fill();
}

function drawMotif(ctx, kind, cx, cy, r) {
  if (kind === 'heart') heartPath(ctx, cx, cy, r);
  else starPath(ctx, cx, cy, r);
}

/* Letter-by-letter so the tracking is ours. Canvas letterSpacing is not on
 * every engine this ships to, and the layout below needs the exact advance
 * anyway: the repeating unit has to fill the texture to the pixel or the tile
 * seam shows up as a stutter in the scroll. */
function runWidth(ctx, s, track) {
  let w = 0;
  for (const ch of s) w += ctx.measureText(ch).width + track;
  return w - track;
}

function drawTracked(ctx, s, x, y, track) {
  let cx = x;
  for (const ch of s) {
    ctx.fillText(ch, cx, y);
    cx += ctx.measureText(ch).width + track;
  }
  return cx - track - x;
}

export class Ribbons {
  constructor(theme) {
    this.group = new THREE.Group();
    this.theme = theme;
    this.quality = 'high';
    this._scroll = 0;
    this._last = 0;

    this.ribCanvas = this._canvas(RIB_TEX_W, RIB_TEX_H);
    this.signCanvas = this._canvas(SIGN_TEX_W, SIGN_TEX_H);
    this._paintRibbon(theme);
    this._paintSign(theme);

    this.ribTex = new THREE.CanvasTexture(this.ribCanvas);
    /* Repeat in u because the strip tiles along the run; clamp in v because
       the strip has a top and a bottom. NoColorSpace on purpose: this is a
       coverage mask, and letting three decode it as sRGB would put a gamma
       curve through the anti-aliasing on every glyph edge. Anisotropy is not
       a luxury here — every one of these boards is seen at a grazing angle,
       and without it the far half of a side run is a grey smear. */
    this.ribTex.wrapS = THREE.RepeatWrapping;
    this.ribTex.wrapT = THREE.ClampToEdgeWrapping;
    this.ribTex.colorSpace = THREE.NoColorSpace;
    this.ribTex.anisotropy = 8;
    this.ribTex.generateMipmaps = true;
    this.ribTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.ribTex.magFilter = THREE.LinearFilter;

    this.signTex = new THREE.CanvasTexture(this.signCanvas);
    this.signTex.wrapS = THREE.ClampToEdgeWrapping;
    this.signTex.wrapT = THREE.ClampToEdgeWrapping;
    this.signTex.colorSpace = THREE.NoColorSpace;
    this.signTex.anisotropy = 4;
    this.signTex.generateMipmaps = true;
    this.signTex.minFilter = THREE.LinearMipmapLinearFilter;
    this.signTex.magFilter = THREE.LinearFilter;

    this._buildBoards(theme);
    this._buildSigns(theme);
  }

  _canvas(w, h) {
    const c = document.createElement('canvas');
    c.width = w;
    c.height = h;
    return c;
  }

  /* ------------------------------------------------------------------ */
  /**
   * The two scrolling strips, painted into one atlas: the player's own boi on
   * the row belonging to the bank their torcida sits in, and the festival on
   * the row belonging to the bank opposite. Real boards carry sponsors; these
   * carry the identity, because a fake sponsor is the fastest way to make a
   * room look like stock footage.
   *
   * This takes a theme, and that is the whole reason it exists as a function
   * of one: what the player's bank says IS the player's boi, so a version of
   * this that only ran at construction would be right for the first song of a
   * session and wrong for every song after it. setTheme repaints.
   */
  _paintRibbon(theme) {
    const ctx = this.ribCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, RIB_TEX_W, RIB_TEX_H);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    /* ONE NAME on the player's bank, the festival opposite. Nothing else is
       written on either row: no rival, no town, no building. The board a
       torcida is sitting under says who they are and says it again. */
    const key = theme && THEMES[theme.key] ? theme.key : LEFT_BOI;
    const mineUnit = () => [{ text: THEMES[key].name }, { motif: BOI_MOTIF[key] }];
    const festUnit = (i) => [{ text: FEST_TEXT }, { motif: i % 2 ? 'star' : 'heart' }];

    // Type at the height the board wants, laid out at its NATURAL width, then
    // squeezed into the tile. See CAP_ROWS for why round this way.
    let px = 84;
    ctx.font = font(px);
    px *= CAP_ROWS / capOf(ctx, px);
    const layout = (size, items) => {
      ctx.font = font(size);
      const track = size * 0.05;
      const w = items.map((it) => (it.motif ? size * 0.86 : runWidth(ctx, it.text, track)));
      const content = w.reduce((a, b) => a + b, 0);
      const gap = size * 0.42;
      return { track, w, content, natural: content + items.length * gap };
    };

    /* How many times each message goes round one texture pass. Both rows aim
       at the same natural width (see RIB_CONDENSE) precisely so that ONE
       condense factor can serve both of them, and the count is a whole number
       because a message that wrapped mid-word at the tile seam would show it
       every 17 board heights, for ever.

       The festival row is forced EVEN because its separators alternate: an odd
       count puts a heart next to a heart across the seam, which is the one
       place the tiling is visible. The counts land at four and two. */
    const repeats = (unit, even) => {
      const n = Math.max(1, Math.round((RIB_TEX_W / RIB_CONDENSE) / layout(px, unit(0)).natural));
      return even ? Math.max(2, 2 * Math.round(n / 2)) : n;
    };
    const build = (n, unit) => {
      const out = [];
      for (let i = 0; i < n; i++) out.push(...unit(i));
      return out;
    };
    const mineItems = build(repeats(mineUnit, false), mineUnit);
    const festItems = build(repeats(festUnit, true), festUnit);

    let M = layout(px, mineItems);
    let F = layout(px, festItems);
    // The WIDER row sets the shared condense; the other spends the difference
    // on its gaps a few lines down, never on its letters. Two rows at two
    // letter sizes would be two scroll speeds in world units as well, and the
    // far ring runs both of them past the same point at once.
    let sx = RIB_TEX_W / Math.max(M.natural, F.natural);
    if (sx < CONDENSE_FLOOR) {
      px *= sx / CONDENSE_FLOOR;
      M = layout(px, mineItems);
      F = layout(px, festItems);
      sx = RIB_TEX_W / Math.max(M.natural, F.natural);
    }
    // Short message: do not stretch the letters, just let it breathe.
    sx = Math.min(1, sx);

    /* THE UNLIT SURROUND. Every mark below is painted with a soft shadow in
       the LAMP channel, which the boards read back as cells that are not being
       driven. It has to exist because the field is now four times the value it
       was: near-white type on a display-179 field is a contrast ratio of 1.5,
       and at the far end that is a bright strip with a smudge in it. Knocking
       the field down around each letter buys the contrast back without moving
       either level, which is what the review's own budget requires — the field
       is not allowed to come down and the glyph is not allowed to go up.

       A canvas shadow rather than a stroked outline because it applies to the
       bezier motifs and the glyphs alike without either path knowing about it,
       and because a soft surround reads as unlit cells where a hard one reads
       as a drop shadow. Source-over then paints the mark itself over its own
       shadow, so the surround only ever exists outside the ink. */
    ctx.shadowColor = INK_LAMP;
    ctx.shadowBlur = px * SHADE_BLUR;
    ctx.shadowOffsetX = 0;
    ctx.shadowOffsetY = 0;
    ctx.font = font(px);

    /* Half a gap of lead-in, half of run-out: the tile seam then falls in the
       middle of a gap and the wrap is invisible. Both messages ending on a
       motif is the other half of that — the wrap reads as one more separator
       rather than as GARANTIDOGARANTIDO. */
    const drawRow = (rowTop, L, items) => {
      // Whatever the shared condense left over goes into this row's gaps, so
      // both rows fill a pass exactly and therefore wrap at the same place.
      const gap = (RIB_TEX_W / sx - L.content) / items.length;
      const mid = rowTop + RIB_ROW_H * 0.5;
      const base = mid + CAP_ROWS * 0.5;
      ctx.setTransform(sx, 0, 0, 1, 0, 0);
      let x = gap * 0.5;
      for (let i = 0; i < items.length; i++) {
        if (items[i].motif) {
          ctx.fillStyle = INK_MOTIF;
          drawMotif(ctx, items[i].motif, x + L.w[i] * 0.5, mid, px * 0.40);
        } else {
          ctx.fillStyle = INK_TYPE;
          drawTracked(ctx, items[i].text, x, base, L.track);
        }
        x += L.w[i] + gap;
      }
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    };

    /* Canvas rows 0..127 are bank A (world x < 0) and 128..255 are bank B,
       because CanvasTexture flips y. Garantido's torcida is the bank at x < 0,
       so the boi's own row is the top half on a garantido night and the bottom
       half on a caprichoso one, and the festival takes whichever is left. */
    const mineIsB = key === RIGHT_BOI;
    drawRow(0, mineIsB ? F : M, mineIsB ? festItems : mineItems);
    drawRow(RIB_ROW_H, mineIsB ? M : F, mineIsB ? mineItems : festItems);

    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    /* And the payback: one texture pass now spans (1 / uScale) board heights
       of run instead of a fixed number of world units, so the condense above
       is undone exactly and every board in the ring — 0.86, 0.94 and 1.15
       units tall — carries the same letter, scaled by its own height. It is
       the ROW height that divides here, not the atlas height: a board's own
       height maps to one row, not to both. */
    this._uScale = (sx * RIB_ROW_H) / RIB_TEX_W;
  }

  /* ------------------------------------------------------------------ */
  /** The two panels above the far stands. */
  _paintSign(theme) {
    const ctx = this.signCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, SIGN_TEX_W, SIGN_TEX_H);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    /* EACH BANK GETS ITS OWN BOI, ALWAYS — the sign does not change when the
       player picks a side, and it deliberately does NOT follow the rule the
       boards below it now follow. The left bank is garantido's torcida and the
       right is caprichoso's, permanently, and each panel is lettered in the
       ink of the bank it stands over, so the only arrangement that is not a
       boi's name written in the rival's colour is one panel per boi, each over
       its own people. That is also what the building actually does: both
       currais are named up there all night, and neither name goes away because
       the other boi is the one currently singing. A ribbon board is a chant
       and changes with who is singing; a sign is a nameplate and does not. */
    const rightKey = RIGHT_BOI;
    const leftKey = rightKey === 'garantido' ? 'caprichoso' : 'garantido';
    const panelFor = (key) => ({
      big: (THEMES[key] || {}).name || key.toUpperCase(),
      small: MOTTO[key] || (THEMES[key] || {}).band || '',
      flank: key === 'garantido' ? 'heart' : 'star',
    });
    this._paintPanel(ctx, 0, panelFor(leftKey));
    this._paintPanel(ctx, SIGN_PANEL_W, panelFor(rightKey));
  }

  _paintPanel(ctx, x0, spec) {
    const top = SIGN_PANEL_TOP;
    const cx = x0 + SIGN_PANEL_W * 0.5;
    const inner = SIGN_PANEL_W - 60;

    /* The light box's own frame, in the LAMP channel, and the reason this
       sign now reads as a thing that emits. It is written at 0.85 — over the
       bright pass cut — so the bloom pyramid spreads it into a real optical
       halo around the panel, which is a great deal more convincing than any
       glow that could be painted here and costs nothing but the eight per cent
       of the panel's area the frame occupies.

       ONE rule, not the two the first pass drew. 512 texture px arrive as 145
       screen px, so a 5 px outer stroke lands at 1.4 and a 2 px inner keyline
       at 0.6 — not a second line, just a grey haze around the border eating
       the margin the type needs. */
    ctx.strokeStyle = INK_LAMP;
    ctx.lineWidth = 7;
    ctx.strokeRect(x0 + 10, top + 10, SIGN_PANEL_W - 20, SIGN_PANEL_H - 20);

    /* Both lines are set the way the ribbon is: fixed cap height, then
       condensed to fit. Unlike the ribbon this condense is NOT undone in world
       space — the panel's proportions are fixed by the building — so it really
       does narrow the letters, which is what illuminated architectural
       lettering does anyway, for exactly the same reason: the wall is only so
       wide. CAPRICHOSO lands at 0.51, GARANTIDO at 0.55, PARINTINS at 0.57. */
    let px = 100;
    ctx.font = font(px);
    px *= SIGN_BIG_CAP / capOf(ctx, px);
    const bigLayout = (size) => {
      ctx.font = font(size);
      const track = size * 0.05;
      // The emblems are the one thing on the panel that can afford to shrink,
      // so they did: they were 0.95 and 1.30 of the type size with a 0.30 pad
      // either side, which is half the panel's width on the bull panel spent
      // on two marks that resolve to about 13 screen px.
      const fw = size * (spec.flank === 'bull' ? 0.68 : 0.62);
      const pad = size * 0.18;
      const natural = runWidth(ctx, spec.big, track) + 2 * fw + 2 * pad;
      return { track, fw, pad, natural, sx: inner / natural };
    };
    let B = bigLayout(px);
    if (B.sx < SIGN_CONDENSE_FLOOR) { px *= B.sx / SIGN_CONDENSE_FLOOR; B = bigLayout(px); }
    const sx = Math.min(1, B.sx);

    const bigY = top + SIGN_BIG_BASE;
    ctx.textBaseline = 'alphabetic';
    // Condense about the panel's own centre line, not about the texture origin.
    ctx.setTransform(sx, 0, 0, 1, cx * (1 - sx), 0);
    ctx.fillStyle = INK_TYPE;
    drawTracked(ctx, spec.big, cx - B.natural * 0.5 + B.fw + B.pad, bigY, B.track);
    ctx.fillStyle = INK_MOTIF;
    const fx = B.natural * 0.5 - B.fw * 0.5;
    // Sat on the type's optical centre, not on its baseline.
    const my = bigY - SIGN_BIG_CAP * 0.38;
    if (spec.flank === 'bull') {
      bullPath(ctx, cx - fx, my, px * 0.36);
      bullPath(ctx, cx + fx, my, px * 0.36);
    } else {
      drawMotif(ctx, spec.flank, cx - fx, my, px * 0.36);
      drawMotif(ctx, spec.flank, cx + fx, my, px * 0.36);
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);

    /* The second line, in the same ink as the name. The polarity is inverted
       now — deep boi colour on a white light box, which is what the reference
       photograph of the real sign is — so the old worry about a blue sentence
       on a blue board is gone with the blue board. Value is still the only
       axis a 17 px letter has left after the minification takes its edges, and
       the ink has all of it: display luminance 16-20 against a plate at 168.
       The size hierarchy between the two lines does the rest. */
    let px2 = 100;
    ctx.font = font(px2);
    px2 *= SIGN_SMALL_CAP / capOf(ctx, px2);
    ctx.font = font(px2);
    let track2 = px2 * 0.03;
    let sw = runWidth(ctx, spec.small, track2);

    /* A LONG line buys its width out of its HEIGHT, not out of its letters.
       Condensing is the cheaper-looking option right up until the letters get
       narrow enough that the minification eats their stems, and a 22-character
       motto at the full cap height needs a 0.42 condense — about 5.9 screen px
       per character, which is a texture rather than a sentence. Below the floor
       the type shrinks instead, so the line stays SET rather than squeezed, and
       the size hierarchy against the name above it survives either way. This is
       the same trade the big line already makes a few lines up. */
    const fit = inner / sw;
    if (fit < SIGN_CONDENSE_FLOOR) {
      px2 *= fit / SIGN_CONDENSE_FLOOR;
      ctx.font = font(px2);
      track2 = px2 * 0.03;
      sw = runWidth(ctx, spec.small, track2);
    }
    const sx2 = Math.min(1, inner / sw, sx * SIGN_SMALL_LOOSE);
    ctx.setTransform(sx2, 0, 0, 1, cx * (1 - sx2), 0);
    ctx.fillStyle = INK_TYPE;
    drawTracked(ctx, spec.small, cx - sw * 0.5, top + SIGN_SMALL_BASE, track2);
    ctx.setTransform(1, 0, 0, 1, 0, 0);
  }

  /* ------------------------------------------------------------------ */
  _buildBoards(theme) {
    const pos = [];
    const uvs = [];
    const meta = [];

    for (const r of RUNS) {
      /* uv.x is carried in BOARD HEIGHTS along the run, not in texture passes:
         the pass length is a uniform, because it moves with how long the boi's
         name is (see CAP_ROWS) and setTheme must be able to change it without
         touching a buffer. Dividing by the board's own height is what gives
         every run in the ring the same letter, scaled by its own size.

         u increases toward SCREEN RIGHT on every run — on the +x bank that is
         +z, on the -x bank it is -z, and across the far end it is +x — so a
         single scroll uniform moves every board's text the same way and the
         ring reads as one system of boards rather than as five, which is what
         the eye checks first and the only thing that would give the trick
         away. The two banks say different things now; they must still say them
         in the same direction, at the same speed. */
      const uPerUnit = 1 / r.h;
      let a, b, u0, u1;
      if (r.axis === 'z') {
        a = [r.s * r.x, r.y, r.a];
        b = [r.s * r.x, r.y, r.b];
        u0 = r.s * r.a * uPerUnit;
        u1 = r.s * r.b * uPerUnit;
      } else {
        a = [r.a, r.y, r.z];
        b = [r.b, r.y, r.z];
        u0 = r.a * uPerUnit;
        u1 = r.b * uPerUnit;
      }
      /* Which bank each end of the run stands on, in units of the seam's own
         half width, UNCLAMPED — the clamp belongs in the fragment. A side run
         is 3.5 or 19 seams out on one side and interpolates to no purpose; the
         far ring runs from -16 to +16 and its interpolation IS the join, where
         the boi's board becomes the festival's. On the shipping camera that
         join sits behind the highway deck, so the changeover is not even in
         shot — the ring simply arrives out of the road one colour on the left
         and the other on the right. */
      this._quad(pos, uvs, meta, a, b, r.h, u0, u1, 0, 1, r.i, a[0] / SEAM, b[0] / SEAM);
    }


    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 4));
    g.computeBoundingSphere();
    this.boardGeo = g;
    this.boardVerts = pos.length / 3;

    this.boardMat = this._material(theme, this.ribTex, {
      sign: 0,
      // One palette is the player's boi and the other is the festival green;
      // which is which follows the player's own bank. See boardPalettes.
      pal: boardPalettes(theme),
      uScale: this._uScale,
      vLit: new THREE.Vector2(V_LIT_LO, V_LIT_HI),
      // Field, then ink. See uVeil in the shader for why the boards are veiled
      // harder than the signage is.
      veil: new THREE.Vector2(0.30, 0.17),
      panel: new THREE.Vector2(0, 0),
    });
    this.boards = new THREE.Mesh(g, this.boardMat);
    this.boards.frustumCulled = false;
    /* After the stands (-5) and before the crest rig (-4.2), which is where
       these physically sit. depthWrite is ON for the same reason the crest
       turns it on: the crowd is a later transparent pass, the first seat row
       is 0.55 units behind the lower board and half a metre above its top
       edge, and without a depth write those people draw straight through it. */
    this.boards.renderOrder = -4.6;
    this.group.add(this.boards);
  }

  _buildSigns(theme) {
    const pos = [];
    const uvs = [];
    const meta = [];
    /* Left panel takes the left half of the texture, right panel the right,
       and u grows with world x on both so the lettering reads the right way.
       WHICH panel carries the boi's name is decided in the canvas, by the
       bank each one stands over — see _paintSign.

       Intensity 0.95 rather than 1: the signage is the one thing of ours that
       is read rather than glanced at, so it carries the tallest ink in the
       module, and at full gain its lettering measured 224 with its own bloom on
       it — level with the note tokens, from sixteen metres above the horizon.
       It has no business being that. The boards keep 1.0; they need it.

       The quads are SIGN_HALO bigger than the panels on every edge and the
       texture is extrapolated back out to match, so the panel still lands
       exactly where it was measured and the margin is free for the glow. The
       texture clamps, and the fragment kills everything outside the panel
       rectangle anyway, so the left panel's margin cannot sample the right
       panel's keyline across the middle of the texture. */
    const SIGN_I = 0.95;
    const M = SIGN_HALO;
    const spanA = (SIGN_X1 - SIGN_X0) + 2 * M;
    const spanC = SIGN_H + 2 * M;
    this._panelMargin = new THREE.Vector2(M / spanA, M / spanC);
    // How far outside 0..1 the texture coordinates have to start so the panel
    // band still covers exactly the inner rectangle.
    const outA = this._panelMargin.x / (1 - 2 * this._panelMargin.x);
    const outC = this._panelMargin.y / (1 - 2 * this._panelMargin.y);
    const du = (0.5) * outA;
    const dv = (SIGN_V1 - SIGN_V0) * outC;
    for (const s of [-1, 1]) {
      const xIn = s < 0 ? -SIGN_X0 + M : SIGN_X0 - M;
      const xOut = s < 0 ? -SIGN_X1 - M : SIGN_X1 + M;
      // u grows with world x on both panels, so the near-centre end is the
      // low-u end on the right panel and the high-u end on the left one.
      const uLo = s < 0 ? -du : 0.5 - du;
      const uHi = s < 0 ? 0.5 + du : 1.0 + du;
      const a = s < 0 ? [xOut, SIGN_Y - M, SIGN_Z] : [xIn, SIGN_Y - M, SIGN_Z];
      const b = s < 0 ? [xIn, SIGN_Y - M, SIGN_Z] : [xOut, SIGN_Y - M, SIGN_Z];
      this._quad(pos, uvs, meta, a, b, spanC, uLo, uHi,
        SIGN_V0 - dv, SIGN_V1 + dv, SIGN_I, s * 4, s * 4);
    }

    const g = new THREE.BufferGeometry();
    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    g.setAttribute('aMeta', new THREE.Float32BufferAttribute(meta, 4));
    g.computeBoundingSphere();
    this.signGeo = g;

    this.signMat = this._material(theme, this.signTex, {
      sign: 1,
      /* The SIGNAGE is untouched by the boards' rule: each panel keeps the ink
         of the bank it stands over, permanently, on both nights. Both currais
         are named up there all night in the real building, and neither name
         goes away because the other boi is the one currently singing. */
      pal: { A: bankPalette(THEMES[LEFT_BOI]), B: bankPalette(THEMES[RIGHT_BOI]) },
      // The panels address their texture directly, so no pass scaling.
      uScale: 1,
      // No frame to carve out of the quad: the panel's border is painted into
      // the canvas, so the lit slab has to cover the whole thing. The soft
      // edges land outside 0..1 and never bite.
      vLit: new THREE.Vector2(-0.1, 1.1),
      /* The signage veils a third as hard as the boards did and half as hard
         as it used to. The loaded air in a stadium sits LOW: the ribbon runs
         are seen the length of the arena through the floor haze and the smoke,
         the signage is sixteen metres up against open night sky. */
      veil: new THREE.Vector2(0.20, 0.10),
      panel: this._panelMargin,
    });
    this.signMat.uniforms.uScroll.value = 0;
    this.signs = new THREE.Mesh(g, this.signMat);
    this.signs.frustumCulled = false;
    /* After the crest (-4.2). The masts stand 1.5 units behind the panels and
       cross this height between x 13 and x 25; the sign is bolted to the front
       of them, so it paints over them rather than being sliced up by them. */
    this.signs.renderOrder = -4.0;
    this.group.add(this.signs);
  }

  /** One board quad: bottom edge a->b, extruded h in y. */
  _quad(pos, uvs, meta, a, b, h, u0, u1, v0, v1, intensity, boiA, boiB) {
    const p = [
      [a[0], a[1], a[2]], [b[0], b[1], b[2]],
      [b[0], b[1] + h, b[2]], [a[0], a[1] + h, a[2]],
    ];
    const t = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
    // aMeta.y is the position ACROSS the board, 0..1, kept separate from the
    // texture v because the sign panels sample a band out of the middle of
    // their texture and the bezel, the edge fade and the panel rectangle all
    // have to know where the physical top and bottom of the object are.
    // aMeta.z is which bank this end stands on, in seam half-widths, and
    // aMeta.w is the same 0..1 parameter ALONG the run, which only the sign
    // panels use — it is how the halo knows where the light box ends.
    const cross = [0, 0, 1, 1];
    const along = [0, 1, 1, 0];
    const boi = [boiA, boiB, boiB, boiA];
    for (const i of [0, 1, 2, 0, 2, 3]) {
      pos.push(p[i][0], p[i][1], p[i][2]);
      uvs.push(t[i][0], t[i][1]);
      meta.push(intensity, cross[i], boi[i], along[i]);
    }
  }

  /* ------------------------------------------------------------------ */
  /**
   * Both meshes share one shader. The five colour uniforms come in PAIRS — A
   * is the bank at world x < 0 and B the bank at x > 0 — and the fragment
   * picks between them on the vertex's own world position. WHAT goes in the
   * pair is the caller's business and the two meshes answer it differently:
   * the signage puts one boi in each, permanently, because a panel names the
   * curral underneath it; the boards put the PLAYER'S boi on the player's own
   * bank and the festival green on the bank opposite, and swap on setTheme.
   *
   * The same A/B pick also chooses which ROW OF THE MASK ATLAS the fragment
   * reads, so the colour and the message can never disagree about which side
   * of the building they are on — they are one decision, made once, from one
   * number.
   */
  _material(theme, tex, opts) {
    const sign = opts.sign === 1;
    const roles = sign ? signRoles : boardRoles;
    const a = roles(opts.pal.A), b = roles(opts.pal.B);
    return new THREE.ShaderMaterial({
      uniforms: {
        uTex: { value: tex },
        uFieldA: { value: a.field.clone() },
        uFieldB: { value: b.field.clone() },
        uInkA: { value: a.ink.clone() },
        uInkB: { value: b.ink.clone() },
        uMotifA: { value: a.motif.clone() },
        uMotifB: { value: b.motif.clone() },
        uHotA: { value: a.hot.clone() },
        uHotB: { value: b.hot.clone() },
        uLampA: { value: a.lamp.clone() },
        uLampB: { value: b.lamp.clone() },
        uAir: { value: airFor(theme) },
        uScroll: { value: 0 },
        uUScale: { value: opts.uScale },
        uTime: { value: 0 },
        uBeatPos: { value: 0 },
        uHype: { value: 0.5 },
        uBeat: { value: 0 },
        uUnison: { value: 0 },
        uSign: { value: opts.sign },
        uDetail: { value: 1 },
        uVLit: { value: opts.vLit },
        uVeil: { value: opts.veil },
        uPanel: { value: opts.panel },
      },
      transparent: true,
      depthWrite: true,
      depthTest: true,
      side: THREE.DoubleSide,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aMeta;
        uniform highp float uScroll;
        uniform highp float uUScale;
        varying highp vec2 vUv;
        varying highp vec4 vClip;
        varying highp float vDepth;
        varying highp vec4 vMeta;
        void main(){
          /* The scroll is applied HERE, in the stage that is highp by default,
             and it arrives already wrapped into 0..1 on the CPU. Both halves
             of that matter. A song runs four minutes, so an unwrapped offset
             reaches 40-odd texture passes, and a mediump fragment uniform
             resolves that in steps of about 19 texture pixels — the text would
             visibly ratchet. Wrapping is free because the strip tiles: adding
             a whole pass is the identity, so the wrap is not a jump at all. */
          vUv = vec2(uv.x * uUScale + uScroll, uv.y);
          vMeta = aMeta;
          vec4 mv = modelViewMatrix * vec4(position, 1.0);
          vDepth = -mv.z;
          gl_Position = projectionMatrix * mv;
          vClip = gl_Position;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D uTex;
        uniform vec3 uFieldA, uFieldB, uInkA, uInkB, uMotifA, uMotifB;
        uniform vec3 uHotA, uHotB, uLampA, uLampB, uAir;
        uniform highp float uTime, uBeatPos;
        uniform float uHype, uBeat, uUnison, uSign, uDetail;
        uniform vec2 uVLit;
        uniform vec2 uVeil;
        uniform vec2 uPanel;
        varying highp vec2 vUv;
        varying highp vec4 vClip;
        varying highp float vDepth;
        varying highp vec4 vMeta;

        // One slab between lo and hi, soft on both sides. Same shape helper the
        // crest rig uses, kept local: this module deliberately imports nothing
        // from the other render files.
        float rbSlab(float x, float lo, float hi, float soft){
          return smoothstep(lo - soft, lo + soft, x) * smoothstep(hi + soft, hi - soft, x);
        }
        // A window on plain fract(), zero at BOTH ends of the cell. A band built
        // from a signed fract jumps half a cell at its midpoint, and on a strip
        // this oblique that jump lands as a hard step across the whole run.
        float rbBand(float x, float w, float soft){
          float f = fract(x);
          return smoothstep(0.0, soft, f) * smoothstep(w + soft, w, f);
        }

        void main(){
          /* ---- the HUD guard ------------------------------------------
             Screen position with no viewport uniform: clip.xy and clip.w are
             both affine in the vertex position, so the perspective-correct
             interpolator reproduces them and this divide is the one the
             rasteriser already did. uy counts DOWN from the top of the frame,
             so the numbers below read the way the overlay was measured on the
             712x1490 capture:
               score / title / pause   uy < 0.11
               button stack            sc.x > 0.785, uy 0.086 .. 0.393
               COMBO glyph and label   sc.x 0.45 .. 0.57, uy 0.205 .. 0.301
             The sign panels are already laid out around the COMBO counter, and
             the boards clear it in world space, so this is insurance for other
             aspect ratios rather than the design.

             What it attenuates changed with the polarity. It used to fade the
             INK, on the argument that the field was a dark surface that could
             not compete with a HUD number. Both fields are bright now — the
             board runs at display 181 and the light box at 180 — so the guard
             pulls the whole surface toward the room's own air instead, which
             dims a panel without punching a hole in a continuous run. */
          highp vec2 sc = vClip.xy / vClip.w * 0.5 + 0.5;
          highp float uy = 1.0 - sc.y;
          float ui = smoothstep(0.185, 0.110, uy);
          ui = max(ui, smoothstep(0.775, 0.815, sc.x) * rbSlab(uy, 0.09, 0.40, 0.04));
          ui = max(ui, rbSlab(sc.x, 0.455, 0.565, 0.030) * rbSlab(uy, 0.17, 0.34, 0.05));
          ui = min(ui, 1.0);

          /* ---- which bank, and therefore which board ------------------
             vMeta.z is world x in seam half-widths. Arena.js puts garantido's
             torcida on the bank at x < 0 and caprichoso's at x > 0 whoever is
             playing, so this one number says which half of the room a fragment
             is in — and the CPU has already loaded the A and B uniforms so
             that the player's own boi is on the player's own side and the
             festival green is opposite. On the side runs this resolves to a
             constant; on the far ring it is the join across the middle of the
             building, which is exactly where the two torcidas meet. */
          float bank = clamp(vMeta.z * 0.5 + 0.5, 0.0, 1.0);
          vec3 fieldC = mix(uFieldA, uFieldB, bank);
          vec3 inkC = mix(uInkA, uInkB, bank);
          vec3 motifC = mix(uMotifA, uMotifB, bank);
          vec3 hotC = mix(uHotA, uHotB, bank);
          vec3 lampC = mix(uLampA, uLampB, bank);

          float v = vMeta.y;
          // The lit field, and the dark bezel it is set into. A board with no
          // bezel is a glowing stripe; the dark frame is most of what makes it
          // read as a physical object bolted to the concrete.
          float lit = rbSlab(v, uVLit.x, uVLit.y, 0.040);
          float edge = rbSlab(v, 0.010, 0.990, 0.010);

          /* ---- which MESSAGE ------------------------------------------
             The mask atlas carries a row per bank: the player's boi's name on
             the row for their own side, FESTIVAL DE PARINTINS on the other.
             The board's own v runs 0..1 across its height and is scaled into
             the half it wants; the signage has one full-height texture of its
             own, so uSign turns the halving off and both taps land on the same
             pixel there.

             BOTH rows are sampled unconditionally and the choice is made by
             blending the results. Selecting the row inside the texture
             coordinate instead would put a step in dFdy(uv) at the join, and a
             derivative that jumps half a texture picks the 1x1 mip for that
             column: one grey pixel-wide stripe down the exact middle of the
             far ring, which is the middle of the frame. Two taps on a surface
             this small is the cheaper answer by a wide margin.

             The blend is much tighter than the colour's crossfade — see WIPE.
             Thirty pixels is a good distance to change colour over and a
             terrible one to change sentence over. */
          highp float vScale = mix(${RIB_ROW_V.toFixed(3)}, 1.0, uSign);
          highp float vRowA = ${RIB_V_A.toFixed(3)} * (1.0 - uSign);
          vec4 tA = texture2D(uTex, vec2(vUv.x, vUv.y * vScale + vRowA));
          vec4 tB = texture2D(uTex, vec2(vUv.x, vUv.y * vScale + ${RIB_V_B.toFixed(3)}));
          vec4 t = mix(tA, tB, smoothstep(${(0.5 - WIPE).toFixed(3)}, ${(0.5 + WIPE).toFixed(3)}, bank));
          float glyphM = t.r;                     // the lettering
          float motifM = t.g;                     // stars, hearts, bulls
          float lampM = t.b;                      // the light box's own frame

          /* ---- the panel rectangle and its halo ------------------------
             Only the signage uses this. The quad is SIGN_HALO bigger than the
             light box on every edge; d is how far outside the box we are, in
             margins, so it is 0 anywhere on the panel and 1 at the quad's own
             edge. The falloff is (1-d) squared, which reaches EXACTLY zero
             there — the material writes depth, and a glow with an exponential
             tail would put a rectangle of depth rejection round each panel and
             cut whatever stands behind it. */
          float mA = max(uPanel.x, 1e-4), mC = max(uPanel.y, 1e-4);
          float dA = max(0.0, max(uPanel.x - vMeta.w, vMeta.w - (1.0 - uPanel.x))) / mA;
          float dC = max(0.0, max(uPanel.y - v, v - (1.0 - uPanel.y))) / mC;
          float d = sqrt(dA * dA + dC * dC);
          float onPanel = mix(1.0, 1.0 - smoothstep(0.0, 0.07, d), uSign);
          float glow = max(0.0, 1.0 - d);
          glow *= glow;

          float mask = min(1.0, glyphM + motifM) * lit * onPanel;

          /* ---- LED structure ------------------------------------------
             Boards are made of discrete lamps and the gaps between them read
             at close range. This is gated hard to vDepth < 52 and off entirely
             below that: the column pitch is 6.4 cells per world unit, which is
             8 screen px at depth 22 and under 4 px by depth 46, and a periodic
             feature that fine on a surface this oblique is a moire generator.
             It fades out long before it can alias. */
          float board = 1.0 - uSign;
          float nearK = smoothstep(52.0, 24.0, vDepth) * uDetail * board;
          float cells = rbBand(vUv.x * 96.0, 0.72, 0.24) * rbBand(v * 7.0 + 0.5, 0.70, 0.26);
          float grid = 1.0 - nearK * 0.26 * (1.0 - cells);

          /* ---- what drives the field ----------------------------------
             The chase running round the ring, one pass every four beats, the
             galera, the beat, and the chant. They do NOT scale the field: they
             mix it toward uHot, a near-white at the same hue. Two reasons, and
             the second is the important one. An LED cell driven past its rated
             current goes toward its own white point rather than getting more
             saturated, so this is what the thing actually does; and because
             the mix is bounded by uHot, the brightest value this shader can
             ever write is a constant computed on the CPU. The old soft ceiling
             on the max channel is gone with it — nothing to compress, and no
             chance of a board-sized pedestal handed to the bloom.

             The chant is P6's cheapest win in the whole scene: the ring is
             fifty metres of emitter and flashing it moves the frame. It rides
             the downbeat so it reads as the galera hitting together rather
             than as a fade. */
          float chase = exp(-14.0 * fract(vUv.x * 0.5 - uBeatPos * 0.25)) * uDetail * board;
          float pulse = pow(max(0.0, 1.0 - fract(uBeatPos)), 3.0);
          float drive = chase * (0.30 + uHype * 0.34 + uUnison * 0.30)
                      + uUnison * (0.26 + 0.30 * pulse) * (0.42 + 0.58 * board)
                      + uBeat * 0.05 * board
                      + uHype * 0.05;
          drive = min(drive, 0.74) * vMeta.x;
          // The mains buzz every LED wall has, and it only ever DIMS: the
          // resting field is ten display values under the bright cut and a
          // term that could multiply it up would spend that headroom on a
          // flicker nobody asked for.
          float buzz = 1.0 - uDetail * board * 0.030 * (0.5 + 0.5 * sin(uTime * 9.7 + vUv.x * 2.0));

          /* The nearest board still on screen is 50 px tall in the bottom
             corner of the frame, a couple of degrees off the drum pads. Its
             FIELD stays — a board running out of frame is a good depth cue —
             but its type dissolves back into the field, so the sharpest thing
             in the room never arrives at the edge of the picture. The unlit
             surround has to go with it: cells that are not driven around a
             letter that is not being displayed are just a dark patch, and they
             were taking a fifth of the value off the one run the player sees
             from three metres. */
          float nearFade = mix(smoothstep(14.0, 27.0, vDepth), 1.0, uSign);
          // The unlit cells around every letter. See SHADE.
          float shade = 1.0 - lampM * ${SHADE.toFixed(3)} * board * nearFade;

          vec3 field = mix(fieldC, hotC, drive) * (${BEZEL.toFixed(3)} + ${(1 - BEZEL).toFixed(3)} * lit) * grid * buzz * shade;

          vec3 inkCol = (inkC * glyphM + motifC * motifM) / max(1e-3, glyphM + motifM);
          vec3 col = mix(field, inkCol, mask * nearFade);

          // The light box's frame, over everything, and the only thing here
          // written past the bright pass. The bloom makes the halo out of it.
          col = mix(col, lampC, lampM * onPanel * uSign);

          /* ---- aerial perspective -------------------------------------
             The same distance the stands, the crowd and the far bowl all
             dissolve into — but toward the room's LIT AIR, never toward
             theme.haze. That single substitution is the far ring. Haze is
             display luminance 0 on caprichoso, so mixing 45% of the way to it
             at the far end was not distance, it was deletion: a board written
             at display 152 was arriving at the far wall measuring 65, under
             the crowd above and below it, and reading exactly as the review
             described it — a dark navy strip with pale text on it.

             The INK veils less than the field, because that is what distance
             does to an emitter: a board loses its surface long before it loses
             its light. */
          float veil = smoothstep(24.0, 132.0, vDepth);
          col = mix(col, uAir, veil * mix(uVeil.x, uVeil.y, mask));
          // And the HUD guard, applied to the whole surface rather than to the
          // ink. uAir at two fifths is the room with the lights off in it.
          col = mix(col, uAir * 0.40, ui * 0.80);

          float a = mix(edge, mix(glow * ${HALO_ALPHA.toFixed(3)}, 1.0, onPanel), uSign);
          // Compact support is only compact if the tail is actually cut off.
          // Every surviving fragment of this material writes depth.
          if (a < 0.03) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    });
  }

  /* ------------------------------------------------------------------ */
  /**
   * A theme swap is a REBUILD OF WHAT THE BOARDS SAY AND WHAT COLOUR THEY ARE,
   * and it has to be, because the player picks a boi from the menu before
   * every run. Three things move together and none of them may move without
   * the others:
   *
   *   - the mask atlas is repainted, so the row belonging to the player's own
   *     bank carries the new boi's name and the other row keeps the festival;
   *   - the board material's A/B colour pair is reloaded, so the palette on
   *     each bank matches the row that bank reads;
   *   - the pass length goes with them, because GARANTIDO and CAPRICHOSO are
   *     not the same width and the condense that fits them into the tile is
   *     therefore not the same number. Forget this one and the letters silently
   *     come out 4% wider on one boi than the other.
   *
   * The SIGN is repainted too, but for the reason it always was: each panel
   * carries the motto of the bank it stands over and neither panel changes
   * side. It is not part of the boards' rule.
   *
   * The AIR belongs to the theme as well, because it is the room's own
   * atmosphere rather than any board's identity.
   */
  setTheme(theme) {
    this.theme = theme;

    this._paintRibbon(theme);
    this.ribTex.needsUpdate = true;
    this.boardMat.uniforms.uUScale.value = this._uScale;

    const pal = boardPalettes(theme);
    const a = boardRoles(pal.A), b = boardRoles(pal.B);
    const u = this.boardMat.uniforms;
    u.uFieldA.value.copy(a.field); u.uFieldB.value.copy(b.field);
    u.uInkA.value.copy(a.ink); u.uInkB.value.copy(b.ink);
    u.uMotifA.value.copy(a.motif); u.uMotifB.value.copy(b.motif);
    u.uHotA.value.copy(a.hot); u.uHotB.value.copy(b.hot);
    u.uLampA.value.copy(a.lamp); u.uLampB.value.copy(b.lamp);

    this._paintSign(theme);
    this.signTex.needsUpdate = true;

    const air = airFor(theme);
    for (const m of [this.boardMat, this.signMat]) m.uniforms.uAir.value.copy(air);
  }

  /**
   * 'low' drops the two crest returns — the runs that only show in the
   * outermost 5% of frame — and turns off the LED cell structure, the chase
   * and the mains buzz. The lower ring, the far ring and both sign panels
   * stay: they are the identity, they are two draws and fourteen triangles,
   * and a phone that cannot afford that cannot afford the crowd either.
   */
  setQuality(tier) {
    this.quality = tier;
    const low = tier === 'low';
    this.boardGeo.setDrawRange(0, low ? LOW_TIER_RUNS * 6 : this.boardVerts);
    this.boardMat.uniforms.uDetail.value = low ? 0 : 1;
    this.signMat.uniforms.uDetail.value = low ? 0 : 1;
  }

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    /* Integrated rather than derived from the song clock, because the rate
       moves with the galera and a rate change on a t*k phase would teleport
       the text. dt is clamped so a seek, a stall or a pause cannot fling the
       message halfway round the ring. */
    const dt = Math.min(0.1, Math.max(0, time - this._last));
    this._last = time;
    this._scroll = (this._scroll + dt * 0.075 * (1 + hype * 0.35)) % 1;

    const b = this.boardMat.uniforms;
    b.uScroll.value = this._scroll;
    b.uTime.value = time;
    b.uBeatPos.value = beat;
    b.uHype.value = hype;
    b.uBeat.value = beatPulse;
    b.uUnison.value = unison;

    const s = this.signMat.uniforms;
    s.uTime.value = time;
    s.uBeatPos.value = beat;
    s.uHype.value = hype;
    s.uBeat.value = beatPulse;
    s.uUnison.value = unison;
  }

  dispose() {
    this.group.traverse((o) => {
      if (o.geometry) o.geometry.dispose();
      if (o.material) o.material.dispose();
    });
    this.ribTex.dispose();
    this.signTex.dispose();
  }
}
