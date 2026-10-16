import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';
import {
  LANE_W, JUDGE_Z, BATERIA_JUDGE_Z, FAR_Z, NEAR_Z, laneX,
  BATERIA_NOTE_SCALE_X, BATERIA_NOTE_SCALE_Z, BATERIA_ZONE_SCALE, noteKeyScale,
} from './layout.js';

/**
 * ============================================================================
 *  NOTES — two draw calls for the whole chart, positioned entirely on the GPU
 * ============================================================================
 *
 *  Every note in the song lives in one InstancedBufferGeometry. Its position is
 *  NOT written by JavaScript each frame — the vertex shader derives it from
 *  (noteTime − songTime) × scrollSpeed. So a 1,300-note chart costs the CPU
 *  exactly nothing per frame, and the note can never be one frame out of step
 *  with the audio clock, because it reads the same uSongTime the judge uses.
 *
 *  JS touches the buffers only when a note changes state (hit / missed / held)
 *  — a handful of times a second.
 */

const NOTE_W = LANE_W * 0.78;
/**
 * Notes are round, like the drums they land on. They are also stretched along
 * the track for the same reason the drum heads are: the road is seen at a
 * shallow angle, so a note that is round in world space arrives on screen as a
 * sliver. Full aspect correction (1.9×) would make dense passages touch, and a
 * note is read while it is still far away and foreshortened anyway, so this
 * takes most of the correction and stops.
 */
const NOTE_L = NOTE_W * 1.36;
/** A gem wider than this touches the lane divider and the lanes stop reading. */
const NOTE_W_MAX = LANE_W * 0.9;

/**
 * The quad is bigger than the gem drawn inside it.
 *
 * The contact shadow, the bevel's outer falloff and the hit shockwave all need
 * road to die out over, and this quad is the only canvas they have — anything
 * still non-zero when it reaches the quad's edge gets chopped square there, and
 * a straight cut across a soft falloff is a seam you cannot unsee. (The drum
 * heads hit the identical bug against the lane divider.)
 *
 * The gem's own diameter is pinned at 0.91 of the UNPADDED width inside the
 * shader, which is exactly the fraction the old filled ellipse occupied. So the
 * padding buys room for the lighting without making the gem one pixel wider,
 * and NOTE_W_MAX below still means precisely what it says.
 */
const QUAD_PAD = 1.34;
/** Same trick for the hold cable: the quad is wider than the cable in it. */
const HOLD_PAD = 1.35;

/* state ids shared with the gameplay layer */
export const NS = { PENDING: 0, HIT: 1, MISS: 2, HOLDING: 3, DROPPED: 4 };

/**
 * A fresh instanced quad, base geometry and all.
 *
 * Deliberately built from scratch every time rather than swapping the instance
 * buffers on a geometry we keep. three.js works out an InstancedBufferGeometry's
 * instance ceiling the first time it draws it and caches it on the geometry
 * (`_maxInstanceCount`, assigned only while undefined); every later draw is
 * clamped to `min(instanceCount, that ceiling)`. Replacing the attributes with
 * a longer chart's does not move it.
 *
 * That is a silent, and very confusing, bug: the warm-up loads whichever chart
 * comes first, so every song afterwards was capped at THAT song's note count.
 * Only the one chart longer than it lost anything, and it lost it three minutes
 * in — the highway simply stopped producing notes while the game went on
 * scoring the ones you could no longer see.
 *
 * A new geometry per chart has no cached ceiling, and owning its own base
 * attributes means disposing the old one cannot pull buffers out from under it.
 *
 * @param {number} segW plane subdivisions across
 * @param {number} segL plane subdivisions along the track
 * @param {number} shift z-translation applied to the base plane
 */
function makeBakedGeo(segW, segL, shift, count, attrs) {
  const base = new THREE.PlaneGeometry(1, 1, segW, segL);
  base.rotateX(-Math.PI / 2);
  if (shift) base.translate(0, 0, shift);
  const basePos = base.attributes.position.array;
  const baseUv = base.attributes.uv.array;
  const baseIdx = base.index.array;
  const vPerInst = basePos.length / 3;
  const iPerInst = baseIdx.length;
  const vTotal = count * vPerInst;

  const geo = new THREE.BufferGeometry();
  const pos = new Float32Array(vTotal * 3);
  const uv = new Float32Array(vTotal * 2);
  const idx = vTotal > 65535 ? new Uint32Array(count * iPerInst) : new Uint16Array(count * iPerInst);
  for (let i = 0; i < count; i++) {
    pos.set(basePos, i * vPerInst * 3);
    uv.set(baseUv, i * vPerInst * 2);
    const v0 = i * vPerInst;
    const iOff = i * iPerInst;
    for (let k = 0; k < iPerInst; k++) idx[iOff + k] = v0 + baseIdx[k];
  }
  base.dispose();

  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  for (const [name, { array, size, dynamic }] of Object.entries(attrs)) {
    const attr = new THREE.Float32BufferAttribute(array, size);
    if (dynamic) attr.setUsage(THREE.DynamicDrawUsage);
    geo.setAttribute(name, attr);
  }
  geo.setIndex(new THREE.BufferAttribute(idx, 1));
  geo.instanceCount = count;
  geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
  return { geo, vPerInst };
}

export class Notes {
  constructor(theme) {
    this.theme = theme;
    this.count = 0;
    this.holdCount = 0;
    this._dirty = false;
    this._holdDirty = false;
    this.style = 'classic';
    this._keyScale = 1;

    const common = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uSpeed: { value: 27 },
      uJudgeZ: { value: JUDGE_Z },
      uFarZ: { value: FAR_Z - 6 },
      uNearZ: { value: NEAR_Z },
      uPrimary: { value: theme.primary.clone() },
      uSecondary: { value: theme.secondary.clone() },
      uAccent: { value: theme.accent.clone() },
      /* The two arena tones the gems borrow rather than invent. uDeep is the
         ink the keyline and the icon halo are cut with — black, but the
         arena's own black, so the token's darkest value still belongs to the
         palette. uRail is the metal the rim takes half its tint from: chrome
         has no colour of its own, it borrows the midtone of whatever it is
         standing in, and that is what keeps a bright rim from reading as a
         grey sticker glued to the road. */
      uDeep: { value: theme.deep.clone() },
      uRail: { value: theme.rail.clone() },
      uPulse: { value: 0 },
    };
    this.uniforms = common;

    /* ---------------------------------------------------------------- */
    /* TILES                                                             */
    /* ---------------------------------------------------------------- */
    this.tileGeo = new THREE.BufferGeometry();
    this._tileVerts = 4;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this._holdDirtyLo = Infinity;
    this._holdDirtyHi = -1;

