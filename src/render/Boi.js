import * as THREE from 'three';
import { HORIZON_LIFT } from './layout.js';
import { MODELS, TOON_CHUNK } from './toon.js';

/**
 * The festival ox at the end of the road: Motocar's own Garantido and Caprichoso,
 * baked with their stage into one mesh each by tools/motocar/bake-boi.mjs, which
 * also explains the attributes. Painted flat, danced entirely in the vertex shader.
 *
 * Model space is world units with +z toward the player.
 */
const ROOT_Z = -90;

/** Light and shade as linear multipliers of the paint. */
const LOOKS = {
  garantido: { uKey: [0.88, 0.85, 0.80], uShade: [0.42, 0.33, 0.40] },
  caprichoso: { uKey: [0.88, 0.90, 0.94], uShade: [0.32, 0.40, 0.62] },
};

const VERT = /* glsl */ `
attribute vec4 aColor;
attribute vec4 aRig;
uniform highp vec3 uRoot, uNeck, uEar, uEye;
uniform highp float uSpan, uBeat, uHype, uUnison, uPulse;
varying vec3 vPaint;
varying vec3 vN;
varying float vOpen;
varying float vGloss;

const float PI = 3.14159265, TURN_Z = 1.4;

void rot(inout vec2 a, float t){ float c = cos(t), s = sin(t); a = vec2(a.x * c - a.y * s, a.x * s + a.y * c); }
/* -1..1 over two beats, landing on each beat rather than gliding through it */
float step2(float b){ float s = cos(PI * b); return s * (1.5 - 0.5 * s * s); }
/* the boi shows one flank, then the other, every eight beats */
float turnAt(float b){ float s = sin(PI * (b - 1.0) / 8.0); return 0.74 * s * (1.9 - 0.9 * s * s); }

void main(){
  vec3 p = position * uSpan, n = normal;
  float head = aRig.x, cloth = max(aRig.y, 0.0), leg = max(-aRig.y, 0.0), side = aRig.z, bend = aRig.w;
  vPaint = aColor.rgb;
  vGloss = step(0.501, aColor.a);
  vOpen = (aColor.a - vGloss * 0.502) * 2.008;

  if (bend >= 0.0) {
    float amp = 0.5 + 0.5 * uHype + 0.3 * uUnison;
    float up = 0.5 - 0.5 * cos(2.0 * PI * uBeat);
    float air = up * uUnison;
    float lean = step2(uBeat), late = step2(uBeat - 0.2);

    if (head > 0.99) {
      // On the head, cloth is an eyelid: half shut, and he blinks every eight beats.
      float blink = 1.0 - smoothstep(0.05, 0.2, abs(fract((uBeat + 1.5) * 0.125) - 0.5) * 8.0);
      vec3 q = p - uEye;
      rot(q.zy, -(0.26 + 0.8 * blink) * cloth);
      p = q + uEye;
      cloth = 0.0;

      if (bend > 0.0) {
        float f = fract(uBeat * 0.5 + 0.25 * side) * 2.0;
        float flick = (0.26 * late * side + 0.45 * exp(-5.0 * f) * sin(f * 14.0)) * amp - 0.5 * air;
        vec2 root = vec2(side * uEar.x, uEar.y), e = p.xy - root;
        float t = -side * 0.6 * flick * smoothstep(0.0, 0.4, bend);
        rot(e, t); rot(n.xy, t);
        p.xy = e + root;
      }
    }

    float turn = turnAt(uBeat - 0.45 * cloth) * (1.0 - 0.6 * uUnison);

    if (head > 0.0) {
      float bar = fract(uBeat * 0.25) * 4.0;
      float toss = smoothstep(2.5, 3.1, bar) * (1.0 - smoothstep(3.35, 4.0, bar));
      float bow = 0.04 + 0.12 * (1.0 - up) - 0.24 * toss + uUnison * mix(0.18, -0.24, up);
      vec3 q = p - uNeck;
      float pitch = bow * amp * head, roll = -0.15 * late * amp * head, yaw = -0.60 * turn * head;
      rot(q.zy, -pitch); rot(n.zy, -pitch);
      rot(q.xy, roll); rot(n.xy, roll);
      rot(q.zx, yaw); rot(n.zx, yaw);
      p = q + uNeck;
    }

    if (cloth > 0.0) {
      float w = cloth * cloth;
      float around = atan(p.x, p.z + 1.5);
      p.x += (late - lean) * 0.7 * amp * w;
      p.xz *= 1.0 + w * (0.05 * (1.0 - up) * amp + 0.13 * air + 0.035 * side * (0.5 + 0.5 * sin(PI * uBeat + side * 17.0)));
      p.y += w * 0.28 * amp * (0.5 + 0.5 * sin(around * 5.0 + PI * uBeat));
    }

    // Two to the side, two back: the foot without the weight lifts, and lands on the beat.
    float lift = max(0.0, -side * sin(PI * uBeat)) * amp;
    p += vec3(side * 0.45 * lift, 1.25 * lift + 0.6 * air, 0.35 * lift) * leg;
    p.z += 1.3 * lift * bend * step(0.001, leg);

    p.y *= 1.0 + amp * (0.045 * up - 0.03);
    p.z -= TURN_Z;
    rot(p.zx, turn); rot(n.zx, turn);
    p.z += TURN_Z;
    p.x += lean * amp * (0.25 * (1.0 - leg) + 0.062 * p.y);
    p.y += air * 2.1 * (1.0 - 0.45 * cloth);
  } else if (side != 0.0) {
    // bulbs round the stage: odd and even ones take turns
    float on = step(0.5, fract(floor(uBeat) * 0.5 + 0.25 + 0.25 * side));
    vPaint *= mix(vec3(0.72, 0.48, 0.22), vec3(0.92 + 0.08 * uPulse), on);
  }
  // A landscape phone has little sky between the score bar and the road.
  p *= mix(1.0, 0.72, smoothstep(1.85, 2.1, projectionMatrix[1][1] / projectionMatrix[0][0]));
  vN = n;
  gl_Position = projectionMatrix * viewMatrix * vec4(p + uRoot, 1.0);
}
`;

