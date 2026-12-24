import * as THREE from 'three';
import { THEMES } from './Themes.js';
import { heart, star } from './ArenaMasks.js';

/**
 * Everything lettered in the arena, in one draw: the LED boards along both
 * stands and across the far end, and the two illuminated name signs either side
 * of the boi.
 *
 * One canvas atlas holds the finished paintings (three board strips above, two
 * signs below) in written, display-referred colour. Each boi's art never
 * changes, so switching side only moves uniforms: no repaint, no upload.
 *
 * The player's bank carries its own boi's name, the bank opposite the festival's.
 */
const ATLAS_W = 1024, ATLAS_H = 512;
const ROW = 80;
const ROWS = { garantido: 0, caprichoso: 1, festival: 2 };
const SIGN_W = 512, SIGN_H = 256, SIGN_TOP = 256;
/* Rows of a sign: end of the name plate, end of the motto strip, bare poles. */
const PLATE_END = 176, MOTTO_END = 234, POLE_ROW = 246;

const MOTTO = {
  garantido: 'PORTAL DO ENCANTAMENTO',
  caprichoso: 'BRINQUEDO DO POVO',
};
const FEST_TEXT = 'FESTIVAL DE PARINTINS';

const FONT = '"Permanent Marker", "Arial Narrow", sans-serif';

const INK = {
  garantido: {
    field: ['#8c1220', '#450610'], weave: '#ff5a3a', trim: '#ff8a34', glow: '#ff4a24',
    type: ['#fffaf0', '#ffd58a'], mark: heart, markFill: '#ff3a40',
  },
  caprichoso: {
    field: ['#0a4688', '#041f48'], weave: '#3fb4ff', trim: '#4cc8ff', glow: '#1e90ff',
    type: ['#ffffff', '#a8ecff'], mark: star, markFill: '#8ef1ff',
  },
  festival: {
    field: ['#3a2410', '#170d08'], weave: '#ffce4d', trim: '#c98a2a', glow: '#b86a10',
    type: ['#ffe9ae', '#ffbe45'], mark: heart, markFill: '#ffce4d',
  },
};

const vertical = (c, y0, y1, stops) => {
  const g = c.createLinearGradient(0, y0, 0, y1);
  stops.forEach((s, i) => g.addColorStop(i / (stops.length - 1), s));
  return g;
};

function setType(c, cap) {
  c.font = `400 100px ${FONT}`;
  const h = c.measureText('H').actualBoundingBoxAscent || 72;
  c.font = `400 ${(100 * cap / h).toFixed(1)}px ${FONT}`;
}

/** Centred lettering, condensed to `maxW`: glow, dark outline, then the paint. */
function lettering(c, text, x, y, cap, maxW, { fill, edge, edgeW = 0, glow, blur = 0 }) {
  setType(c, cap);
  const w = c.measureText(text).width;
  const sx = Math.min(1, maxW / w);
  c.save();
  c.translate(x, y + cap / 2);
  c.scale(sx, 1);
  c.textAlign = 'center';
  c.textBaseline = 'alphabetic';
  c.lineJoin = 'round';
  if (glow) {
    c.shadowColor = glow;
    c.shadowBlur = blur;
    c.fillStyle = glow;
    c.fillText(text, 0, 0);
    c.shadowBlur = 0;
    c.shadowColor = 'transparent';
  }
  if (edgeW) {
    c.strokeStyle = edge;
    c.lineWidth = edgeW;
    c.strokeText(text, 0, 0);
  }
  c.fillStyle = vertical(c, -cap, 0, fill);
  c.fillText(text, 0, 0);
  c.restore();
  return w * sx;
}

const diamond = (c, x, y, rx, ry) => {
  c.beginPath();
  c.moveTo(x - rx, y); c.lineTo(x, y - ry); c.lineTo(x + rx, y); c.lineTo(x, y + ry);
  c.fill();
};

/* -------------------------------- boards --------------------------------- */

