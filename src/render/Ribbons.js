import * as THREE from 'three';
import { THEMES } from './Themes.js';

/**
 * ============================================================================
 *  RIBBONS — the LED boards that ring the bowl, and the boi signage above the
 *  far stands.
 * ============================================================================
 *
 *  Two draw calls:
 *    1. boards — five long thin quads carrying one scrolling LED strip: the
 *       front edge of the seating down both banks, the ring board across the
 *       far end, and the crest run along the top of each bank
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
 *  the only surface in the arena that can SAY something: both bois, the town,
 *  the building. A stadium with no lettering in it is a stadium in no
 *  particular country.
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
 *  MEASURED NOW (readPixels, 712x1490 dpr2, galera 92, both bois, toggling
 *  group.visible and diffing; display luminance unless stated):
 *
 *                            caprichoso            garantido
 *    module, with            mean 91  p90 166     mean 90  p90 166
 *    module, without         mean 48  p90 130     mean 39  p90  79
 *    boards, with            mean 85  p90 151     mean 83  p90 150
 *    boards, without         mean 54  p90 132     mean 40  p90  80
 *    signs, with             mean 98  p90 167     mean 97  p90 167
 *    signs, without          mean 41  p90  81     mean 38  p90  71
 *
 *  BOARD AGAINST CROWD on matched scanlines — board pixels against UNCHANGED
 *  pixels in the SAME ROW and within 60 device px of the board, because a band
 *  average sweeps in road, sky and apron and means nothing:
 *
 *                        caprichoso        garantido
 *    bank uy 0.46-0.60    93 vs  56        87 vs  58
 *    bank uy 0.60-0.75    73 vs  80        71 vs  51
 *    far  uy 0.36-0.46   110 vs  84       103 vs  72
 *    far ring proper     104 vs 54 above / 85 below   100 vs 43 / 70
 *
 *  The far ring is now the brightest thing on its own scanlines on both bois,
 *  which is what the reference photographs show and what it was reviewed for.
 *  The near lower ring (0.60-0.75) is the one row where caprichoso's crowd
 *  still edges it, and that crowd is pale shirts and the sand apron behind
 *  them rather than a surface.
 *
 *  BUDGET. The note corridor (uy 0.55..0.97, x 0.28..0.72) peaks at 227 with
 *  the module shown and 227 with it hidden, on both bois; the module owns
 *  between 2 and 118 pixels inside it, all antialiasing at its own boundary,
 *  peaking at display 9. The frame's area over the 189 bright cut goes DOWN
 *  when the module is shown (0.47 vs 0.57 cap, 0.43 vs 0.54 gar) because the
 *  boards occlude crowd hotter than they are; a live chant takes it to 0.81,
 *  against a budget of 2.5.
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
 * wide as budgeted. Together they are 1.25 MB of texture memory before mips.
 * -------------------------------------------------------------------------- */
const RIB_TEX_W = 1024;
const RIB_TEX_H = 128;      // ~2.5x the tallest the board ever draws on screen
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
 * a longer sentence makes the board's PASS longer instead. That is why both
 * bois can be named on one ring at the size the short version was measured at,
 * and both bois must share a letter size in any case — it is the same
 * building. */
const CAP_ROWS = 61;
// Past this the letters stop being letters. A message long enough to need it
// gives up cap height instead, because the tile is a fixed 1024 px and there
// is no margin to overflow into — the next pass starts there. The festival
// message lands at 0.41, but it is not the last word on this.
const CONDENSE_FLOOR = 0.30;
const SIGN_CONDENSE_FLOOR = 0.45;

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
 * old version needed is gone. */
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

/* Which boi owns which bank. This is not ours to choose: Arena.js paints the
 * crowd with `mine = step(0, aSide * uMySide)` and uMySide is -1 for
 * garantido, so the bank at x < 0 is garantido's torcida and the bank at
 * x > 0 is caprichoso's, on both nights. The boards follow the SEATING, not
 * the player, which is the whole point — the red half of the room and the blue
 * half of the room have to stay where they are or the strongest idea in the
 * scene stops being an idea.
 *
 * SEAM is the half-width, in world units, of the crossfade between the two.
 * It only ever bites on the far ring, which runs the whole way across; the
 * side runs are wholly one side or the other. At the far end one world unit is
 * about ten device pixels, so 1.6 is a 30 px transition — short enough to read
 * as a join between two boards and long enough not to alias. */
const LEFT_BOI = 'garantido';
const RIGHT_BOI = 'caprichoso';
const SEAM = 1.6;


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

