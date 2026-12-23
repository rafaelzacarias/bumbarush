import * as THREE from 'three';

function context(w, h) {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  return canvas.getContext('2d', { alpha: false, willReadFrequently: true });
}

/**
 * Paints four light masks with Canvas2D and hands them back as one RGBA
 * texture. RGB says how much of three theme colours a texel receives, A says
 * how much of what is behind it is covered. RGB is therefore premultiplied:
 * it filters and mip-maps without fringes, and light with no coverage is glow.
 */
export class MaskPainter {
  constructor(w, h) {
    this.w = w;
    this.h = h;
    this.c = context(w, h);
    this.m = context(w, h);
  }

  each(fn) { fn(this.c); fn(this.m); }

  solid(style, alpha, draw) {
    const { c, m } = this;
    c.globalAlpha = m.globalAlpha = alpha;
    c.fillStyle = c.strokeStyle = style;
    m.fillStyle = m.strokeStyle = '#fff';
    draw(c);
    draw(m);
    c.globalAlpha = m.globalAlpha = 1;
  }

  light(style, alpha, draw) {
    const { c } = this;
    c.globalCompositeOperation = 'lighter';
    c.globalAlpha = alpha;
    c.fillStyle = c.strokeStyle = style;
    draw(c);
    c.globalAlpha = 1;
    c.globalCompositeOperation = 'source-over';
  }

  glow(x, y, rx, ry, rgb, alpha) {
    const g = this.c.createRadialGradient(0, 0, 0, 0, 0, 1);
    g.addColorStop(0, `rgba(${rgb},1)`);
    g.addColorStop(0.18, `rgba(${rgb},.52)`);
    g.addColorStop(0.42, `rgba(${rgb},.17)`);
    g.addColorStop(0.70, `rgba(${rgb},.04)`);
    g.addColorStop(1, `rgba(${rgb},0)`);
    this.light(g, alpha, (c) => {
      c.save();
      c.translate(x, y);
      c.scale(rx, ry);
      c.fillRect(-1, -1, 2, 2);
      c.restore();
    });
  }

  /** RGBA bytes, top row first. */
  data() {
    const { w, h } = this;
    const rgb = this.c.getImageData(0, 0, w, h).data;
    const cover = this.m.getImageData(0, 0, w, h).data;
    for (let i = 0; i < rgb.length; i += 4) rgb[i + 3] = cover[i];
    return new Uint8Array(rgb.buffer);
  }
}

export function maskTexture(data, w, h) {
  const tex = new THREE.DataTexture(data, w, h);
  tex.magFilter = THREE.LinearFilter;
  tex.minFilter = THREE.LinearMipmapLinearFilter;
  tex.generateMipmaps = true;
  tex.needsUpdate = true;
  return tex;
}

export function heart(c, x, y, r) {
  c.beginPath();
  c.moveTo(x, y + r);
  c.bezierCurveTo(x - r * 1.7, y - r * 0.2, x - r * 0.8, y - r * 1.25, x, y - r * 0.35);
  c.bezierCurveTo(x + r * 0.8, y - r * 1.25, x + r * 1.7, y - r * 0.2, x, y + r);
  c.fill();
}

export function star(c, x, y, r, points = 5, waist = 0.44) {
  c.beginPath();
  for (let i = 0; i < points * 2; i++) {
    const a = -Math.PI / 2 + i * Math.PI / points, q = i % 2 ? r * waist : r;
    c.lineTo(x + Math.cos(a) * q, y + Math.sin(a) * q);
  }
  c.fill();
}

export const mask = (r, g, b) => `rgb(${r | 0},${g | 0},${b | 0})`;