/** One seamless strip: `texts` spaced evenly, a woven separator after each. */
function paintBoard(c, row, ink, texts, marks) {
  const y0 = row * ROW, mid = y0 + ROW / 2, cap = 40;
  c.save();
  c.beginPath();
  c.rect(0, y0, ATLAS_W, ROW);
  c.clip();
  c.fillStyle = '#07060b';
  c.fillRect(0, y0, ATLAS_W, ROW);
  c.fillStyle = vertical(c, y0 + 5, y0 + ROW - 5, ink.field);
  c.fillRect(0, y0 + 5, ATLAS_W, ROW - 10);

  c.globalAlpha = 0.16;
  c.strokeStyle = ink.weave;
  c.lineWidth = 3;
  for (const s of [-1, 1]) {
    c.beginPath();
    for (let i = -1; i <= 33; i++) c.lineTo(i * 32, mid + s * (i % 2 ? 26 : 10));
    c.stroke();
  }
  c.globalAlpha = 1;

  setType(c, cap);
  const widths = texts.map((t) => c.measureText(t).width);
  const total = widths.reduce((a, b) => a + b, 0);
  const squeeze = Math.min(1, (ATLAS_W - texts.length * 150) / total);
  const gap = (ATLAS_W - total * squeeze) / texts.length;
  let x = 0;
  texts.forEach((text, i) => {
    const w = widths[i] * squeeze;
    lettering(c, text, x + gap / 2 + w / 2, mid, cap, w, { fill: ink.type, glow: ink.glow, blur: 12 });
    x += w + gap;
    // Centred on the seam between two names, so it is drawn on both sides of the wrap.
    for (const at of [x, x - ATLAS_W]) {
      const m = marks[i % marks.length], n = marks.length > 1 ? 24 : 0;
      c.fillStyle = ink.trim;
      for (const s of [-1, 1]) {
        diamond(c, at + s * (gap * 0.5 - 40), mid, 6, 9);
        diamond(c, at + s * (gap * 0.5 - 24), mid, 3.5, 5);
      }
      c.fillStyle = ink.markFill;
      if (n) {
        heart(c, at - n, mid - 1, 14);
        star(c, at + n, mid + 1, 17);
      } else {
        m(c, at, mid, m === star ? 21 : 18);
      }
    }
  });

  c.fillStyle = ink.trim;
  c.fillRect(0, y0 + 7, ATLAS_W, 3);
  c.fillRect(0, y0 + ROW - 10, ATLAS_W, 3);
  c.restore();
}

/* --------------------------------- signs --------------------------------- */

function ticketPath(c, x, y, w, h, r) {
  c.beginPath();
  c.moveTo(x + r, y);
  c.lineTo(x + w - r, y);
  c.arc(x + w, y, r, Math.PI, Math.PI / 2, true);
  c.lineTo(x + w, y + h - r);
  c.arc(x + w, y + h, r, -Math.PI / 2, -Math.PI, true);
  c.lineTo(x + r, y + h);
  c.arc(x, y + h, r, 0, -Math.PI / 2, true);
  c.lineTo(x, y + r);
  c.arc(x, y, r, Math.PI / 2, 0, true);
  c.closePath();
}

function steppedPath(c, x, y, w, h, r) {
  const s = r * 0.55;
  c.beginPath();
  const pts = [[r, 0], [w - r, 0], [w - r, s], [w - s, s], [w - s, r], [w, r],
    [w, h - r], [w - s, h - r], [w - s, h - s], [w - r, h - s], [w - r, h], [r, h],
    [r, h - s], [s, h - s], [s, h - r], [0, h - r], [0, r], [s, r], [s, s], [r, s]];
  for (const [px, py] of pts) c.lineTo(x + px, y + py);
  c.closePath();
}

function feather(c, x, y, angle, len, wide, body, tip) {
  c.save();
  c.translate(x, y);
  c.rotate(angle);
  const shape = (k) => {
    c.beginPath();
    c.moveTo(0, 0);
    c.quadraticCurveTo(-wide, -len * 0.62, 0, -len * k);
    c.quadraticCurveTo(wide, -len * 0.62, 0, 0);
    c.fill();
  };
  c.fillStyle = tip;
  shape(1);
  c.fillStyle = body;
  shape(0.78);
  c.restore();
}

