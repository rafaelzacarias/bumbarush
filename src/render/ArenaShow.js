import * as THREE from 'three';
import { GLARE, HUE, TOON_CHUNK, glsl } from './toon.js';
import { ROOF } from './ArenaStands.js';
import { EYE_Y, EYE_Z } from './ArenaBackdrop.js';

/**
 * The light show, in one draw: beams from the roofs, the towers and behind the stage, fireworks over it and
 * spark fountains at its foot. Everything is a flat shape with hard steps, as painted as the rest of the scene.
 * The sky part hangs between the sky and the cut-outs of the stage, which hide it by depth.
 */
const BEAM = 0, SHELL = 1, JET = 2;
const FAR_D = 164, FRONT_D = 150;

/** A point given in view tangents, pushed out to the stage. */
const hang = (x, y, d = FAR_D) => [x * d, EYE_Y + y * d, EYE_Z - d];

function build() {
  const pos = [], card = [], arm = [], kind = [], idx = [];
  /** `a` resting angle from vertical, `len` and `wide` in metres, `tone` 0 team, 1 cream, 2 gold. */
  const add = (p, k, a, len, wide, tone, side) => {
    const n = pos.length / 3, i = n / 4;
    for (let c = 0; c < 4; c++) {
      pos.push(...p);
      card.push((c & 1) * 2 - 1, c >> 1, a, i);
      arm.push(len, wide);
      kind.push(k, tone, side);
    }
    idx.push(n, n + 1, n + 3, n, n + 3, n + 2);
  };
  for (const s of [-1, 1]) {
    add(hang(s * 0.07, 0.14), BEAM, s * 0.40, 74, 8.0, 2, s);
    add(hang(s * 0.16, 0.10), BEAM, s * 0.12, 80, 8.0, 0, s);
    add(hang(s * 0.27, 0.06), BEAM, s * -0.24, 84, 7.5, 1, s);
    add(hang(s * 0.33, 0.33), BEAM, s * -1.05, 46, 6.0, 1, s);
    // Moving heads under the leading edge of the roof, aimed down into the bowl.
    for (const z of [-38, -57, -76]) add([s * (ROOF.x - 0.6), ROOF.y - 0.6, z], BEAM, s * (-2.42 - (z + 57) * 0.006), 21, 3.2, 0, s);
    add(hang(s * 0.20, 0.36), SHELL, 0, 9, 9, s < 0 ? 0 : 2, s);
    add(hang(s * 0.33, 0.27), SHELL, 0, 8, 8, 0, s);
    add(hang(s * 0.128, 0.012, FRONT_D), JET, 0, 30, 10, 2, s);
    add(hang(s * 0.215, 0.012, FRONT_D), JET, 0, 36, 10, 0, s);
  }
  add(hang(0, 0.40), SHELL, 0, 10, 10, 2, 0);
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('aCard', new THREE.Float32BufferAttribute(card, 4));
  g.setAttribute('aArm', new THREE.Float32BufferAttribute(arm, 2));
  g.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 3));
  g.setIndex(idx);
  return g;
}

