/**
 * BOI ART — the menus' drawn ornaments: cockades, bands, plaques and icons. The bois
 * themselves are pictures of Motocar's models (public/models, tools/motocar/bake-menu.mjs).
 */

const HEART = 'M0 29C-23 12-33-1-31-14-29-28-10-32 0-16 10-32 29-28 31-14 33-1 23 12 0 29Z';
const STAR = 'M0-34 9.6-12.6 33-10.2 15.6 5.6 20.6 28.6 0 16.8-20.6 28.6-15.6 5.6-33-10.2-9.6-12.6Z';

const LOOKS = {
  garantido: {
    ink: '#1d0409',
    trim: ['#ff5648', '#dc1228', '#8c0719'], metal: ['#ffe6a0', '#f2ae36'], lace: '#eccab2',
  },
  caprichoso: {
    ink: '#01040c',
    trim: ['#4fb0ff', '#1462e6', '#08339a'], metal: ['#f4f9ff', '#9fc4f2'], lace: '#a9c6ee',
  },
};
const look = (side) => LOOKS[side] || LOOKS.garantido;
const lin = (id, x1, y1, x2, y2, stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${
  stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('')}</linearGradient>`;

const mark = (side) => side === 'caprichoso' ? STAR : HEART;

/** A cockade: pleated rosette, metal ring, and the heart or star on a pale disc. */
export function emblemSVG(side) {
  const c = look(side), star = side === 'caprichoso', shape = mark(side);
  const petals = Array.from({ length: 16 }, (_, i) => `<use href="#a" transform="rotate(${i * 22.5})" fill="${i % 2 ? c.trim[1] : c.trim[2]}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100"><defs><path id="a" d="M0 0-11-42Q0-54 11-42Z"/>${
    lin('g', 0, -36, 0, 36, [[0, '#fff6d6'], [0.35, c.metal[0]], [1, c.metal[1]]])}${lin('t', -14, -20, 16, 26, [[0, c.trim[0]], [0.5, c.trim[1]], [1, c.trim[2]]])
  }</defs><g stroke="${c.ink}" stroke-width="2" stroke-linejoin="round">${petals}<circle r="35" fill="url(#g)"/><circle r="28" fill="#fffaf0"/></g><path d="M-27 6A28 28 0 0 0 27 6 30 30 0 0 1-27 6Z" fill="${c.lace}" opacity=".8"/><g transform="translate(0 ${star ? 0 : 2}) scale(.6)"><path d="${shape}" fill="url(#t)" stroke="${c.ink}" stroke-width="3" stroke-linejoin="round"/></g></svg>`;
}

/** Nine-slice plaque with cut corners, the HUD's `--plate` in other enamels. */
const plateSVG = (fill, trim, inner, alpha = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48"><defs>${
  lin('f', 0, 0, 0, 48, fill.map((f, i) => [i / (fill.length - 1), f]))}${lin('t', 0, 0, 0, 48, trim.map((f, i) => [i / (trim.length - 1), f]))
}</defs><path d="M9 .75H39L47.25 9V39L39 47.25H9L.75 39V9Z" fill="url(#f)" fill-opacity="${alpha}" stroke="url(#t)" stroke-width="1.5"/><path d="M10.2 3.6H37.8L44.4 10.2V37.8L37.8 44.4H10.2L3.6 37.8V10.2Z" fill="none" stroke="${inner}" stroke-opacity=".3"/></svg>`;
const GOLD = ['#ffe3a0', '#d8942f', '#8a5317'], SILVER = ['#f4f9ff', '#9dbdea', '#4d6fa6'];
const PLATES = {
  '--card-g': plateSVG(['#fffaf0', '#f0ddbd'], GOLD, '#b4531a'),
  '--card-c': plateSVG(['#ffffff', '#cfdff5'], SILVER, '#1462e6'),
  '--key-gold': plateSVG(['#fff0b4', '#ffce4d', '#eba32a'], ['#fff8dc', '#ffe08a', '#a8661a'], '#fff'),
};

/** Motocar's painted band, 48×12: gold and cream triangles with a point of colour. The neutral one carries both bois'. */
export const bandSVG = (side) => {
  const tri = (x, h, w, fill) => `<path fill="${fill}" d="M${x - w} 12 ${x} ${12 - h}l${w} ${h}z"/>`;
  const red = side === 'caprichoso' ? '#1463d8' : '#e01f26', blue = side === 'garantido' ? '#e01f26' : '#1463d8';
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 12"><path fill="#0b1511" d="M0 0h48v12H0z"/>${
    [6, 30].map((x) => tri(x, 10.5, 6, '#ffc21c')).join('')}${[18, 42].map((x) => tri(x, 10.5, 6, '#fff3dc')).join('')}${
    tri(6, 4.5, 2.5, red)}${tri(42, 4.5, 2.5, red)}${tri(18, 4.5, 2.5, blue)}${tri(30, 4.5, 2.5, blue)}</svg>`;
};

const LINE = 'fill="none" stroke="currentColor" stroke-linecap="round" stroke-linejoin="round"';
const HAND = '<path d="M19 24.5a5 5 0 0 1 10 0V32l8.6 2.2q4.3 1.3 3.7 5.6L40.4 46H22.6L12.2 36.4q2.8-4.2 6.8-1.4Z"/>';

/** 48×48 glyphs in currentColor. Whistle and crowd are the HUD's own. */
export const ICONS = {
  tap: `${HAND}<path ${LINE} stroke-width="3.6" d="M13.6 28.6A12 12 0 1 1 34.4 28.6M24 4V2M8.5 11 6.9 9.7M39.5 11l1.6-1.3"/>`,
  hold: `<path fill-rule="evenodd" d="M24 27.5a9.8 9.8 0 1 1 0 19.6 9.8 9.8 0 0 1 0-19.6Zm0 5.6a4.2 4.2 0 1 0 0 8.4 4.2 4.2 0 0 0 0-8.4Z"/><path ${LINE} stroke-width="4.4" d="M15.5 24.5 24 17l8.5 7.5M15.5 15 24 7.5l8.5 7.5"/><path ${LINE} stroke-width="3" d="M12 2v22M36 2v22"/>`,
  swipe: '<path d="M18 9.5 44.5 24 18 38.5l4.8-10.3H3.5v-8.4h19.3Z"/>',
  whistle: '<path fill-rule="evenodd" d="M19 16H46v10H31.2A12.7 12.7 0 1 1 19 16ZM27.5 16l2.4 5h5.6v-5ZM18.5 24a5.2 5.2 0 1 0 0 10.4 5.2 5.2 0 0 0 0-10.4Zm0 2.7a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5Z"/>'
    + `<path ${LINE} stroke-width="3" d="M24.5 11 21.5 6M31.5 10V4M38.5 11l3-5"/>`,
  crowd: `<g ${LINE} stroke-width="4.6"><path d="M18 29 11.5 9.5M30 29 36.5 9.5"/><path stroke-width="3.8" d="M5.5 37 3 23M42.5 37 45 23"/></g><circle cx="24" cy="15.5" r="5.4"/><circle cx="9.8" cy="26.5" r="4"/><circle cx="38.2" cy="26.5" r="4"/><path d="M15.7 45V29.5q0-6 8.3-6t8.3 6V45ZM3.6 45v-8q0-4.6 5.2-4.6 3.4 0 4.6 1.8V45ZM44.4 45v-8q0-4.6-5.2-4.6-3.4 0-4.6 1.8V45Z"/>`,
  keyboard: '<path fill-rule="evenodd" d="M7 11h34q4.5 0 4.5 4.5v17q0 4.5-4.5 4.5H7q-4.5 0-4.5-4.5v-17Q2.5 11 7 11ZM8 16v5h5.5v-5Zm8.8 0v5h5.5v-5Zm8.9 0v5h5.5v-5Zm8.8 0v5H40v-5ZM8 24.5V32h5.5v-7.5Zm9 3V32h14v-4.5Zm17.5-3V32H40v-7.5Z"/>',
  controller: '<path fill-rule="evenodd" d="M15 11h18q7 0 9 8l3 13.5q1 6.5-4.5 7-3.5 0-6-3.5l-3.5-4.5h-14L13.5 36q-2.5 3.5-6 3.5-5.5-.5-4.5-7L6 19q2-8 9-8Zm-1.5 5.5V20H10v4h3.5v3.5h4V24H21v-4h-3.5v-3.5Zm19.2-.3a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm-4.7 5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Zm9.4 0a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5Z"/>',
  drum: '<path fill-rule="evenodd" d="M24 5c12 0 20.5 3.8 20.5 9v19c0 6-8.5 10-20.5 10S3.5 39 3.5 33V14C3.5 8.8 12 5 24 5Zm0 4C14.5 9 8 11.4 8 14s6.5 5 16 5 16-2.4 16-5-6.5-5-16-5ZM8 20.6v10.9l5.2-8.7Zm9 3.2-5.6 11.5q3 1.8 7 2.7l3.2-13.9Zm9.4.3L29.6 38q4-.9 7-2.7L31 23.8Zm8.4-1.3 5.2 8.7V20.6Z"/>',
  back: `<path ${LINE} stroke-width="7.5" d="M30 8 14 24l16 16"/>`,
  play: '<path d="M13 6.5q0-3 2.8-1.6L41 21.5q3.2 2.5 0 5L15.8 43.1Q13 44.5 13 41.5Z"/>',
  settings: `<path fill-rule="evenodd" d="M20.2 3h7.6l1.1 5.3 3.7 1.6 4.5-3 5.4 5.4-3 4.5 1.6 3.7 5.3 1.1v7.6l-5.3 1.1-1.6 3.7 3 4.5-5.4 5.4-4.5-3-3.7 1.6L27.8 48h-7.6l-1.1-5.3-3.7-1.6-4.5 3-5.4-5.4 3-4.5-1.6-3.7L1.6 29.2v-7.6l5.3-1.1 1.6-3.7-3-4.5 5.4-5.4 4.5 3 3.7-1.6ZM24 17.5a8 8 0 1 0 0 16 8 8 0 0 0 0-16Z"/>`,
  help: `<path ${LINE} stroke-width="6.5" d="M14.5 15.5C15 8.5 20 5.5 25 6c6 .5 9.5 4.5 9 9.5-.5 6-9.5 7-9.5 14.5"/><circle cx="24.2" cy="41" r="4"/>`,
  retry: `<path ${LINE} stroke-width="6" d="M39.5 25A15.5 15.5 0 1 1 33 12.8"/><path d="M29.5 3.5 43 8.5 33.5 20Z"/>`,
  exit: `<path ${LINE} stroke-width="5" d="M21 7H9.5v34H21"/><path d="M29 11.5 45 24 29 36.5v-8.3H17v-8.4h12Z"/>`,
  share: `<path ${LINE} stroke-width="5" d="M10 24v17.5h28V24"/><path d="M24 2.5 37 17h-9.2v14h-7.6V17H11Z"/>`,
  open: `<path ${LINE} stroke-width="7" d="M14 34 34 14M17 13h18v18"/>`,
  tempo: `<path fill-rule="evenodd" d="M18.5 4h11L40 44H8Zm3.3 5L15 35h18L26.2 9Z"/><path ${LINE} stroke-width="4.5" d="M23 32 38 12"/>`,
  clock: `<circle cx="24" cy="24" r="18.5" ${LINE} stroke-width="5.5"/><path ${LINE} stroke-width="5" d="M24 13v11.5l7.5 5"/>`,
  notes: '<path fill-rule="evenodd" d="M24 5a19 19 0 1 1 0 38 19 19 0 0 1 0-38Zm0 6a13 13 0 1 0 0 26 13 13 0 0 0 0-26Zm0 5.5a7.5 7.5 0 1 1 0 15 7.5 7.5 0 0 1 0-15Z"/>',
};

export const iconSVG = (name) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="currentColor">${ICONS[name] || ''}</svg>`;

/** SVG markup as an image source, for <img>, canvas and CSS alike. */
export const svgURI = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** Decode one drawing for a canvas; null if the browser will not have it. */
export async function loadSVG(svg, width, height) {
  try {
    const image = new Image(width, height);
    image.src = svgURI(svg.replace('<svg ', `<svg width="${width}" height="${height}" `));
    await image.decode();
    return image;
  } catch {
    return null;
  }
}

/** All the art as custom properties of the menu screens, for background-image and mask. */
export function boiArtCSS() {
  const art = { ...PLATES, '--band': bandSVG() };
  for (const [side, k] of [['garantido', 'g'], ['caprichoso', 'c']]) {
    Object.assign(art, {
      [`--emblem-${k}`]: emblemSVG(side), [`--band-${k}`]: bandSVG(side),
    });
  }
  for (const name of Object.keys(ICONS)) art[`--ic-${name}`] = iconSVG(name);
  return `.screen{${Object.entries(art).map(([name, svg]) => `${name}:url("${svgURI(svg)}")`).join(';')}}`;
}

/** Costs the document one <style>, however many screens paint with it. */
export function installBoiArt() {
  const sheet = document.createElement('style');
  sheet.textContent = boiArtCSS();
  document.head.append(sheet);
}