function bulb(c, x, y, r) {
  const g = c.createRadialGradient(x, y, 0, x, y, r * 2.6);
  g.addColorStop(0, 'rgba(255,190,90,.75)');
  g.addColorStop(1, 'rgba(255,120,30,0)');
  c.fillStyle = g;
  c.fillRect(x - r * 3, y - r * 3, r * 6, r * 6);
  c.fillStyle = '#fff2cf';
  c.beginPath(); c.arc(x, y, r, 0, 7); c.fill();
}

function tube(c, path, color, width) {
  c.lineJoin = 'round';
  c.shadowColor = color;
  c.shadowBlur = 14;
  c.strokeStyle = color;
  c.lineWidth = width;
  path(); c.stroke(); c.stroke();
  c.shadowBlur = 0;
  c.shadowColor = 'transparent';
  c.strokeStyle = '#f2fdff';
  c.lineWidth = width * 0.42;
  path(); c.stroke();
}

const SIGN_LOOK = {
  garantido: {
    path: ticketPath, r: 17, steel: ['#160709', '#7a3a24', '#160709'],
    rim: ['#ffd873', '#b05a14'], face: ['#a80f1c', '#640712', '#3c040b'], rays: '#ff5a34',
    type: ['#fffdf4', '#ffe2a0'], edge: '#3a0208', glow: '#ff6a1e',
    strip: ['#4a060e', '#22020a'], stripRim: '#d8872c', motto: ['#ffe6b0', '#ffc05a'],
    feathers: [['#c01020', '#ffb84a'], ['#7a0814', '#ff6a2a']],
  },
  caprichoso: {
    path: steppedPath, r: 18, steel: ['#040c18', '#3a6a90', '#040c18'],
    rim: ['#dfe9ff', '#3a6aa8'], face: ['#0a3f86', '#05224e', '#031230'], rays: '#2ea8ff',
    type: ['#ffffff', '#b8f2ff'], edge: '#021026', glow: '#2a9cff',
    strip: ['#05264e', '#020f26'], stripRim: '#5aa8d8', motto: ['#eafaff', '#8edcff'],
    feathers: [['#0f56c0', '#6fd8ff'], ['#08306e', '#2a96f0']],
  },
};

