/** Draws one frame of a video: the gameplay, the phrases in the game's lettering, the split and the final card. */
const canvas = document.querySelector('canvas'), c = canvas.getContext('2d');
c.imageSmoothingQuality = 'high';
const { width: W, height: H } = canvas, MIDDLE = 960, TILT = -0.045;
const INK = '#0b1511', GOLD = '#ffc21c', CREAM = '#fff3dc';
const SIDE = { g: '#e01f26', c: '#1463d8', x: '#4b5563' };
const FACE = {
  gold: ['#fffbe6', '#ffe07a', GOLD, '#ff9a12'],
  grey: ['#fffbe6', '#dfe5ea', '#c3ccd4', '#aab4bd'],
};
const SITE = 'BUMBARUSH.COM', CALL = 'Jogue de graça no navegador';
const LEAVES_AFTER = 1.75;   // seconds a phrase stays over the game

async function picture(src) {
  const image = new Image();
  image.src = src;
  await image.decode();
  return image;
}
const art = {};
const ready = Promise.all([
  document.fonts.load('400 100px Bungee', 'ÊÍÁ20'),
  document.fonts.load('800 50px "Baloo 2"', 'çã'),
  ...['logo', 'menu-stand-g', 'menu-stand-c', 'menu-hero-g', 'menu-hero-c'].map(async (name) => { art[name] = await picture(`/models/${name}.webp`); }),
]);

const clamp01 = (x) => Math.min(1, Math.max(0, x));
const easeOut = (x) => 1 - (1 - clamp01(x)) ** 3;
const overshoot = (x) => { const v = clamp01(x) - 1; return 1 + 2.4 * v ** 3 + 1.4 * v ** 2; };

function scaleAround(y, scale, draw) {
  c.save();
  c.translate(W / 2, y);
  c.scale(scale, scale);
  c.translate(-W / 2, -y);
  draw();
  c.restore();
}

/** Clips to one side of the slanted line the title screen is split along. */
function clipHalf(lower, margin = 0) {
  const far = lower ? H + margin : -margin;
  c.beginPath();
  c.moveTo(0, 1130); c.lineTo(W, 790);
  c.lineTo(W + margin, far); c.lineTo(-margin, far);
  c.closePath();
  c.clip();
}

function band() {
  c.save();
  c.translate(W / 2, MIDDLE);
  c.rotate(Math.atan2(-340, W));
  c.fillStyle = INK; c.fillRect(-700, -34, 1400, 68);
  c.fillStyle = GOLD; c.fillRect(-700, -28, 1400, 5); c.fillRect(-700, 23, 1400, 5);
  for (let i = 0; i < 28; i++) {
    const x = (i - 14) * 50;
    c.fillStyle = [CREAM, SIDE.g, GOLD, SIDE.c][(i + 2) % 4];
    c.beginPath(); c.moveTo(x, 19); c.lineTo(x + 25, -19); c.lineTo(x + 50, 19); c.fill();
  }
  c.restore();
}

/** Painted capitals that land with a bounce. @returns {number} size of the letters */
function phrase(rows, y, frame, side, largest) {
  c.save();
  c.textAlign = 'center'; c.textBaseline = 'middle'; c.lineJoin = 'round';
  c.font = '400 100px Bungee';
  const size = Math.min(largest, ...rows.map((row) => 94000 / c.measureText(row).width));
  const scale = 1 + (1 - overshoot(frame / 11)) * 0.7;
  c.translate(W / 2, y); c.rotate(TILT); c.scale(scale, scale);
  c.globalAlpha = Math.min(1, frame / 3);
  c.font = `400 ${size}px Bungee`;
  rows.forEach((row, i) => {
    const at = (i - (rows.length - 1) / 2) * size * 1.12;
    c.strokeStyle = INK; c.lineWidth = size * 0.24;
    c.strokeText(row, 0, at); c.strokeText(row, 0, at + size * 0.1);
    c.fillStyle = SIDE[side] || '#c8102e';
    for (let depth = 5; depth > 0; depth--) c.fillText(row, 0, at + size * 0.018 * depth);
    const face = c.createLinearGradient(0, at - size * 0.4, 0, at + size * 0.4);
    FACE[side === 'x' ? 'grey' : 'gold'].forEach((colour, n) => face.addColorStop([0, 0.52, 0.53, 1][n], colour));
    c.fillStyle = face; c.fillText(row, 0, at);
  });
  c.restore();
  return size;
}