    this.tileMat = new THREE.ShaderMaterial({
      defines: { BM_BATERIA: 0 },
      uniforms: { ...common, uNoteW: { value: NOTE_W }, uNoteL: { value: NOTE_L } },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.NormalBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aX;
        attribute float aType;
        attribute float aBig;
        attribute float aDir;
        attribute float aZone;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW, uNoteL;
        varying vec2 vUv;
        varying float vType, vBig, vDir, vFade, vDist, vZone;
        varying float vSpan, vBody, vPop, vMiss, vSeed;
        void main(){
          vUv = uv; vType = aType; vBig = aBig; vDir = aDir; vZone = aZone;

          /* A per-note constant in [0,1) for the impact debris to throw its
             spokes with. Taken off aTime by the golden ratio rather than added
             as a new attribute: aTime is already in the buffer, the golden
             ratio decorrelates neighbours that are an exact sixteenth apart
             (a plain fract of the time does not — a straight sixteenth run
             would throw every note's debris in the same direction), and
             nothing about what aTime MEANS moves. */
          vSeed = fract(aTime * 0.6180339887);

          float rel = aTime - uSongTime;
          float z = uJudgeZ - rel * uSpeed;

          float st = aState.x;
          float age = uSongTime - aState.y;
          float pop = 0.0;
          float alive = 1.0;
          float miss = 0.0;

          // hit / miss => 0.17s pop-out animation pinned at the judgment line
          if (st > 0.5 && st < 2.5) {
            pop = clamp(age / 0.17, 0.0, 1.0);
            alive = 1.0 - step(0.999, pop);
            z = uJudgeZ;
            miss = step(1.5, st);
          } else if (st > 2.5) {
            alive = 0.0;                       // hold head consumed
          }
          alive *= step(uFarZ, z) * step(z, uNearZ);
          if (alive < 0.5) {
            vSpan = 1.0; vBody = 1.0; vPop = 0.0; vMiss = 0.0; vDist = 1.0; vFade = 0.0;
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }

          /* The impact is shaped up here and not in the fragment because the
             quad has to GROW before a shockwave can be drawn anywhere inside
             it. A quartic ease spends most of the 170 ms budget in the first
             forty, and that front-loading is the entire difference between a
             hit that lands and a scale-out that merely happens.

             A miss gets none of it. It keeps its size, slides on past the line
             and drains to grey, so the two outcomes are told apart by motion
             rather than by reading a colour at the one moment the screen has
             the most going on. */
          float punch = 1.0 - pow(1.0 - pop, 4.0);
          float burst = punch * (1.0 - miss);
          float fxOn = step(0.0001, pop) * (1.0 - miss);

          /* The quad has to hold the WHOLE strike on its first frame, not just
             at the end of it. The shockwave is drawn in the drum head's aspect
             rather than the gem's (see the fragment), so its outer edge sits
             1.4x further along the depth axis than its radius reads: at burst 0
             the wave is at 0.86 and 0.30 thick, which is 1.62 out in q.y, and
             a 1.34 quad sawed a straight edge across the one frame the player
             is actually looking at. The step buys that headroom the instant a
             hit lands and costs nothing at rest.

             Growing span does NOT grow the gem. The fragment measures itself in
             units of vSpan, so the gem's world size is set by vBody alone and
             NOTE_W_MAX still means exactly what it says. */
          float span = ${QUAD_PAD.toFixed(2)} + fxOn * 0.42 + burst * 1.55;

          /* The gem is DRIVEN INTO the head; it does not balloon off it. The
             flinch is one frame of swell, half of what it was, and it exists
             only so the wave does not appear to come from nothing — everything
             after it is a collapse. This is a scale on a quad lying flat on the
             road, so there is no axis here that could lift a dome off the
             membrane even if the easing were retuned. */
          float swell = exp(-pop * 13.0) * 0.08 * (1.0 - miss);
          float body = max(0.02, 1.0 + swell - punch * (0.72 + miss * 0.25));

          vSpan = span; vBody = body; vPop = pop; vMiss = miss;

          /* 0.91 is the diameter the filled ellipse used to occupy of the quad
             it owned outright. Holding it there is what lets QUAD_PAD buy room
             for the shadow and the burst without the gem itself growing at all
             — see the note on NOTE_W_MAX. */
          vec3 p = position;
      #if BM_BATERIA
          // Couro is a compact filled disc; aro is a larger hollow ring. Big
          // accents use the face mark below, not a different landing outline:
          // every BATERIA note must fit the one target it asks the player to hit.
          float zoneScale = 1.0 + aZone * ${(BATERIA_ZONE_SCALE - 1).toFixed(2)};
          p.x *= uNoteW * ${BATERIA_NOTE_SCALE_X.toFixed(2)} * zoneScale
            * 0.91 * span * alive;
          p.z *= uNoteL * ${BATERIA_NOTE_SCALE_Z.toFixed(2)} * zoneScale
            * 0.91 * span * alive;
      #else
          p.x *= uNoteW * (1.0 + aBig * 0.12) * 0.91 * span * alive;
          p.z *= uNoteL * (1.0 + aBig * 0.20) * 0.91 * span * alive;
      #endif
          p.x += aX;
          p.z += z + miss * punch * 2.4;       // a missed gem carries on past you
      #if BM_BATERIA
          p.y += 0.075;
      #else
          p.y += 0.075 + aBig * 0.025;
      #endif

          vDist = clamp(-z / 82.0, 0.0, 1.0);
          vFade = smoothstep(0.0, 0.14, 1.0 - vDist);

          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uPrimary, uSecondary, uAccent, uDeep, uRail;
        uniform float uPulse;
        varying vec2 vUv;
        varying float vType, vBig, vDir, vFade, vDist, vZone;
        varying float vSpan, vBody, vPop, vMiss, vSeed;

        /* bmSeg from shaders.js, except it hands back the offset it already
           built. That vector IS the field's gradient, so an icon can bend the
           light across its own walls instead of merely painting some on top of
           the gem — and it is free, because the distance had to compute it
           anyway. Local rather than shared: the bend function and the lane
           maths in shaders.js are a contract four subsystems depend on and are
           not the place to park a variant only the gems want. */
        vec4 bmSegG(vec2 p, vec2 a, vec2 b){
          vec2 pa = p - a, ba = b - a;
          float h = clamp(dot(pa, ba) / dot(ba, ba), 0.0, 1.0);
          vec2 d = pa - ba * h;
          return vec4(d, length(d), h);
        }

        void main(){
          /* Gem space: 1.0 is the gem's radius however far the quad has been
             inflated for the burst, so every radius below is a constant and the
             shockwave can leave the gem without dragging the shape maths out
             with it.

             +y points at the player. That is deliberate: it makes this frame
             the same one Highway shades the drum heads in, so the key light
             vector can be copied across verbatim. Four heads and the gems
             falling onto them disagreeing about where the lamp hangs was most
             of the reason the notes read as stickers rather than objects. */
          vec2 q = vec2(vUv.x - 0.5, 0.5 - vUv.y) * (2.0 * vSpan);
          float r = length(q);

          /* The corners of an inflated quad hold nothing — leave before the
             maths. The floor is not slack: while a strike is running the wave
             reaches 1.62 out along q.y on its very first frame (see the span
             note in the vertex stage) and a straight cut across a soft falloff
             is a seam you cannot unsee. At rest nothing is drawn past the
             gem's own contact shadow, so the floor drops back to 1.44 and the
             corner discard goes on paying for itself on every other note in
             the chart. */
          float fxOn = step(0.0001, vPop) * (1.0 - vMiss);
          float outer = max(mix(1.44, 1.78, fxOn), vSpan * 0.99);
          if (r > outer) discard;

          float burst = 1.0 - vPop;
          burst = (1.0 - burst * burst * burst * burst) * (1.0 - vMiss);
          float rn = r / vBody;
          float t = min(rn, 1.0);
          vec2 rd = q / max(r, 1e-4);

          /* Fine detail is dropped as the note recedes. A gem forty units out
             is four pixels across, and a glint or a stud inside four pixels is
             a shimmer rather than a highlight — shimmer is what makes a note
             look cheap, and it costs fill rate to produce. */
          float det = 1.0 - smoothstep(0.34, 0.86, vDist);

          /* The one lamp, upper left, lifted straight out of Highway. The
             half-vector is precomputed against a viewer overhead so nothing
             normalizes it per pixel. */
          const vec3 keyL = vec3(-0.418, -0.518, 0.747);
          const vec3 keyH = vec3(-0.224, -0.278, 0.934);

          /* ---- the accent ---------------------------------------------
             What this block builds is the token's CHROMA, and from here on that
             is ALL it builds. It is no longer the token's value. The theme
             colours are still dragged hard toward a fixed gold and a fixed ice
             so the type triad survives on both arenas: red / gold / ice on
             Garantido, blue / gold / ice on Caprichoso.

             Splitting value away from hue is the fix for "the red theme buries
             its own notes". Measured off the capture: a Garantido tap face
             graded to rgb(155,38,29), luminance 62, against the 90th percentile
             of the road on the SAME SCANLINE at rgb(139,31,19), luminance 53.
             A ratio of 1.17 in value, and the identical hue — there is nothing
             there to see. Caprichoso's worst row was 1.56 and its far field a
             comfortable 6.75, which is why only one boi was called out even
             though both were built the same way.

             It cannot be fixed by driving the fill harder, and that is the
             measurement that decided the shape of everything below. The
             composite's highlight chroma ceiling starts biting at a display
             peak of 0.62 and by 0.86 it mixes 58% of the way to white. Ported
             to JS and swept, this fill's saturation after the full chain runs
             0.93 at a display peak of 0.45, 0.87 at 0.66, 0.71 at 0.77 and 0.35
             at 0.88. "Bright AND the boi's colour" is not a thing this pipeline
             can draw. Value and chroma therefore go in different ZONES of the
             token — a fixed bone core, then this as a collar around it.

             The transfer pre-compensation stays exactly as it was, because it
             is what keeps the collar a primary rather than a pastel: drop the
             black point, renormalise to peak 1, square. ACES at exposure 0.74
             plus the sRGB OETF lift a dim channel far harder than the bright
             one (0.377 of peak in linear leaves at 0.735 of peak on screen), so
             without it Caprichoso's blue arrives as a lavender. */
          float isHold  = step(0.5, vType) * step(vType, 1.5);
          float isSwipe = step(1.5, vType);
          float isTap   = 1.0 - isHold - isSwipe;

#if BM_BATERIA
          vec3 raw = mix(uPrimary, uSecondary, vZone);
          raw = mix(raw, uAccent, isHold);
#else
          vec3 raw = uPrimary;
          raw = mix(raw, mix(uAccent,    vec3(1.00, 0.55, 0.09), 0.80), isHold);
          raw = mix(raw, mix(uSecondary, vec3(0.30, 0.80, 1.00), 0.80), isSwipe);
#endif

          vec3 base = max(raw - min(raw.r, min(raw.g, raw.b)) * 0.85, 0.0);
          base /= max(max(base.r, max(base.g, base.b)), 1e-4);
          base *= base;

          /* One more step around the wheel, tap notes only, and it now shears
             the COLLAR rather than the whole token. The lane the gem lands on
             is painted with this same primary and its glow is the GREEN side of
             it — the capture measures the lit lane at rgb(28,58,115), g/b 0.50,
             against a token at g/b 0.55, which is the review's "sharing a hue
             with the lane it sits on". Pulling the mid channel back another 45%
             walks the tap collar to ultramarine, g/b 0.25 at rgb(25,45,182), so
             the one band that is allowed to be the boi's colour still does not
             meet the lane's. Gold and ice are already clear of the lane and
             must not be sheared.

             On Garantido this is a no-op — its green is already 0.003 of peak —
             and that is the right answer rather than a gap. The boi IS red and
             so is its arena; there is no hue to rotate to that does not cost
             the identity or collide with the gold. What separates its token
             from its lane is the core below, not this. */
          base.g *= 1.0 - 0.45 * isTap;

          /* ---- the core, and it belongs to NEITHER boi -----------------
             A warm bone held at a FIXED luminance, whatever the arena and
             whatever the note type. This is the whole point of the pass: the
             token stops being a shade of the lane it is flying down and becomes
             an object with a value of its own.

             0.39, which is 0.359 of linear once the resting pulse multiplier at
             the bottom of main() has taken its 0.92, grades through the real
             chain to luminance 165-166 on every one of the six theme/type
             combinations, with a peak channel between 0.676 and 0.719 —
             deliberately just UNDER the 0.74 bloom cut-in, so the token is the
             brightest thing in the lane without spilling a halo across its own
             edge. Against the lane rows measured above that is 3.11x the
             Garantido p90 where the old fill managed 1.17x, and it is the same
             165 on Caprichoso, from the same constant, which is what
             "independent of theme" has to mean.

             The type tint is only 10%, and the result is then RENORMALISED back
             to bone's own luminance. That is what makes the fixed target
             literally true rather than roughly true — a gold hold and an ice
             swipe differ in hue and cannot differ in value — and since
             dot(BONE, LUMA) folds to a constant it costs one dot and one
             divide.

             Warm rather than neutral because the two arenas are lit by tungsten
             and by metal halide respectively (see Themes.js), and a bone that
             already leans warm sits in both without reading as a paper cut-out
             pasted on the road. */
          const vec3 LUMA = vec3(0.2126, 0.7152, 0.0722);
          const vec3 BONE = vec3(1.00, 0.94, 0.84);
          vec3 core = mix(BONE, base, 0.30);
          core *= 0.39 * dot(BONE, LUMA) / max(dot(core, LUMA), 1e-3);

          /* ---- the collar ---------------------------------------------
             The boi's colour at full chroma, in a band just inside the keyline.
             The identity lives here now, and it is held BELOW the ceiling on
             purpose: 0.35 peaks at a display 0.64..0.71 and grades out at
             saturation 0.86..0.91, against 0.93 available down at 0.45 and 0.35
             left up at 0.88. Six percent of chroma bought a 74% lift in value,
             and that is the best trade the curve offers.

             The collar cannot separate from a red lane on its own — nothing red
             can, it measures luminance 54 against a lane p90 of 53 — and it is
             not asked to. It is bounded by a 165 core on the inside and an ink
             keyline on the outside, so it is read as the token's colour rather
             than as the token's edge. */
          vec3 collar = mix(base, BONE, 0.10) * 0.35;

          /* ---- the zones ----------------------------------------------
             Four bands and nothing in between: a bone core, a saturated collar,
             a hard ink keyline, a bright rim. The keyline is still the part
             that does the close work — a white rim dies on a lit lane and a
             saturated face dies on a dark one, but a rim with an ink line under
             it separates against anything behind it, which is how broadcast
             graphics have always been cut.

             The rim WIDENS with distance because it is the last thing left: at
             forty units the gem is four pixels across and a rim pinned at 0.115
             of the radius would be a quarter of a pixel of aliasing. The
             keyline goes the other way and is dropped by det, because an ink
             line inside four pixels only makes the token dim. The collar closes
             with it for the same reason and with the opposite intent: the core
             takes 0.57 of the radius at the line and 0.69 at the spawn plane,
             so what is left of a far token is the one band whose value is
             guaranteed. */
          float aa      = mix(0.045, 0.20, vDist);
          float rimW    = mix(0.115, 0.24, vDist);
          float keyW    = 0.055 * det;
          float faceE   = 1.0 - rimW - keyW;
          float collarW = mix(0.10, 0.05, vDist);
          float coreE   = max(0.20, faceE - collarW);

          float bodyM = smoothstep(1.0 + aa, 1.0 - aa, rn);
          float rimM  = smoothstep(1.0 - rimW - aa, 1.0 - rimW + aa, t);
          float keyM  = smoothstep(faceE - aa, faceE + aa, t) * (1.0 - rimM);
          float colM  = smoothstep(coreE - aa, coreE + aa, t);

          /* The face: two flat zones and one directional gradient across them,
             and that is the whole interior. No caustic, no filaments, no field
             sampled along a displaced normal. The review read the previous
             pass's displaced sin field as compression artifacting or bad UVs,
             and that is not an argument you can win, because a token that is
             six pixels across by mid-lane cannot carry interior texture at all
             — it can only carry the noise.

             The lamp now rides at plus or minus 13% about a FIXED level instead
             of scaling a theme colour, and the old edge falloff is gone: the
             collar IS the edge falloff, and it is a colour rather than a
             dimming, so the core can hold its 166 all the way out to coreE
             instead of arriving at the keyline already halfway back to the
             lane. Same upper-left lamp the drum heads take. */
          float kg   = dot(rd, vec2(-0.628, -0.778)) * t;
          vec3  col  = mix(core, collar, colM) * (1.0 + kg * 0.13);

          /* ---- icons --------------------------------------------------
             Still built from segment SDFs rather than clever inequalities: an
             arrow the player misreads is a note the player misses. The art is
             also still written in the frame it was tuned in — the gem's radius
             is 0.455 there — because those offsets were chosen by eye against
             real gameplay and re-deriving them buys nothing but a regression.
             Dividing by vBody keeps the icon shrinking WITH the gem through the
             hit animation instead of hanging in the air as it collapses. */
          vec2 ic = vec2(q.x, -q.y) * (0.455 / vBody);
          float icon = 0.0;
          float halo = 0.0;
          vec4 s = vec4(0.0, 0.0, 9.0, 0.0);
#if BM_BATERIA
          if (vType > 0.5 && vType < 1.5) {
            float ir = length(ic);
            float ringA = abs(ir - 0.14);
            float ringB = abs(ir - 0.27);
            float ringD = min(ringA, ringB);
            icon = smoothstep(0.040, 0.018, ringD);
            halo = smoothstep(0.075, 0.040, ringD);
          } else if (vType > 1.5) {
            vec2 aq = abs(vDir) > 0.5 ? vec2(ic.x * sign(vDir), ic.y) : vec2(ic.y, ic.x);
            vec4 c;
            c = bmSegG(aq, vec2(0.25, 0.0), vec2(0.01,  0.185));
            c.z -= mix(0.012, 0.062, c.w); if (c.z < s.z) s = c;
            c = bmSegG(aq, vec2(0.25, 0.0), vec2(0.01, -0.185));
            c.z -= mix(0.012, 0.062, c.w); if (c.z < s.z) s = c;
            c = bmSegG(aq, vec2(-0.24, 0.0), vec2(0.09, 0.0));
            c.z -= 0.042; if (c.z < s.z) s = c;
            icon = smoothstep(0.026, -0.006, s.z);
            halo = smoothstep(0.068, 0.026, s.z);
          }
#else
          if (vType > 0.5 && vType < 1.5) {
            // HOLD: double chevron pointing up-track, the way the tail runs
            vec4 c;
            c = bmSegG(ic, vec2(-0.17, -0.02), vec2(0.0,  0.13)); if (c.z < s.z) s = c;
            c = bmSegG(ic, vec2( 0.17, -0.02), vec2(0.0,  0.13)); if (c.z < s.z) s = c;
            c = bmSegG(ic, vec2(-0.17, -0.19), vec2(0.0, -0.04)); if (c.z < s.z) s = c;
            c = bmSegG(ic, vec2( 0.17, -0.19), vec2(0.0, -0.04)); if (c.z < s.z) s = c;
            icon = smoothstep(0.058, 0.026, s.z);
            halo = smoothstep(0.100, 0.058, s.z);
          } else if (vType > 1.5) {
            /* SWIPE: a solid arrow, not a stick figure. The head is two
               TAPERED segments meeting at the tip — thin where they touch,
               fat at the base — so it fills into a triangle. The old constant
               width version was two matchsticks, and it kept losing arguments
               with whatever was lit behind it. */
            vec2 aq = abs(vDir) > 0.5 ? vec2(ic.x * sign(vDir), ic.y) : vec2(ic.y, ic.x);
            vec4 c;
            c = bmSegG(aq, vec2(0.25, 0.0), vec2(0.01,  0.185));
            c.z -= mix(0.012, 0.062, c.w); if (c.z < s.z) s = c;
            c = bmSegG(aq, vec2(0.25, 0.0), vec2(0.01, -0.185));
            c.z -= mix(0.012, 0.062, c.w); if (c.z < s.z) s = c;
            c = bmSegG(aq, vec2(-0.24, 0.0), vec2(0.09, 0.0));
            c.z -= 0.042;                  if (c.z < s.z) s = c;
            icon = smoothstep(0.026, -0.006, s.z);
            halo = smoothstep(0.068,  0.026, s.z);
          }
#endif

          /* Printed in INK, with a light halo under it, rather than engraved. A
             groove is a normal break, and a normal break needs a face with some
             shape left in it to catch the lamp — this face is deliberately
             almost flat, so the engraving had nothing to read off.

             The polarity is the one thing that had to flip with the core. A
             bright glyph was the right answer on a fill that graded to 62; on a
             core that grades to 165 it is invisible. Ink on bone is the same
             device as keyline then rim, run the other way round, and it is the
             more robust of the two because the core's value is now a constant
             the glyph can be budgeted against. The halo is what keeps the tips
             of a chevron legible where they run out over the collar: the icon
             reaches about 0.55 of the radius and coreE is 0.57 at the line. */
          col = mix(col, core * 1.10, halo * 0.55);
          col = mix(col, uDeep * 0.40, icon * 0.94);
#if BM_BATERIA
          float swipeIcon = step(1.5, vType);
          col = mix(col, mix(uSecondary, vec3(1.0), 0.78) * 1.18, icon * swipeIcon);
#endif

          /* Accent notes get a ring, not the eight studs they used to wear.
             Past about twenty units a stud is angular cell detail one pixel
             wide, and angular cell detail one pixel wide is exactly the speckle
             the review called mould; the ring is a silhouette difference, so it
             is still legible at the horizon and it costs one smoothstep instead
             of a normalize.

             Ink, and pulled in from 0.62 to 0.42, for the same reason the icon
             flipped: at 0.62 it now lands on the core/collar boundary, where a
             ring reads as a fat join rather than as a mark, and a BRIGHT ring
             on a 165 core does not read at all. 0.42 is inside the core at
             every distance (coreE is 0.57 at the line, 0.69 at the spawn
             plane). */
          float big = smoothstep(0.055, 0.0, abs(t - 0.42)) * vBig;
          col = mix(col, uDeep * 0.40, big * 0.85 * det);

          /* The keyline. uDeep is the arena's own darkest tone, so this reads
             as black without punching a hole in the palette — it grades out
             around rgb(6,6,7), against a core at rgb(183,162,145), a collar at
             rgb(170,23,22) and a rim near rgb(199,191,181). Four values that
             far apart is what lets the token hold its shape over a lit lane, a
             dark lane and a crowd. */
          col = mix(col, uDeep * 0.30, keyM * 0.90);

          /* The rim, and the only part of a resting token allowed over the
             bloom cut. The normal turns over across the band, so the key side
             runs 2.5 of linear against 0.78 on the shadow side: that is chrome,
             not an outline drawn in white, and it puts only the lit arc over
             the 0.74 cut so the token glows without softening its own edge.
             Chrome has no colour of its own, so what little tint it takes is
             half the note's type and half the rail the arena is strung with. */
          float rp  = clamp((t - (1.0 - rimW)) / max(rimW, 1e-3), 0.0, 1.0);
          vec3  N   = normalize(vec3(rd * (rp * 2.3), 1.0));
          float ndl = max(dot(N, keyL), 0.0);
          float ndh = max(dot(N, keyH), 0.0);
          vec3 rimCol = mix(vec3(1.0), mix(base, uRail, 0.5), 0.18) * (0.78 + ndl * 1.95)
                      + vec3(1.0) * pow(ndh, 24.0) * 1.6 * det;
          col = mix(col, rimCol, rimM * bodyM);
#if BM_BATERIA
          float aroBand = smoothstep(0.54, 0.66, rn) * smoothstep(1.02, 0.88, rn) * vZone;
          col = mix(col, mix(uSecondary, vec3(1.0), 0.38) * 1.25, aroBand * 0.72);
#endif

          /* The gem's shadow on the road, and the single cheapest term that
             stops it floating above one. It is a SYMMETRIC disc dimmed by
             direction rather than a disc pushed down-key: an offset falloff
             runs off the near edge of the quad and is chopped square there,
             which lands as a hard straight cut through the highway on one side
             only. Measured against r and not rn so its radius can never chase
             the gem past the discard above during the contact swell. */
          float sdir = 0.40 + 0.60 * clamp(-dot(rd, keyL.xy) * 1.7, 0.0, 1.0);
          float shade = smoothstep(1.30, 0.96, r) * sdir * 0.45
                      * (1.0 - burst) * (1.0 - vMiss * 0.6) * (1.0 - vDist * 0.55);

          /* ---- the contact ring ---------------------------------------
             A hard dark halo hugging the silhouette, and the second half of the
             legibility fix. The shadow above is a lighting cue: it is
             directional, so it is down at 0.40 on the key side, and it FADES
             with distance, which is exactly backwards for the case that was
             failing. Measured on a vertical cut through a far Garantido token,
             the darkest pixel between it and the road was 39/255 — there was no
             separation there at all.

             This one is symmetric, it is not lit, and it gets STRONGER as the
             note recedes, because by then it is the only separation left and
             its screen width is collapsing anyway. It works in both directions,
             which is the point of a dark halo rather than a bright one: over
             the bright Garantido rails it takes the road from luminance 53 to
             11, and over the near-black Caprichoso gutter it is already darker
             than what it sits on, so the CORE carries that side. Either way the
             token never shares a value with its neighbour.

             Blending happens on the sRGB-encoded scene target, so an alpha of
             0.90 is not a 10x cut in light — measured through the real chain it
             lands at 0.10 to 0.20 of the road's luminance. That is the number
             the strengths below were picked against.

             Two bounds, both tight enough to be worth writing down:

               - a resting gem has vBody 1.08 (the flinch swell is at full value
                 while pop is 0), so the ring's outer edge reaches
                 1.08 x 1.28 = 1.382 in q, against a discard floor of 1.44. A
                 wider ring gets sawn off square across the road.
               - one q unit is uNoteW x 0.455 of world, so at 1.382 the ring's
                 falloff ends 1.257 note-widths across. At the default key size
                 that is 0.98 lanes and at the 0.9-lane cap it is 1.13, with the
                 half-value edge on the divider itself. A gem that wide would
                 break the four-lane read; a shadow that wide does not, and the
                 highway's own glow is broader than this already. */
          float ringW = mix(0.15, 0.28, vDist);
          float ring  = smoothstep(1.0 + ringW, 1.0, rn) * (1.0 - bodyM)
                      * (1.0 - burst) * (1.0 - vMiss * 0.45);
          float ground = min(shade + ring * mix(0.62, 0.90, vDist), 0.94);

          float fx = 0.0;
          if (fxOn > 0.5) {
            /* ---- the strike -------------------------------------------
               The review could not tell a hit from a miss: "no ring, no radial
               energy, no spark, no directional throw... it reads as a puddle".
               Rebuilt as the three things a struck membrane actually does, in
               the order the eye picks them up — flash, wave, debris — and all
               three are drawn in the plane of the quad, which IS the head
               plane. Nothing below touches vBody, so there is no term here that
               could inflate a dome off the drum.

               First, the frame it is drawn in. The wave has to trace the DRUM
               HEAD, not the gem. Highway stretches a head 1.90x along the track
               (DRUM_ASPECT) because the camera meets the judgment plane at
               about 28 degrees, and the gem only takes 1.36x of that correction
               (see NOTE_L), so a circle struck in gem space lands 0.72 as long
               as the pad it is supposed to be sitting on. That mismatch is the
               review's "detached from any pad". Squashing the depth axis by
               1.36/1.90 before measuring the radius puts every ring below back
               onto the head's own footprint. */
            vec2 qf = vec2(q.x, q.y * 0.716);
            float rf = length(qf);

            /* 1. The flash. exp(-11 t) across a 170 ms pop is half spent in
                  11 ms and finished inside 60, which is the difference between
                  reading a hit and reading an animation. It is weighted onto
                  the head's own disc rather than spread over the quad, so the
                  brightest thing on screen is the pad that was struck. */
            float flash = exp(-vPop * 11.0);
            float pad = smoothstep(1.06, 0.42, rf);

            /* 2. The shockwave, and it is a CIRCLE. The previous pass pushed
                  the radius out into four or six arms; a lumpy expanding blob
                  is precisely what reads as a puddle rather than as a wave.
                  Two fronts, the second thinner and faster, so the strike has a
                  leading edge instead of one fat annulus.

                  Both radii are bounded against the quad, and the binding case
                  is NOT full burst. The second front tops out at burst 0.69,
                  where the quad has only grown to 2.83: 1.90 + 0.03 of half
                  thickness is 2.69 out along q.y once the head aspect above is
                  undone, against a discard at 2.80. At full burst the quad is
                  at 3.31 and nothing here is close to it. */
            float w1r = mix(0.86, 1.66, burst);
            float wave = smoothstep(mix(0.30, 0.05, burst), 0.0, abs(rf - w1r))
                       * (1.0 - vPop);
            float b2 = min(1.0, burst * 1.45);
            float wave2 = smoothstep(mix(0.20, 0.028, b2), 0.0, abs(rf - mix(0.86, 1.90, b2)))
                        * (1.0 - vPop) * 0.55;

            /* 3. Directional debris. Eleven angular cells, each thrown at its
                  own speed off vSeed and drawn as a short radial streak with a
                  hard head and a soft tail, so the throw has a direction the
                  eye can follow out of the pad.

                  The across-cell profile is a window on fract() that returns to
                  zero at BOTH ends of the cell. A one-sided band is chopped at
                  the boundary and lands as a hard rung at every repeat — the
                  hold tail's chevrons had this exact bug, and on a ring of
                  spokes it would show up as one seam running down the lane. The
                  atan is inside this branch and not at the top of main() any
                  more: only a note being struck needs an angle, and that is a
                  handful of instructions off every other note in the chart. */
            float ac = (atan(q.y, q.x + 1e-6) * 0.15915494 + 0.5) * 11.0;
            float af = fract(ac) - 0.5;

            /* The per-cell hash is forced into highp, and that is not a
               nicety. fract(sin(x) * 43758.5) needs the PRODUCT to be
               resolvable, and mediump is fp16 on every mobile GPU that matters:
               its ULP up at 43758 is 32, so the fract would hand back the same
               number for all eleven cells and the debris would fly out as a
               perfect symmetrical star on every note in the song. Declaring the
               multiplier highp is what pulls the expression up with it —
               assigning the RESULT to a highp variable does not, because GLSL
               takes an operation's precision from its operands. */
            highp float hk = 12.9898;
            float h = fract(sin(floor(ac) * hk + vSeed * 78.233) * 43758.545);
            float sr = mix(0.80, 1.15 + h * 0.85, burst);
            float dl = 0.10 + 0.34 * burst * (0.5 + h);
            float debris = smoothstep(sr - dl, sr - dl * 0.15, rf)
                         * smoothstep(sr + 0.06, sr - 0.02, rf)
                         * (1.0 - smoothstep(0.0, mix(0.34, 0.13, burst), abs(af)))
                         * (1.0 - vPop) * (1.0 - vPop);

            col += vec3(1.0) * flash * (0.75 + pad * 2.40);
            col += mix(base, vec3(1.0), 0.82) * wave * 3.00;
            col += mix(base, vec3(1.0), 0.65) * wave2 * 2.60;
            col += mix(base, vec3(1.0), 0.55) * debris * 2.20;
            fx = clamp(wave + wave2 * 0.8 + flash * (0.45 + pad * 0.9) + debris * 0.9,
                       0.0, 1.0);
          }

          // a miss drains instead of exploding: grey is read faster than hue
          col = mix(col, vec3(dot(col, vec3(0.30, 0.59, 0.11))) * 0.45, vMiss * vPop);
          col *= 0.92 + uPulse * 0.18;

          /* Opaque, and that is the point: a token you can see the lane
             through is a token that shares the lane's colour. NormalBlending
             plus alpha 1 over the face means the fill the maths above budgeted
             is the fill that reaches the screen. It is given up only as the gem
             collapses into the head, where the strike takes over. */
#if BM_BATERIA
          float zoneBody = mix(1.0, smoothstep(0.64, 0.78, rn), vZone);
          float symbolA = (icon * 0.96 + halo * 0.42) * vZone;
#else
          float zoneBody = 1.0;
          float symbolA = 0.0;
#endif
          float gemA = bodyM * zoneBody * (1.0 - burst * 0.92) * (1.0 - vMiss * vPop * 0.85);
          float lit = clamp(gemA + fx + symbolA, 0.0, 1.0);
          float a = clamp(lit + ground * (1.0 - lit), 0.0, 1.0) * vFade;
          if (a < 0.004) discard;
          /* Outside the gem this fragment IS the shadow and the contact ring,
             so it has to carry a near-black of its own — the alpha alone would
             tint the road with whatever colour happened to be left in col, and
             a ring that inherits the token's own hue is not a separator, it is
             a wider token. */
          gl_FragColor = vec4(mix(vec3(0.008, 0.006, 0.014), col, lit), a);
        }
      `,
    });

    this.tileMesh = new THREE.Mesh(this.tileGeo, this.tileMat);
    this.tileMesh.frustumCulled = false;
    this.tileMesh.renderOrder = 4;

    /* ---------------------------------------------------------------- */
    /* HOLD BODIES                                                       */
    /* ---------------------------------------------------------------- */
    // uv.y 0..1 maps to z 0..1 along the tail
    this.holdGeo = new THREE.BufferGeometry();
    this._holdVerts = 30;

    this.holdMat = new THREE.ShaderMaterial({
      uniforms: { ...common, uNoteW: { value: NOTE_W * 0.62 } },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute float aTime;
        attribute float aDur;
        attribute float aX;
        attribute float aBig;
        attribute vec2  aState;
        uniform float uSpeed, uJudgeZ, uFarZ, uNearZ, uNoteW;
        varying vec2 vUv;
        varying float vFade, vHeld, vBig, vDist, vAlong;
        void main(){
          vUv = uv; vBig = aBig;
          float st = aState.x;
          float tt = aTime + uv.y * aDur;
          float z = uJudgeZ - (tt - uSongTime) * uSpeed;
          z = min(z, uJudgeZ + 0.02);

          float alive = 1.0;
          float age = uSongTime - aState.y;
          if (st > 0.5 && st < 2.5) alive = 1.0 - step(0.22, age);   // completed / missed fade
          if (st > 3.5) alive = 1.0 - step(0.22, age);               // dropped
          vHeld = step(2.5, st) * step(st, 3.5);

          // hide once the whole tail is behind the line
          alive *= step(uFarZ, z);
          alive *= 1.0 - step(aTime + aDur + 0.45, uSongTime);
          if (alive < 0.5 && vHeld < 0.5) {
            vAlong = 0.0; vDist = 1.0; vFade = 0.0;
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            return;
          }

          /* Seconds from the head, and the only clock the running pattern in
             the fragment is allowed to use. A pattern driven by uSongTime alone
             swims THROUGH the tail while the tail scrolls underneath it, which
             is why the old flow never looked attached to anything; this one
             rides along with it and only its SPEED comes from the song clock. */
          vAlong = uv.y * aDur;

          /* Same padding as the gems: the quad is wider than the cable drawn in
             it so the cable's ground glow has road to die out over, while
             setKeyScale keeps handing us the cable's own width and nothing
             about that contract changes. */
          float w = uNoteW * (1.0 + aBig * 0.25) * (1.0 + vHeld * 0.35) * alive;
          vec3 p = position;
          p.x = p.x * w * ${HOLD_PAD.toFixed(2)} + aX;
          p.z = z;
          p.y += 0.05;

          vDist = clamp(-z / 82.0, 0.0, 1.0);
          vFade = smoothstep(0.0, 0.14, 1.0 - vDist) * alive;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(bmBend(p), 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform vec3 uPrimary, uAccent;
        uniform highp float uSongTime;
        uniform float uPulse;
        varying vec2 vUv;
        varying float vFade, vHeld, vBig, vDist, vAlong;
        void main(){
          /* Across the cable: 1.0 is its edge, and the run past 1.0 is the
             padding the vertex stage added. A hold tail is a physical thing
             lying on the road, so it gets a semicircular section — once it has
             a normal it can take the same lamp the gems and the drum heads
             take, and that one term is most of the difference between a cable
             and a painted stripe. sqrt of the section is exactly the normal, so
             it costs one instruction and no normalize. */
          float u = (vUv.x - 0.5) * (2.0 * ${HOLD_PAD.toFixed(2)});
          float au = abs(u);
          vec3 N = vec3(u, 0.0, sqrt(max(0.0, 1.0 - au * au)));
          const vec3 keyL = vec3(-0.418, -0.518, 0.747);
          const vec3 keyH = vec3(-0.224, -0.278, 0.934);
          float ndl = max(dot(N, keyL), 0.0);
          float ndh = max(dot(N, keyH), 0.0);

          float skin = smoothstep(1.02, 0.90, au);
          float core = smoothstep(0.66, 0.0, au);
          float rail = smoothstep(0.13, 0.0, abs(au - 0.90));
          float glow = smoothstep(1.32, 0.94, au);   // zero before the quad edge
          // the tight highlight is dropped as the cable recedes; at four pixels
          // across it is a crawling sparkle rather than a sheen
          float det = 1.0 - smoothstep(0.34, 0.86, vDist);

          /* Energy running toward the head. Built as a window on fract() that
             returns to zero at BOTH ends of the cell: a one-sided band is
             chopped off at the cell boundary and lands as a hard rung at every
             repeat, which on a scrolling tail is a strobe. Shearing the phase
             across the cable bends the band into a chevron for nothing.

             The scroll phase is wrapped in highp BEFORE it meets the mediump
             maths. fract(a - b) and fract(a - fract(b)) are identical to the
             last bit, but the second one never asks mediump to hold a number
             like 240s x 6.3: at that magnitude its resolution is worse than a
             whole cell and the chevrons stop moving late in a long song. */
          highp float phase = fract(uSongTime * (1.1 + vHeld * 5.2));
          float run = vAlong * 4.6 - phase - au * 0.30;
          float chev = max(0.0, 1.0 - abs(fract(run) - 0.5) * 2.35);
          chev = chev * chev * chev * skin;

          vec3 tint = mix(uPrimary, uAccent, 0.28 + vHeld * 0.45);
          vec3 col = tint * (0.16 + ndl * 0.34 + core * 0.30) * skin;
          col += mix(tint, vec3(1.0), 0.60) * rail * (0.35 + vHeld * 0.60);
          col += vec3(1.00, 0.97, 0.92) * pow(ndh, 16.0) * (0.20 + vHeld * 0.40) * skin * det;
          col += mix(tint, vec3(1.0), 0.45) * chev * (0.35 + vHeld * 1.05);
          col += tint * glow * (0.10 + vHeld * 0.20);

          /* The cable has to be ANCHORED to its gem. Without a cap it simply
             stops in mid-air a gem's width short of the head, and that gap is
             the tell that gave the old strip away. It sits where the vertex
             stage clamps z at the line, so while the note is being held the cap
             stays pinned there and reads as energy being consumed. */
          float cap = smoothstep(0.075, 0.0, vAlong);
          col += mix(tint, vec3(1.0), 0.70) * cap * skin * (0.5 + vHeld * 0.9);

          col *= 0.88 + uPulse * 0.22;
          float a = (skin * 0.16 + core * 0.18 + rail * 0.24 + chev * 0.20
                   + glow * 0.08 + cap * 0.26) * vFade * (0.68 + vHeld * 0.50);
          if (a < 0.004) discard;
          gl_FragColor = vec4(col, a);
        }
      `,
    });

    this.holdMesh = new THREE.Mesh(this.holdGeo, this.holdMat);
    this.holdMesh.frustumCulled = false;
    this.holdMesh.renderOrder = 3;

    this.group = new THREE.Group();
    this.group.add(this.holdMesh, this.tileMesh);
  }