/** `inner` is the end nearest the boi: the crest sits there. */
function paintSign(c, x0, key, inner) {
  const L = SIGN_LOOK[key], y0 = SIGN_TOP;
  const X = 12, Y = 66, W = SIGN_W - 24, H = PLATE_END - 6 - Y;
  const crestX = inner > 0 ? SIGN_W - 84 : 84, crestY = 74;
  c.save();
  c.beginPath();
  c.rect(x0, y0, SIGN_W, SIGN_H);
  c.clip();
  c.translate(x0, y0);

  for (const px of [104, SIGN_W - 104]) {
    const g = c.createLinearGradient(px - 7, 0, px + 7, 0);
    L.steel.forEach((s, i) => g.addColorStop(i / 2, s));
    c.fillStyle = g;
    c.fillRect(px - 6, 120, 12, SIGN_H - 120);
  }

  c.fillStyle = L.strip[1];
  c.fillRect(58, PLATE_END - 24, SIGN_W - 116, 44);

  for (let i = -4; i <= 4; i++) {
    const [body, tip] = L.feathers[i & 1];
    feather(c, crestX, crestY, i * 0.30, i & 1 ? 62 : 72, 15, body, tip);
  }

  c.fillStyle = vertical(c, Y, Y + H, L.rim);
  L.path(c, X, Y, W, H, L.r); c.fill();
  const inset = 15;
  const face = () => L.path(c, X + inset, Y + inset, W - inset * 2, H - inset * 2, L.r * 0.6);
  c.fillStyle = vertical(c, Y + inset, Y + H - inset, L.face);
  face(); c.fill();
  c.save();
  face(); c.clip();
  c.globalAlpha = 0.16;
  c.fillStyle = L.rays;
  for (let i = 0; i < 28; i++) {
    const a = i * Math.PI / 14;
    c.beginPath();
    c.moveTo(crestX, crestY);
    c.lineTo(crestX + Math.cos(a) * 600, crestY + Math.sin(a) * 600);
    c.lineTo(crestX + Math.cos(a + 0.11) * 600, crestY + Math.sin(a + 0.11) * 600);
    c.fill();
  }
  c.restore();

  if (key === 'garantido') {
    c.strokeStyle = '#4a1406';
    c.lineWidth = 10;
    L.path(c, X + 7.5, Y + 7.5, W - 15, H - 15, L.r * 0.8); c.stroke();
    // On a 24 px grid so the shader can tell odd bulbs from even ones.
    for (let x = 36; x <= SIGN_W - 36; x += 24) { bulb(c, x, Y + 7.5, 4.4); bulb(c, x, Y + H - 7.5, 4.4); }
    for (let y = Y + 30; y <= Y + H - 28; y += 24) { bulb(c, X + 7.5, y, 4.4); bulb(c, SIGN_W - X - 7.5, y, 4.4); }
  } else {
    c.strokeStyle = '#03142c';
    c.lineWidth = 11;
    L.path(c, X + 7.5, Y + 7.5, W - 15, H - 15, L.r * 0.8); c.stroke();
    tube(c, () => L.path(c, X + 7.5, Y + 7.5, W - 15, H - 15, L.r * 0.8), '#38b6ff', 5);
  }

  const name = THEMES[key].name;
  lettering(c, name, SIGN_W / 2, Y + H / 2 + 3, 56, W - 62,
    { fill: L.type, edge: L.edge, edgeW: 9, glow: L.glow, blur: 16 });

  const mark = key === 'garantido' ? heart : star, r = key === 'garantido' ? 27 : 33;
  c.shadowColor = L.glow;
  c.shadowBlur = 16;
  c.fillStyle = L.type[0];
  mark(c, crestX, crestY - 12, r * 1.12);
  c.shadowBlur = 0;
  c.shadowColor = 'transparent';
  c.fillStyle = key === 'garantido' ? '#d40a1c' : '#0f62d0';
  mark(c, crestX, crestY - 12, r * 0.80);

  const top = PLATE_END + 4, h = MOTTO_END - PLATE_END - 8;
  const fita = (g) => {
    c.beginPath();
    c.moveTo(20 + g, top + g); c.lineTo(SIGN_W - 20 - g, top + g);
    c.lineTo(SIGN_W - 34 - g, top + h / 2); c.lineTo(SIGN_W - 20 - g, top + h - g);
    c.lineTo(20 + g, top + h - g); c.lineTo(34 + g, top + h / 2);
    c.closePath();
  };
  c.fillStyle = L.stripRim;
  fita(0); c.fill();
  c.fillStyle = vertical(c, top, top + h, L.strip);
  fita(4); c.fill();
  lettering(c, MOTTO[key], SIGN_W / 2, top + h / 2 + 1, 27, W - 74, { fill: L.motto });
  c.restore();
}

function paintAtlas(c) {
  c.clearRect(0, 0, ATLAS_W, ATLAS_H);
  for (const key of ['garantido', 'caprichoso']) {
    paintBoard(c, ROWS[key], INK[key], [THEMES[key].name, THEMES[key].name], [INK[key].mark]);
  }
  paintBoard(c, ROWS.festival, INK.festival, [FEST_TEXT], [heart, star]);
  paintSign(c, 0, 'garantido', 1);
  paintSign(c, SIGN_W, 'caprichoso', -1);
}

/* --------------------------------- scene --------------------------------- */

const w3 = (r, g, b) => new THREE.Vector3(r, g, b);
const AIR = {
  garantido: { left: w3(0.300, 0.080, 0.070), right: w3(0.080, 0.075, 0.190) },
  caprichoso: { left: w3(0.180, 0.050, 0.110), right: w3(0.050, 0.170, 0.330) },
};

/* The rival's sign rests in its own colour instead of fading to grey. */
const LIT = w3(1, 1, 1);
const RESTING = { garantido: w3(0.600, 0.330, 0.230), caprichoso: w3(0.240, 0.400, 0.620) };

