import { locale, playStyleLabel, t } from '../core/I18n.js';
import { boiSceneSVG, svgURI } from './BoiArt.js';

const WIDTH = 1080;
const HEIGHT = 1920;
const MARKER = '"Permanent Marker", sans-serif';
const UI = 'system-ui, sans-serif';
const INK = '#080c16';
const PAPER = '#fffaf0';
const MUTED = '#b9c2d5';
const GOLD = '#ffda80';
const MARGIN = 84;
const ROOM = WIDTH - MARGIN * 2;

function line(ctx, text, y, size, { x = WIDTH / 2, width = ROOM, color = PAPER, weight = 700, family = UI } = {}) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${family}`;
  const measured = ctx.measureText(text).width;
  if (measured > width) ctx.font = `${weight} ${size * width / measured}px ${family}`;
  ctx.fillText(text, x, y, width);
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

function drawScore(ctx, result, accent) {
  const rank = result.failed ? '9.0' : result.rank;
  line(ctx, result.title || '', 663, 62, { family: MARKER, weight: 400, color: rank === '10.0' ? GOLD : accent });
  line(ctx, Number(result.score || 0).toLocaleString(locale()), 824, 184, { weight: 800 });
  line(ctx, t('share.cardScore'), 946, 32, { color: MUTED });

  const stats = [
    [t('results.rank'), rank],
    [t('results.accuracy'), `${Number(result.accuracy || 0).toFixed(1)}%`],
    [t('results.maxCombo'), String(result.maxCombo || 0)],
  ];
  const cell = ROOM / stats.length;
  ctx.fillStyle = '#313747';
  ctx.fillRect(MARGIN, 1034, ROOM, 2);
  ctx.fillRect(MARGIN, 1240, ROOM, 2);
  stats.forEach(([label, value], i) => {
    const x = MARGIN + cell * (i + 0.5);
    line(ctx, value, 1112, 64, { x, width: cell - 16 });
    line(ctx, label, 1182, 25, { x, width: cell - 16, color: MUTED });
  });
}

/** Split names over at most `rows` lines without cutting any of them. */
function wrapText(ctx, text, maxWidth, rows) {
  const lines = [''];
  for (const word of String(text).split(' ')) {
    const next = lines[lines.length - 1] ? `${lines[lines.length - 1]} ${word}` : word;
    if (lines[lines.length - 1] && ctx.measureText(next).width > maxWidth && lines.length < rows) lines.push(word);
    else lines[lines.length - 1] = next;
  }
  return lines;
}

function drawSong(ctx, result, accent) {
  const name = result.side === 'caprichoso' ? 'CAPRICHOSO' : 'GARANTIDO';
  const level = t(result.difficulty === 'hard' ? 'difficulty.hard' : 'difficulty.normal');
  const mode = playStyleLabel(result.playStyle, result.side);
  line(ctx, result.songTitle || '', 1340, 54);
  line(ctx, [name, level, mode].join('  ·  '), 1410, 30, { color: accent });
  const credit = { color: MUTED, weight: 400 };
  if (result.vocals) line(ctx, t('songs.voice', { names: result.vocals }), 1482, 28, credit);
  if (result.credits) {
    ctx.font = `400 28px ${UI}`;
    const credits = wrapText(ctx, t('songs.composition', { names: result.credits }), ROOM, 2);
    credits.forEach((row, i) => line(ctx, row, 1526 + i * 40, 28, credit));
  }
}

function drawFooter(ctx) {
  ctx.textAlign = 'left';
  const brand = { family: MARKER, weight: 400, x: MARGIN };
  line(ctx, 'BUMBÁ', 1720, 54, brand);
  line(ctx, 'RUSH', 1720, 54, { ...brand, x: MARGIN + ctx.measureText('BUMBÁ ').width, color: GOLD });
  ctx.textAlign = 'right';
  const link = { x: WIDTH - MARGIN, width: 450 };
  line(ctx, t('share.cardChallenge'), 1696, 24, { ...link, color: MUTED });
  line(ctx, 'bumbarush.com', 1740, 36, link);
}

export async function createResultStory(result) {
  const blue = result.side === 'caprichoso';
  const accent = blue ? '#83d9ff' : '#ff9789';
  const [scene] = await Promise.all([
    loadArt(boiSceneSVG(result.side), WIDTH, 780),
    document.fonts.load(`400 64px ${MARKER}`),
  ]);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  ctx.fillStyle = INK;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  if (scene) {
    ctx.globalAlpha = result.failed ? 0.55 : 1;
    ctx.drawImage(scene, 0, 0);
    ctx.globalAlpha = 1;
  } else {
    line(ctx, blue ? '★' : '♥', 350, 320, { color: accent });
  }
  drawScore(ctx, result, accent);
  drawSong(ctx, result, accent);
  drawFooter(ctx);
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
