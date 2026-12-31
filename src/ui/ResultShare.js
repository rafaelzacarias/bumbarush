import { locale, playStyleLabel, t } from '../core/I18n.js';

const WIDTH = 1080;
const HEIGHT = 1920;
const SIGN = '"Bungee", sans-serif';
const UI = '"Baloo 2", system-ui, sans-serif';
const INK = '#0d1f16';
const PAPER = '#fff3dc';
const MUTED = '#c3d3c4';
const GOLD = '#ffc21c';
const MARGIN = 84;
const ROOM = WIDTH - MARGIN * 2;

function line(ctx, text, y, size, { x = WIDTH / 2, width = ROOM, color = PAPER, weight = 700, family = UI } = {}) {
  ctx.fillStyle = color;
  ctx.font = `${weight} ${size}px ${family}`;
  const measured = ctx.measureText(text).width;
  if (measured > width) ctx.font = `${weight} ${size * width / measured}px ${family}`;
  ctx.fillText(text, x, y, width);
}

function drawScore(ctx, result, accent) {
  const rank = result.failed ? '9.0' : result.rank;
  line(ctx, result.title || '', 663, 62, { family: SIGN, weight: 400, color: rank === '10.0' ? GOLD : accent });
  line(ctx, Number(result.score || 0).toLocaleString(locale()), 824, 184, { weight: 800 });
  line(ctx, t('share.cardScore'), 946, 32, { color: MUTED });

  const stats = [
    [t('results.rank'), rank],
    [t('results.accuracy'), `${Number(result.accuracy || 0).toFixed(1)}%`],
    [t('results.maxCombo'), String(result.maxCombo || 0)],
  ];
  const cell = ROOM / stats.length;
  ctx.fillStyle = '#fff3dc40';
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
  const help = result.assisted ? [t('results.assistedShort')] : [];
  line(ctx, [name, level, mode, ...help].join('  ·  '), 1410, 30, { color: accent });
  const credit = { color: MUTED, weight: 400 };
  if (result.vocals) line(ctx, t('songs.voice', { names: result.vocals }), 1482, 28, credit);
  if (result.credits) {
    ctx.font = `400 28px ${UI}`;
    const credits = wrapText(ctx, t('songs.composition', { names: result.credits }), ROOM, 2);
    credits.forEach((row, i) => line(ctx, row, 1526 + i * 40, 28, credit));
  }
}

function drawFooter(ctx, result) {
  ctx.textAlign = 'left';
  const brand = { family: SIGN, weight: 400, x: MARGIN };
  line(ctx, 'BUMBÁ', 1720, 54, brand);
  line(ctx, 'RUSH', 1720, 54, { ...brand, x: MARGIN + ctx.measureText('BUMBÁ ').width, color: GOLD });
  ctx.textAlign = 'right';
  const link = { x: WIDTH - MARGIN, width: 450 };
  // A run with help sets no score to beat, so it dares nobody.
  if (!result.assisted) line(ctx, t('share.cardChallenge'), 1696, 24, { ...link, color: MUTED });
  line(ctx, 'bumbarush.com', 1740, 36, link);
}

async function picture(name) {
  const image = new Image();
  image.src = new URL(`models/${name}.webp`, document.baseURI).href;
  await image.decode();
  return image;
}

/** The boi rides past his galera, and the picture fades into the board below. */
function drawScene(ctx, stand, hero, blue) {
  const width = 1290, height = width / stand.width * stand.height;
  ctx.drawImage(stand, (WIDTH - width) / 2, -270, width, height);
  const shade = ctx.createLinearGradient(0, 480, 0, 790);
  shade.addColorStop(0, '#0d1f1600');
  shade.addColorStop(1, INK);
  ctx.fillStyle = '#0b151130';
  ctx.fillRect(0, 0, WIDTH, 800);
  ctx.drawImage(hero, WIDTH / 2 - 320 + (blue ? -10 : 10), -14, 640, 640);
  ctx.fillStyle = shade;
  ctx.fillRect(0, 480, WIDTH, HEIGHT - 480);
}

export async function createResultStory(result) {
  const blue = result.side === 'caprichoso';
  const accent = blue ? '#83d9ff' : '#ff9789';
  const side = blue ? 'c' : 'g';
  const [scene] = await Promise.all([
    Promise.all([picture(`menu-stand-${side}`), picture(`menu-hero-${side}`)]).catch(() => null),
    document.fonts.load(`400 64px ${SIGN}`),
    document.fonts.load(`700 32px ${UI}`),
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
    drawScene(ctx, ...scene, blue);
    ctx.globalAlpha = 1;
  } else {
    line(ctx, blue ? '★' : '♥', 350, 320, { color: accent });
  }
  drawScore(ctx, result, accent);
  drawSong(ctx, result, accent);
  drawFooter(ctx, result);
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
    // Inside the text, not as `url`: with a picture attached, some phones keep only one of the two.
    text: [t(result.assisted ? 'share.nativeTextAssisted' : 'share.nativeText', { score: Number(result.score || 0).toLocaleString(locale()) }), result.link].filter(Boolean).join(' '),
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

/** The dare on its own: a link, which chats show with a preview. */
export async function shareChallenge(result) {
  const text = t('challenge.text', { score: Number(result.score).toLocaleString(locale()), song: result.songTitle });
  if (navigator.share) {
    try {
      await navigator.share({ title: t('share.nativeTitle'), text, url: result.link });
      return 'shared';
    } catch (error) {
      if (error?.name === 'AbortError') return 'cancelled';
    }
  }
  await navigator.clipboard.writeText(`${text} ${result.link}`);
  return 'copied';
}

export const RESULT_STORY_SIZE = Object.freeze({ width: WIDTH, height: HEIGHT });