const EYE_Y = 6.4, EYE_Z = 12.2, PITCH = Math.atan2(5.5, 34.2);
const SIDE_X = 5.55, SIDE_Y = 0.17, SIDE_H = 0.98;
const FAR_BOARD = { z: -100.35, y: 7.85, h: 1.45, x: 26 };
const PASS = ATLAS_W / ROW;             // one strip, in board heights
const STRETCH = 1.5;                    // side boards: wide letters read better end-on
const BEATS_PER_PASS = 16;

export class Ribbons {
  constructor(theme) {
    const canvas = document.createElement('canvas');
    canvas.width = ATLAS_W;
    canvas.height = ATLAS_H;
    this.ctx = canvas.getContext('2d');
    paintAtlas(this.ctx);

    this.tex = new THREE.CanvasTexture(canvas);
    this.tex.wrapS = THREE.RepeatWrapping;
    this.tex.wrapT = THREE.ClampToEdgeWrapping;
    this.tex.colorSpace = THREE.NoColorSpace;
    this.tex.premultiplyAlpha = true;
    this.tex.anisotropy = 8;
    this.tex.minFilter = THREE.LinearMipmapLinearFilter;

    this._build();
    this.setTheme(theme);
    if (typeof window !== 'undefined') {
      this._fit(window.innerWidth / Math.max(1, window.innerHeight), window.innerHeight, Math.min(2, window.devicePixelRatio || 1));
    }

    // The lettering must not be baked in a fallback face.
    document.fonts?.load('16px "Permanent Marker"').then(() => {
      paintAtlas(this.ctx);
      this.tex.needsUpdate = true;
    });
  }