  /**
   * Grow the gems with the player's key-size setting.
   *
    * BATERIA uses the same curve as its target so their silhouettes still meet
    * at every setting. Classic remains capped at 0.9 lanes: a gem that reaches
    * the lane divider makes four lanes look like one strip.
   */
  setKeyScale(scale) {
    this._keyScale = scale || 1;
    const s = noteKeyScale(this._keyScale);
    const w = this.style === 'bateria'
      ? NOTE_W * s
      : Math.min(NOTE_W_MAX, NOTE_W * s);
    this.tileMat.uniforms.uNoteW.value = w;
    this.tileMat.uniforms.uNoteL.value = NOTE_L * s;
    this.holdMat.uniforms.uNoteW.value = w * 0.62;
  }

  setStyle(style) {
    this.style = style === 'bateria' ? 'bateria' : 'classic';
    const value = this.style === 'bateria' ? 1 : 0;
    this.uniforms.uJudgeZ.value = value === 1 ? BATERIA_JUDGE_Z : JUDGE_Z;
    if (this.tileMat.defines.BM_BATERIA !== value) {
      this.tileMat.defines.BM_BATERIA = value;
      this.tileMat.needsUpdate = true;
    }
    this.setKeyScale(this._keyScale);
  }

  /** Build instance buffers for a chart. Called once per song load. */
  setChart(chart) {
    const notes = chart.notes;
    const n = notes.length;
    this.count = n;
    const tv = 4;
    this._tileVerts = tv;

    const aTime = new Float32Array(n * tv);
    const aX = new Float32Array(n * tv);
    const aType = new Float32Array(n * tv);
    const aBig = new Float32Array(n * tv);
    const aDir = new Float32Array(n * tv);
    const aZone = new Float32Array(n * tv);
    const aState = new Float32Array(n * tv * 2);

    const bateria = this.style === 'bateria';
    const bateriaSwipes = bateria && chart.difficulty === 'hard';
    const holds = [];
    for (let i = 0; i < n; i++) {
      const x = notes[i];
      if (bateria ? x.rollDur > 0 : x.type === 'hold') holds.push(x);
    }
    const hn = holds.length;
    this.holdCount = hn;
    const hv = 30;
    this._holdVerts = hv;
    const hTime = new Float32Array(hn * hv);
    const hDur = new Float32Array(hn * hv);
    const hX = new Float32Array(hn * hv);
    const hBig = new Float32Array(hn * hv);
    const hState = new Float32Array(hn * hv * 2);
    this._holdIndexById = new Map();

    for (let i = 0; i < n; i++) {
      const note = notes[i];
      const time = note.time;
      const nx = bateria ? 0 : laneX(note.lane, chart.lanes);
      const type = bateria
        ? (bateriaSwipes && note.type === 'swipe' ? 2 : note.rollDur > 0 ? 1 : 0)
        : note.type === 'hold' ? 1 : note.type === 'swipe' ? 2 : 0;
      const big = note.big ? 1 : 0;
      const dir = note.dir === 'L' ? -1 : note.dir === 'R' ? 1 : 0;
      const zone = note.zone;
      const v0 = i * tv;
      for (let c = 0; c < tv; c++) {
        const v = v0 + c;
        aTime[v] = time;
        aX[v] = nx;
        aType[v] = type;
        aBig[v] = big;
        aDir[v] = dir;
        aZone[v] = zone;
        aState[v * 2] = 0;
        aState[v * 2 + 1] = -99;
      }
    }
    for (let i = 0; i < hn; i++) {
      const note = holds[i];
      const time = note.time;
      const dur = bateria ? note.rollDur : note.dur;
      const nx = bateria ? 0 : laneX(note.lane, chart.lanes);
      const big = note.big ? 1 : 0;
      const v0 = i * hv;
      for (let c = 0; c < hv; c++) {
        const v = v0 + c;
        hTime[v] = time;
        hDur[v] = dur;
        hX[v] = nx;
        hBig[v] = big;
        hState[v * 2] = 0;
        hState[v * 2 + 1] = -99;
      }
      this._holdIndexById.set(note.id, i);
    }

    const { geo: tileGeo } = makeBakedGeo(1, 1, 0, n, {
      aTime: { array: aTime, size: 1 },
      aX: { array: aX, size: 1 },
      aType: { array: aType, size: 1 },
      aBig: { array: aBig, size: 1 },
      aDir: { array: aDir, size: 1 },
      aZone: { array: aZone, size: 1 },
      aState: { array: aState, size: 2, dynamic: true },
    });
    this.tileGeo.dispose();
    this.tileGeo = tileGeo;
    this.tileMesh.geometry = tileGeo;
    this._tileState = aState;
    this._dirty = false;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;

    const { geo: holdGeo } = makeBakedGeo(1, 14, 0.5, hn, {
      aTime: { array: hTime, size: 1 },
      aDur: { array: hDur, size: 1 },
      aX: { array: hX, size: 1 },
      aBig: { array: hBig, size: 1 },
      aState: { array: hState, size: 2, dynamic: true },
    });
    this.holdGeo.dispose();
    this.holdGeo = holdGeo;
    this.holdMesh.geometry = holdGeo;
    this._holdState = hState;
    this._holdDirty = false;
    this._holdDirtyLo = Infinity;
    this._holdDirtyHi = -1;
  }

