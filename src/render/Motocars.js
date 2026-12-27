import * as THREE from 'three';
import { bendCPU, highwayWidth } from './layout.js';
import { HUE, INK, MODELS, TEXTURES, TOON_CHUNK, glsl } from './toon.js';

/**
 * Two motocars from Motocar Parintins on the strip of floor beside the road: Garantido's on the left, Caprichoso's
 * on the right. The home one parades: it comes down from the stage towards the player, bouncing on the beat, leaves
 * past the camera and comes round again after a pause. The rival's stands still, further up, its rider waiting.
 *
 * One mesh, one draw. The vertex shader turns the wheels and rocks the body; where each one stands is worked out here.
 */
const X = 4.74, SIZE = 1.13, HALF = 0.94;
const FLOOR_Y = -0.05;                       // the arena floor lies at -0.06
const START_Z = -76, END_Z = 15;
const DRIVE = 40, PAUSE = 24;                // beats
const PARKED_Z = -27, PARKED_TURN = 0.34;
const WELD_X = highwayWidth(4) * 0.5, FREE_X = 5.6;
/** Share of the road's bend that the floor still has at X, see ArenaFloor. */
const HOLD = (() => { const t = (X - WELD_X) / (FREE_X - WELD_X); return 1 - t * t * (3 - 2 * t); })();

const smooth = (a, b, x) => { const t = Math.min(1, Math.max(0, (x - a) / (b - a))); return t * t * (3 - 2 * t); };

