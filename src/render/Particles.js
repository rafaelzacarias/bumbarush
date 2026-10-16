import * as THREE from 'three';
import { BEND_CHUNK } from './shaders.js';

/**
 * ============================================================================
 *  PARTICLES — GPU-simulated. The CPU only writes spawn data.
 * ============================================================================
 *
 *  A "PERFECT" burst is 26 sparks. At 8 notes/sec that is 200 spawns a second.
 *  Simulating those on the CPU would mean 200 × N position writes per frame and
 *  a full buffer re-upload — the classic reason mobile rhythm games hitch on
 *  fever sections. Here every particle is a closed-form function of
 *  (spawnTime, origin, velocity, drag, gravity), so the vertex shader
 *  integrates it for free and JS writes ~16 floats once, at spawn.
 *
 *  Sparks are instanced quads, not THREE.Points. A point sprite is always an
 *  axis-aligned square, so it can never be stretched along the direction the
 *  particle is actually travelling — and an unstretched dot is exactly what
 *  made the old bursts read as confetti rather than as debris being thrown.
 *  Rotating gl_PointCoord inside the sprite was the cheaper option and it was
 *  tried first: it fails because a 9:1 streak then needs a sprite nine times
 *  longer than the streak is wide (nine times the fill, nearly all of it
 *  discarded) and gl_PointSize was already clamped to 44 px here, so the streak
 *  could never grow long enough to read as speed anyway. A quad covers only the
 *  streak's real footprint, which works out to *less* fill than the 44×44
 *  sprite it replaces.
 */

/** Corner offsets in [-1,1]: x runs across the streak, y runs along it. */
const QUAD = [-1, -1, 0, 1, -1, 0, 1, 1, 0, -1, 1, 0];
const QUAD_INDEX = [0, 1, 2, 0, 2, 3];

