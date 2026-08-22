import * as THREE from 'three';
import { BEND_CHUNK, NOISE_CHUNK } from './shaders.js';
import {
   FAR_Z, NEAR_Z, HIGHWAY_LEN, LANE_W, highwayWidth, JUDGE_Z, BATERIA_JUDGE_Z,
   DRUM_R, DRUM_R_MAX, DRUM_ASPECT, BIG_DRUM_R, BIG_DRUM_HEAD, BIG_DRUM_RIM,
   noteKeyScale,
} from './layout.js';

/**
 * ============================================================================
 *  HIGHWAY — one mesh, one draw call, everything procedural in the shader.
 * ============================================================================
 *
 *  Contains: the road surface, lane dividers, scrolling beat grid, side rails,
 *  the row of drums at the judgment line, per-side aesthetic (fire wash vs
 *  laser cuts) and a distance fog that hides the geometry's far edge.
 *
 *  The mesh never moves. Scroll is a uniform. That means zero CPU work per
 *  frame and zero chance of the road and the notes disagreeing about position.
 */
export class Highway {
  constructor(theme, lanes) {
    const w = highwayWidth(lanes);
    const geo = new THREE.PlaneGeometry(w, HIGHWAY_LEN, 8, 110);
    geo.rotateX(-Math.PI / 2);
    geo.translate(0, 0, (FAR_Z + NEAR_Z) / 2);

    this.uniforms = {
      uSongTime: { value: 0 },
      uCurveAmp: { value: 3.2 },
      uCurveTwist: { value: 0 },
      uScroll: { value: 0 },
      uBeatUnits: { value: 12 },
      uPulse: { value: 0 },
      uBassPulse: { value: 0 },
      uEnergy: { value: 0.5 },
      uGalera: { value: 0.6 },
      uLanes: { value: lanes },
      uLaneW: { value: LANE_W },
      uHalfW: { value: w * 0.5 },
      uJudgeZ: { value: JUDGE_Z },
      uPrimary: { value: theme.primary.clone() },
      uSecondary: { value: theme.secondary.clone() },
      uDeep: { value: theme.deep.clone() },
      uRail: { value: theme.rail.clone() },
      uFog: { value: theme.fog.clone() },
      uSide: { value: theme.key === 'caprichoso' ? 1 : 0 },
      uDrumR: { value: DRUM_R },                            // head radius, lane widths
      uBigR: { value: BIG_DRUM_R },                         // BATERIA drum radius, world units
      uLaneHit: { value: new THREE.Vector4(0, 0, 0, 0) },   // per-lane afterglow
      // Strike time and strike strength are kept apart from the afterglow: the
      // glow decays, but the head's wobble has to be driven by how hard the
      // drum was actually struck, not by whatever is left of the glow now.
      uLaneHitT: { value: new THREE.Vector4(-999, -999, -999, -999) },
      uLaneHitAmp: { value: new THREE.Vector4(0, 0, 0, 0) },
    };

    this.material = new THREE.ShaderMaterial({
         defines: { BM_BATERIA: 0 },
      uniforms: this.uniforms,
      transparent: false,
      depthWrite: true,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        varying vec2 vUv;
        varying vec3 vLocal;
        varying vec3 vView;
        varying float vDist;
        void main(){
          vUv = uv;
          vLocal = position;
          vDist = clamp(-position.z / 82.0, 0.0, 1.0);
          vec3 p = bmBend(position);
          // Normalised here rather than per pixel: the fragment stage runs at
          // mediump, and the ~90-unit vector out to the horizon quantises to
          // visible bands there, while a unit vector interpolates across a
          // one-metre quad with no error the eye can find.
          vView = normalize(cameraPosition - (modelMatrix * vec4(p, 1.0)).xyz);
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        ${NOISE_CHUNK}
        uniform vec3 uPrimary, uSecondary, uDeep, uRail, uFog;
        uniform highp float uSongTime;
        uniform float uScroll, uBeatUnits, uPulse, uBassPulse;
        uniform float uEnergy, uGalera, uLanes, uLaneW, uHalfW, uSide, uJudgeZ;
      uniform float uDrumR, uBigR;
        uniform vec4 uLaneHit, uLaneHitAmp;
        // highp: song time reaches 240s, and mediump quantises that to steps of
        // ~0.25s — the strike animation would advance in visible jumps by the
        // last chorus. The subtraction below has to happen at full precision.
        uniform highp vec4 uLaneHitT;
        varying vec2 vUv;
        varying vec3 vLocal;
        varying vec3 vView;
        varying float vDist;

        void main(){
          float z = vLocal.z;
          float x = vLocal.x;

          /* ---- what makes this a floor and not a fill --------------------
             A lacquered stage deck is nearly black looked at from straight
             above and nearly a mirror looked at along its length. That single
             fact carries most of the material read, and here it is free: the
             deck's normal is world up, so the cosine Schlick wants is already
             sitting in the view vector's Y. */
          float graze = 1.0 - clamp(vView.y, 0.0, 1.0);
          float g2 = graze * graze;
          float sheen = g2 * g2 * graze;

          float ex = clamp(abs(x) / uHalfW, 0.0, 1.0);   // 0 at the crown, 1 at the rail
          float fade = 1.0 - vDist;

          /* Everything painted on this plane converges as it recedes, and out
             at the spawn line a lane divider is a quarter of a pixel wide.
             Widening each feature with distance is not a style choice: left
             alone it crawls, and crawling moire on the road reads to a player
             as broken hardware rather than as a road.

             The caps matter as much as the widening. Past them a feature is
             wider than the cell it repeats in, so it stops being a line and
             starts being a flat tint over the whole road - the far end goes
             milky and the fog has nothing left to sit on. */
          float wLane = min(1.0 + vDist * 6.5, 4.0);
          float wBeat = min(1.0 + vDist * vDist * 22.0, 8.0);
          /* Capped like the other two, and for a second reason as well. At the
             spawn line this reached 4.5, which widened the rail at almost
             exactly the rate perspective was narrowing it, so the lit edge held
             the SAME screen width the whole way up the road - the review's
             "constant-width yellow scratch lines across the sky". Past the cap
             it converges again, which is what makes it read as distance. */
          float wRail = min(1.0 + vDist * 3.5, 3.0);

          /* ---- lane dividers, built as milled channels ---- */
          float lanePos = x / uLaneW + uLanes * 0.5;
          // The road is wider than the playfield (it has shoulders), so the
          // grid has to be masked to the real lanes or fract() paints phantom
          // lanes on the shoulders and the player aims at nothing.
          float onField = step(0.0, lanePos) * step(lanePos, uLanes);
          float lf = fract(lanePos);
          // Signed distance to the nearest divider, so the two walls of one
          // channel can be shaded apart. Symmetric shading is exactly what
          // made these read as drawn lines instead of cut ones.
          float dv = lf - step(0.5, lf);
          float edge = abs(dv);
          float laneIdx = floor(clamp(lanePos, 0.0, uLanes - 0.001));

          float chanCore = smoothstep(0.013 * wLane, 0.0, edge) * onField;
          float chanGlow = smoothstep(0.075 * wLane, 0.010 * wLane, edge) * onField;
          // the trough the strip sits in: dark immediately outside the light
          float chanAO = smoothstep(0.125 * wLane, 0.036 * wLane, edge)
                       * smoothstep(0.015 * wLane, 0.040 * wLane, edge) * onField;
          // and the lip of the deck above it, which is the part that actually
          // tells the eye the channel has depth. Its own width cap is tighter
          // than the rest: this band is the one term that is deliberately
          // brighter on one side of the divider than the other, so if it ever
          // grows as far as the lane centre the sign flip lands somewhere
          // visible and paints a hard line down the middle of the lane.
          float wLip = min(wLane, 2.4);
          float chanLip = smoothstep(0.165 * wLip, 0.112 * wLip, edge)
                        * smoothstep(0.088 * wLip, 0.115 * wLip, edge) * onField;
          chanLip *= mix(0.45, 1.45, step(0.0, dv));
          // the deck dishes slightly between channels; a perfectly flat span
          // gives the notes nothing to be lit against as they cross it
          float dish = smoothstep(0.10, 0.5, edge) * onField;
#if BM_BATERIA
          chanCore = 0.0;
          chanGlow = 0.0;
          chanAO = 0.0;
          chanLip = 0.0;
          dish = 0.0;
#endif

          /* ---- scrolling beat grid ---- */
          float bz = (-z + uScroll) / max(uBeatUnits, 0.001);
          float bf = fract(bz);
          float bd = min(bf, 1.0 - bf);        // distance to the nearest beat, in beats
          float beatCore = smoothstep(0.030 * wBeat, 0.0, bd);
          float beatSpill = smoothstep(0.170 * wBeat, 0.020 * wBeat, bd);
          /* A light line on a lit floor is invisible, which is why the old grid
             vanished. A light line with a shadow in front of it is not: the
             contrast comes from the pair, and it survives the fire wash.

             The shadow is a plain window inside the cell rather than a signed
             distance with a side picked off it. A signed version reads right
             for the near half of the road and then, once the distance widening
             pushes it past the half-beat mark, wraps around and lands as a
             hard step at every midpoint. This one returns to zero at both ends
             of the cell by construction, so there is nothing to wrap. */
          float beatSeam = smoothstep(0.66, 0.90, bf) * smoothstep(1.0, 0.965, bf) * fade;
          float qf = fract(bz * 0.25);
          float qd = min(qf, 1.0 - qf) * 4.0;  // measured in beats so one width serves both
          float barCore = smoothstep(0.060 * wBeat, 0.0, qd);
          float barWash = smoothstep(0.9, 0.0, qd);

          /* ---- judgment zone ---- */
          float jd = abs(z - uJudgeZ);
          float judge = smoothstep(6.5, 0.0, jd);
          float judgeCore = smoothstep(0.8, 0.0, jd);

          // The single BATERIA drum reaches further toward the player, so its
          // near fade begins beyond the shell rather than cutting through it.
#if BM_BATERIA
          float nearFade = 1.0 - smoothstep(4.9, 8.8, z - uJudgeZ) * 0.93;
#else
          float nearFade = 1.0 - smoothstep(0.9, 4.6, z - uJudgeZ) * 0.93;
#endif

          /* ---- per-lane strike state ---- */
#if BM_BATERIA
          float hitHead = uLaneHit.x;
          float hitRim = uLaneHit.y;
          float ampHead = uLaneHitAmp.x;
          float ampRim = uLaneHitAmp.y;
          float ageHead = clamp(uSongTime - uLaneHitT.x, 0.0, 8.0);
          float ageRim = clamp(uSongTime - uLaneHitT.y, 0.0, 8.0);
          float headWins = step(hitRim, hitHead);
          float hitAmt = max(hitHead, hitRim);
          float hitAmp = max(ampHead, ampRim);
          float hitAge = mix(ageRim, ageHead, headWins);
#else
          vec4 laneSel = vec4(step(abs(laneIdx - 0.0), 0.5), step(abs(laneIdx - 1.0), 0.5),
                              step(abs(laneIdx - 2.0), 0.5), step(abs(laneIdx - 3.0), 0.5));
          float hitAmt = dot(uLaneHit, laneSel);
          float hitAmp = dot(uLaneHitAmp, laneSel);
          // clamped so a lane that was never struck (t = -999) cannot feed a
          // huge argument into cos() and alias into a flicker
          float hitAge = clamp(uSongTime - dot(uLaneHitT, laneSel), 0.0, 8.0);
#endif
          float hitGlow = hitAmt * smoothstep(9.0, 0.0, jd);

          /* ---- base surface ------------------------------------------
             Occlusion goes on first and multiplies, emission goes on after and
             adds. Doing it the other way round is how the old road ended up a
             uniform wash: once a glow has been added, nothing downstream can
             take it back out of the shadowed places. */
          float brush = bmNoise(vec2(x * 7.5, -z * 0.42 + uScroll * 0.05));
          vec3 col = uDeep * (0.30 + 0.26 * fade);
          // anisotropic tooth in the lacquer, flattened out with distance: the
          // road narrows to a few pixels up there and the grain would boil
          col *= mix(1.0, 0.80 + 0.40 * brush, fade);
          // The rails are walls. A deck that holds the same brightness right up
          // to a wall has no thickness, and this is the cheapest depth cue on
          // the whole road: two smoothsteps and a multiply.
          float railAO = smoothstep(0.56, 1.0, ex);
          col *= 1.0 - railAO * 0.62;
          col *= 1.0 - chanAO * 0.55;
          col *= 1.0 - beatSeam * 0.38;
          col *= 1.0 - dish * 0.14;

          // grazing sheen: the arena's own light smeared along the lacquer. It
          // also does the horizon's heavy lifting, since it peaks exactly where
          // the deck turns edge-on to the camera.
          vec3 hazeCol = mix(uPrimary, uSecondary, 0.35);
          col += hazeCol * sheen * (0.045 + 0.085 * uEnergy + 0.05 * uPulse);
          // the rails bounce onto the deck beside them; a wall that lights
          // nothing is a wall the eye does not believe in
          float bounce = smoothstep(0.52, 1.0, ex);
          bounce = bounce * bounce * bounce;
          col += uRail * bounce * (0.05 + 0.08 * uPulse) * (0.35 + 0.65 * sheen);

          /* ---- the light in the channels and the grid ---- */
          vec3 stripCol = mix(uPrimary, vec3(1.0), 0.55);
          col += stripCol * chanCore * (0.20 + 0.10 * uGalera);
          col += uPrimary * chanGlow * (0.055 + 0.10 * uGalera);
          col += vec3(0.82, 0.86, 0.95) * chanLip * 0.06 * fade;
          col += uSecondary * beatCore * (0.085 + 0.075 * uEnergy + 0.10 * uPulse);
          col += mix(uSecondary, vec3(1.0), 0.30) * beatSpill * (0.018 + 0.030 * uEnergy);
          col += uPrimary * barCore * 0.16;
          col += uSecondary * barWash * 0.020 * (0.4 + uEnergy);

          /* ---- side identity ---------------------------------------- */
          // GARANTIDO: fire wash from underneath + travelling bass swell
          float emberBand = smoothstep(0.55, 0.0, abs(fract(bz * 0.5) - 0.5)) * 0.22;
          float heat = bmNoise(vec2(x * 2.4, -z * 0.9 + uSongTime * 1.6));
          vec3 fire = uPrimary * (0.04 + heat * 0.038) + uSecondary * emberBand * (0.07 + uEnergy * 0.11);
          float bassRing = smoothstep(0.32, 0.0, abs(fract((-z + uSongTime * 22.0) / 34.0) - 0.15));
          fire += uSecondary * bassRing * uBassPulse * 0.55;

          // CAPRICHOSO: cold glass + hard geometric cuts along the rails
          float cut = smoothstep(0.94, 1.0, ex);
          float blade = smoothstep(0.14, 0.0, abs(fract(bz * 0.5 + 0.25) - 0.5)) * cut;
          float scan = 0.5 + 0.5 * sin((-z + uSongTime * 30.0) * 1.9);
          vec3 ice = uDeep * 0.36 + uPrimary * (0.03 + scan * 0.030)
                   + uSecondary * blade * (0.55 + uBassPulse * 1.0)
                   + uSecondary * cut * 0.18;

          // the wash is a light source lying under the deck, so the lacquer
          // takes it at grazing angles the same way it takes everything else
          col += mix(fire, ice, uSide) * (0.75 + 0.55 * sheen);

          /* ---- rails ------------------------------------------------
             Three parts, because one bright line is a line: a lit band with the
             AO trough behind it, a hot core, and striplights running along it.
             The striplights are the only thing on the road that converges to a
             point, so they carry the perspective by themselves once the beat
             grid is too far away to resolve.

             The core used to be (uRail + vec3(0.45)) * (0.55 + uPulse * 1.15).
             uRail is 0xff4455, which colour management hands the shader as
             (1.00, 0.06, 0.09) linear, so that expression ran from 0.80 to 2.47
             linear in red - five times the 0.507 bright-pass cut-in - and it
             carried a +0.45 pedestal on EVERY channel while it did it. Sampling
             the shipped frames confirms both halves: the near left rail
             measures (231, 188, 186), which back-solves through the sRGB encode
             and the ACES fit to (1.33, 0.49, 0.48) linear. That is the review's
             "hard crushed white line", and it is crushed twice over - the
             magnitude clips the curve, and the flat pedestal drags the hue out
             with it. Only the left one got named because the bend turns that
             edge toward the camera and gives it the screen area to be seen on;
             the right rail measures within 2% of it.

             So the highlight rolls off instead of clipping. coreRaw goes
             through x / (1 + x * 1.55), whose asymptote is 0.645; times 0.78
             that is 0.503 linear, which is the bright-pass cut-in almost
             exactly - the core can walk right up to blooming and, by
             construction, can never cross it however hard uPulse is driven. The
             white is then bought OUT of the rolled-off value rather than added
             flat, so the hue survives all the way to the top: (194, 90, 88) at
             rest and (216, 130, 124) on a full pulse, against the old
             (235, 187, 189). */
          float railBand = smoothstep(1.0 - 0.062 * wRail, 1.0 - 0.012 * wRail, ex);
          float railCore = smoothstep(1.0 - 0.018 * wRail, 1.0, ex);
          // Two lamps a beat, blended toward a continuous strip as they recede.
          // Left sharp they are the densest repeat on the road and they strobe
          // against the pixel grid long before the fog can hide them.
          float lamp = smoothstep(0.25, 0.95, 0.5 + 0.5 * sin(bz * 12.566371));
          float strip = mix(lamp, 0.45, smoothstep(0.15, 0.62, vDist)) * railBand;
          /* The other half of the scratch-line fix. With the width capped the
             rail converges again; with this it also dims into the fog, instead
             of arriving at the horizon at full strength and being the brightest
             thing in the top of the frame. 28% survives, which is enough for
             the two rails to keep converging on a point. */
          float railFar = 1.0 - smoothstep(0.42, 0.95, vDist) * 0.72;
          float coreRaw = railCore * (0.62 + uPulse * 1.00) * railFar;
          float core = coreRaw / (1.0 + coreRaw * 1.55);
          col += uRail * railBand * (0.12 + uPulse * 0.13) * railFar;
          col += mix(uRail, vec3(1.0, 0.93, 0.88), core * 0.55) * core * 0.78;
          col += mix(uSecondary, vec3(1.0), 0.25) * strip * (0.08 + uPulse * 0.16) * fade;

          /* ---- judgment zone paint ---- */
          col += uPrimary * judge * (0.08 + uPulse * 0.26);
          // The bright bar across the road is deliberately faint now: the drums
          // are the target, and a lit line behind them just competes with them.
          col += (uSecondary + vec3(0.85)) * judgeCore * (0.09 + uPulse * 0.20);
          col += uSecondary * hitGlow * 0.30;

          /* ---- the drums ------------------------------------------------
             This is the whole point of the playfield: not a fret board with
             coloured keys, but a bateria laid out in front of you, seen from
             above. Every lane owns one head with a hoop, tension rods and skin,
             and striking it swells the head and throws a ripple across it, so
             the target itself is the feedback rather than a flash behind it.

             Everything below is lit in the head's OWN space — x across the
             road, y along it, z straight out of the skin — as though the camera
             were directly overhead. That is a lie about the camera, but it is
             the same lie DRUM_ASPECT already tells: the stretch exists so the
             player perceives a round drum, and lighting it for the real 28°
             view would contradict the shape and it would go back to reading
             flat.

             The depth axis is divided by DRUM_ASPECT because the camera meets
             the judgment plane at a shallow angle; without that a true circle
             painted on the road arrives on screen as a flat slot. */
#if BM_BATERIA
          vec2 dp = vec2(x, (z - uJudgeZ) / ${DRUM_ASPECT.toFixed(2)}) / max(uBigR, 0.001);
#else
          vec2 dp = vec2(lf - 0.5, (z - uJudgeZ) / (uLaneW * ${DRUM_ASPECT.toFixed(2)}));
#endif

          // A struck membrane does not simply grow and shrink back - it
          // overshoots and rings down. One damped cosine buys that, but a pure
          // cosine spends most of its first period below zero, so the head is
          // seen shrinking rather than swelling; biasing it keeps the swell
          // dominant and leaves just enough undershoot to feel like a rebound.
          float wob = exp(-hitAge * 7.0) * (cos(hitAge * 20.0) * 0.65 + 0.35) * hitAmp;
          /* Capped in absolute terms, not as a factor: two heads meet at 0.5
             lane widths, and a pair of drums struck together must not merge at
             the peak of the swell even at the largest key size.

             Tightened from 0.49 when the hoop and the shell were added. The
             old number was measured against the SKIN, which stops at 0.93 of
             the radius, but the silhouette now runs out to 1.073 - and an art
             review of the near row found pads 3 and 4 rendering as one
             continuous shape. 0.425 x 1.073 = 0.456, which leaves 0.088 lane
             widths of road between neighbouring silhouettes, about 13 device
             pixels at the near row on a 19.5:9 phone. Four separate targets is
             a functional requirement; a slightly smaller head at the very
             largest key-size setting is a cheap way to buy it. */
#if BM_BATERIA
          float rEff = 1.0 + wob * 0.055;
#else
          float rEff = min(uDrumR * (1.0 + wob * 0.22), 0.425);
#endif
          float dr = length(dp) / rEff;

          /* ---- the trough the row stands in ---------------------------
             Deliberately computed OUTSIDE the silhouette branch, because its
             whole job is to darken the road BETWEEN the drums. Bloom is a
             convolution: the review's "pads 3 and 4 merge into one continuous
             white blob" was two bright silhouettes bleeding across a gap that
             was merely not-drum rather than actually dark, and no amount of
             geometry fixes that if the gap is still lit road.

             Symmetric on purpose. Each lane only paints its own slice of the
             road - the drum comes out of a fract() of the lane position - so
             an offset falloff is chopped at the divider and seams, while a
             symmetric one is chopped identically from both sides and meets
             its neighbour's copy exactly on the line.

             Gated by a SOFT field mask rather than by onField. onField is a
             hard step, and dr out at the outer edge of lane 0 is about 1.39,
             where this trough is still worth 50% - so the obvious gate drops a
             50% cliff straight down the outermost lane divider, which is the
             brightest line on the road and the last place that can hide one.
             Ramping over a tenth of a lane puts the transition under that
             divider's own glow instead. */
#if BM_BATERIA
          float fieldSoft = 1.0;
#else
          float fieldSoft = smoothstep(-0.02, 0.10, lanePos)
                          * smoothstep(uLanes + 0.02, uLanes - 0.10, lanePos);
#endif
          float well = smoothstep(1.95, 1.02, dr) * fieldSoft;
          col *= 1.0 - well * 0.80;

#if BM_BATERIA
          if (dr < 1.6) {
#else
          if (onField > 0.5 && dr < 1.6) {
#endif
            // the epsilon keeps atan defined at the exact centre of the head,
            // where dp is (0,0) and some drivers hand back a NaN
            float ang = atan(dp.y, dp.x + 1e-6);
            vec2 rd = dp / max(dr * rEff, 1e-4);       // unit radial, head space
            vec2 tg = vec2(-rd.y, rd.x);               // and the tangent beside it

            /* The key light for the whole row, fixed, from the upper left of
               the screen. Fixed matters more than the direction does: four
               heads whose highlights disagree read as four unrelated blobs
               instead of one kit standing under one lamp. The half-vector is
               precomputed against a viewer straight overhead, so no normalize
               runs per pixel for it. */
            vec3 keyL = vec3(-0.418, -0.518, 0.747);
            vec3 keyH = vec3(-0.224, -0.278, 0.934);

            /* ---- the shadow the drum drops on the road ------------------
               Offset along the key's travel, tight where the hoop meets the
               deck and soft further out, because that is how a real contact
               shadow behaves. This one term is most of the difference between
               a drum standing on the road and a circle printed on it.
               Named "drop" and not the obvious word: cast is a reserved
               keyword in GLSL ES and the compiler rejects it as an identifier.

               The envelope is not optional. Each lane only owns its own slice
               of the road - the drum is drawn from a fract() of the lane
               position - so anything reaching past |dp.x| = 0.5 is chopped off
               at the divider. A symmetric falloff gets chopped equally on both
               sides and nobody notices; an OFFSET one is still 30% dark on the
               near side of the divider and zero on the far side, and that is a
               hard vertical seam through the row. Fading it out at the slice
               boundary, which moves with the key-size setting, is what keeps
               the offset legal. */
#if BM_BATERIA
            float edgeDr = 2.0;
#else
            float edgeDr = 0.5 / rEff;
#endif
            float sdr = length(dp - vec2(0.62, 0.78) * (rEff * 0.15)) / rEff;
            float drop = smoothstep(1.44, 0.92, sdr) * smoothstep(edgeDr, edgeDr - 0.35, dr) * 0.60;
            // The symmetric contact ring that used to live here is now the
            // trough above, which reaches further and is applied before the
            // branch. Stacking both put the road under the drum at 8% of its
            // lit value, which is the right answer: this shadow and that
            // trough multiply, so the ring immediately outside the shell is
            // the darkest thing in the near field and the four silhouettes
            // are separated by black rather than by dim.
            col *= 1.0 - clamp(drop, 0.0, 0.88);

            /* ---- membrane ---------------------------------------------
               A tuned head is nearly flat across the middle and turns down
               hard only in the last tenth before the collar. The fifth power
               of the radius is that profile for four multiplies; a hemisphere
               makes the drum look like a bowl of jelly. */
            float rr = min(dr, 1.0);
            float rr2 = rr * rr;
            float prof = rr2 * rr2 * rr;
            float slope = prof * 0.90;

            // strike ripple: a wave leaving the centre and dying at the rim
            float rw = hitAge / 0.34;
            float wave = smoothstep(0.24, 0.0, abs(dr - rw * 1.15))
                       * (1.0 - clamp(rw, 0.0, 1.0)) * hitAmp;
            /* The ripple has to bend the LIGHT and not merely add some. A
               struck head is read by watching the highlight buckle across it,
               and perturbing the slope gets that for one sine while every
               specular term downstream picks it up for free. */
            float wf = dr - rw * 1.15;
            float ripple = sin(wf * 15.0) * smoothstep(0.60, 0.0, abs(wf))
                         * (1.0 - clamp(rw, 0.0, 1.0)) * hitAmp;
            slope += ripple * 0.65;

            /* Radial tension. The skin is pulled toward every rod, so its sheen
               scallops between the lugs instead of closing into a clean
               ellipse. Alternating the rod count gives the row four drums that
               look like four drums; the heads stay the same size, because a
               smaller target on one lane would be a smaller target to hit.
               8 and 10 rather than 6 and 8: a real floor tom carries 8 to 10,
               and the finer scallop still resolves at the ~140 device pixels
               a head spans at the near row. */
#if BM_BATERIA
            float lugs = 10.0;
#else
            float lugs = 8.0 + 2.0 * mod(laneIdx, 2.0);
#endif
            float ten = cos(ang * lugs);
            vec3 N = normalize(vec3(rd * slope + tg * ten * 0.11 * prof, 1.0));

            float ndl = max(dot(N, keyL), 0.0);
            float ndh = max(dot(N, keyH), 0.0);

            float head = smoothstep(0.930, 0.885, dr);
            // The hoop stands proud of the skin and shades the side the key
            // arrives from. Without that crescent the head is lit like a
            // sticker, however good the specular on it is. It is kept to a
            // narrow band against the collar and it damps the diffuse only:
            // spread further in it eats half the head, and applied to the
            // specular as well it kills the very highlight that proves the
            // skin is a surface and not a disc.
            float hoopShade = smoothstep(0.70, 0.93, dr) * clamp(dot(rd, keyL.xy) * 1.55, 0.0, 1.0);
            float skinN = bmNoise(dp * 34.0);

            /* ---- value structure, and why it changed ------------------
               An art-director review measured this row at mean luminance 97.2
               with 27.3% of its pixels above 60%, and a detail score of 4.06
               against the previous build's 7.62: twice as bright and half the
               information. The cause was albedo. A drum head is coated black
               mylar - 0.06 to 0.10 linear, darker than asphalt - and it was
               being painted at roughly 0.6 mixed toward the theme colour, so
               every shading term landed on a value that was already near the
               top of the range and had nowhere left to go. The shape
               information went with it.

               So the head is black now and every unit of perceived brightness
               comes from LIGHT: the emissive collar ring, the anisotropic key
               streak, the chrome on the hoop and a curvature rim. Those are
               small in area, so they can afford to cross the bright pass's
               0.74 cut-in - which is 0.507 in the linear values written here,
               since it thresholds after the sRGB encode - while the body of
               the head sits between 0.014 and 0.081 linear, well under the
               0.23 where the bloom knee even starts to lift. */
            vec3 headAlb = vec3(0.070, 0.068, 0.078);
            vec3 skin = headAlb * (0.20 + 0.10 * (1.0 - rr2) + ndl * 0.85)
                      * (1.0 - hoopShade * 0.55);
            skin *= 0.88 + 0.24 * skinN;                            // mylar tooth
            // A black coating is still a mirror, just a mirror of a dark
            // arena. Bouncing the lane's own wash back at this level is what
            // keeps the head sitting IN the scene rather than on top of it,
            // and it is now the only place the theme colour touches the skin
            // at all - which is deliberate, because tinting the albedo is
            // exactly what made the red side read as pink plastic.
            skin += hazeCol * (0.016 + 0.030 * prof);

            /* ---- the key streak, anisotropic ---------------------------
               The tangent runs RADIALLY, because that is the direction the
               rods pull the coating, so the key smears into a stretched
               streak running out from the centre instead of closing into the
               round blob that read as a pale disc. GGX, normalised to peak at
               1 instead of at the physical 1/(PI aT aB), so the gain below IS
               the linear value it reaches and can be budgeted against the
               bloom cut-in directly.

               alphaT 0.34 against alphaB 0.085 is a 4:1 stretch either side of
               the ~0.25 roughness this material wants. Written as a reciprocal
               that is then squared, and the sum clamped first, because this
               stage is mediump: the tangential term alone reaches ~138
               off-axis, and squaring that raw is a needless walk toward the
               fp16 ceiling.

               The z epsilon is the same guard the atan above needs, for the
               same reason: at the exact centre of the head rd is (0,0) AND
               slope is 0, so this vector is (0,0,0), and normalize() of that
               is 0/0. A NaN here does not stay local - it propagates through
               skin, through drum, and lands as a stuck white or black pixel
               dead centre on every pad. Caught by porting this block to JS
               and running it over a grid, which is the only way to see a
               single-pixel fault on a surface nothing can screenshot. */
            vec3 tgR = normalize(vec3(rd, -slope) + vec3(0.0, 0.0, 1e-3));
            vec3 tgC = vec3(tg, 0.0);                 // and the circumferential one
            float toh = dot(tgR, keyH);
            float coh = dot(tgC, keyH);
            float dsum = min(toh * toh / 0.1156 + coh * coh / 0.007225 + ndh * ndh, 64.0);
            float dinv = 1.0 / dsum;
            float streak = dinv * dinv;
            skin += vec3(1.00, 0.98, 0.94) * streak * (0.62 + 0.45 * hitAmt);
            // the broad clearcoat sheen the streak sits in, kept low on
            // purpose: it covers most of the head, so anything spent here goes
            // straight onto the row's mean luminance without buying any shape
            skin += vec3(0.86, 0.90, 1.00) * pow(ndh, 10.0) * 0.045;

            /* Curvature rim, where the head turns down over the bearing edge
               and a dielectric goes grazing. This is the term that replaces
               the collar tint the old code added out of albedo, and it is
               driven by the NORMAL rather than by the radius on purpose: the
               strike ripple perturbs the slope, so the rim buckles and travels
               with the wave instead of sitting still while the middle of the
               head animates without it. */
            float rimF = smoothstep(0.02, 0.17, 1.0 - N.z);
            skin += mix(hazeCol, vec3(1.0), 0.35) * rimF * (0.16 + 0.18 * hitAmt);

            /* ---- hoop -------------------------------------------------
               A rounded metal bar. Sweeping its normal from inward-facing to
               outward-facing across its width is what lands a thin arc of
               specular on one side of it; a ring of constant colour is a decal
               no matter how bright it is made. */
            float hoopT = clamp((dr - 0.968) / 0.078, -1.0, 1.0);
            float hoopM = smoothstep(0.878, 0.905, dr) * smoothstep(1.058, 1.020, dr);
            vec3 hN = normalize(vec3(rd * hoopT * 1.55, 0.60));
            // Chrome has no colour of its own; it takes its midtone from what
            // it is standing in, which is why these hoops carry the arena
            // instead of being four grey rings.
            vec3 chrome = mix(uDeep * 1.6, mix(uRail, vec3(1.0), 0.40),
                              clamp(hN.y * 0.55 + 0.60, 0.0, 1.0));
            /* Chrome has almost no diffuse, so the old 0.34 + 0.55 ndl base
               was painting a 0.89-linear band right round the lit half of
               every drum: a second pale disc outside the first one, and a big
               share of the 27.3% of pad pixels the review found above 60%
               luminance. A mirror is exactly as bright as what it reflects,
               and what it reflects here is a dark arena. The light belongs in
               the arc, not in the bar.

               GGX at roughness 0.12 as prescribed (alpha = r*r = 0.0144),
               again normalised to peak at 1. Divided first and squared after,
               so the smallest intermediate is 0.0144 rather than 2.1e-4 -
               mediump has the range for either, but not much of it. */
            float hNoH = max(dot(hN, keyH), 0.0);
            float hgg = 0.0144 / (hNoH * hNoH * (0.0144 - 1.0) + 1.0);
            vec3 hoop = chrome * (0.085 + max(dot(hN, keyL), 0.0) * 0.26)
                      + vec3(1.00, 0.97, 0.90) * hgg * hgg * 1.45;

            /* ---- tension rods ---------------------------------------- */
            float cell = 6.2831853 / lugs;
            float la = (fract(ang / cell + 0.5) - 0.5) * cell;
            float lr = dr - 1.002;
            /* Distance from this rod's seat, radial and tangential both in head
               radii, so a rod stays a stud instead of smearing into an arc as
               the key-size setting grows the drum. Measured from the two
               scalars and not from the offset vector below: at the exact centre
               of the head the radial direction collapses to zero, that vector
               collapses with it, and a phantom rod appears in the middle of
               the skin. */
            float lugD = length(vec2(lr, la));
            float lugM = smoothstep(0.074, 0.038, lugD);
            vec2 lo = rd * lr + tg * la;
            vec3 lN = normalize(vec3(lo * 11.0, 1.0));
            // Same correction as the hoop: nickel is a mirror, so its body is
            // dark and only the facing point of each stud is allowed to blow.
            // Ten studs at 0.55 base each were adding up to a dotted bright
            // ring, which is one more thing for the bloom to join together.
            vec3 lug = vec3(0.55, 0.55, 0.60) * (0.10 + max(dot(lN, keyL), 0.0) * 0.30)
                     + vec3(1.0) * pow(max(dot(lN, keyH), 0.0), 26.0) * 1.10;
            // the rod's own seat shadow, thrown down-key onto the hoop
            hoop *= 1.0 - smoothstep(0.115, 0.055, length(lo - vec2(0.052, 0.065))) * 0.55;

            /* ---- shell side wall --------------------------------------
               The review's diagnosis for why the pads read as ellipses rather
               than as drums: at this camera pitch you see about 15% of the
               shell, and it was not being drawn as a wall at all. It is only
               visible on the side facing the player - +y in head space, since
               +z runs toward the camera - so this is a crescent that opens
               toward the bottom of the screen. A full ring reads as a coin
               lying in a hole, which is what the old constant-width band did.

               The hairline of wall that survives all the way round is not
               decoration: it keeps the silhouette mask continuous past the
               hoop's outer fade, so the hot lane cannot leak through the seam
               between the two. And the wallFace ramp starts at 0.28 rather
               than at 0 so the crescent never widens the drum where it is
               widest - the outermost x of the silhouette stays at 1.073 head
               radii, which is the number the rEff cap above was solved for. */
            float wallFace = smoothstep(0.28, 0.80, rd.y);
            float wallH = 0.055 + 0.195 * wallFace;
            float shellM = smoothstep(1.018, 1.032, dr)
                         * smoothstep(1.018 + wallH, 1.018 + wallH - 0.030, dr);
            float wallV = clamp((dr - 1.018) / wallH, 0.0, 1.0);  // 0 at the hoop, 1 at the floor
            /* A vertical wall under a key that sits 48 degrees above it only
               ever gets grazing light, so it is ambient plus one lacquer band
               under the hoop, and it falls to nothing where it meets the road.
               That dark base is not a shadow drawn on the wall - it IS the
               contact, and it is the cheapest possible proof that the drum is
               standing on the deck rather than printed on it. */
            float shellLit = clamp(dot(rd, keyL.xy) * 1.30 + 0.30, 0.0, 1.0);
            vec3 shell = (uDeep * 1.30 + vec3(0.022)) * (0.45 + shellLit * 0.75);
            shell += mix(uRail, vec3(1.0), 0.35) * smoothstep(0.34, 0.05, wallV) * shellLit * 0.085;
            shell *= 1.0 - 0.72 * smoothstep(0.45, 1.0, wallV);

            /* ---- the collar LED ---------------------------------------
               An emissive ring in the channel between the head and the hoop,
               and the single place the row's perceived brightness is meant to
               come from. Putting it on a RING is what guarantees four
               silhouettes: a bright closed outline reads as one discrete
               object even when its interior is nearly black, which is the one
               read a pale filled disc can never give you.

               0.40 linear of emitter, under a collar that already carries the
               head's rim and the hoop's inner shoulder, sums to roughly 0.7
               linear - so the ring is the one part of the idle pad that
               crosses the bright pass's cut-in, and it crosses it by a little.
               That is the whole budget. Measured over the silhouette by
               porting this block to JS: 6.6% of pad pixels bloom at idle and
               they are all on this ring, with 0.9% of the head's interior
               crossing at all, against the 27.3% of blown pixels spread right
               across the interior that the review objected to. uPulse and a
               landed hit push it much further over, so a hit is an event
               rather than a state. */
            float ledM = smoothstep(0.872, 0.912, dr) * smoothstep(0.968, 0.934, dr);
#if BM_BATERIA
            vec3 led = mix(uSecondary, vec3(1.0), 0.30)
                     * (0.40 + 0.22 * uPulse + 0.55 * hitHead + 1.75 * hitRim);
#else
            vec3 led = mix(uSecondary, vec3(1.0), 0.30) * (0.40 + 0.22 * uPulse + 1.60 * hitAmt);
#endif

            vec3 drum = skin * head + led * ledM + hoop * hoopM
                      + lug * lugM + shell * shellM;

#if BM_BATERIA
            /* These are the hit boundaries too: the same constants classify
               touch input after unprojection, so the player can trust the
               visible split instead of learning an invisible tolerance. */
            float zoneR = length(dp);
            float couroM = smoothstep(${(BIG_DRUM_HEAD + 0.025).toFixed(3)}, ${(BIG_DRUM_HEAD - 0.025).toFixed(3)}, zoneR);
            float aroM = smoothstep(${(BIG_DRUM_HEAD - 0.025).toFixed(3)}, ${(BIG_DRUM_HEAD + 0.025).toFixed(3)}, zoneR)
                       * smoothstep(${(BIG_DRUM_RIM + 0.035).toFixed(3)}, ${(BIG_DRUM_RIM - 0.035).toFixed(3)}, zoneR);
            float splitM = smoothstep(0.030, 0.0, abs(zoneR - ${BIG_DRUM_HEAD.toFixed(3)}));
            float outerM = smoothstep(0.035, 0.0, abs(zoneR - ${BIG_DRUM_RIM.toFixed(3)}));
            drum += mix(uPrimary, vec3(1.0), 0.18) * couroM * (0.018 + hitHead * 0.11);
            drum += mix(uSecondary, vec3(1.0), 0.38) * aroM * (0.065 + hitRim * 0.18);
            drum += vec3(0.96, 0.98, 0.94) * splitM * (0.24 + hitAmt * 0.16);
            drum += mix(uSecondary, vec3(1.0), 0.58) * outerM * 0.32;
#endif

            /* ---- strike response ----
               The head itself barely lifts now. It used to take
               mix(uPrimary, white, 0.35) * hitAmt * 0.85 across its whole
               area, and hitAmt is capped at 1.4, so every note flashed the
               entire disc to near-white - the largest single contributor to
               the 97.2 mean the review measured, since any screenshot of a
               rhythm game is taken moments after a hit. That energy moved to
               the collar and the hoop, which are rings: they bloom, they read
               from across the room, and they leave the head's modelling
               intact underneath instead of erasing it.

               The hoop's own lift is small for an area reason rather than a
               taste one: hoopM covers about 30% of the silhouette, and
               hitAmt runs to 1.4, so the old 1.10 gain put a third of the pad
               over the bloom cut-in on every single note. 0.18 keeps it a
               warm ring instead of a second blown disc. The same arithmetic
               governs the head lift and the streak's hit gain: anything that
               scales with hitAmt and covers area has to be sized against 1.4,
               not against 1.0, and the interior of the head is all area. */
            drum += mix(uPrimary, vec3(1.0), 0.20) * head * hitAmt * 0.06;
            drum += (uSecondary + vec3(0.35)) * wave * 1.20;
            drum += (uSecondary + vec3(0.55)) * hoopM * hitAmt * 0.18;
#if BM_BATERIA
            drum += mix(uPrimary, vec3(1.0), 0.24) * head * hitHead * 0.16;
            drum += mix(uSecondary, vec3(1.0), 0.35) * (ledM + hoopM) * hitRim * 0.32;
#endif
            drum *= 0.94 + uPulse * 0.22;

            /* The drum is a solid object standing on a road that is lit like a
               furnace. Without the whole silhouette cutting the surface out,
               the glow underneath bleeds straight through it and the row
               flattens back into a painted stripe. Cutting on the union rather
               than on the head alone is what stops the hoop and the rods from
               glowing red from behind.

               0.985 and not the old 0.94, because the head is 0.07 albedo now.
               6% of a judgment-zone pixel is around 0.09 linear, which was
               fine when it leaked under a head sitting at 0.4 and is more than
               the entire diffuse of this one - the lane was going to show
               through its own targets. */
            float solid = max(max(head, hoopM), max(lugM, shellM));
#if BM_BATERIA
            solid = max(solid, aroM * 0.72);
#endif
            col *= 1.0 - solid * 0.985;
            col += drum;
          }

          /* ---- global pulse + fog ---- */
          col *= (1.0 + uPulse * 0.20) * nearFade;
          float fogAmt = pow(vDist, 1.75);
          /* The far edge of the geometry has to become a horizon, not a cut.
             Fogging to a flat near-black gave the road nowhere to end, which is
             why the top of the track read as a hole; lifting the fog colour
             toward the arena's own light over the last stretch turns it into a
             band the eye accepts as distance instead. */
          vec3 fogCol = uFog + hazeCol * smoothstep(0.50, 1.0, vDist)
                             * (0.045 + 0.075 * uEnergy + 0.05 * uGalera);
          col = mix(col, fogCol, fogAmt * 0.9);
          col += hazeCol * smoothstep(0.90, 1.0, vDist) * (0.05 + 0.09 * uPulse);

          gl_FragColor = vec4(col, 1.0);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 0;

      const shellGeo = new THREE.CylinderGeometry(1, 0.76, 1, 24, 1, true);
      this.shellUniforms = {
         uShell: { value: new THREE.Color() },
         uDeep: { value: theme.deep.clone() },
         uMetal: { value: theme.flood.clone() },
      };
      this.shellMaterial = new THREE.ShaderMaterial({
         uniforms: this.shellUniforms,
         transparent: true,
         depthWrite: false,
         depthTest: false,
         side: THREE.FrontSide,
         vertexShader: /* glsl */ `
            varying vec2 vUv;
            varying vec3 vNormalV;
            varying vec3 vViewV;
            void main(){
               vUv = uv;
               vec4 mv = modelViewMatrix * vec4(position, 1.0);
               vNormalV = normalize(normalMatrix * normal);
               vViewV = normalize(-mv.xyz);
               gl_Position = projectionMatrix * mv;
            }
         `,
         fragmentShader: /* glsl */ `
            precision mediump float;
            uniform vec3 uShell, uDeep, uMetal;
            varying vec2 vUv;
            varying vec3 vNormalV;
            varying vec3 vViewV;
            void main(){
               vec3 n = normalize(vNormalV);
               vec3 lightDir = normalize(vec3(-0.42, 0.32, 0.85));
               float ndl = max(dot(n, lightDir), 0.0);
               float fresnel = pow(1.0 - max(dot(n, normalize(vViewV)), 0.0), 2.0);
               float ribCell = abs(fract(vUv.x * 10.0) - 0.5);
               float rib = smoothstep(0.105, 0.025, ribCell);
               float top = smoothstep(0.055, 0.010, abs(vUv.y - 0.965));
               float base = smoothstep(0.060, 0.012, abs(vUv.y - 0.035));
               float band = max(top, base);
               float collar = smoothstep(0.80, 0.88, vUv.y) * smoothstep(1.0, 0.96, vUv.y);
               float verticalShade = mix(0.68, 1.0, vUv.y);
                vec3 lacquer = mix(uDeep * 0.72, uShell, 0.88)
                            * (0.52 + ndl * 0.68 + fresnel * 0.34) * verticalShade;
                lacquer += mix(uShell, vec3(1.0), 0.48) * rib * 0.30;
               vec3 metal = mix(uMetal, vec3(1.0), 0.58) * (0.42 + ndl * 0.70 + fresnel * 0.38);
               vec3 color = mix(lacquer, uDeep * 0.72, collar * 0.88);
               color = mix(color, metal, band * 0.82);
                float alpha = mix(0.62, 0.78, fresnel) + rib * 0.10 + band * 0.14;
                gl_FragColor = vec4(color, clamp(alpha, 0.0, 0.94));
            }
         `,
      });
      this.shell = new THREE.Mesh(shellGeo, this.shellMaterial);
      this.shell.frustumCulled = false;
      this.shell.renderOrder = 1;
      this.shell.visible = false;
      this.mesh.add(this.shell);
      this._setShellTheme(theme);

    this._laneHit = new THREE.Vector4(0, 0, 0, 0);
    this._laneHitT = new THREE.Vector4(-999, -999, -999, -999);
    this._laneHitAmp = new THREE.Vector4(0, 0, 0, 0);
    this._songTime = 0;
  }

  setTheme(theme) {
    const u = this.uniforms;
    u.uPrimary.value.copy(theme.primary);
    u.uSecondary.value.copy(theme.secondary);
    u.uDeep.value.copy(theme.deep);
    u.uRail.value.copy(theme.rail);
    u.uFog.value.copy(theme.fog);
    u.uSide.value = theme.key === 'caprichoso' ? 1 : 0;
      this._setShellTheme(theme);
  }

   _setShellTheme(theme) {
      const shell = theme.key === 'caprichoso'
         ? new THREE.Color(0x48d3cc)
         : new THREE.Color(0xe74450);
      this.shellUniforms.uShell.value.copy(shell);
      this.shellUniforms.uDeep.value.copy(theme.deep);
      this.shellUniforms.uMetal.value.copy(theme.flood);
   }

  /**
   * Grow the drum heads with the player's key-size setting.
   *
   * Capped at DRUM_R_MAX rather than at a scale factor: two heads meet at 0.5
   * lane widths, and a row of drums that touch reads as one long bar, which is
   * exactly the fret board this replaced.
   */
  setKeyScale(scale) {
    const s = Math.min(1.5, Math.max(1, scale || 1));
    this.uniforms.uDrumR.value = Math.min(DRUM_R_MAX, DRUM_R * s);
      const radius = BIG_DRUM_R * noteKeyScale(scale);
      this.uniforms.uBigR.value = radius;
      const height = radius * 1.08;
      this.shell.scale.set(radius * BIG_DRUM_RIM, height, radius * BIG_DRUM_RIM * DRUM_ASPECT);
      this.shell.position.set(0, 0.04 - height * 0.5, BATERIA_JUDGE_Z);
   }

   setStyle(style) {
      const value = style === 'bateria' ? 1 : 0;
      this.shell.visible = value === 1;
      this.uniforms.uJudgeZ.value = value === 1 ? BATERIA_JUDGE_Z : JUDGE_Z;
      if (this.material.defines.BM_BATERIA === value) return;
      this.material.defines.BM_BATERIA = value;
      this.material.needsUpdate = true;
  }

  /**
   * Strike a drum. Also stamps the time, which drives the head's wobble and
   * the ripple: the last song time the renderer saw is close enough, since it
   * is at most one frame stale and the animation runs for a third of a second.
   */
  flashLane(lane, amount = 1) {
    const k = lane === 0 ? 'x' : lane === 1 ? 'y' : lane === 2 ? 'z' : 'w';
    this._laneHit[k] = Math.min(1.4, this._laneHit[k] + amount);
    this._laneHitT[k] = this._songTime;
    this._laneHitAmp[k] = Math.min(1, amount);
  }

  update(dt, songTime, scroll, beatUnits, pulse, bassPulse, energy, galera, curveAmp, curveTwist) {
    const u = this.uniforms;
    this._songTime = songTime;
    u.uSongTime.value = songTime;
    u.uScroll.value = scroll;
    u.uBeatUnits.value = beatUnits;
    u.uPulse.value = pulse;
    u.uBassPulse.value = bassPulse;
    u.uEnergy.value = energy;
    u.uGalera.value = galera;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    const decay = Math.exp(-dt * 7.5);
    const v = this._laneHit;
    v.x *= decay; v.y *= decay; v.z *= decay; v.w *= decay;
    u.uLaneHit.value.copy(v);
    u.uLaneHitT.value.copy(this._laneHitT);
    u.uLaneHitAmp.value.copy(this._laneHitAmp);
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
      this.shell.geometry.dispose();
      this.shellMaterial.dispose();
  }
}