  /** Reset all instance state (retry) without rebuilding buffers. */
  resetStates() {
    if (!this._tileState) return;
    const tv = this.count * this._tileVerts;
    for (let i = 0; i < tv; i++) {
      this._tileState[i * 2] = 0;
      this._tileState[i * 2 + 1] = -99;
    }
    const hv = this.holdCount * this._holdVerts;
    for (let i = 0; i < hv; i++) {
      this._holdState[i * 2] = 0;
      this._holdState[i * 2 + 1] = -99;
    }
    this._dirtyLo = 0;
    this._dirtyHi = Math.max(0, this.count - 1);
    this._holdDirtyLo = 0;
    this._holdDirtyHi = Math.max(0, this.holdCount - 1);
    this._dirty = this.count > 0;
    this._holdDirty = this.holdCount > 0;
  }

  setNoteState(index, state, songTime) {
    if (!this._tileState || index < 0 || index >= this.count) return;
    const tv = this._tileVerts;
    const v0 = index * tv * 2;
    for (let c = 0; c < tv; c++) {
      this._tileState[v0 + c * 2] = state;
      this._tileState[v0 + c * 2 + 1] = songTime;
    }
    if (index < this._dirtyLo) this._dirtyLo = index;
    if (index > this._dirtyHi) this._dirtyHi = index;
    this._dirty = true;
  }

