/**
 * Bakes the galera: Motocar's own people, posed by its own rig, into one sprite atlas (public/models/people-crowd.webp).
 *
 * The atlas holds paint by numbers instead of colours, so src/render/ArenaCrowd.js can dress every seat differently:
 *   R  first colour of the outfit      G  skin      B  second colour (cloth, teeth, cards)
 *   R and G together  gold             nothing      ink and dark hair
 * Coverage is in alpha. Every single fan has the lines of the ink pass drawn around it; the clusters seen from afar have none.
 *
 *   node tools/motocar/bake-people.mjs [preview.png]
 */
import fs from 'node:fs';
import { withMotocar } from './host.mjs';
import { writeImage } from './pack.mjs';

const { atlas, preview } = await withMotocar((page) => page.evaluate(async () => {
  const THREE = await import('/@id/three');
  await import('/src/gfx/toon.ts');
  const { CLIP_LIST } = await import('/src/actors/people/clips.ts');
  const { Pose, RIG, J } = await import('/src/actors/people/rig.ts');

  /* ------------------------------------------------------------- poses */

  const legs = (p, w = 0.12) => { p.foot(1, w, RIG.ankleY, 0.03, 0, 12); p.foot(-1, -w, RIG.ankleY, -0.03, 0, 14); };
  const both = (p, fn) => { fn(1); fn(-1); };
  const lean = (p, x = 0, twist = 0) => { p.hips(x, -0.016, 0, 0, twist, x * 90); p.spine(-1, twist, -x * 100); p.head(-3, -twist, x * 60); legs(p); };
  const jump = (p, air = 0.1, x = 0) => {
    p.hips(x, air, 0, -2, 0, x * 60); p.spine(-3, 0, -x * 80); p.head(-8, 0, x * 60);
    p.foot(1, 0.13, RIG.ankleY + air * 1.1, -0.04, 24, 12, 0.25); p.foot(-1, -0.13, RIG.ankleY + air, -0.07, 28, 12, 0.25);
  };
  const seat = (p, w = 0.13) => {
    p.hips(0, RIG.seat - RIG.hipY, 0, -8);
    p.foot(1, w, RIG.ankleY - RIG.bench, 0.38, 0, 8, 0.1); p.foot(-1, -w, RIG.ankleY - RIG.bench, 0.35, 0, 8, 0.1);
  };
  const JOY = [1.3, 1, 0.7, 1], GLAD = [1, 0.8, 0.3, 1], CALM = [0, 0.15, 0, 0.8];
  const POSES = {
    idle(p) { lean(p, 0.03, 6); p.arm(1, 14, 4, 42, 30); p.arm(-1, 12, 2, 24, 12); p.face = GLAD; },
    hips(p) {
      lean(p, -0.03, -5);
      both(p, (s) => p.reach(s, [s * 0.205, 0.985, -0.015], [s, -0.05, -0.55], [-s * 0.25, -0.5, 0.85], [-s, -0.2, -0.15], 20)); p.face = GLAD;
    },
    armsUp(p) { jump(p, 0.11); p.arm(1, 158, 8, 16, -75, 0, 10); p.arm(-1, 152, 10, 22, -75, 0, 10); p.face = JOY; },
    punch(p) {
      jump(p, 0.07, 0.02); p.arm(-1, 168, 8, 10, -75, 0, 95);
      p.reach(1, [0.33, 1.2, 0.2], [0.8, -0.7, -0.3], [0.05, 0.8, 0.5], [-0.9, 0.1, 0.2], 90); p.face = JOY;
    },
    clapLow(p) { lean(p, 0.02, 4); both(p, (s) => p.reach(s, [s * 0.055, 1.2, 0.27], [s, -0.7, -0.1], [-s * 0.15, 0.9, 0.35], [-s, 0, 0.1], 6)); p.face = GLAD; },
    clapHigh(p) { jump(p, 0.06); both(p, (s) => p.reach(s, [s * 0.06, 1.8, 0.02], [s, 0.4, 0.1], [-s * 0.1, 1, 0], [-s, 0, 0.1], 6)); p.face = JOY; },
    flagLow(p) { lean(p, 0.03, 5); p.reach(-1, [-0.27, 1.36, 0.2], [-0.8, -0.8, -0.1], [0.3, 0.2, 1], [0.9, 0.2, -0.1], 105); p.arm(1, 13, 4, 40, 30); p.face = GLAD; },
    flagHigh(p) { jump(p, 0.07, 0.02); p.reach(-1, [-0.3, 1.62, 0.12], [-0.9, -0.5, 0.1], [0.3, 0.2, 1], [0.9, 0.2, -0.1], 105); p.arm(1, 150, 8, 24, -75, 0, 15); p.face = JOY; },
    cardLow(p) { lean(p, 0, 0); both(p, (s) => p.reach(s, [s * 0.25, 1.13, 0.27], [s, -0.8, -0.2], [-s * 0.4, 0.5, 0.6], [0, 0, 1], 50)); p.face = GLAD; },
    cardHigh(p) { lean(p, 0, 0); both(p, (s) => p.reach(s, [s * 0.27, 1.7, 0.12], [s, -0.1, 0.2], [-s * 0.2, 0.95, 0.1], [0, 0, 1], 60)); p.face = JOY; },
    phoneLow(p) {
      lean(p, 0.02, 0); p.reach(-1, [-0.12, 1.42, 0.33], [-0.8, -0.8, 0], [0.25, 0.9, 0.15], [0.1, 0.05, -1], 34);
      p.reach(1, [0.1, 1.38, 0.31], [0.8, -0.8, 0], [-0.35, 0.85, 0.2], [0, 0.1, -1], 30); p.face = GLAD;
    },
    phoneHigh(p) { lean(p, 0.03, 4); p.reach(-1, [-0.25, 1.72, 0.18], [-0.9, -0.3, 0], [0.1, 1, 0.1], [0.1, 0.05, -1], 34); p.arm(1, 152, 8, 24, -75, 0, 12); p.face = JOY; },
    danceA(p) {
      lean(p, 0.05, 10); p.reach(1, [0.36, 1.42, 0.2], [1, -0.6, -0.2], [0.1, 0.9, 0.2], [-0.2, -0.1, 1], 40);
      p.reach(-1, [-0.33, 1.12, 0.2], [-1, -0.6, -0.2], [-0.1, 0.9, 0.2], [0.2, -0.1, 1], 40); p.face = GLAD;
    },
    danceB(p) { jump(p, 0.05, -0.02); p.arm(1, 146, 10, 40, -80, 0, 20); p.arm(-1, 142, 10, 44, -80, 0, 20); p.face = JOY; },
    fanLow(p) { lean(p, 0.02, 5); p.reach(-1, [-0.2, 1.13, 0.27], [-0.8, -0.8, -0.2], [0.1, 0.9, 0.3], [0, 0, 1], 80); p.arm(1, 13, 4, 40, 30); p.face = GLAD; },
    fanHigh(p) { jump(p, 0.05); both(p, (s) => p.reach(s, [s * 0.34, 1.58, 0.14], [s, -0.6, 0.1], [s * 0.25, 0.95, 0.1], [0, 0, 1], 80)); p.face = JOY; },
    sitKnees(p) { seat(p); p.spine(13); p.head(-6, 8); both(p, (s) => p.reach(s, [s * 0.135, 0.2, 0.25], [s, -0.2, -0.4], [-s * 0.2, -0.25, 1], [0, -1, -0.1], 24, true)); p.face = CALM; },
    sitCrossed(p) {
      seat(p, 0.15); p.spine(4); p.head(2, -6);
      p.reach(1, [-0.075, 1.145, 0.175], [0.7, -0.8, 0.1], [-1, 0.22, -0.25], [0, -0.1, -1], 18);
      p.reach(-1, [0.07, 1.105, 0.155], [-0.7, -0.8, 0.1], [1, 0.3, -0.15], [0, -0.1, -1], 30); p.face = [0, -0.1, -0.2, 0.75];
    },
    sitChin(p) {
      seat(p, 0.16); p.spine(20, 0, -4); p.head(4, 0, 6);
      p.reach(1, [0.055, 1.37, 0.15], [0.7, -1, 0.3], [-0.1, 0.9, 0], [0, 0, -1], 70);
      p.reach(-1, [-0.13, 0.2, 0.25], [-1, -0.2, -0.4], [0.3, -0.25, 1], [0, -1, -0.1], 24, true); p.face = [0, -0.2, 0.1, 0.7];
    },
    sitLap(p) { seat(p, 0.1); p.spine(5); p.head(3, 10); both(p, (s) => p.reach(s, [s * 0.05, 0.2, 0.2], [s, -0.3, -0.3], [-s * 0.7, -0.2, 0.7], [0, -1, 0], 30, true)); p.face = CALM; },
  };
  const CLIP = {};
  for (const [name, pose] of Object.entries(POSES)) CLIP[name] = CLIP_LIST.push({ dur: 1, pose }) - 1;
  // The clip count is written into the shader, so the poses go in before it is built.
  const { createPeople } = await import('/src/actors/people/index.ts');
  const { design } = await import('/src/actors/people/looks.ts');
  const { P } = await import('/src/actors/people/parts.ts');

  const people = createPeople('ultra');
  people.clip = (p) => p.bakeClip;
  people.phase = () => 0.5;
  const mat = people.mats.main, compile = mat.onBeforeCompile;
  mat.onBeforeCompile = (sh) => {
    compile(sh);
    const swap = (from, to) => {
      if (!sh.fragmentShader.includes(from)) throw new Error(`people shader changed: ${from}`);
      sh.fragmentShader = sh.fragmentShader.replaceAll(from, to);
    };
    swap('const vec3 GOLD = vec3(1., .54, .012), WHITE = vec3(.92, .88, .8)', 'const vec3 GOLD = vec3(1., 1., 0.), WHITE = vec3(0., 0., .9)');
    swap('vec3(.745, .136, .102)', 'skin * .55');
    swap('vec3(.202, .0137, .0116)', 'vec3(.02, 0., 0.)');
    swap('vec3(.88, .86, .82)', 'vec3(0., 0., .9)');
    swap('paintPeople(diffuseColor.rgb);', `paintPeople(diffuseColor.rgb);
      { vec3 c = diffuseColor.rgb; float g = min(c.r, min(c.g, c.b)); diffuseColor.rgb = vec3(c.rg - g, c.b); }`);
    swap('vec3 toonLight = toonLighting( normal );', `
      vec3 toonLight = vec3(mix(.40, 1., toonStep(dot(normal, vec3(-.30, .66, .69)) - .22)) * mix(.62, 1., toonStep(toonOcclusion - .42)));`);
    // Caps, head bands and feathers in the first colour, whatever the shirt is.
    const was = sh.vertexShader;
    sh.vertexShader = was.replace('vec3 c = vec3(accent, shirt,', 'vec3 c = vec3(16711680., shirt,');
    if (was === sh.vertexShader) throw new Error('people shader changed: accent');
  };

  /* ------------------------------------------------------------- props */

  const RED = [1, 0, 0], SKIN = [0, 1, 0], WHITE = [0, 0, 1], GOLD = [1, 1, 0], DARK = [0.02, 0.02, 0.02];
  const propMat = new THREE.ShaderMaterial({
    side: THREE.DoubleSide, vertexColors: true,
    vertexShader: 'varying vec3 vC; void main(){ vC = color; gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.); }',
    fragmentShader: 'varying vec3 vC; void main(){ gl_FragColor = vec4(vC, 1.); }',
  });
  class Props {
    constructor() { this.pos = []; this.col = []; this.m = new THREE.Matrix4(); }
    at(x, y, z, turn = 0, tilt = 0) { this.m.makeRotationFromEuler(new THREE.Euler(tilt, 0, turn, 'YXZ')).setPosition(x, y, z); return this; }
    poly(pts, c, z = 0) {
      const v = pts.map(([x, y, w = 0]) => new THREE.Vector3(x, y, z + w).applyMatrix4(this.m));
      const flat = THREE.ShapeUtils.triangulateShape(pts.map(([x, y]) => new THREE.Vector2(x, y)), []);
      for (const t of flat) for (const i of t) { this.pos.push(...v[i]); this.col.push(...c); }
      return this;
    }
    mesh() {
      const g = new THREE.BufferGeometry();
      g.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
      g.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
      return new THREE.Mesh(g, propMat);
    }
  }
  const dim = (c, k) => c.map((v) => v * k);
  const ring = (r, n = 20) => Array.from({ length: n }, (_, i) => [Math.cos(i / n * 6.2832) * r, Math.sin(i / n * 6.2832) * r]);
  const heart = (r) => Array.from({ length: 36 }, (_, i) => {
    const t = i / 36 * 6.2832;
    return [r * 0.92 * Math.sin(t) ** 3, r * (0.80 * Math.cos(t) - 0.31 * Math.cos(2 * t) - 0.12 * Math.cos(3 * t) - 0.05 * Math.cos(4 * t) + 0.06)];
  });
  const star = (r) => Array.from({ length: 10 }, (_, i) => { const a = i / 10 * 6.2832, q = i % 2 ? r * 0.45 : r; return [Math.sin(a) * q, Math.cos(a) * q]; });
  const crest = (side, r) => (side ? star(r) : heart(r));
  /** A feather growing along +y: vane, a darker half and a tip. */
  const plume = (b, long, wide, c, tip, z) => {
    const half = (s) => [[0, 0], ...[[0.25, 0.62], [0.5, 0.95], [0.72, 1], [0.88, 0.72], [0.97, 0.3]].map(([t, w]) => [s * wide * w, long * t]), [0, long]];
    b.poly(half(-1), c, z).poly(half(1), dim(c, 0.45), z);
    b.poly([[-wide * 0.92, long * 0.76], [-wide * 0.66, long * 0.9], [0, long], [wide * 0.66, long * 0.9], [wide * 0.92, long * 0.76], [0, long * 0.68]], tip, z + 0.004);
  };
  const spray = (b, [x, y, z], a0, a1, n, long, wide, tilt = 0) => {
    for (let i = 0; i < n; i++) {
      const a = a0 + (a1 - a0) * (i / (n - 1)), odd = i % 2;
      b.at(x, y, z - Math.abs(i - (n - 1) / 2) * 0.004 - odd * 0.02, a, tilt);
      plume(b, long * (odd ? 0.9 : 1), wide, odd ? WHITE : RED, odd ? RED : GOLD, 0);
    }
  };
  /** Palm of one hand, in the frame of the figure. */
  function palm(name, s) {
    const p = new Pose();
    p.reset(); POSES[name](p);
    const j = s > 0 ? J.armL : J.armR, sh = new THREE.Vector3(s * RIG.shX, RIG.shY, RIG.shZ);
    const wrist = sh.clone().add(new THREE.Vector3(s * (RIG.upper + RIG.fore), 0, 0)), elbow = sh.clone().add(new THREE.Vector3(s * RIG.upper, 0, 0));
    const v = wrist.clone().add(new THREE.Vector3(s * 0.062, -0.02, 0));
    const turn = (q, c) => v.sub(c).applyQuaternion(q).add(c);
    turn(p.q[j + 2], wrist); turn(p.q[j + 1], elbow); turn(p.q[j], sh);
    turn(p.q[J.spine], new THREE.Vector3(0, RIG.spineY, 0)); turn(p.q[J.pelvis], new THREE.Vector3(0, RIG.hipY, 0));
    return v.add(p.root);
  }
  const PROP = {
    flag(b, pose, side, up) {
      const h = palm(pose, -1), a = up ? -0.10 : -0.30, long = up ? 0.62 : 0.66;
      b.at(h.x, h.y, h.z, a);
      b.poly([[-0.011, -0.12], [0.011, -0.12], [0.009, long], [-0.009, long]], dim(GOLD, 0.4), 0.01);
      const w = 0.52, t = long - 0.02, k = 0.34, wave = (u) => 0.03 * Math.sin(u * 6 + (up ? 2.6 : 0));
      const strip = (y0, y1, c, z) => { for (let i = 0; i < 6; i++) { const u = i / 6, v = (i + 1) / 6; b.poly([[u * w, t - y1 * k + wave(u)], [v * w, t - y1 * k + wave(v)], [v * w, t - y0 * k + wave(v)], [u * w, t - y0 * k + wave(u)]], dim(c, i === 2 || i === 3 ? 0.55 : 1), z); } };
      strip(0, 1, RED, 0.012); strip(0, 0.13, GOLD, 0.014); strip(0.87, 1, GOLD, 0.014);
      const o = new THREE.Vector3(w * 0.5, t - k * 0.5 + wave(0.5), 0).applyMatrix4(b.m);
      b.at(o.x, o.y, o.z, a).poly(crest(side, 0.105), WHITE, 0.018);
    },
    card(b, pose, side, up) {
      const l = palm(pose, 1), r = palm(pose, -1);
      b.at((l.x + r.x) / 2, (l.y + r.y) / 2 + (up ? 0.17 : 0.06), Math.max(l.z, r.z) + (up ? 0.1 : 0.16), 0, up ? 0.12 : -0.2);
      b.poly([[-0.31, -0.2], [0.31, -0.2], [0.31, 0.2], [-0.31, 0.2]], WHITE);
    },
    phone(b, pose) {
      const h = palm(pose, -1);
      b.at(h.x + 0.01, h.y + 0.055, h.z + 0.03, -0.06);
      b.poly([[-0.056, -0.09], [0.056, -0.09], [0.056, 0.09], [-0.056, 0.09]], DARK).poly([[-0.044, -0.074], [0.044, -0.074], [0.044, 0.074], [-0.044, 0.074]], WHITE, 0.004);
    },
    cocar(b, pose, side, up) {
      const y = up ? 1.66 : 1.6;
      spray(b, [0, y, -0.13], 1.42, -1.42, 13, 0.44, 0.062);
    },
    fan(b, pose, side, up) {
      for (const s of up ? [1, -1] : [-1]) {
        const h = palm(pose, s);
        spray(b, [h.x, h.y - 0.02, h.z + 0.05], 0.95 - s * (up ? 0.25 : 0), -0.95 - s * (up ? 0.25 : 0), 9, 0.32, 0.05);
        b.at(h.x, h.y - 0.02, h.z + 0.075).poly(ring(0.045), GOLD);
      }
    },
  };

  /* ------------------------------------------------------------- casting */

  const bit = (d, name, on) => {
    const k = P[name] < 24 ? 'lo' : 'hi', b = 1 << (P[name] % 24);
    d[k] = on ? d[k] | b : d[k] & ~b;
  };
  const HATS = ['cap', 'brim', 'brimBack', 'band', 'feathers', 'straw', 'helmet', 'flower'];
  const HAIR = ['hairShort', 'hairBuzz', 'hairCurly', 'hairSleek', 'bun', 'pony', 'hairLong', 'braids', 'hairBob', 'hairSides'];
  const LEGS = ['pants', 'ankles', 'shorts', 'legs', 'skirt'];
  const STYLE = {
    short: ['hairShort'], buzz: ['hairBuzz'], curly: ['hairCurly'], long: ['hairSleek', 'hairLong'], bun: ['hairSleek', 'bun'], pony: ['hairSleek', 'pony'],
    braids: ['hairSleek', 'braids'], bob: ['hairBob'], bald: [], sides: ['hairSides'],
  };
  const hex = ([r, g, b]) => (Math.round(r * 255) << 16) | (Math.round(g * 255) << 8) | Math.round(b * 255);
  const NIGHT = hex([0.01, 0.01, 0.17]), BROWN = hex([0, 0.36, 0]), JET = 0x060606, GREY = hex([0, 0, 0.62]);
  /**
   * her, hair style, hat, white shirt, pattern of the shirt (2 crest, 1 hoops, 9 vest top, 11 chest band, 6 yoke, 0 plain),
   * bottom, beard, weight. The seed settles the rest.
   */
  function cast(side, [her, hair, hat, pale, pattern, bottom, beard = 0, fat = 0.15, tone = JET], seed) {
    const team = side ? 'caprichoso' : 'garantido', d = design({ seed, team, kind: her ? 'woman' : 'man' });
    for (const n of [...HATS, ...HAIR, ...LEGS, 'apron', 'camera', 'backpack', 'cane', 'pompoms', 'flag', 'box', 'phone', 'glasses', 'shades', 'collar', 'longSleeve', 'moustache']) bit(d, n, false);
    bit(d, 'rib', true); bit(d, 'ears', hair !== 'bob'); bit(d, 'sleeve', pattern !== 9);
    const under = hat && hat !== 'band' && hat !== 'feathers';
    if (under) {
      if (hair === 'long' || hair === 'braids') bit(d, hair === 'long' ? 'hairLong' : 'braids', true);
      if (hair === 'pony' || hair === 'bun') bit(d, 'pony', true);
      if (hair !== 'bald') bit(d, 'hairBuzz', true);
      bit(d, 'cap', true); bit(d, hat === 'back' ? 'brimBack' : 'brim', true);
    } else for (const n of STYLE[hair]) bit(d, n, true);
    if (hat === 'band' || hat === 'feathers') bit(d, 'band', true);
    if (hat === 'feathers') bit(d, 'feathers', true);
    for (const n of bottom === 'skirt' ? ['skirt', 'legs'] : bottom === 'jeans' ? ['pants', 'ankles'] : ['shorts', 'legs']) bit(d, n, true);
    if (her) bit(d, 'earrings', true);
    Object.assign(d, {
      scale: her ? 0.97 : 1.01, fem: her ? 0.95 : 0.05, fat, legs: 1, arms: 1, head: 1.2, shoulder: her ? -0.027 : 0,
      skinLit: hex(SKIN), hairLit: tone, shirt: hex(pale ? WHITE : RED), accent: hex(pale ? RED : WHITE), shoe: hex(WHITE),
      lower: bottom === 'jeans' ? NIGHT : bottom === 'dark' ? JET : hex(pale || bottom === 'skirt' ? RED : WHITE),
      face: (her ? 11 : 0) + 256 * beard + 65536 * (her ? 7 : 5) + 1048576 * +(!hat && hair !== 'long' && hair !== 'bun' && hair !== 'pony'),
      cloth: pattern + 512 * (side ? 2 : 1) + 4096 * +(hat === 'back'),
    });
    return d;
  }

  /** Two people for each prop on each side, in the order of the constants in ArenaCrowd.js. */
  const ROLES = [['idle', 'armsUp'], ['clapLow', 'clapHigh'], ['flagLow', 'flagHigh', 'flag'], ['cardLow', 'cardHigh', 'card'], ['phoneLow', 'phoneHigh', 'phone'], ['danceA', 'danceB', 'cocar'], ['hips', 'punch'], ['fanLow', 'fanHigh', 'fan']];
  const LOOKS = [
    [[0, 'curly', 0, 0, 2, 'shorts', 0], [1, 'long', 'band', 1, 2, 'jeans']],
    [[1, 'pony', 'cap', 0, 11, 'skirt'], [0, 'short', 0, 1, 2, 'dark', 12, 0.5]],
    [[0, 'short', 'cap', 1, 2, 'jeans', 4], [1, 'curly', 'band', 0, 9, 'shorts', 0, 0.3, BROWN]],
    [[1, 'bob', 0, 0, 2, 'jeans'], [0, 'buzz', 'back', 1, 1, 'shorts', 7, 0.3]],
    [[0, 'short', 'feathers', 0, 9, 'dark', 0], [1, 'bun', 0, 1, 2, 'skirt', 0, 0.2, BROWN]],
    [[1, 'long', 'band', 0, 9, 'skirt'], [0, 'long', 'band', 0, 9, 'shorts']],
    [[0, 'bald', 0, 0, 1, 'jeans', 12, 0.6], [1, 'braids', 'feathers', 1, 2, 'shorts']],
    [[1, 'long', 'feathers', 1, 9, 'skirt', 0, 0.15, BROWN], [1, 'curly', 'band', 0, 2, 'shorts', 0, 0.5]],
  ];
  const SITS = ['sitKnees', 'sitCrossed', 'sitChin', 'sitLap'];
  const SITTERS = [
    [0, 'curly', 0, 0, 2, 'jeans'], [1, 'long', 'band', 1, 2, 'jeans'], [0, 'short', 'cap', 0, 11, 'dark', 12, 0.5], [1, 'bun', 0, 0, 2, 'skirt', 0, 0.3, BROWN],
    [1, 'curly', 0, 1, 11, 'shorts'], [0, 'sides', 0, 1, 2, 'jeans', 0, 0.6, GREY], [1, 'pony', 'cap', 0, 1, 'jeans'], [0, 'buzz', 'back', 0, 9, 'shorts', 4],
  ];

  /* ------------------------------------------------------------- camera */

  const W = 2048, H = 1424, SS = 5;
  const renderer = new THREE.WebGLRenderer({ antialias: false });
  renderer.toneMapping = THREE.NoToneMapping;
  const scene = new THREE.Scene();
  scene.add(people.group);
  const camera = new THREE.OrthographicCamera(-1, 1, 1, -1, 1, 20);
  const ctx = { time: 0, dt: 0, camera, player: new THREE.Vector3(0, 0, 50), playerVel: new THREE.Vector3(), hour: 20, night: 0, rain: 0, wind: 0.3, festival: 0, quality: 'ultra' };
  const inkMat = new THREE.ShaderMaterial({
    depthTest: false, depthWrite: false, blending: THREE.NoBlending,
    uniforms: { tC: { value: null }, tD: { value: null }, uPx: { value: new THREE.Vector2() }, uInk: { value: 1 }, uWide: { value: 1 } },
    vertexShader: 'varying vec2 vUv; void main(){ vUv = uv; gl_Position = vec4(position.xy, 0., 1.); }',
    fragmentShader: `
      uniform sampler2D tC, tD; uniform vec2 uPx; uniform float uInk, uWide; varying vec2 vUv;
      float at(vec2 o) { return 19. * texture2D(tD, vUv + o * uPx).r; }
      vec3 disp(vec3 c) { return mix(c * 12.92, 1.055 * pow(max(c, 1e-5), vec3(1. / 2.4)) - .055, step(.0031308, c)); }
      void main() {
        vec4 c = texture2D(tC, vUv);
        float d = at(vec2(0.)), near = d, line = 0.;
        for (int i = 0; i < 16; i++) {
          float a = float(i) * .3927; vec2 o = vec2(cos(a), sin(a));
          float e = at(o * uWide), f = at(o * uWide * .5), g = at(-o * uWide * .5);
          near = min(near, e);
          // Something stands in front: a fold shallower than this is not worth a line.
          line = max(line, max(step(.05, d - e), step(.03, d - f) * step(.03, (d - f) - (g - d))));
        }
        float cover = max(c.a, step(near, 18.9));
        gl_FragColor = vec4(disp(clamp(c.rgb, 0., 1.)) * (1. - line * uInk) * step(.5, c.a), mix(c.a, cover, step(.01, uInk)));
      }`,
  });
  const screen = new THREE.Mesh(new THREE.PlaneGeometry(2, 2), inkMat);
  screen.frustumCulled = false;
  const flat = new THREE.OrthographicCamera(-1, 1, 1, -1, 0, 1);
  const out = new Uint8ClampedArray(W * H * 4);

  /** Averages a supersampled, premultiplied picture into the atlas. `up` says whether its first row is the lowest. */
  function shrink(src, w, h, x0, y0, up, steps) {
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const s = [0, 0, 0, 0];
      for (let j = 0; j < SS; j++) for (let i = 0; i < SS; i++) {
        const row = up ? h * SS - 1 - (y * SS + j) : y * SS + j, o = (row * w * SS + x * SS + i) * 4;
        for (let k = 0; k < 4; k++) s[k] += src[o + k];
      }
      // A few steps are plenty for an edge, and few enough colours for a palette: half the file.
      const o = ((y0 + y) * W + x0 + x) * 4, a = s[3], cover = Math.round((a / (SS * SS) / 255) * steps);
      for (let k = 0; k < 3; k++) out[o + k] = cover ? Math.round(Math.round((s[k] * steps) / a) * 255 / steps) : 0;
      out[o + 3] = Math.round(cover * 255 / steps);
    }
  }

  /** Draws some people into the cell at (x, y); `box` is what it shows, in metres: middle, foot, width, height. */
  function shoot(list, x, y, w, h, [cx, foot, bw, bh], ink) {
    for (const p of [...people.list]) people.remove(p);
    const extras = [];
    for (const f of list) {
      const p = people.spawn({ seed: f.seed, kind: 'man', team: null });
      p.dress(f.d, f.seed);
      p.bakeClip = CLIP[f.pose];
      p.pos.set(f.x ?? 0, f.y ?? 0, f.z ?? 0);
      p.heading = f.turn;
      if (f.prop) {
        const b = new Props();
        PROP[f.prop](b, f.pose, f.side, f.up);
        const m = b.mesh();
        m.scale.setScalar(f.d.scale); m.position.copy(p.pos); m.rotation.y = f.turn;
        scene.add(m); extras.push(m);
      }
    }
    const pitch = 0.2, mid = foot + bh / 2;
    camera.left = -bw / 2; camera.right = bw / 2; camera.top = bh / 2; camera.bottom = -bh / 2;
    camera.position.set(cx, mid + Math.sin(pitch) * 9, Math.cos(pitch) * 9);
    camera.lookAt(cx, mid, 0);
    camera.updateProjectionMatrix();
    people.update(ctx);
    const rt = new THREE.WebGLRenderTarget(w * SS, h * SS, { type: THREE.HalfFloatType, depthTexture: new THREE.DepthTexture(w * SS, h * SS, THREE.FloatType), magFilter: THREE.NearestFilter, minFilter: THREE.NearestFilter });
    const done = new THREE.WebGLRenderTarget(w * SS, h * SS, { depthBuffer: false });
    renderer.setClearColor(0, 0);
    renderer.setRenderTarget(rt); renderer.clear(); renderer.render(scene, camera);
    const u = inkMat.uniforms;
    u.tC.value = rt.texture; u.tD.value = rt.depthTexture; u.uPx.value.set(1 / (w * SS), 1 / (h * SS)); u.uInk.value = ink ? 1 : 0; u.uWide.value = Math.max(ink * SS, 1);
    renderer.setRenderTarget(done); renderer.render(screen, flat);
    const px = new Uint8Array(w * h * SS * SS * 4);
    renderer.readRenderTargetPixels(done, 0, 0, w * SS, h * SS, px);
    renderer.setRenderTarget(null);
    rt.depthTexture.dispose(); rt.dispose(); done.dispose();
    for (const m of extras) { scene.remove(m); m.geometry.dispose(); }
    // A clean border keeps neighbouring cells out of each other's mipmaps.
    for (let j = 0; j < h * SS; j++) for (let i = 0; i < w * SS; i++) if (i < 2 * SS || j < 2 * SS || i >= (w - 2) * SS || j >= (h - 2) * SS) px.fill(0, (j * w * SS + i) * 4, (j * w * SS + i) * 4 + 4);
    shrink(px, w, h, x, y, true, ink ? 6 : 3);
  }

  const TURN = 0.42;
  const fan = (side, prop, who, up, o = {}) => {
    const [low, high, thing] = ROLES[prop];
    return { d: cast(side, LOOKS[prop][who], 11 + prop * 7 + who * 3), seed: 5 + prop * 2 + who, pose: up ? high : low, prop: thing, up, side, turn: TURN * (who ? 0.7 : 1), ...o };
  };
  for (const side of [0, 1]) for (const up of [0, 1]) for (let i = 0; i < 16; i++) {
    shoot([fan(side, i >> 1, i & 1, up)], i * 128, (side * 2 + up) * 192, 128, 192, [0, 0.30, 1.36, 2.04], 2.1);
  }
  // Clusters: four behind, five in front, all of one mind.
  const PACKS = [[0, 1, 6, 0, 6, 1, 7, 0, 1], [3, 3, 3, 3, 3, 0, 3, 3, 3], [2, 7, 0, 2, 0, 5, 2, 0, 7], [4, 0, 4, 1, 4, 0, 4, 0, 4]];
  const spot = (k, i) => (k < 4 ? { x: (k - 1.5) * 0.92 + 0.08 * ((i + k) % 3 - 1), y: 0.62, z: -1.6 } : { x: (k - 6) * 0.9 + 0.08 * ((i * k) % 3 - 1), y: 0, z: 0 });
  for (const up of [0, 1]) for (let i = 0; i < 16; i++) {
    const who = PACKS[i >> 2];
    shoot(who.map((prop, k) => fan(i & 1, prop, (k + (i >> 1)) & 1, up && (k * 5 + (i >> 1)) % 7 ? 1 : 0, spot(k, i >> 1))), i * 128, 768 + up * 80, 128, 80, [0, 0.42, 4.6, 2.875], 0);
  }
  const sitter = (side, k, o = {}) => ({ d: cast(side, SITTERS[k % 8], 71 + k * 3), seed: 40 + k, pose: SITS[(k + (k >> 2)) % 4], side, turn: TURN * (k % 3 ? 1 : 0.6), ...o });
  for (let i = 0; i < 16; i++) shoot([sitter(i >> 3, i & 7)], i * 128, 928, 128, 128, [0.03, 0.12, 1.36, 1.36], 2.1);
  for (let i = 0; i < 16; i++) shoot([0, 1, 2, 3, 4, 5, 6, 7, 8].map((k) => sitter(i & 1, k * 3 + (i >> 1), spot(k, i >> 1))), i * 128, 1056, 128, 80, [0, 0.10, 4.6, 2.875], 0);

  /* ------------------------------------------------------------- the big flags, painted flat */

  const css = ([r, g, b], k = 1) => `rgb(${r * 255 * k | 0},${g * 255 * k | 0},${b * 255 * k | 0})`;
  function paint(x, y, w, h, draw) {
    const cv = new OffscreenCanvas(w * SS, h * SS), c = cv.getContext('2d');
    c.scale(SS, SS); c.lineJoin = c.lineCap = 'round';
    draw(c);
    const px = c.getImageData(0, 0, w * SS, h * SS).data;
    for (let i = 0; i < px.length; i += 4) for (let k = 0; k < 3; k++) px[i + k] = px[i + k] * px[i + 3] / 255;
    shrink(px, w, h, x, y, false, 6);
  }
  const trace = (c, pts, close = true) => { c.beginPath(); pts.forEach(([x, y], i) => (i ? c.lineTo(x, y) : c.moveTo(x, y))); if (close) c.closePath(); };
  const FLAG = { w: 384, h: 288, x0: 26, len: 340, top: 34, tall: 176 };
  const flap = (u, v) => [FLAG.x0 + u * FLAG.len, FLAG.top + v * FLAG.tall + Math.sin(u * 7.4 + 0.5) * 15 * Math.min(1, u * 4) + u * 6];
  const band = (v0, v1, u0 = 0, u1 = 1) => {
    const n = 40, at = (i) => u0 + (u1 - u0) * i / n;
    return [...Array.from({ length: n + 1 }, (_, i) => flap(at(i), v0)), ...Array.from({ length: n + 1 }, (_, i) => flap(at(n - i), v1))];
  };
  const sew = (pts, r, cx = 0.5, cy = 0.5) => pts.map(([x, y]) => flap(cx + x * r / FLAG.len, cy - y * r / FLAG.tall));
  for (const side of [0, 1]) for (const kind of [0, 1]) paint((side * 2 + kind) * 384, 1136, 384, 288, (c) => {
    const cloth = kind ? WHITE : RED, mark = kind ? RED : WHITE;
    trace(c, [[17, 8], [24, 8], [24, 286], [17, 286]]); c.lineWidth = 7; c.strokeStyle = '#000'; c.stroke(); c.fillStyle = css(GOLD, 0.8); c.fill();
    trace(c, band(0, 1)); c.lineWidth = 9; c.stroke(); c.fillStyle = css(cloth); c.fill();
    if (kind) { c.fillStyle = css(RED); trace(c, band(0.09, 0.27)); c.fill(); trace(c, band(0.73, 0.91)); c.fill(); }
    // Every trough of the wave is one flat patch of shade.
    c.save(); trace(c, band(0, 1)); c.clip();
    c.globalCompositeOperation = 'multiply'; c.fillStyle = 'rgb(168,168,168)';
    for (const [a, b] of [[0.10, 0.30], [0.94, 1.0], [0.52, 0.72]]) { trace(c, [...band(0, 1, a, b)].map(([x, y], i) => [x + (i > 40 ? 16 : -4), y])); c.fill(); }
    c.restore();
    c.fillStyle = css(GOLD); trace(c, band(0, 0.085)); c.fill(); trace(c, band(0.915, 1)); c.fill(); trace(c, band(0, 1, 0.965, 1)); c.fill();
    c.lineWidth = 3; c.strokeStyle = '#000';
    trace(c, band(0.085, 0.085), false); c.stroke(); trace(c, band(0.915, 0.915), false); c.stroke();
    const m = sew(side ? star(1) : heart(1), side ? 62 : 58);
    trace(c, m); c.lineWidth = 17; c.strokeStyle = css(GOLD); c.stroke(); c.lineWidth = 6; c.strokeStyle = '#000'; c.stroke(); c.fillStyle = css(mark); c.fill();
    c.beginPath(); c.arc(20.5, 9, 7, 0, 7); c.lineWidth = 5; c.stroke(); c.fillStyle = css(GOLD); c.fill();
  });
  /* ------------------------------------------------------------- out */

  const encode = async (data, w, h, type, q) => {
    const cv = new OffscreenCanvas(w, h);
    cv.getContext('2d').putImageData(new ImageData(data, w, h), 0, 0);
    const blob = await cv.convertToBlob({ type, quality: q });
    return new Promise((r) => { const f = new FileReader(); f.onload = () => r(f.result); f.readAsDataURL(blob); });
  };
  const show = new Uint8ClampedArray(out.length);
  for (let i = 0; i < out.length; i += 4) {
    const x = (i / 4) % W, y = Math.floor(i / 4 / W);
    const blue = y < 768 ? y >= 384 : y < 928 || (y >= 1056 && y < 1136) ? (x >> 7) & 1 : y < 1056 ? x >= 1024 : x >= 768;
    const T = blue ? [20, 99, 216] : [224, 31, 38], K = [190, 122, 78], Q = [250, 240, 220], G = [255, 194, 28];
    const [r, g, b] = [out[i] / 255, out[i + 1] / 255, out[i + 2] / 255], m = Math.min(r, g), a = out[i + 3] / 255;
    for (let k = 0; k < 3; k++) show[i + k] = (T[k] * r + K[k] * g + Q[k] * b + m * (G[k] - T[k] - K[k]) + 12) * a + 120 * (1 - a);
    show[i + 3] = 255;
  }
  return { atlas: await encode(out, W, H, 'image/webp', 1), preview: await encode(show, W, H, 'image/png') };
}));

writeImage('people-crowd.webp', atlas);
if (process.argv[2]) fs.writeFileSync(process.argv[2], Buffer.from(preview.slice(preview.indexOf(',') + 1), 'base64'));
