import { locale, playStyleLabel, t } from '../core/I18n.js';
import { bandSVG, boiHeadSVG, emblemSVG, fanSVG, juryCardSVG, svgURI } from './BoiArt.js';

const WIDTH = 1080;
const HEIGHT = 1920;
const FONT = '"Permanent Marker", "Arial Narrow", sans-serif';
const INK = '#07060b';
const PAPER = '#f6f2ea';

const PALETTES = {
  garantido: {
    name: 'GARANTIDO', band: 'BATUCADA', emblem: '♥',
    primary: '#ff2d3e', mark: '#dc1228', trim: '#ffd98a',
    field: ['#e0303a', '#a80d23', '#4a0411'], night: '#1d0308', plate: ['#4a0a14', '#1c050a'],
    enamel: ['#ff5a55', '#d41a2c', '#a30c1e', '#6d0714'],
  },
  caprichoso: {
    name: 'CAPRICHOSO', band: 'MARUJADA DE GUERRA', emblem: '★',
    primary: '#2ea8ff', mark: '#1462e6', trim: '#cfe2ff',
    field: ['#2f8fe8', '#0a4d9f', '#04214c'], night: '#020d22', plate: ['#0d3263', '#050f26'],
    enamel: ['#2f8fe8', '#1464c4', '#0d4a98', '#0a3470'],
  },
};

function font(ctx, size, family = FONT, weight = 400) {
  ctx.font = `${weight} ${size}px ${family}`;
}

function fitText(ctx, text, maxWidth, maxSize, minSize = 24, family = FONT, weight = 400) {
  let size = maxSize;
  do {
    font(ctx, size, family, weight);
    if (ctx.measureText(text).width <= maxWidth) break;
    size -= 2;
  } while (size > minSize);
  return size;
}