  setHoldState(noteId, state, songTime) {
    const i = this._holdIndexById?.get(noteId);
    if (i == null) return;
    const hv = this._holdVerts;
    const v0 = i * hv * 2;
    for (let c = 0; c < hv; c++) {
      this._holdState[v0 + c * 2] = state;
      this._holdState[v0 + c * 2 + 1] = songTime;
    }
    if (i < this._holdDirtyLo) this._holdDirtyLo = i;
    if (i > this._holdDirtyHi) this._holdDirtyHi = i;
    this._holdDirty = true;
  }

  setTheme(theme) {
    this.theme = theme;
    const tu = this.tileMat.uniforms;
    tu.uPrimary.value.copy(theme.primary);
    tu.uSecondary.value.copy(theme.secondary);
    tu.uAccent.value.copy(theme.accent);
    tu.uDeep.value.copy(theme.deep);
    tu.uRail.value.copy(theme.rail);
    const hu = this.holdMat.uniforms;
    hu.uPrimary.value.copy(theme.primary);
    hu.uSecondary.value.copy(theme.secondary);
    hu.uAccent.value.copy(theme.accent);
    hu.uDeep.value.copy(theme.deep);
    hu.uRail.value.copy(theme.rail);
  }

  update(songTime, speed, pulse, curveAmp, curveTwist) {
    const tu = this.tileMat.uniforms;
    tu.uSongTime.value = songTime;
    tu.uSpeed.value = speed;
    tu.uPulse.value = pulse;
    tu.uCurveAmp.value = curveAmp;
    tu.uCurveTwist.value = curveTwist;
    const hu = this.holdMat.uniforms;
    hu.uSongTime.value = songTime;
    hu.uSpeed.value = speed;
    hu.uPulse.value = pulse;
    hu.uCurveAmp.value = curveAmp;
    hu.uCurveTwist.value = curveTwist;
    if (this._dirty) {
      const attr = this.tileGeo.attributes.aState;
      if (attr.addUpdateRange && this._dirtyHi >= this._dirtyLo) {
        const lo = this._dirtyLo * this._tileVerts * 2;
        const count = (this._dirtyHi - this._dirtyLo + 1) * this._tileVerts * 2;
        attr.clearUpdateRanges();
        attr.addUpdateRange(lo, count);
      }
      attr.needsUpdate = true;
      this._dirty = false;
      this._dirtyLo = Infinity;
      this._dirtyHi = -1;
    }
    if (this._holdDirty) {
      const attr = this.holdGeo.attributes.aState;
      if (attr.addUpdateRange && this._holdDirtyHi >= this._holdDirtyLo) {
        const lo = this._holdDirtyLo * this._holdVerts * 2;
        const count = (this._holdDirtyHi - this._holdDirtyLo + 1) * this._holdVerts * 2;
        attr.clearUpdateRanges();
        attr.addUpdateRange(lo, count);
      }
      attr.needsUpdate = true;
      this._holdDirty = false;
      this._holdDirtyLo = Infinity;
      this._holdDirtyHi = -1;
    }
  }

  dispose() {
    this.tileGeo.dispose();
    this.holdGeo.dispose();
    this.tileMat.dispose();
    this.holdMat.dispose();
  }
}
