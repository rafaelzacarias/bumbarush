import { locale, t } from '../core/I18n.js';

const WIDTH = 1080;
const HEIGHT = 1920;
const FONT = '"Permanent Marker", "Arial Narrow", sans-serif';
const UI_FONT = 'system-ui, -apple-system, "Segoe UI", sans-serif';

const PALETTES = {
  garantido: {
    name: 'GARANTIDO',
    band: 'BATUCADA',
    emblem: '♥',
    primary: '#ff3347',
    secondary: '#ff7a38',
    deep: '#26030c',
    haze: '#740716',
  },
  caprichoso: {
    name: 'CAPRICHOSO',
    band: 'MARUJADA DE GUERRA',
    emblem: '★',
    primary: '#35b6ff',
    secondary: '#8ef1ff',
    deep: '#031a3b',
    haze: '#063c75',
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

function line(ctx, x1, y1, x2, y2, color, width = 2) {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = color;
  ctx.lineWidth = width;
  ctx.stroke();
}

function roundedRect(ctx, x, y, width, height, radius) {
  const r = Math.min(radius, width / 2, height / 2);
  ctx.beginPath();
  ctx.moveTo(x + r, y);
  ctx.arcTo(x + width, y, x + width, y + height, r);
  ctx.arcTo(x + width, y + height, x, y + height, r);
  ctx.arcTo(x, y + height, x, y, r);
  ctx.arcTo(x, y, x + width, y, r);
  ctx.closePath();
}

function wrapLines(ctx, text, maxWidth, maxLines = 2) {
  const words = String(text).split(/\s+/).filter(Boolean);
  const lines = [];
  let current = '';
  for (const word of words) {
    const next = current ? `${current} ${word}` : word;
    if (current && ctx.measureText(next).width > maxWidth) {
      lines.push(current);
      current = word;
      if (lines.length === maxLines - 1) break;
    } else {
      current = next;
    }
  }
  const used = lines.join(' ').split(/\s+/).filter(Boolean).length;
  const rest = words.slice(used).join(' ');
  if (rest) lines.push(rest);
  return lines.slice(0, maxLines);
}

function drawBackground(ctx, palette) {
  const base = ctx.createLinearGradient(0, 0, WIDTH, HEIGHT);
  base.addColorStop(0, '#05040a');
  base.addColorStop(0.38, palette.deep);
  base.addColorStop(0.68, '#07060b');
  base.addColorStop(1, '#020207');
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  const sky = ctx.createLinearGradient(0, 0, 0, 850);
  sky.addColorStop(0, `${palette.haze}d9`);
  sky.addColorStop(0.55, `${palette.deep}40`);
  sky.addColorStop(1, '#05040a00');
  ctx.fillStyle = sky;
  ctx.fillRect(0, 0, WIDTH, 900);

  // Open Bumbodromo rig: perspective trusses and light runs converge above
  // the result instead of becoming generic decorative stripes.
  ctx.save();
  ctx.globalAlpha = 0.22;
  for (let i = -6; i <= 6; i++) {
    const x = WIDTH / 2 + i * 128;
    line(ctx, WIDTH / 2, 245, x, 1010, i % 2 ? palette.primary : '#f6f2ea', 5);
  }
  for (let y = 330; y <= 940; y += 86) {
    const spread = (y - 210) * 0.74;
    line(ctx, WIDTH / 2 - spread, y, WIDTH / 2 + spread, y, '#f6f2ea', 3);
  }
  ctx.restore();

  // Arena bowl arcs anchor the lower half and leave the centre quiet for stats.
  ctx.save();
  ctx.translate(WIDTH / 2, 1850);
  for (let radius = 470; radius <= 1130; radius += 92) {
    ctx.beginPath();
    ctx.arc(0, 0, radius, Math.PI * 1.10, Math.PI * 1.90);
    ctx.strokeStyle = radius % 184 === 0 ? `${palette.secondary}35` : '#ffffff14';
    ctx.lineWidth = radius % 184 === 0 ? 8 : 3;
    ctx.stroke();
  }
  ctx.restore();

  const vignette = ctx.createRadialGradient(WIDTH / 2, 880, 250, WIDTH / 2, 880, 1080);
  vignette.addColorStop(0, '#00000000');
  vignette.addColorStop(0.72, '#00000025');
  vignette.addColorStop(1, '#000000c7');
  ctx.fillStyle = vignette;
  ctx.fillRect(0, 0, WIDTH, HEIGHT);

  // Side identity rail. It remains readable when Instagram places UI over the
  // top and bottom safe zones because the colour signal spans the whole story.
  const rail = ctx.createLinearGradient(0, 0, 0, HEIGHT);
  rail.addColorStop(0, palette.secondary);
  rail.addColorStop(0.45, palette.primary);
  rail.addColorStop(1, '#ffce4d');
  ctx.fillStyle = rail;
  ctx.fillRect(0, 0, 18, HEIGHT);
  ctx.fillRect(WIDTH - 18, 0, 18, HEIGHT);
}

function drawBrand(ctx, palette) {
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillStyle = '#f6f2ea';
  font(ctx, 52);
  ctx.fillText('BUMBÁ RUSH', 78, 105);

  ctx.textAlign = 'right';
  ctx.fillStyle = palette.secondary;
  font(ctx, 28);
  ctx.fillText(t('share.cardResult'), WIDTH - 78, 96);
  ctx.fillStyle = '#ffffff82';
  font(ctx, 20, UI_FONT, 700);
  ctx.fillText(t('share.cardEdition'), WIDTH - 78, 132);

  line(ctx, 78, 172, WIDTH - 78, 172, '#ffffff30', 2);
}

function drawIdentity(ctx, palette) {
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.globalAlpha = 0.11;
  ctx.fillStyle = palette.primary;
  font(ctx, 560, UI_FONT, 800);
  ctx.fillText(palette.emblem, WIDTH / 2, 470);
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.fillStyle = palette.secondary;
  font(ctx, 28);
  ctx.fillText(t('share.cardMyBoi'), WIDTH / 2, 228);
  font(ctx, 54);
  ctx.fillText(palette.name, WIDTH / 2, 282);
}

function drawRank(ctx, result, palette) {
  const rank = result.failed ? 'F' : result.rank;
  ctx.save();
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = palette.primary;
  ctx.shadowBlur = 54;
  ctx.lineJoin = 'round';
  font(ctx, rank.length > 1 ? 300 : 360);
  ctx.lineWidth = 20;
  ctx.strokeStyle = '#05040a';
  ctx.strokeText(rank, WIDTH / 2, 500);
  const grade = ctx.createLinearGradient(0, 330, 0, 650);
  grade.addColorStop(0, '#ffffff');
  grade.addColorStop(0.42, '#fff4c7');
  grade.addColorStop(1, palette.primary);
  ctx.fillStyle = grade;
  ctx.fillText(rank, WIDTH / 2, 500);
  ctx.restore();

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#f6f2ea';
  const title = String(result.title || '').toLocaleUpperCase(locale());
  fitText(ctx, title, 880, 52, 30);
  ctx.fillText(title, WIDTH / 2, 710);

  ctx.fillStyle = '#ffffff70';
  font(ctx, 22, UI_FONT, 800);
  ctx.fillText(t('share.cardScore'), WIDTH / 2, 770);
  ctx.fillStyle = '#ffffff';
  const score = Number(result.score || 0).toLocaleString(locale());
  fitText(ctx, score, 900, 112, 68);
  ctx.fillText(score, WIDTH / 2, 858);
}

function drawSong(ctx, result, palette) {
  const x = 74;
  const y = 960;
  const width = WIDTH - x * 2;
  const height = 182;

  ctx.fillStyle = '#05040acc';
  roundedRect(ctx, x, y, width, height, 8);
  ctx.fill();
  ctx.strokeStyle = `${palette.primary}99`;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = palette.primary;
  ctx.fillRect(x, y, 12, height);

  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffffff8c';
  font(ctx, 20, UI_FONT, 800);
  ctx.fillText(t('share.cardToada'), x + 42, y + 42);

  const title = String(result.songTitle || '').toLocaleUpperCase(locale());
  ctx.fillStyle = '#f6f2ea';
  fitText(ctx, title, width - 230, 46, 24);
  ctx.fillText(title, x + 42, y + 95);

  ctx.fillStyle = '#ffffff72';
  font(ctx, 21, UI_FONT, 700);
  ctx.fillText(result.vocals ? t('songs.voice', { names: result.vocals }) : palette.band, x + 42, y + 145);

  ctx.textAlign = 'right';
  ctx.fillStyle = '#ffce4d';
  font(ctx, 28);
  ctx.fillText(t(result.difficulty === 'hard' ? 'difficulty.hard' : 'difficulty.normal'), x + width - 34, y + 44);
  ctx.fillStyle = palette.primary;
  font(ctx, 66, UI_FONT, 800);
  ctx.fillText(palette.emblem, x + width - 46, y + 124);
}

function drawStats(ctx, result, palette) {
  const stats = [
    [t('results.accuracy'), `${Number(result.accuracy || 0).toFixed(1)}%`],
    [t('results.maxCombo'), String(result.maxCombo || 0)],
    [t('results.perfect'), String(result.perfect || 0)],
    [t('results.finalCrowd'), `${Math.round(result.galera || 0)}%`],
  ];
  const x = 74;
  const y = 1204;
  const gap = 16;
  const cellWidth = (WIDTH - x * 2 - gap) / 2;
  const cellHeight = 132;

  for (let i = 0; i < stats.length; i++) {
    const col = i % 2;
    const row = Math.floor(i / 2);
    const cx = x + col * (cellWidth + gap);
    const cy = y + row * (cellHeight + gap);
    ctx.fillStyle = '#ffffff0d';
    roundedRect(ctx, cx, cy, cellWidth, cellHeight, 8);
    ctx.fill();
    ctx.strokeStyle = '#ffffff20';
    ctx.lineWidth = 2;
    ctx.stroke();

    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#ffffff78';
    font(ctx, 18, UI_FONT, 800);
    ctx.fillText(stats[i][0], cx + 26, cy + 34);
    ctx.fillStyle = i === 0 ? '#ffce4d' : palette.secondary;
    font(ctx, 55);
    ctx.fillText(stats[i][1], cx + 26, cy + 91);
  }
}

function drawChallenge(ctx, result, palette) {
  const y = 1534;
  line(ctx, 74, y, WIDTH - 74, y, '#ffffff2b', 2);

  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = '#ffce4d';
  font(ctx, 27);
  ctx.fillText(t('share.cardChallengeKicker'), WIDTH / 2, y + 60);

  ctx.fillStyle = '#f6f2ea';
  const challenge = t('share.cardChallenge');
  fitText(ctx, challenge, 880, 58, 36);
  const lines = wrapLines(ctx, challenge, 880, 2);
  const lineHeight = 58;
  const startY = y + 126 - ((lines.length - 1) * lineHeight) / 2;
  lines.forEach((value, index) => ctx.fillText(value, WIDTH / 2, startY + index * lineHeight));

  ctx.fillStyle = `${palette.primary}35`;
  roundedRect(ctx, 175, 1742, WIDTH - 350, 74, 8);
  ctx.fill();
  ctx.strokeStyle = palette.primary;
  ctx.lineWidth = 3;
  ctx.stroke();
  ctx.fillStyle = '#ffffff';
  font(ctx, 29);
  ctx.fillText('#BUMBÁRUSH  ·  #PARINTINS', WIDTH / 2, 1779);

  ctx.fillStyle = '#ffffff68';
  font(ctx, 19, UI_FONT, 700);
  ctx.fillText(t('share.cardFooter'), WIDTH / 2, 1870);
}

export async function createResultStory(result) {
  await document.fonts.load(`400 64px ${FONT}`);
  const canvas = document.createElement('canvas');
  canvas.width = WIDTH;
  canvas.height = HEIGHT;
  const ctx = canvas.getContext('2d', { alpha: false });
  const palette = PALETTES[result.side] || PALETTES.garantido;

  drawBackground(ctx, palette);
  drawBrand(ctx, palette);
  drawIdentity(ctx, palette);
  drawRank(ctx, result, palette);
  drawSong(ctx, result, palette);
  drawStats(ctx, result, palette);
  drawChallenge(ctx, result, palette);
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
  const filename = `bumba-rush-${slug(result.songTitle)}-${result.rank || 'f'}.png`;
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