/** Decode one drawing; null leaves its place to the text glyph. */
async function loadArt(svg, width, height) {
  try {
    const image = new Image(width, height);
    image.src = svgURI(svg.replace('<svg ', `<svg width="${width}" height="${height}" `));
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

function cutRect(ctx, x, y, width, height, cut) {
  ctx.beginPath();
  ctx.moveTo(x + cut, y);
  ctx.lineTo(x + width - cut, y);
  ctx.lineTo(x + width, y + cut);
  ctx.lineTo(x + width, y + height - cut);
  ctx.lineTo(x + width - cut, y + height);
  ctx.lineTo(x + cut, y + height);
  ctx.lineTo(x, y + height - cut);
  ctx.lineTo(x, y + cut);
  ctx.closePath();
}

function vertical(ctx, y, height, colors) {
  const fill = ctx.createLinearGradient(0, y, 0, y + height);
  colors.forEach((color, i) => fill.addColorStop(i / (colors.length - 1), color));
  return fill;
}

/** Lacquered plaque with the HUD's cut corners and metal trim. */
function plaque(ctx, palette, x, y, width, height, colors = palette.plate, cut = 26) {
  cutRect(ctx, x, y, width, height, cut);
  ctx.fillStyle = vertical(ctx, y, height, colors);
  ctx.fill();
  ctx.lineWidth = 5;
  ctx.strokeStyle = palette.trim;
  ctx.stroke();
  cutRect(ctx, x + 10, y + 10, width - 20, height - 20, cut - 4);
  ctx.lineWidth = 2;
  ctx.globalAlpha = 0.28;
  ctx.stroke();
  ctx.globalAlpha = 1;
}

/** Painted lettering: ink outline over a cut of the boi's colour. */
function painted(ctx, text, x, y, fill, cut, depth) {
  ctx.lineJoin = 'round';
  ctx.strokeStyle = INK;
  ctx.lineWidth = depth * 2.6;
  ctx.strokeText(text, x, y + depth * 1.5);
  ctx.strokeText(text, x, y);
  ctx.fillStyle = cut;
  ctx.strokeStyle = cut;
  ctx.lineWidth = depth * 0.6;
  ctx.strokeText(text, x, y + depth);
  ctx.fillText(text, x, y + depth);
  ctx.strokeStyle = INK;
  ctx.lineWidth = depth;
  ctx.strokeText(text, x, y);
  ctx.fillStyle = fill;
  ctx.fillText(text, x, y);
}

function drawBackground(ctx, palette, art, failed) {
  const cy = 560;
  const field = ctx.createRadialGradient(WIDTH / 2, cy, 60, WIDTH / 2, cy, 1050);
  // A cold crowd gets the lights turned down, like on the results screen.
  (failed ? [...palette.field.slice(1), palette.night] : palette.field)
    .forEach((color, i) => field.addColorStop(i / 2, color));
  ctx.fillStyle = field;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  ctx.fillStyle = 'rgba(255,235,200,.12)';
  for (let i = 0; i < 30; i++) {
    const a = (i / 30) * Math.PI * 2;
    ctx.beginPath();
    ctx.moveTo(WIDTH / 2, cy);
    ctx.arc(WIDTH / 2, cy, 2000, a, a + Math.PI / 30);
    ctx.fill();
  }

  const night = ctx.createLinearGradient(0, 700, 0, 1240);
  night.addColorStop(0, `${palette.night}00`);
  night.addColorStop(1, palette.night);
  ctx.fillStyle = night;
  ctx.fillRect(0, 700, WIDTH, HEIGHT - 700);

  // The weave runs down both edges, so the colours survive whatever Instagram lays on top.
  const w = 36, tile = w * 64 / 24;
  for (const x of [w, WIDTH]) {
    if (!art.band) {
      ctx.fillStyle = palette.primary;
      ctx.fillRect(x - w, 0, w, HEIGHT);
      continue;
    }
    ctx.save();
    ctx.translate(x, 0);
    ctx.rotate(Math.PI / 2);
    for (let y = 0; y < HEIGHT; y += tile) ctx.drawImage(art.band, y, 0, tile, w);
    ctx.restore();
  }
}

function drawBrand(ctx) {
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  font(ctx, 66);
  painted(ctx, 'BUMBÁ', 78, 116, PAPER, '#ff2d3e', 8);
  painted(ctx, 'RUSH', 78 + ctx.measureText('BUMBÁ ').width, 116, '#ffdf8a', '#2ea8ff', 8);
  ctx.textAlign = 'right';
  ctx.fillStyle = PAPER;
  fitText(ctx, t('share.cardEdition'), 420, 27, 18);
  ctx.fillText(t('share.cardEdition'), WIDTH - 80, 122);
}

function drawIdentity(ctx, palette, art, failed) {
  const cx = WIDTH / 2;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (failed) ctx.globalAlpha = 0.45;
  if (art.fan) ctx.drawImage(art.fan, cx - 470, 284, 940, 503);
  ctx.globalAlpha = 1;
  if (art.boi) ctx.drawImage(art.boi, cx - 220, 262, 440, 487);
  else {
    font(ctx, 420, 'system-ui, sans-serif', 800);
    painted(ctx, palette.emblem, cx, 470, palette.primary, palette.enamel[3], 10);
  }
  const label = `${t('share.cardMyBoi')}: ${palette.name}`;
  fitText(ctx, label, 620, 34, 22);
  const width = ctx.measureText(label).width + 84;
  plaque(ctx, palette, cx - width / 2, 182, width, 64, palette.enamel, 16);
  ctx.fillStyle = '#fff';
  ctx.fillText(label, cx, 217);
}

function drawRank(ctx, result, palette, art) {
  const cx = WIDTH / 2, w = 540, h = 262, y = 672;
  const rank = result.failed ? '9.0' : result.rank;
  ctx.save();
  ctx.translate(cx, y + h / 2);
  ctx.rotate(-0.055);
  if (art.card) ctx.drawImage(art.card, -w / 2, -h / 2, w, h);
  else {
    cutRect(ctx, -w / 2, -h / 2, w, h, 30);
    ctx.fillStyle = '#fbeed6';
    ctx.fill();
  }
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, rank, w - 90, 226, 150);
  painted(ctx, rank, 0, 26, palette.mark, INK, 9);
  ctx.restore();

  const title = String(result.title || '').toLocaleUpperCase(locale());
  fitText(ctx, title, 900, 74, 40);
  painted(ctx, title, cx, 1002, PAPER, palette.primary, 8);

  const score = Number(result.score || 0).toLocaleString(locale());
  fitText(ctx, score, 780, 132, 84);
  painted(ctx, score, cx, 1124, '#fff', '#3a2a10', 7);
  ctx.fillStyle = palette.trim;
  font(ctx, 27);
  ctx.fillText(t('share.cardScore'), cx, 1210);
}

/** Split names over at most `rows` lines without cutting any of them. */
function wrapText(ctx, text, maxWidth, rows) {
  const lines = [''];
  for (const word of String(text).split(' ')) {
    const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
    if (ctx.measureText(next).width > maxWidth && lines.length < rows) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  return lines;
}

function drawSong(ctx, result, palette, art) {
  const x = 78, y = 1258, width = WIDTH - x * 2, height = 196;
  plaque(ctx, palette, x, y, width, height);
  if (art.emblem) ctx.drawImage(art.emblem, x + 26, y + 34, 128, 128);
  else {
    ctx.textAlign = 'center';
    ctx.fillStyle = palette.primary;
    font(ctx, 100, 'system-ui, sans-serif', 800);
    ctx.fillText(palette.emblem, x + 90, y + 100);
  }

  const left = x + 180, right = x + width - 34;
  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffce4d';
  font(ctx, 26);
  const level = t(result.difficulty === 'hard' ? 'difficulty.hard' : 'difficulty.normal');
  const mode = playStyleLabel(result.playStyle, result.side);
  const aside = Math.max(ctx.measureText(level).width, ctx.measureText(mode).width);
  ctx.fillText(level, right, y + 50);
  ctx.fillStyle = palette.trim;
  ctx.fillText(mode, right, y + 86);

  const room = right - aside - 30 - left;
  ctx.textAlign = 'left';
  const title = String(result.songTitle || '').toLocaleUpperCase(locale());
  ctx.fillStyle = PAPER;
  fitText(ctx, title, room, 46, 26);
  ctx.fillText(title, left, y + 54);
  ctx.fillStyle = palette.trim;
  const voice = result.vocals ? t('songs.voice', { names: result.vocals }) : palette.band;
  fitText(ctx, voice, room, 24, 16);
  ctx.fillText(voice, left, y + 96);
  if (result.credits) {
    ctx.fillStyle = 'rgba(246,242,234,.82)';
    font(ctx, 20);
    const credits = wrapText(ctx, t('songs.composition', { names: result.credits }), right - left, 2);
    credits.forEach((row, i) => {
      fitText(ctx, row, right - left, 20, 13);
      ctx.fillText(row, left, y + 132 + i * 27);
    });
  }
}

function drawStats(ctx, result, palette) {
  const stats = [
    [t('results.accuracy'), `${Number(result.accuracy || 0).toFixed(1)}%`, '#fff'],
    [t('results.maxCombo'), String(result.maxCombo || 0), '#fff'],
    [t('results.perfect'), String(result.perfect || 0), '#ffce4d'],
    [t('results.finalCrowd'), `${Math.round(result.galera || 0)}%`, '#fff'],
  ];
  const x = 78, y = 1476, width = WIDTH - x * 2, height = 150, cell = width / stats.length;
  plaque(ctx, palette, x, y, width, height);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  stats.forEach(([label, value, color], i) => {
    const cx = x + cell * (i + 0.5);
    if (i) {
      ctx.fillStyle = palette.trim;
      ctx.globalAlpha = 0.45;
      ctx.fillRect(x + cell * i - 1, y + 34, 2, height - 68);
      ctx.globalAlpha = 1;
    }
    ctx.fillStyle = color;
    fitText(ctx, value, cell - 34, 58, 34);
    ctx.fillText(value, cx, y + 64);
    ctx.fillStyle = palette.trim;
    fitText(ctx, label, cell - 26, 23, 14);
    ctx.fillText(label, cx, y + 112);
  });
}

function drawWebsite(ctx, palette) {
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  fitText(ctx, t('share.cardChallenge'), 880, 60, 36);
  painted(ctx, t('share.cardChallenge'), WIDTH / 2, 1692, '#ffdf8a', palette.primary, 7);

  const x = 78, y = 1742, width = WIDTH - x * 2, height = 98;
  plaque(ctx, palette, x, y, width, height, palette.enamel);
  ctx.fillStyle = '#fff';
  fitText(ctx, t('share.cardChallengeCta'), width - 90, 50, 30);
  ctx.fillText(t('share.cardChallengeCta'), WIDTH / 2, y + 51);
}

export async function createResultStory(result) {
  await document.fonts.load(`400 64px ${FONT}`);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  const palette = PALETTES[result.side] || PALETTES.garantido;

  const side = PALETTES[result.side] ? result.side : 'garantido';
  const [boi, fan, emblem, card, band] = await Promise.all([
    loadArt(boiHeadSVG(side), 440, 487),
    loadArt(fanSVG(side), 940, 503),
    loadArt(emblemSVG(side), 128, 128),
    loadArt(juryCardSVG(side, !result.failed && result.rank === '10.0'), 540, 262),
    loadArt(bandSVG(side), 96, 36),
  ]);
  const art = { boi, fan, emblem, card, band };

  drawBackground(ctx, palette, art, result.failed);
  drawBrand(ctx);
  drawIdentity(ctx, palette, art, result.failed);
  drawRank(ctx, result, palette, art);
  drawSong(ctx, result, palette, art);
  drawStats(ctx, result, palette);
  drawWebsite(ctx, palette);
  return canvas;
}

export function canvasToBlob(canvas) {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => blob ? resolve(blob) : reject(new Error('PNG export failed')), 'image/png');
  });
}

function slug(value) {
  return String(value || 'resultado')
    .normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'resultado';
}

export async function shareResultStory(result) {
  const canvas = await createResultStory(result);
  const blob = await canvasToBlob(canvas);
  const mode = playStyleLabel(result.playStyle, result.side);
  const filename = `bumba-rush-${slug(result.songTitle)}-${slug(mode)}-${result.rank || 'f'}.png`;
  const file = new File([blob], filename, { type: 'image/png' });
  const shareData = {
    title: t('share.nativeTitle'),
    text: t('share.nativeText', { score: Number(result.score || 0).toLocaleString(locale()) }),
    files: [file],
  };

  if (navigator.share && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share(shareData);
      return { action: 'shared', blob, filename };
    } catch (error) {
      if (error?.name === 'AbortError') return { action: 'cancelled', blob, filename };
    }
  }

  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
  return { action: 'downloaded', blob, filename };
}

export const RESULT_STORY_SIZE = Object.freeze({ width: WIDTH, height: HEIGHT });