  _build() {
    const pos = [], uv = [], kind = [], idx = [];
    const quad = (verts) => {
      const n = pos.length / 3;
      for (const [x, y, z, u, v, side, k] of verts) { pos.push(x, y, z); uv.push(u, v); kind.push(side, k); }
      idx.push(n, n + 1, n + 2, n, n + 2, n + 3);
    };

    // Boards: u in strips along the run, increasing towards screen right.
    const NEAR = 8, FAR = -98, SEG = 12;
    for (const s of [-1, 1]) {
      for (let i = 0; i < SEG; i++) {
        const z0 = NEAR + (FAR - NEAR) * i / SEG, z1 = NEAR + (FAR - NEAR) * (i + 1) / SEG;
        const u0 = s * z0 / (SIDE_H * PASS * STRETCH), u1 = s * z1 / (SIDE_H * PASS * STRETCH), x = s * SIDE_X;
        quad([[x, SIDE_Y, z0, u0, 0, s, 0], [x, SIDE_Y, z1, u1, 0, s, 0],
          [x, SIDE_Y + SIDE_H, z1, u1, 1, s, 0], [x, SIDE_Y + SIDE_H, z0, u0, 1, s, 0]]);
      }
      const { z, y, h } = FAR_BOARD, xs = s < 0 ? [-FAR_BOARD.x, 0] : [0, FAR_BOARD.x];
      const u = xs.map((x) => x / h / PASS);
      quad([[xs[0], y, z, u[0], 0, s, 0], [xs[1], y, z, u[1], 0, s, 0],
        [xs[1], y + h, z, u[1], 1, s, 0], [xs[0], y + h, z, u[0], 1, s, 0]]);
    }

    // Signs: position holds (0..1 across, top row, bottom row); the shader lays
    // them out for the current screen. kind 1 plate, 2 motto strip, 3 poles.
    for (const s of [-1, 1]) {
      const u0 = s < 0 ? 0 : 0.5;
      for (const k of [1, 2, 3]) {
        quad([[0, 1, 0, u0, 0, s, k], [1, 1, 0, u0 + 0.5, 0, s, k],
          [1, 0, 0, u0 + 0.5, 0, s, k], [0, 0, 0, u0, 0, s, k]]);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geo.setAttribute('aKind', new THREE.Float32BufferAttribute(kind, 2));
    geo.setIndex(idx);

    this.uniforms = {
      uTex: { value: this.tex },
      uRow: { value: new THREE.Vector2() },
      uSignL: { value: new THREE.Vector3() },
      uSignR: { value: new THREE.Vector3() },
      uHome: { value: 1 },
      uAirL: { value: new THREE.Vector3() },
      uAirR: { value: new THREE.Vector3() },
      uSign: { value: new THREE.Vector4(0.130, 0.142, 0.142, 1) },
      uScroll: { value: 0 },
      uBeatPos: { value: 0 },
      uDrive: { value: new THREE.Vector2() },
    };
    this.material = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      transparent: true,
      premultipliedAlpha: true,
      depthWrite: true,
      side: THREE.DoubleSide,
      fog: false,
      vertexShader: /* glsl */ `
        attribute vec2 aKind;
        uniform vec4 uSign;
        uniform float uHome;
        uniform vec2 uRow;
        uniform vec3 uAirL, uAirR, uSignL, uSignR;
        uniform vec2 uDrive;
        uniform highp float uScroll;
        varying highp vec2 vUv;
        varying highp vec2 vCell;
        varying vec4 vAir, vTint;
        varying float vIsSign;
        const float PX = 1.0 / ${SIGN_W.toFixed(1)};
        void main(){
          float right = step(0.0, aKind.x);
          vec3 p = position;
          vec3 air = mix(uAirL, uAirR, right);
          float home = step(0.0, aKind.x * uHome);
          float depth;
          if (aKind.y < 0.5) {
            float row = mix(uRow.x, uRow.y, right);
            vUv = vec2(uv.x + uScroll, 1.0 - (row + mix(${(ROW - 2).toFixed(1)}, 2.0, uv.y)) / ${ATLAS_H.toFixed(1)});
            vCell = vec2(uv.x * 4.0, 0.0);
            depth = ${EYE_Z} - p.z;
            float close = smoothstep(10.0, 34.0, depth);
            vTint = vec4(vec3(mix(0.58, 0.90, close) * mix(0.84, 1.0, home)), uDrive.x);
            vIsSign = 0.0;
            vAir = vec4(air, smoothstep(30.0, 125.0, depth) * 0.55);
          } else {
            // uSign: inner edge, width and plate top as view tangents, motto on/off.
            float across = mix(1.0 - p.x, p.x, right);
            float motto = uSign.w;
            float top = aKind.y < 1.5 ? 0.0 : aKind.y < 2.5 ? ${PLATE_END.toFixed(1)} : mix(${PLATE_END.toFixed(1)}, ${MOTTO_END.toFixed(1)}, motto);
            float low = aKind.y < 1.5 ? ${PLATE_END.toFixed(1)} : aKind.y < 2.5 ? mix(${PLATE_END.toFixed(1)}, ${MOTTO_END.toFixed(1)}, motto) : 300.0;
            float row = mix(low, top, p.y);
            float k = uSign.y * PX;
            // Turned a little towards the boi, so the outer end stands closer.
            float grow = 0.94 + 0.12 * across;
            vec2 q = vec2(uSign.x + across * uSign.y, uSign.z - (row - 66.0) * k * grow);
            depth = mix(114.0, 100.0, across);
            p = vec3(aKind.x * q.x * depth, ${EYE_Y} + q.y * depth, ${EYE_Z} - depth);
            float tv = aKind.y > 2.5 ? ${POLE_ROW.toFixed(1)} : row;
            vUv = vec2(uv.x, 1.0 - (${SIGN_TOP.toFixed(1)} + tv) / ${ATLAS_H.toFixed(1)});
            vCell = vec2((uv.x - right * 0.5) * ${ATLAS_W.toFixed(1)}, tv);
            vTint = vec4(mix(uSignL, uSignR, right), uDrive.y * mix(0.25, 1.0, home));
            vIsSign = 1.0;
            vAir = vec4(air, 0.10);
          }
          gl_Position = projectionMatrix * modelViewMatrix * vec4(p, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision mediump float;
        uniform sampler2D uTex;
        uniform highp float uBeatPos;
        varying highp vec2 vUv;
        varying highp vec2 vCell;
        varying vec4 vAir, vTint;
        varying float vIsSign;
        void main(){
          vec4 t = texture2D(uTex, vUv);
          if (t.a < 0.02) discard;   // this writes depth: keep the gaps open
          float hot = dot(t.rgb, vec3(0.30, 0.50, 0.20));
          hot *= hot;
          float k;
          if (vIsSign > 0.5) {
            // Odd and even bulbs of the frame trade places on every beat.
            highp vec2 c = floor((vCell - vec2(24.0, 60.0)) / 24.0);
            float odd = step(0.5, fract((c.x + c.y + floor(uBeatPos)) * 0.5));
            highp vec2 e = abs(vCell - vec2(256.0, 118.0));
            float frame = max(step(218.0, e.x), step(34.0, e.y)) * step(e.y, 58.0) * vTint.a;
            k = 1.0 + vTint.a * 0.55 - frame * 0.62 * odd;
          } else {
            float w = 0.5 + 0.5 * cos((vCell.x - uBeatPos * 0.5) * 3.14159);
            k = 1.0 + vTint.a * w * w;
          }
          vec3 col = t.rgb * vTint.rgb * mix(1.0, k, hot);
          col = mix(col, vAir.rgb * t.a, vAir.a * (1.0 - hot * 0.55));
          gl_FragColor = vec4(col, t.a);
        }
      `,
    });

    this.mesh = new THREE.Mesh(geo, this.material);
    this.mesh.frustumCulled = false;
    // After the light beams, before the crowd standing behind the boards.
    this.mesh.renderOrder = -3.5;
    this.mesh.onBeforeRender = (renderer, _scene, camera) => {
      const ratio = renderer.getPixelRatio();
      this._fit(camera.aspect, renderer.domElement.height / ratio, ratio);
    };
    this.group = this.mesh;
  }