export class Motocars {
  constructor(theme) {
    const model = MODELS['motocar-pair'], { scale, middle, rig } = model.userData;
    this.rig = rig;
    this.geo = model;
    this.tex = TEXTURES['motocar-paint'];
    const f = (v) => v.toFixed(5), v3 = (v) => `vec3(${v.map(f).join(', ')})`;
    this.mat = new THREE.ShaderMaterial({
      uniforms: {
        tMap: { value: this.tex },
        uPlace: { value: [new THREE.Vector4(), new THREE.Vector4()] },   // x, y, z, slope of the floor
        uPose: { value: [new THREE.Vector4(), new THREE.Vector4()] },    // way to go, spin of the wheels, wheelie, hop
        uBody: { value: [new THREE.Vector4(), new THREE.Vector4()] },    // sink, roll, handlebar, wind
        uTime: { value: 0 },
      },
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec4 aPart;
        uniform highp vec4 uPlace[2], uPose[2], uBody[2];
        uniform highp float uTime;
        varying vec4 vColor;
        flat varying vec3 vPaint;
        varying vec3 vNormalW;
        varying highp vec2 vUv;
        varying vec3 vKind;
        vec2 turn(vec2 p, float a){ float c = cos(a), s = sin(a); return vec2(p.x * c - p.y * s, p.x * s + p.y * c); }
        void main(){
          int side = int(aPart.x + 0.5);
          vec4 place = uPlace[side], pose = uPose[side], body = uBody[side];
          float group = aPart.y, wind = aPart.z / 255.0;
          highp vec3 p = position * ${scale.toExponential(6)} + ${v3(middle)};
          vec3 n = normal;

          if (group > 1.5 && group < 3.5) {
            vec2 hub = group < 2.5 ? vec2(${rig.front.map(f).join(', ')}) : vec2(${rig.rear.map(f).join(', ')});
            p.yz = turn(p.yz - hub, pose.y) + hub;
            n.yz = turn(n.yz, pose.y);
          }
          if (group > 0.5 && group < 2.5) {
            // The front wheel and everything around it turns with the handlebar, about its raked axis.
            const vec2 head = vec2(${rig.steer.map(f).join(', ')});
            p.yz = turn(p.yz - head, ${f(rig.rake)});
            n.yz = turn(n.yz, ${f(rig.rake)});
            p.xz = turn(p.xz, -body.z);
            n.xz = turn(n.xz, -body.z);
            p.yz = turn(p.yz, -${f(rig.rake)}) + head;
            n.yz = turn(n.yz, -${f(rig.rake)});
          }
          if (group < 1.5 || (group > 3.5 && group < 5.5)) {
            // On its springs: the body sinks at the back and rolls, the rider answers a little later.
            float back = smoothstep(1.1, -0.9, p.z), rider = step(abs(group - 4.0), 0.5);
            p.y -= body.x * back;
            p.xy = turn(p.xy - vec2(0.0, 0.4), body.y * mix(1.0, -0.8, rider * smoothstep(0.9, 1.6, p.y))) + vec2(0.0, 0.4);
            p.z += rider * smoothstep(0.95, 1.7, p.y) * body.x * 1.1;
            // Feathers, flags and hair.
            float w = uTime * 7.0 + p.y * 5.0 + p.x * 4.0;
            p += vec3(sin(w) * 0.5, sin(w * 0.8) * 0.15, -0.6 - 0.4 * sin(w * 1.3)) * wind * body.w;
          }
          // A wheelie turns on the back axle.
          const vec2 axle = vec2(${rig.rear.map(f).join(', ')});
          if (group < 5.5) {
            p.yz = turn(p.yz - axle, -pose.z) + axle;
            n.yz = turn(n.yz, -pose.z);
            p.y += pose.w;
          }

          p.yz = turn(p.yz, place.w);
          n.yz = turn(n.yz, place.w);
          p.xz = turn(p.xz, -pose.x);
          n.xz = turn(n.xz, -pose.x);
          p = p * ${f(SIZE)} + place.xyz;

          vColor = color;
          vPaint = color.rgb;
          vNormalW = n;
          vUv = uv;
          vKind.xy = vec2(1.0 - step(0.5, abs(aPart.w - 1.0)), step(1.5, aPart.w));
          vec4 mv = viewMatrix * vec4(p, 1.0);
          // Full lines would bury it in ink once it is small.
          vKind.z = mix(1.0, 0.10, smoothstep(13.0, 27.0, -mv.z));
          gl_Position = projectionMatrix * mv;
          if (place.y < -50.0) gl_Position = vec4(0.0, 0.0, 2.0, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D tMap;
        varying vec4 vColor;
        flat varying vec3 vPaint;
        varying vec3 vNormalW;
        varying highp vec2 vUv;
        varying vec3 vKind;
        ${TOON_CHUNK}
        void main(){
          vec3 paint = texture2D(tMap, vUv).rgb;
          vec3 c = vPaint * mix(vec3(1.0), paint, vKind.x);
          c = toonLit(c, normalize(vNormalW), vColor.a, vec3(1.06, 1.03, 0.98), vec3(0.44, 0.44, 0.56));
          c = mix(c, vPaint, vKind.y);
          gl_FragColor = vec4(max(c, ${glsl(INK)}), vKind.z);
        }
      `,
      vertexColors: true,
    });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = -2;
    this.home = 0;
    this.setTheme(theme);
  }

  setTheme(theme) { this.home = theme.key === 'garantido' ? 0 : 1; }

  /** Stands a motocar on the floor at z, leaning with the climb of the bend. */
  _stand(side, z, songTime, curveAmp, curveTwist) {
    const x = side ? X : -X;
    const a = bendCPU(x, FLOOR_Y, z, curveAmp, curveTwist, songTime), b = bendCPU(x, FLOOR_Y, z + 1.6, curveAmp, curveTwist, songTime);
    const climb = (a.y - b.y) * HOLD / 1.6, drift = (a.x - b.x) * HOLD / 1.6;
    // A strong bend squeezes the strip: keep clear of the road, whatever happens to the floor.
    const out = side ? 1 : -1, clear = WELD_X + out * (a.x - x) + HALF;
    const at = Math.max(X + out * (a.x - x) * HOLD, clear);
    this.mat.uniforms.uPlace.value[side].set(out * at, FLOOR_Y + (a.y - FLOOR_Y) * HOLD, z, Math.atan(climb));
    return -Math.atan(drift);
  }

  update(songTime, hype, beatPulse, beat, unison, curveAmp, curveTwist) {
    const u = this.mat.uniforms, home = this.home, away = 1 - home;
    u.uTime.value = songTime;

    const lap = DRIVE + PAUSE, at = ((beat % lap) + lap) % lap, z = START_Z + (END_Z - START_Z) * at / DRIVE;
    const way = this._stand(home, z, songTime, curveAmp, curveTwist);
    if (at > DRIVE) u.uPlace.value[home].y = -99;
    const f = beat - Math.floor(beat), bump = Math.sin(Math.PI * Math.min(1, f * 1.6)), swing = Math.sin(beat * Math.PI);
    const wild = smooth(0.62, 0.86, Math.max(hype, unison));
    // Twice on the way down, for two bars, the front wheel goes up; in between it hops with the drums.
    const show = Math.max(smooth(11, 12, at) * smooth(18, 17, at), smooth(24, 25, at) * smooth(31, 30, at));
    const wheelie = wild * show * (0.44 + 0.07 * bump);
    const hop = wild * (1 - show) * (0.05 + 0.10 * Math.max(hype, unison)) * bump;
    u.uPose.value[home].set(way + swing * 0.035, z / (this.rig.rear[0] * SIZE), wheelie, hop);
    u.uBody.value[home].set((1 - bump) * 0.05 * (0.5 + hype * 0.5), swing * 0.045, -swing * 0.10, 0.22);

    const turn = this._stand(away, PARKED_Z, songTime, curveAmp, curveTwist);
    u.uPose.value[away].set(turn + (away ? -PARKED_TURN : PARKED_TURN), 0.4, 0, 0);
    u.uBody.value[away].set(0, 0, away ? 0.30 : -0.30, 0.03);
  }

  /** Cheap enough to look the same on every tier. */
  setQuality() {}

  dispose() {
    this.geo.dispose();
    this.tex.dispose();
    this.mat.dispose();
  }
}