function plate(text, y, frame, fill, ink = CREAM, size = 46) {
  if (frame < 0) return;
  c.save();
  c.textAlign = 'center'; c.textBaseline = 'middle';
  c.font = `400 ${size}px Bungee`;
  const w = c.measureText(text).width + size * 1.6, h = size * 1.75, scale = overshoot(frame / 10);
  c.translate(W / 2, y); c.rotate(TILT); c.scale(scale, scale);
  c.fillStyle = INK; c.beginPath(); c.roundRect(-w / 2 - 7, -h / 2 - 7, w + 14, h + 20, [10, 34, 10, 34]); c.fill();
  c.fillStyle = fill; c.beginPath(); c.roundRect(-w / 2, -h / 2, w, h, [6, 28, 6, 28]); c.fill();
  c.fillStyle = ink; c.fillText(text, 0, size * 0.05);
  c.restore();
}

function finalCard(cut, frame, seconds) {
  scaleAround(MIDDLE, 1 + frame * 0.0002, () => {
    for (const [side, y, veil] of [['g', -240, '#4a060a8c'], ['c', 560, '#0a286a8c']]) {
      c.save();
      clipHalf(side === 'c', 60);
      c.drawImage(art[`menu-stand-${side}`], -420, y, 1740, 1450);
      c.fillStyle = veil; c.fillRect(-60, -60, W + 120, H + 120);
      c.restore();
    }
    band();
  });
  const away = (1 - easeOut((frame - 3) / 16)) * 640, hop = Math.abs(Math.sin(seconds / cut.beat * Math.PI)) * 12;
  c.drawImage(art['menu-hero-g'], -20 - away, 690 - hop, 590, 590);
  c.drawImage(art['menu-hero-c'], 510 + away, 690 - hop, 590, 590);
  if (frame > 8) scaleAround(470, overshoot((frame - 8) / 14), () => c.drawImage(art.logo, 50, 274, 980, 392));
  plate(cut.card, 1330, frame - 20, CREAM, INK, 50);
  if (frame > 32) phrase([SITE], 1465, frame - 32, cut.side, 108);
  if (frame > 44) {
    c.save();
    c.globalAlpha = Math.min(1, (frame - 44) / 10);
    c.textAlign = 'center'; c.font = '800 50px "Baloo 2"'; c.lineWidth = 14; c.lineJoin = 'round';
    c.strokeStyle = INK; c.strokeText(CALL, W / 2, 1590);
    c.fillStyle = CREAM; c.fillText(CALL, W / 2, 1590);
    c.restore();
  }
}

/** The part of the picture that matters on half a screen: the boi, large. */
function half(image, lower) {
  c.save();
  clipHalf(lower);
  c.drawImage(image, -185, lower ? 745 : -320, W * 1.45, H * 1.45);
  c.restore();
}

function caption(cut, frame, seconds) {
  const leaving = cut.v2 || cut.stay ? 0 : clamp01((seconds - LEAVES_AFTER) * 7.5);
  if (leaving === 1) return;
  const y = cut.y || (cut.v2 ? MIDDLE : 1010);
  if (!cut.stay) {
    const shade = c.createLinearGradient(0, y - 330, 0, y + 330);
    [['0', '00'], ['.5', '80'], ['1', '00']].forEach(([at, alpha]) => shade.addColorStop(+at, INK + alpha));
    c.save();
    c.globalAlpha = 1 - leaving;
    c.fillStyle = shade; c.fillRect(0, y - 330, W, 660);
    c.restore();
  }
  scaleAround(y, 1 - leaving, () => {
    const size = phrase(cut.text, y, frame + 1, cut.side, 168);
    if (cut.tag) plate(cut.tag, y + size * 0.98, frame - 8, SIDE[cut.side]);
  });
}

/** @param {{cut:object, frame:number, seconds:number, pictures:string[]}} shot frame and seconds count from the cut */
window.draw = async ({ cut, frame, seconds, pictures }) => {
  await ready;
  c.setTransform(1, 0, 0, 1, 0, 0);
  c.globalAlpha = 1;
  c.fillStyle = '#000'; c.fillRect(0, 0, W, H);
  if (cut.card) finalCard(cut, frame, seconds);
  else {
    const [first, second] = await Promise.all(pictures.map(picture));
    const punch = cut.soft ? 0 : 0.07 * (1 - easeOut(frame / 14));
    const pulse = cut.side === 'x' ? 0 : 0.012 * (1 - (seconds / cut.beat) % 1) ** 3;
    scaleAround(1000, 1 + punch + pulse, () => {
      if (second) { half(first, false); half(second, true); band(); } else c.drawImage(first, 0, 0, W, H);
    });
    caption(cut, frame, seconds);
  }
  if (cut.hits && frame < 6) { c.fillStyle = `rgba(255,246,220,${0.75 * (1 - frame / 6)})`; c.fillRect(0, 0, W, H); }
  return canvas.toDataURL('image/jpeg', 0.96).split(',')[1];
};