/* The boi's own epithet, which is what the real boards and the real signage
 * actually carry. Not in Themes.js, and Themes.js is not ours to edit. */
const MOTTO = {
  garantido: 'O BOI DO POVÃO',
  caprichoso: 'BRINQUEDO DO POVO',
};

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
 * One bank's whole palette. Called for BOTH bois whatever the player picked,
 * because the boards belong to the seating: see LEFT_BOI.
 *
 *  field  the lit LED field. This is the module's subject and where all the
 *         colour is; everything else is measured against it.
 *  hot    what the field mixes toward under the chase and the chant. Near
 *         white at the same hue, one step over the bright cut, and it is the
 *         hard upper bound on anything the field can become.
 *  glyph  the board lettering. Near white, 1.5x the field — an LED wall, not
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
 */
function bankPalette(theme) {
  const led = theme.led, primary = theme.primary;
  return {
    field: atLuma(mixCol(leadGreen(led, FIELD_LEAD), WHITE, FIELD_WHITE), FIELD_LUMA, FIELD_CAP),
    hot: atLuma(mixCol(led, WHITE, HOT_WHITE), HOT_LUMA, HOT_CAP),
    glyph: atLuma(mixCol(led, WHITE, GLYPH_WHITE), GLYPH_LUMA, GLYPH_CAP),
    neon: atLuma(mixCol(leadGreen(primary, NEON_LEAD), WHITE, NEON_WHITE), NEON_LUMA, NEON_CAP),
    plate: atLuma(mixCol(led, WHITE, PLATE_WHITE), PLATE_LUMA, PLATE_CAP),
    key: atLuma(mixCol(led, WHITE, KEY_WHITE), KEY_LUMA, KEY_CAP),
    sink: atLuma(led, SINK_LUMA, SINK_CAP),
    emb: atLuma(leadGreen(primary, EMB_LEAD), EMB_LUMA, EMB_CAP),
  };
}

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
    this._paintRibbon();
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
   * The scrolling strip: both bois, the town and the building, each name
   * followed by its own emblem. Real boards carry sponsors; this one carries
   * the identity, because a fake sponsor is the fastest way to make a room
   * look like stock footage.
   */
  _paintRibbon() {
    const ctx = this.ribCanvas.getContext('2d');
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.fillStyle = '#000';
    ctx.fillRect(0, 0, RIB_TEX_W, RIB_TEX_H);
    ctx.textBaseline = 'alphabetic';
    ctx.textAlign = 'left';

    /* WHAT THE RING SAYS. Both bois, and the town, and the building.

       It used to be the PLAYER's boi and the player's batucada, which was fine
       while every board in the ring was the same colour. It is not fine now
       that the left bank is lit garantido and the right bank caprichoso
       whoever is playing: an amber board reading CAPRICHOSO is a worse mistake
       than the one it was fixing. A ring board that runs the whole way round a
       building shared by two bois belongs to the FESTIVAL, so it carries both
       of them, each with its own emblem behind it, and the colour of the half
       of the bowl it is bolted to says which torcida is sitting under it.

       Length is why this is safe: 38 characters against the 36-47 the old
       message ran to, so the condense lands in the same place and the letters
       keep the size they were measured at. */
    const items = [
      { text: THEMES.garantido.name },
      { motif: 'heart' },
      { text: THEMES.caprichoso.name },
      { motif: 'star' },
      { text: 'PARINTINS' },
      { motif: 'star' },
      { text: 'BUMBÓDROMO' },
      { motif: 'heart' },
    ];

    // Type at the height the board wants, laid out at its NATURAL width, then
    // squeezed into the tile. See CAP_ROWS for why round this way.
    let px = 84;
    ctx.font = font(px);
    px *= CAP_ROWS / capOf(ctx, px);
    const layout = (size) => {
      ctx.font = font(size);
      const track = size * 0.05;
      const w = items.map((it) => (it.motif ? size * 0.86 : runWidth(ctx, it.text, track)));
      const content = w.reduce((a, b) => a + b, 0);
      const gap = size * 0.42;
      return { track, w, content, gap, sx: RIB_TEX_W / (content + items.length * gap) };
    };
    let L = layout(px);
    if (L.sx < CONDENSE_FLOOR) { px *= L.sx / CONDENSE_FLOOR; L = layout(px); }
    const track = L.track;
    const w = L.w;
    let gap = L.gap;
    let sx = L.sx;
    if (sx > 1) {
      // Short sentence: do not stretch the letters, just let it breathe.
      sx = 1;
      gap = (RIB_TEX_W - L.content) / items.length;
    }

    /* Half a gap of lead-in, half of run-out: the tile seam then falls in the
       middle of a gap and the wrap is invisible. The sentence ending on a
       motif is the other half of that — the wrap reads as one more separator
       rather than as BUMBÓDROMOGARANTIDO. */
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

    ctx.setTransform(sx, 0, 0, 1, 0, 0);
    const base = RIB_TEX_H * 0.5 + CAP_ROWS * 0.5;
    let x = gap * 0.5;
    for (let i = 0; i < items.length; i++) {
      if (items[i].motif) {
        ctx.fillStyle = INK_MOTIF;
        drawMotif(ctx, items[i].motif, x + w[i] * 0.5, RIB_TEX_H * 0.5, px * 0.40);
      } else {
        ctx.fillStyle = INK_TYPE;
        drawTracked(ctx, items[i].text, x, base, track);
      }
      x += w[i] + gap;
    }
    ctx.setTransform(1, 0, 0, 1, 0, 0);
    ctx.shadowBlur = 0;
    ctx.shadowColor = 'transparent';

    /* And the payback: one texture pass now spans (1 / uScale) board heights
       of run instead of a fixed number of world units, so the condense above
       is undone exactly and every board in the ring — 0.86, 0.94 and 1.15
       units tall — carries the same letter, scaled by its own height. */
    this._uScale = (sx * RIB_TEX_H) / RIB_TEX_W;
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

    /* WHICH HALF THE BOI'S NAME GOES ON. The left bank is garantido's torcida
       and the right bank is caprichoso's, permanently, and each panel is now
       lettered in the ink of the bank it stands over. So the name panel has to
       move: CAPRICHOSO above the caprichoso stand and GARANTIDO above the
       garantido one, or the sign is a boi's name written in the rival's
       colour. PARINTINS takes whichever half is left, and carries that bank's
       hue — which is the truthful arrangement anyway, since the town belongs
       to both of them. */
    const motif = theme.key === 'garantido' ? 'heart' : 'star';
    const nameRight = theme.key === RIGHT_BOI;
    this._paintPanel(ctx, nameRight ? SIGN_PANEL_W : 0, {
      big: theme.name,
      small: MOTTO[theme.key] || theme.band,
      flank: motif,
    });
    this._paintPanel(ctx, nameRight ? 0 : SIGN_PANEL_W, {
      big: 'PARINTINS',
      small: 'AMAZONAS',
      flank: 'bull',
    });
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
    const track2 = px2 * 0.03;
    const sw = runWidth(ctx, spec.small, track2);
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
         whole ring reads as one message going round, which is what the eye
         checks first and the only thing that would give the trick away. */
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
         far ring runs from -16 to +16 and its interpolation IS the join
         between the red half of the room and the blue half. */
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
   * is the bank at x < 0 and B the bank at x > 0 — and the fragment picks
   * between them on the vertex's own world position, so the boards belong to
   * the seating rather than to whoever is playing. Which member of each bank's
   * palette feeds which uniform is where the two polarities live: the boards
   * take a bright coloured field with near-white type on it, the signage takes
   * a white light box with the boi's ink cut out of it.
   */
  _material(theme, tex, opts) {
    const sign = opts.sign === 1;
    const A = bankPalette(THEMES[LEFT_BOI]);
    const B = bankPalette(THEMES[RIGHT_BOI]);
    const pick = (p) => (sign
      ? { field: p.plate, ink: p.sink, motif: p.emb, hot: p.key, lamp: p.key }
      : { field: p.field, ink: p.glyph, motif: p.neon, hot: p.hot, lamp: p.glyph });
    const a = pick(A), b = pick(B);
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

          /* ---- which bank ---------------------------------------------
             vMeta.z is world x in seam half-widths. Arena.js puts garantido's
             torcida on the bank at x < 0 and caprichoso's at x > 0 whoever is
             playing, and these boards belong to the seating they are bolted
             to, not to the player. On the side runs this resolves to a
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

          vec4 t = texture2D(uTex, vUv);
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
   * A theme swap repaints the SIGN — its name panel moves to whichever bank
   * that boi's torcida sits on, and its motto changes — but it does not touch
   * the ring, which carries both bois and the town and is the same on either
   * night, and it does NOT touch a single colour uniform. The two banks'
   * palettes are built from THEMES and are identical on both nights, which is
   * the whole of P8: the left bank is garantido's and the right bank is
   * caprichoso's whoever is playing. The only thing the theme owns here is the
   * AIR, because that is the room and not the boi.
   */
  setTheme(theme) {
    this.theme = theme;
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