  /**
   * Hangs the signs clear of the boi, the lamps and the buttons. Where there is
   * no sky left under the buttons, they go up level with the gap between the two.
   */
  _fit(aspect, height, ratio) {
    if (aspect === this._aspect && height === this._height && ratio === this._ratio) return;
    this._aspect = aspect;
    this._height = height;
    this._ratio = ratio;
    const tall = aspect <= 1;
    const fov = tall ? Math.min(82, Math.max(58, 58 + (1 / aspect - 1.6) * 16)) : 52;
    const t = Math.tan(fov * Math.PI / 360), scale = height / (2 * t);
    const inner = tall ? 0.122 : 0.130;
    // On phones the HUD's crowd mast stands along the left edge, out to 34 px.
    const edge = tall ? 38 / scale : 0.034;
    const width = Math.min(tall ? 0.160 : 0.195, t * aspect - edge - inner);
    const px = width * scale;
    const motto = px > 74 && px * ratio > 140 ? 1 : 0;
    const eyeRow = height / 2 - Math.tan(PITCH) * scale;
    const top = !tall ? 0.146 : eyeRow - 0.142 * scale > 212 ? 0.142 : Math.min(0.176, (eyeRow - 130) / scale);
    this.uniforms.uSign.value.set(inner, width, top, motto);
  }

  setTheme(theme) {
    this.theme = theme;
    const key = AIR[theme.key] ? theme.key : 'garantido', home = key === 'garantido';
    const u = this.uniforms;
    u.uRow.value.set((home ? ROWS.garantido : ROWS.festival) * ROW, (home ? ROWS.festival : ROWS.caprichoso) * ROW);
    u.uHome.value = home ? -1 : 1;
    u.uSignL.value.copy(home ? LIT : RESTING.garantido);
    u.uSignR.value.copy(home ? RESTING.caprichoso : LIT);
    u.uAirL.value.copy(AIR[key].left);
    u.uAirR.value.copy(AIR[key].right);
  }

  /** One small textured draw on every tier; nothing to scale down. */
  setQuality() {}

  update(time, hype, beatPulse, beat = 0, unison = 0) {
    const u = this.uniforms;
    // The strip leans into every beat instead of sliding at a constant rate.
    const flow = beat - Math.sin(beat * Math.PI * 2) * 0.09;
    u.uScroll.value = (flow / BEATS_PER_PASS) % 1;
    u.uBeatPos.value = beat % 64;
    u.uDrive.value.set(
      0.10 + hype * 0.16 + beatPulse * 0.14 + unison * 0.20,
      0.35 + hype * 0.35 + beatPulse * 0.20 + unison * 0.20,
    );
  }

  dispose() {
    this.mesh.geometry.dispose();
    this.material.dispose();
    this.tex.dispose();
  }
}