export class Sparks {
  constructor(theme, max = 2600) {
    this.max = max;
    this.head = 0;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this._dirtyLo2 = Infinity;
    this._dirtyHi2 = -1;
    this.budget = 1;

    const vTotal = max * 4;
    this.aSpawn = new Float32Array(vTotal).fill(-999);
    this.aOrigin = new Float32Array(vTotal * 3);
    this.aVel = new Float32Array(vTotal * 3);
    this.aColor = new Float32Array(vTotal * 3);
    this.aSeed = new Float32Array(vTotal * 3);   // wobble phase, wobble/flicker gain, kind
    this.aSize = new Float32Array(vTotal);
    this.aLife = new Float32Array(vTotal).fill(1);
    this.aGrav = new Float32Array(vTotal);

    const pos = new Float32Array(vTotal * 3);
    const idx = vTotal > 65535 ? new Uint32Array(max * 6) : new Uint16Array(max * 6);
    for (let i = 0; i < max; i++) {
      pos.set(QUAD, i * 12);
      const v0 = i * 4, i6 = i * 6;
      idx[i6] = v0 + QUAD_INDEX[0];
      idx[i6 + 1] = v0 + QUAD_INDEX[1];
      idx[i6 + 2] = v0 + QUAD_INDEX[2];
      idx[i6 + 3] = v0 + QUAD_INDEX[3];
      idx[i6 + 4] = v0 + QUAD_INDEX[4];
      idx[i6 + 5] = v0 + QUAD_INDEX[5];
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setIndex(new THREE.BufferAttribute(idx, 1));
    const dyn = (arr, size) => {
      const a = new THREE.Float32BufferAttribute(arr, size);
      a.setUsage(THREE.DynamicDrawUsage);
      return a;
    };
    geo.setAttribute('aOrigin', dyn(this.aOrigin, 3));
    geo.setAttribute('aVel', dyn(this.aVel, 3));
    geo.setAttribute('aColor', dyn(this.aColor, 3));
    geo.setAttribute('aSeed', dyn(this.aSeed, 3));
    geo.setAttribute('aSpawn', dyn(this.aSpawn, 1));
    geo.setAttribute('aSize', dyn(this.aSize, 1));
    geo.setAttribute('aLife', dyn(this.aLife, 1));
    geo.setAttribute('aGrav', dyn(this.aGrav, 1));
    geo.instanceCount = max;
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uSongTime: { value: 0 },
        uCurveAmp: { value: 3.2 },
        uCurveTwist: { value: 0 },
        uPixelRatio: { value: 1 },
        uCoolTint: { value: new THREE.Color(0xff2637) },
      },
      transparent: true,
      depthWrite: false,
      depthTest: true,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        ${BEND_CHUNK}
        attribute vec3 aOrigin;
        attribute vec3 aVel;
        attribute vec3 aColor;
        attribute vec3 aSeed;
        attribute float aSpawn;
        attribute float aSize;
        attribute float aLife;
        attribute float aGrav;
        uniform vec3 uCoolTint;
        varying vec3 vColor;
        varying vec2 vQuad;
        varying float vAlpha;
        varying float vAspect;

        // Exact solution of dv/dt = -k*v - g, which costs one exp() and buys a
        // genuinely believable arc. i is how much of the launch impulse has
        // been spent by time t; whatever gravity has added that drag has not
        // yet eaten falls out of (t - i). Two properties earn their keep here.
        // It degenerates to the schoolbook v0*t - g*t*t/2 as k goes to zero, so
        // the near-frictionless shards still look Newtonian; and it saturates
        // at a terminal speed of g/k, which is what stops the light embers
        // accelerating into the floor like gravel. The code this replaces faked
        // drag with a linear taper on velocity, so every particle in a burst
        // flew the same shape and the burst read as one object.
        vec3 bmTraj(float t, float k, float g){
          float e = exp(-k * t);
          float i = (1.0 - e) / k;
          vec3 p = aOrigin + aVel * i;
          p.y -= (g / k) * (t - i);
          // Convection wobble, ramped by t so it can never disturb the launch
          // direction. Jitter at age 0 reads as noise; jitter that grows as the
          // particle slows reads as hot air moving.
          float w = aSeed.y * 0.16 * t;
          p.x += sin(t * 8.7 + aSeed.x * 37.0) * w;
          p.z += cos(t * 7.1 + aSeed.y * 29.0) * w;
          // Hot debris does not tunnel through the road, it lands and skitters.
          // Clamped in track space, before the bend, because the bend lifts the
          // far end of the highway to y = 9.5 and a clamp applied afterwards
          // would pin every distant spark underneath the road surface.
          p.y = max(p.y, 0.018);
          return p;
        }

        void main(){
          float age = uSongTime - aSpawn;
          if (age < 0.0 || age >= aLife) {
            gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
            vColor = vec3(0.0); vQuad = vec2(0.0); vAlpha = 0.0; vAspect = 1.0;
            return;
          }
          float n = age / aLife;
          float kind = aSeed.z;                     // 0 = ember, 1 = shard

          // A small light shard has a huge area-to-mass ratio and stalls almost
          // at once; a lump of glowing debris carries. Same equation, one
          // coefficient, two completely different arcs inside one burst.
          // Both numbers were walked back from where they started: at k = 6.4
          // an ember only reached 0.54 units, a third of a lane, and the loft
          // read as a puff rather than a throw; at k = 1.55 the tail of the
          // shard speed distribution carried 12 units sideways, out over the
          // crowd and across the HUD. 4.4 and 2.4 keep the ember apex near a
          // full lane width and land the fastest shard just past the rail.
          float drag = mix(4.4, 2.4, kind);
          // Shutter time for the motion blur. A real interval, not a fudge: the
          // trailing end of the streak is where the particle genuinely was that
          // long ago, so drag, turbulence and the highway bend all curve the
          // streak for free and nothing has to be re-derived.
          float shutter = mix(0.020, 0.055, kind);

          vec3 pNow  = bmBend(bmTraj(age, drag, aGrav));
          vec3 pPrev = bmBend(bmTraj(max(age - shutter, 0.0), drag, aGrav));
          vec3 vn = (modelViewMatrix * vec4(pNow,  1.0)).xyz;
          vec3 vp = (modelViewMatrix * vec4(pPrev, 1.0)).xyz;

          // Width lives in world units, not pixels. The streak's length is the
          // distance the particle really covered, so its width has to be
          // measured in the same space or the aspect ratio would drift with the
          // viewport. 0.0125 puts the default aSize of 12 at ~0.30 units
          // across, matching the on-screen size of the point sprite this
          // replaces, measured at the judgment line on a 390x844 phone.
          float r = aSize * 0.0125 * (1.0 - n * mix(0.62, 0.30, kind));

          vec2 d = vn.xy - vp.xy;
          float dl = length(d);
          // A particle flying straight down the view axis has no screen-space
          // direction at all. Falling back to a fixed axis leaves it a dot,
          // which is the correct foreshortened answer, instead of letting
          // normalize() of near-zero flicker its orientation every frame.
          vec2 dir = dl > 1e-4 ? d / dl : vec2(0.0, 1.0);
          vec2 perp = vec2(-dir.y, dir.x);
          // Shards get their smear exaggerated, then the aspect is capped: past
          // about 9:1 a streak stops reading as speed and starts reading as a
          // scratch on the lens.
          float halfLen = r + min(dl * 0.5 * mix(1.0, 2.6, kind), r * 8.0);
          vec2 off = dir * (position.y * halfLen) + perp * (position.x * r);
          // Expanded in view space and projected afterwards: the quad is
          // camera-facing by construction, gets the perspective divide for
          // free, and keeps the exact depth the particle centre had, so sparks
          // still depth-test against the notes.
          gl_Position = projectionMatrix * vec4(vn.xy + off, vn.z, 1.0);
          vQuad = position.xy;
          vAspect = halfLen / max(r, 1e-4);

          // Temperature, not tint. A spark leaves the drum head white-hot,
          // passes through the boi's colour as it radiates, and dies as a dim
          // coal at the deep end of that colour. Shards are tiny so they shed
          // heat fast; embers hold it and are still glowing when they land.
          float heat = exp(-n * mix(3.2, 7.0, kind));
          vec3 cool = mix(aColor, uCoolTint, 0.78) * 0.5;
          vec3 col = mix(cool, aColor, smoothstep(0.0, 0.5, heat));
          col = mix(col, vec3(1.0, 0.95, 0.88), smoothstep(0.5, 0.97, heat));
          vColor = col;

          // ~7.5 Hz. Faster and 60 fps undersamples it into a strobe; slower
          // and it reads as a fade instead of as metal sparking.
          float flick = 1.0 + kind * 0.40 * sin(age * 47.0 + aSeed.x * 51.0);
          // A stretched particle smears the same energy over a longer
          // footprint, so it has to dim in proportion or the fastest sparks
          // become solid white bars and every PERFECT blows out the play area.
          vAlpha = pow(1.0 - n, 1.3) * mix(0.85, 1.35, kind) * flick / sqrt(vAspect);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform float uPixelRatio;
        varying vec3 vColor;
        varying vec2 vQuad;
        varying float vAlpha;
        varying float vAspect;
        void main(){
          // Capsule, measured in half-widths: rescale the long axis back into
          // circular units and the whole streak collapses to one
          // distance-to-segment, so a round cap on each end costs one max().
          vec2 q = vec2(vQuad.x, vQuad.y * vAspect);
          float capHalf = max(vAspect - 1.0, 0.0);
          float d = length(vec2(q.x, max(abs(q.y) - capHalf, 0.0)));
          if (d > 1.0) discard;
          float glow = 1.0 - d;
          // At dpr 1 a two-pixel core aliases into a dashed line as the streak
          // crawls across the pixel grid. Widening it below dpr 2 costs nothing
          // and stops the crawl.
          float sharp = mix(3.4, 7.0, clamp(uPixelRatio - 1.0, 0.0, 1.0));
          float core = pow(glow, sharp);
          // Motion blur piles energy up at the leading end. position.y = +1 is
          // the head, because dir points from the trailing sample toward the
          // current one.
          float head = 0.5 + 0.5 * smoothstep(-1.0, 1.0, vQuad.y);
          float a = (core * 0.9 + glow * glow * 0.22) * vAlpha * head;
          if (a < 0.003) discard;
          gl_FragColor = vec4(vColor * (0.30 + core * 1.5) * head, a);
        }
      `,
    });

    // Still called .points even though it is a Mesh now: Game.js adds
    // sparks.points to the scene, and renaming it would be a silent breakage at
    // a call site this file has no business reaching into.
    this.points = new THREE.Mesh(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 8;
    this.setTheme(theme);
  }

  setTheme(theme) {
    this.theme = theme;
    // The cool end of the temperature ramp is the boi's deepest colour, so
    // Garantido embers die into blood red and Caprichoso shards die into deep
    // blue. Cooling everything toward orange would be physically honest and
    // would also put a fire in the middle of the ice arena.
    this.mat.uniforms.uCoolTint.value.copy(theme.primary);
  }

  setBudget(scale) { this.budget = scale; }

  /**
   * @param {number} count particles requested (scaled by the quality budget)
   * @param {object} o { speed, spread, life, size, grav, color:THREE.Color, up }
   */
  burst(x, y, z, count, songTime, o = {}) {
    const n = Math.max(1, Math.round(count * this.budget));
    const col = o.color || this.theme.particle;
    const speed = o.speed ?? 6;
    const spread = o.spread ?? 1;
    const life = o.life ?? 0.72;
    const size = o.size ?? 12;
    const grav = o.grav ?? 9;
    const up = o.up ?? 1;

    for (let i = 0; i < n; i++) {
      const idx = this.head;
      const next = (idx + 1) % this.max;
      this.head = next;
      if (this._dirtyHi < 0) {
        this._dirtyLo = idx;
        this._dirtyHi = idx;
      } else if (idx === this._dirtyHi + 1) {
        this._dirtyHi = idx;
      } else if (this._dirtyHi2 < 0 && idx < this._dirtyLo) {
        this._dirtyLo2 = idx;
        this._dirtyHi2 = idx;
      } else if (this._dirtyHi2 >= 0 && idx === this._dirtyHi2 + 1) {
        this._dirtyHi2 = idx;
      } else {
        if (idx < this._dirtyLo) this._dirtyLo = idx;
        if (idx > this._dirtyHi) this._dirtyHi = idx;
      }

      // Every burst is two populations. Shards are the fast thin sparks struck
      // off the head; embers are the slow fat debris that loiters and cools.
      // One population with jittered parameters is what made the old bursts
      // read as a single puff — the eye needs two clearly different lifetimes
      // inside the same event before it will accept it as an impact.
      const shard = Math.random() < 0.58;
      const kind = shard ? 0.78 + Math.random() * 0.22 : Math.random() * 0.32;

      const a = Math.random() * Math.PI * 2;
      // Heavy-tailed speed. A uniform spread gives a fountain; a handful of
      // particles several times faster than the median is what makes a burst
      // read as something being thrown. The shard tail is 2.0 and not higher
      // because the drag integral saturates: anything past that puts the top
      // decile of shards clean off the highway and over the crowd.
      const sp = speed * (0.30 + Math.pow(Math.random(), 2.4) * (shard ? 2.0 : 1.4));
      // Shards rake low and flat along the road, embers loft and hang.
      const el = shard ? Math.pow(Math.random(), 2.0) * 0.9 : 0.5 + Math.random() * 1.5;

      const ox = x + (Math.random() - 0.5) * 0.35;
      const oy = y + Math.random() * 0.2;
      const oz = z + (Math.random() - 0.5) * 0.35;
      const vx = Math.cos(a) * sp * spread;
      const vy = el * sp * up;
      const vz = Math.sin(a) * sp * spread * 0.75;
      const tint = 0.72 + Math.random() * 0.55;
      const cr = col.r * tint, cg = col.g * tint, cb = col.b * tint;
      const s0 = Math.random(), s1 = Math.random();
      const sz = size * (shard ? 0.30 + Math.random() * 0.35 : 0.75 + Math.random() * 1.05);
      const lf = life * (shard ? 0.30 + Math.random() * 0.38 : 0.85 + Math.random() * 0.75);

      const v0 = idx * 4;
      for (let c = 0; c < 4; c++) {
        const v = v0 + c;
        const v3 = v * 3;
        this.aOrigin[v3] = ox;
        this.aOrigin[v3 + 1] = oy;
        this.aOrigin[v3 + 2] = oz;
        this.aVel[v3] = vx;
        this.aVel[v3 + 1] = vy;
        this.aVel[v3 + 2] = vz;
        this.aColor[v3] = cr;
        this.aColor[v3 + 1] = cg;
        this.aColor[v3 + 2] = cb;
        this.aSeed[v3] = s0;
        this.aSeed[v3 + 1] = s1;
        this.aSeed[v3 + 2] = kind;
        this.aSpawn[v] = songTime;
        this.aSize[v] = sz;
        this.aLife[v] = lf;
        this.aGrav[v] = grav;
      }
    }
  }

  /** Alias, so either verb works at a call site. */
  emit(x, y, z, count, songTime, o) { this.burst(x, y, z, count, songTime, o); }

  update(songTime, pixelRatio, curveAmp, curveTwist) {
    const u = this.mat.uniforms;
    u.uSongTime.value = songTime;
    u.uPixelRatio.value = pixelRatio;
    u.uCurveAmp.value = curveAmp;
    u.uCurveTwist.value = curveTwist;

    if (this._dirtyHi < 0) return;
    const lo = this._dirtyLo, hi = this._dirtyHi, n = hi - lo + 1;
    const lo2 = this._dirtyLo2, hi2 = this._dirtyHi2, n2 = hi2 >= lo2 ? hi2 - lo2 + 1 : 0;
    const mark = (attr, comps) => {
      if (attr.addUpdateRange) {
        attr.clearUpdateRanges();
        attr.addUpdateRange(lo * 4 * comps, n * 4 * comps);
        if (n2 > 0) attr.addUpdateRange(lo2 * 4 * comps, n2 * 4 * comps);
      }
      attr.needsUpdate = true;
    };
    const A = this.geo.attributes;
    mark(A.aOrigin, 3); mark(A.aVel, 3); mark(A.aColor, 3); mark(A.aSeed, 3);
    mark(A.aSpawn, 1); mark(A.aSize, 1); mark(A.aLife, 1); mark(A.aGrav, 1);
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this._dirtyLo2 = Infinity;
    this._dirtyHi2 = -1;
  }

  clear() {
    this.aSpawn.fill(-999);
    const attr = this.geo.attributes.aSpawn;
    if (attr.clearUpdateRanges) attr.clearUpdateRanges();
    attr.needsUpdate = true;
    this.head = 0;
    this._dirtyLo = Infinity;
    this._dirtyHi = -1;
    this._dirtyLo2 = Infinity;
    this._dirtyHi2 = -1;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}

/* ========================================================================== */
/*  AMBIENT DUST — embers (Garantido) / star dust (Caprichoso)                 */
/*  Zero CPU cost, ever: position is a pure function of time and a seed.       */
/*                                                                            */
/*  The job here is depth, not decoration. The old field was a 52-unit-wide    */
/*  slab of identical specks all drifting at the same rate, which the eye      */
/*  reads as a texture stuck to the lens rather than as air. Four things fix   */
/*  it and none of them cost a draw call: shape the field like the frustum     */
/*  instead of like a box, bias its density toward the horizon, give the motes */
/*  a heavy-tailed speed so they cannot move as one sheet, and let them lose   */
/*  saturation into the fog with distance.                                    */
/* ========================================================================== */

export class AmbientDust {
  constructor(theme, count = 900) {
    this.maxCount = count;
    const geo = new THREE.BufferGeometry();
    const pos = new Float32Array(count * 3);
    const seed = new Float32Array(count * 4);
    for (let i = 0; i < count; i++) {
      // Depth biased with a power curve. Uniform depth puts as many motes in
      // the ten units nearest the eye as in the ten nearest the horizon, and
      // the horizon is the only place the air is supposed to look thick.
      const depth = Math.pow(Math.random(), 0.62);
      // Keep the ember field ahead of the camera (which sits near z = +12), so
      // nothing ever drifts between the eye and the judgment line.
      pos[i * 3 + 2] = -4 - 86 * depth;
      // The frustum widens with distance. A constant-width slab is a corridor:
      // packed edge to edge up close, and a narrow column of specks in the
      // middle of the screen at the far end, which is exactly backwards.
      pos[i * 3] = (Math.random() - 0.5) * (22 + depth * 52);
      pos[i * 3 + 1] = Math.random() * 30;
      seed[i * 4] = Math.random();
      seed[i * 4 + 1] = Math.random();
      seed[i * 4 + 2] = Math.random();
      // Class, drawn per index rather than assigned by index range on purpose.
      // setBudget renders a prefix of this buffer, so anything laid out in
      // blocks would lose a whole class at the lowest quality tier.
      seed[i * 4 + 3] = Math.random();
    }
    geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
    geo.setAttribute('aSeed', new THREE.BufferAttribute(seed, 4));
    geo.boundingSphere = new THREE.Sphere(new THREE.Vector3(), 1e6);
    geo.setDrawRange(0, count);
    this.geo = geo;

    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: 1 },
        uColor: { value: theme.dust.clone() },
        uColor2: { value: theme.accent.clone() },
        uFog: { value: theme.fog.clone() },
        uRise: { value: theme.key === 'garantido' ? 1 : -1 },
        uSpeed: { value: theme.dustSpeed },
        uSize: { value: theme.dustSize },
        uGlint: { value: theme.key === 'caprichoso' ? 1 : 0.3 },
        uHype: { value: 0.5 },
      },
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
      vertexShader: /* glsl */ `
        attribute vec4 aSeed;
        // uTime is song time and reaches 240 s. It is highp here (the vertex
        // stage default) and is deliberately never referenced in the fragment
        // stage: a mediump copy over there would quantise 240 s into visible
        // steps and would also fail to link against this declaration.
        uniform highp float uTime;
        uniform float uPixelRatio, uRise, uSpeed, uSize, uHype, uGlint;
        uniform vec3 uColor, uColor2, uFog;
        varying vec3 vTint;
        varying float vAlpha, vNarrow, vGlintAmt, vSoft;
        void main(){
          // The top eighth of the class range is haze: big, dim, nearly static
          // puffs. They are what actually gives the arena air. Motes alone can
          // only ever say "there are specks in front of the camera", never
          // "the space between me and the horizon is full of something".
          float puff = step(0.88, aSeed.w);
          vec3 p = position;
          float t = uTime * uSpeed;

          // Squaring the speed seed gives a long tail: most motes barely move
          // and a few streak past. A uniform rate is what made the old field
          // drift as one rigid sheet.
          float vy = mix(0.55 + aSeed.y * aSeed.y * 3.8, 0.22, puff);
          float rise = mod(p.y + t * vy * uRise + 60.0, 30.0);
          p.y = rise;

          float ph = aSeed.x * 6.2831;
          // Two octaves that do not share a period. One sine is a pendulum and
          // the whole field visibly swings together; the second costs four ALU
          // and reads as turbulence.
          p.x += sin(t * (0.34 + aSeed.y * 0.6) + ph) * (0.9 + aSeed.y * 2.4)
               + sin(t * 1.55 + ph * 3.3) * 0.42;
          p.z += cos(t * 0.29 + ph * 1.9) * 1.6;

          vec4 mv = modelViewMatrix * vec4(p, 1.0);
          float dist = max(-mv.z, 1.0);
          float far = smoothstep(12.0, 78.0, dist);

          // Aerial perspective: a distant mote is seen through more air, so it
          // loses saturation toward the fog before it loses brightness.
          // Without it every mote sits on the same visual plane no matter how
          // small it happens to be drawn.
          vTint = mix(mix(uColor, uColor2, aSeed.z), uFog, far * 0.55);

          // Fade at BOTH ends of the 30-unit cycle. The old field only faded
          // at the top, so every mote popped into existence at the wrap.
          float band = smoothstep(0.0, 3.5, rise) * smoothstep(30.0, 9.0, rise);
          // Embers that drift within ~14 units of the eye turn into screen-wide
          // blurry discs and bury the track. Fade them out instead of clamping,
          // and start the haze puffs fading much further out since they are up
          // to seven times the size.
          float nearCull = smoothstep(mix(9.0, 20.0, puff), mix(22.0, 44.0, puff), dist);
          float tw = mix(0.58 + 0.42 * sin(uTime * (3.0 + aSeed.y * 7.0) + aSeed.z * 20.0), 1.0, puff);
          // Density has to climb toward the horizon or the arena reads as an
          // empty box with a lit floor, then roll off before the far plane so
          // there is never a hard edge of dust hanging in the sky.
          float depthGain = (0.6 + far) * (1.0 - smoothstep(88.0, 118.0, dist));

          vAlpha = tw * band * nearCull * depthGain * mix(0.16 + uHype * 0.30, 0.055, puff);
          // A mote moving fast should smear. Narrowing the across-axis of the
          // sprite is the only way a point sprite gets a direction at all.
          vNarrow = mix(clamp(1.0 - vy * 0.11, 0.42, 1.0), 1.0, puff);
          vGlintAmt = uGlint * (1.0 - puff) * step(0.72, aSeed.y);
          vSoft = puff;
          gl_PointSize = clamp(uSize * (0.85 + aSeed.y * 1.25) * mix(1.0, 7.0, puff)
                               * uPixelRatio * (90.0 / dist), 1.0, mix(13.0, 26.0, puff));
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        varying vec3 vTint;
        varying float vAlpha, vNarrow, vGlintAmt, vSoft;
        void main(){
          vec2 c0 = gl_PointCoord - 0.5;
          // Narrow the across-axis instead of stretching the along-axis. The
          // sprite is a fixed square, so scaling the long axis would push the
          // ellipse off the edge and clip it into a flat-topped capsule.
          vec2 c = vec2(c0.x / vNarrow, c0.y);
          float d = length(c) * 2.0;
          // The star arms below reach past the inscribed circle, so only the
          // motes that have no arms can take the cheap early out.
          if (d > 1.0 && vGlintAmt < 0.01) discard;
          float g = max(0.0, 1.0 - d);
          // A haze puff is all falloff and no core; a mote is the opposite.
          // That one contrast is the whole difference between smoke and spark
          // when both are four pixels across.
          float core = mix(pow(g, 2.6), g * g * 0.55, vSoft);
          float glint = pow(max(0.0, 1.0 - abs(c0.x) * 7.0), 3.0) * max(0.0, 1.0 - abs(c0.y) * 1.6)
                      + pow(max(0.0, 1.0 - abs(c0.y) * 7.0), 3.0) * max(0.0, 1.0 - abs(c0.x) * 1.6);
          float m = core + glint * vGlintAmt * 0.45;
          float a = m * vAlpha;
          if (a < 0.002) discard;
          gl_FragColor = vec4(vTint * (0.6 + core * 0.9), a);
        }
      `,
    });

    this.points = new THREE.Points(geo, this.mat);
    this.points.frustumCulled = false;
    this.points.renderOrder = 2;
  }

  setTheme(theme) {
    const u = this.mat.uniforms;
    u.uColor.value.copy(theme.dust);
    u.uColor2.value.copy(theme.accent);
    u.uFog.value.copy(theme.fog);
    u.uRise.value = theme.key === 'garantido' ? 1 : -1;
    u.uSpeed.value = theme.dustSpeed;
    u.uSize.value = theme.dustSize;
    // Caprichoso's field is star dust and wants the four-point glint;
    // Garantido's is burning debris, which does not diffract.
    u.uGlint.value = theme.key === 'caprichoso' ? 1 : 0.3;
  }

  setBudget(scale) {
    this.geo.setDrawRange(0, Math.max(60, Math.round(this.maxCount * scale)));
  }

  update(time, pixelRatio, hype) {
    this.mat.uniforms.uTime.value = time;
    this.mat.uniforms.uPixelRatio.value = pixelRatio;
    this.mat.uniforms.uHype.value = hype;
  }

  dispose() { this.geo.dispose(); this.mat.dispose(); }
}