export class ArenaShow {
  constructor() {
    this.material = new THREE.ShaderMaterial({
      ...GLARE,
      uniforms: {
        uSwing: { value: 0 }, uDrive: { value: 0.5 }, uBeat: { value: 0 }, uBeatPos: { value: 0 },
        uMySide: { value: -1 }, uSpread: { value: 1 },
      },
      side: THREE.DoubleSide,
      vertexShader: /* glsl */ `
        attribute vec4 aCard;
        attribute vec2 aArm;
        attribute vec3 aKind;
        uniform float uSwing, uDrive, uBeat, uMySide, uSpread;
        uniform highp float uBeatPos;
        varying highp vec3 vP;       // across, along, width there
        varying vec4 vCol;
        varying highp vec2 vPhase;   // beats since it went off, seed
        flat varying int vKind;
        float hash(float n){ return fract(sin(n * 12.9898) * 43758.5453); }
        void main(){
          vKind = int(aKind.x + 0.5);
          float home = aKind.z == 0.0 ? 1.0 : step(0.0, aKind.z * uMySide);
          vec3 team = position.x < 0.0 ? ${glsl(0xff3a2a)} : ${glsl(0x2f8bff)};
          vec3 tint = aKind.y < 0.5 ? team : aKind.y < 1.5 ? ${glsl(HUE.cream)} : ${glsl(HUE.gold)};
          highp vec3 at = position;
          if (position.z < -120.0) at.x *= uSpread;
          vec4 mv = modelViewMatrix * vec4(at, 1.0);
          vPhase = vec2(0.0);
          float power;
          if (vKind == ${BEAM}) {
            float roof = step(-120.0, position.z);
            float a = aCard.z + uSwing * aKind.z * mix(0.22, 0.13, roof) * (mod(aCard.w, 2.0) < 0.5 ? 1.0 : -0.7);
            vec2 dir = vec2(sin(a), cos(a));
            float w = mix(0.35, aArm.y, aCard.y) * 0.5;
            mv.xy += dir * aCard.y * aArm.x + vec2(dir.y, -dir.x) * aCard.x * w;
            // Offset and width travel separately: their ratio hides the diagonal of the trapezoid.
            vP = vec3(aCard.x * w, aCard.y, w);
            power = (0.30 + 0.10 * uDrive + 0.06 * uBeat) * mix(0.6, 1.0, home) * mix(1.0, 0.20, roof);
          } else if (vKind == ${SHELL}) {
            // One goes off every other beat, somewhere else each time.
            highp float turn = uBeatPos * 0.125 + aCard.w * 0.37;
            highp float n = floor(turn), t = (turn - n) * 8.0;
            float seed = hash(n * 3.1 + aCard.w);
            float show = step(seed, 0.15 + uDrive * 1.1 - (1.0 - home) * 0.35);
            float s = aArm.x * (0.75 + 0.5 * hash(seed * 71.0));
            mv.xy += vec2(hash(seed * 37.0) - 0.5, (hash(seed * 53.0) - 0.5) * 0.7) * 16.0;
            mv.xy += vec2(aCard.x, aCard.y * 2.0 - 1.0) * s * show * step(t, 2.6);
            vP = vec3(aCard.x, aCard.y * 2.0 - 1.0, 1.0);
            vPhase = vec2(t, seed);
            power = 0.78;
          } else {
            float push = clamp(uDrive * 1.4 - 0.45, 0.0, 1.0) * home * (0.65 + 0.35 * uBeat);
            mv.xy += vec2(aCard.x * aArm.y * 0.5, aCard.y * aArm.x);
            vP = vec3(aCard.x, aCard.y, push);
            vPhase = vec2(uBeatPos, aCard.w);
            power = 0.55 * step(0.02, push);
          }
          vCol = vec4(tint, power);
          gl_Position = projectionMatrix * mv;
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        varying highp vec3 vP;
        varying vec4 vCol;
        varying highp vec2 vPhase;
        flat varying int vKind;
        ${TOON_CHUNK}
        void main(){
          vec3 c = vCol.rgb;
          float a = 0.0;
          if (vKind == ${BEAM}) {
            float x = abs(vP.x / vP.z), y = vP.y;
            // Bright core in a wider shaft; both end in three flat steps.
            a = 0.62 * toonStep(0.98 - x) + 0.38 * toonStep(0.46 - x);
            a *= 0.34 + 0.33 * toonStep(0.80 - y) + 0.33 * toonStep(0.52 - y);
          } else if (vKind == ${SHELL}) {
            float r = length(vP.xy), t = vPhase.x;
            float open = 1.0 - exp(-t * 2.6), fade = clamp((t - 0.9) / 1.6, 0.0, 1.0);
            for (int i = 0; i < 2; i++) {
              float reach = open * (i == 0 ? 0.96 : 0.58), n = i == 0 ? 14.0 : 9.0;
              float g = (atan(vP.y, vP.x) / 6.28319 + vPhase.y) * n + float(i) * 0.5;
              float off = abs(fract(g) - 0.5) / n * 6.28319 * r;
              float along = r / max(reach, 0.01), tail = mix(0.30, 0.97, fade);
              float thick = mix(0.006, 0.034, smoothstep(tail, 0.95, along)) * (1.0 - 0.6 * fade);
              float ray = toonStep(thick - off) * step(tail, along) * toonStep(1.0 - along);
              a = max(a, ray * (i == 0 ? 1.0 : 0.85));
              if (i == 1) c = mix(c, ${glsl(HUE.cream)}, ray);
            }
            a = max(a, toonStep(0.13 * (1.0 - t * 3.0) - r));
          } else {
            float x = vP.x, y = vP.y;
            float lane = floor((x / (0.18 + 0.82 * y) * 0.5 + 0.5) * 5.0);
            float f = x / (0.18 + 0.82 * y) * 2.5 + 2.5 - lane - 0.5;
            float h = fract(lane * 0.618 + vPhase.y * 0.37);
            float dash = fract(y * (2.0 + h) * 1.6 - vPhase.x * (2.0 + h * 1.5) + h * 7.0);
            a = toonStep(0.40 * (1.0 - dash) - abs(f)) * step(dash, 0.62) * step(abs(x), 0.18 + 0.82 * y) * toonStep((0.72 + 0.28 * h) * vP.z - y);
            c = mix(${glsl(HUE.cream)}, c, step(0.35, y));
          }
          gl_FragColor = vec4(c * a * vCol.a, 1.0);
        }
      `,
    });
    this.mesh = new THREE.Mesh(build(), this.material);
    this.mesh.frustumCulled = false;
    this.mesh.renderOrder = 1;   // over the crowd, under the notes
    this.mesh.onBeforeRender = (_r, _s, camera) => { this.material.uniforms.uSpread.value = Math.min(1, 0.55 + camera.aspect * 0.4); };
  }

  setTheme(theme) { this.material.uniforms.uMySide.value = theme.key === 'caprichoso' ? 1 : -1; }

  update(swing, drive, beatPulse, beat) {
    const u = this.material.uniforms;
    u.uSwing.value = swing;
    u.uDrive.value = drive;
    u.uBeat.value = beatPulse;
    u.uBeatPos.value = beat % 512;
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
  }
}