const FRAG = /* glsl */ `
uniform vec3 uKey, uShade;
varying vec3 vPaint;
varying vec3 vN;
varying float vOpen;
varying float vGloss;
${TOON_CHUNK}

void main(){
  vec3 n = normalize(vN);
  // His own shadow falls in the same flat tone as his shaded side.
  vec3 key = mix(uShade, uKey, toonStep(vOpen - 0.45));
  vec3 col = toonLit(vPaint, n, 1.0, key, uShade);
  float shine = toonStep(dot(n, vec3(-0.280, 0.347, 0.895)) - 0.955) * step(0.5, vGloss);
  col = mix(col, vec3(1.0, 0.98, 0.94), 0.8 * shine);
  // Lines and bulbs are flat, and take no more ink.
  gl_FragColor = vOpen < 0.004 ? vec4(vPaint, 0.0) : vec4(col, 1.0);
}
`;

export class Boi {
  constructor(theme) {
    const vec = () => ({ value: new THREE.Vector3() });
    this.uniforms = {
      uRoot: { value: new THREE.Vector3(0, HORIZON_LIFT, ROOT_Z) },
      uBeat: { value: 0 },
      uHype: { value: 0.5 },
      uUnison: { value: 0 },
      uPulse: { value: 0 },
      uSpan: { value: 1 },
      uNeck: vec(), uEar: vec(), uEye: vec(), uKey: vec(), uShade: vec(),
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms, vertexShader: VERT, fragmentShader: FRAG,
    });
    this.mesh = new THREE.Mesh(undefined, this.material);
    this.mesh.frustumCulled = false;
    this.mesh.matrixAutoUpdate = false;
    // First of all, so the depth test spares the costly backdrop pixels behind it.
    this.mesh.renderOrder = -11;
    this.setTheme(theme);
  }

  setTheme(theme) {
    const key = LOOKS[theme.key] ? theme.key : 'garantido';
    const model = MODELS[`boi-${key}`];
    const u = this.uniforms;
    u.uKey.value.fromArray(LOOKS[key].uKey);
    u.uShade.value.fromArray(LOOKS[key].uShade);
    if (!model || model === this.mesh.geometry) return;
    this.mesh.geometry.dispose();   // only the one on stage stays on the GPU
    this.mesh.geometry = model;
    const { span, neck, ear, eye } = model.userData;
    u.uSpan.value = span;
    u.uNeck.value.fromArray(neck);
    u.uEar.value.fromArray(ear);
    u.uEye.value.fromArray(eye);
  }

  update(songTime, hype, beatPulse, beat, unison, curveAmp, curveTwist) {
    const u = this.uniforms;
    // Same bend as BEND_CHUNK at d = 1: everything past BEND_RANGE moves as one.
    u.uRoot.value.set(
      Math.sin(2.6 + curveTwist) * curveAmp,
      HORIZON_LIFT + Math.sin(7 - songTime * 1.2) * 0.45,
      ROOT_Z,
    );
    // The whole dance repeats every 16 beats, so the wrap is seamless.
    u.uBeat.value = beat % 16;
    u.uHype.value = hype;
    u.uPulse.value = beatPulse;
    u.uUnison.value = unison;
  }

  /** One small draw on every tier; nothing to scale down. */
  setQuality() {}

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}
