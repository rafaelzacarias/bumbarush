/**
 * BOI ART — two prints of the river at dusk. The menu and the share image use
 * the same landscape; the launcher takes just the portrait from it.
 */

const LOOKS = {
  garantido: {
    sky: ['#ff9253', '#cc233b', '#430f29'], sun: ['#ffedac', '#ff914d'], bank: '#59152c',
    coat: ['#fff9e7', '#ffe2bb', '#c57a60'], shadow: '#914444', rim: '#ffedac',
    horn: ['#ffdf95', '#ba6333', '#491e22'], muzzle: ['#a66755', '#421e27'],
    cloth: ['#ff3d36', '#bf082b', '#550722'], mark: '#df0e30', ink: '#240f1c',
  },
  caprichoso: {
    sky: ['#58e1ff', '#1754c0', '#101946'], sun: ['#edfcff', '#78dfff'], bank: '#112b65',
    coat: ['#334c74', '#101b37', '#080c1e'], shadow: '#050817', rim: '#95eaff',
    horn: ['#d5f7ff', '#5a92cf', '#0c2052'], muzzle: ['#334366', '#090e22'],
    cloth: ['#42c5ff', '#095be5', '#031e67'], mark: '#34baff', ink: '#040716',
  },
};

const HEART = 'M0 29C-23 12-33-1-31-14-29-28-10-32 0-16 10-32 29-28 31-14 33-1 23 12 0 29Z';
const STAR = 'M0-34 9.6-12.6 33-10.2 15.6 5.6 20.6 28.6 0 16.8-20.6 28.6-15.6 5.6-33-10.2-9.6-12.6Z';

const look = (side) => LOOKS[side] || LOOKS.garantido;
const stops = (colors) => colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('');
const gradient = (id, colors) => `<linearGradient id="${id}" x2="0" y2="1">${stops(colors)}</linearGradient>`;
const pair = (id, drawing) => `<g id="${id}">${drawing}</g><use href="#${id}" transform="scale(-1 1)"/>`;
const mark = (side) => side === 'caprichoso' ? STAR : HEART;

/** Swept horns, a long bridge and a narrow, shadowed muzzle. */
function portrait(side) {
  const c = look(side);
  const [light, mid, dark] = c.coat;
  return `<defs>
    ${gradient('horn', c.horn)}${gradient('nose', c.muzzle)}
    <linearGradient id="coat" x1=".15" y1=".24" x2=".92" y2=".6">${stops(c.coat)}</linearGradient>
  </defs>
  ${pair('horns', `
    <path fill="url(#horn)" d="M63 108C152 107 223 81 239 5Q258 125 78 159Z"/>
    <path fill="${c.rim}" d="M76 108C155 105 222 78 239 5 232 71 176 109 76 121Z"/>
    <path fill="${c.horn[2]}" d="M78 140Q222 120 238 45 227 131 78 159Z"/>
    <path fill="${c.cloth[1]}" d="M98 105L115 103Q132 123 132 145L114 151Q112 124 98 105Z"/>
    <path fill="${c.rim}" d="M120 102L126 101Q142 119 142 141L137 143Q134 117 120 102Z"/>
    <path fill="${c.shadow}" d="M75 168C124 131 165 149 207 161Q161 227 77 193Z"/>
    <path fill="${mid}" d="M85 160C128 129 170 154 211 160 166 165 136 146 85 181Z"/>
    <path fill="${dark}" d="M103 194Q152 194 195 167 161 210 103 194Z"/>
    <path fill="${c.rim}" d="M100 153C134 129 181 157 211 160 168 161 134 138 100 153Z"/>`)}
  <path fill="url(#coat)" d="M0 80Q56 76 87 114L91 148Q108 176 92 207L75 232Q56 274 59 307L49 348Q43 376 0 376T-49 348L-59 307Q-56 274-75 232L-92 207Q-108 176-91 148L-87 114Q-56 76 0 80Z"/>
  ${pair('cheeks', `
    <path fill="${c.shadow}" d="M65 100Q90 123 73 166L94 174 82 192 49 202 68 212 51 271 58 300Q61 246 92 207 109 178 91 148L87 114Z"/>
    <path fill="${light}" d="M39 186Q58 147 84 163L62 168Z"/>
    <path fill="${dark}" d="M31 197L55 173 85 168 62 194 47 227Z"/>
    <path fill="${c.ink}" d="M48 193Q62 170 87 179L79 183Q75 199 48 193Z"/>
    <path fill="${c.horn[0]}" d="M56 192Q74 194 76 181L81 181Q77 197 56 192Z"/>
    <circle cx="64" cy="184" r="2.8" fill="#fff"/>
    <path fill="${light}" d="M79 199L50 234 54 212Z"/>
    <path fill="${c.shadow}" d="M27 216L51 287 37 276Z"/>
    <path fill="${c.rim}" d="M0 80Q56 76 87 114L91 148Q108 176 92 207L75 232 91 190 83 153 79 118Q57 90 0 80Z"/>`)}
  <path fill="${light}" d="M-54 147L-68 119Q-39 87 2 90L-33 102ZM-7 185L6 232 24 270-30 273-14 252Z"/>
  <path fill="${c.mark}" d="${mark(side)}" transform="translate(0 134) scale(1.23)"/>
  <path fill="${c.ink}" d="M-58 296Q-52 280-30 279L0 282 30 279Q52 280 58 296L65 324Q59 351 0 355T-65 324Z"/>
  <path fill="url(#nose)" d="M0 283C29 277 46 272 57 294L65 320Q65 348 0 345-65 348-65 320L-57 294C-46 272-29 277 0 283Z"/>
  ${pair('nostrils', `
    <path fill="${c.ink}" d="M19 325C23 300 49 288 51 307Q51 319 38 318L42 310Z"/>
    <path fill="${c.horn[0]}" d="M14 312Q39 269 52 299 39 285 14 312Z"/>
    <path fill="${c.rim}" d="M57 294L65 320Q65 337 34 342L55 331Z"/>`)}
  <path fill="${c.shadow}" d="M-44 352Q0 366 44 352L26 369H-26Z"/>`;
}

export const boiHeadSVG = (side) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-250 0 500 386">${portrait(side)}</svg>`;

export function emblemSVG(side) {
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-35 -35 70 70"><path d="${mark(side)}" fill="${look(side).cloth[0]}"/></svg>`;
}

/** The wide riverbanks bleed off the edges; the horns fit in the centre square. */
export function boiSceneSVG(side) {
  const c = look(side);
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-800 0 1600 560" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="sky" gradientUnits="userSpaceOnUse" cx="0" cy="306" r="475">${stops(c.sky)}</radialGradient>
      ${gradient('sun', c.sun)}${gradient('water', [c.sky[1], c.bank, c.ink])}${gradient('cloak', c.cloth)}
      <linearGradient id="shade" x2="0" y2="1">
        <stop stop-color="#080c16" stop-opacity="0"/><stop offset=".7" stop-color="#080c16" stop-opacity=".88"/><stop offset="1" stop-color="#080c16"/>
      </linearGradient>
      <path id="palm" d="M-4 0Q12-64 0-124Q-20-111-23-84Q-29-112-9-126Q-32-128-51-106Q-42-131-11-132Q-31-145-48-138Q-23-153-3-135Q-15-156-35-163Q-6-162 2-138Q18-159 46-151Q24-151 9-135Q31-143 54-122Q32-132 11-127Q36-125 39-94Q28-115 6-123Q20-64 7 0Z"/>
    </defs>
    <path fill="url(#sky)" d="M-800 0H800V560H-800Z"/>
    <circle fill="url(#sun)" cy="212" r="159"/>
    <g fill="${c.sun[0]}">
      <path opacity=".28" d="M-551 168L-352 158-270 167-196 170ZM-420 211L-174 204-111 211ZM151 228L305 219 523 228ZM212 142L388 130 459 142Z"/>
      <path opacity=".75" d="M-325 91l3 8 8 2-8 2-3 8-2-8-8-2 8-2ZM264 55l2 6 6 2-6 2-2 6-2-6-6-2 6-2Z"/>
      <path stroke="${c.sun[0]}" stroke-width="4" stroke-linecap="round" d="M-462 41h0m92 18h0m96 75h0m104-73h0m58-25h0m190 11h0m105 1h0m110 129h0m50-77h0m43-66h0m91 152h0"/>
    </g>
    <path fill="${c.bank}" opacity=".6" d="M-800 290L-448 241Q-352 230-272 272L-242 266-160 288-120 282 0 309 195 270 240 274 327 243 410 248 800 204V324H-800Z"/>
    <g fill="${c.ink}">
      <use href="#palm" transform="translate(-342 307) rotate(10)"/>
      <use href="#palm" transform="translate(-275 309) scale(.54) rotate(-7)"/>
      <use href="#palm" transform="translate(308 306) scale(-.76 .76) rotate(10)"/>
      <use href="#palm" transform="translate(394 292) scale(-1.12 1.12) rotate(-4)"/>
      <path d="M-800 234L-460 243Q-416 223-376 256Q-331 244-315 277Q-279 265-248 290Q-211 280-165 309L0 320 171 306Q211 281 237 286Q279 262 315 275Q341 239 387 251Q430 207 552 246L800 208V325H-800Z"/>
    </g>
    <path fill="url(#water)" d="M-800 315H800V560H-800Z"/>
    <path fill="${c.rim}" opacity=".5" d="M-327 317H351L18 326ZM-381 332H-213L-218 335ZM-289 347H-93L-238 351ZM-344 370H-210L-275 373ZM139 339L334 342H149ZM246 355H409L269 359ZM182 366H319L204 370Z"/>
    <g transform="translate(0 24)">
      <path fill="url(#cloak)" d="M-310 536Q-250 306-144 274L-86 198H86L144 274Q250 306 310 536Z"/>
      ${pair('folds', `
        <path fill="${c.cloth[2]}" d="M0 536V250L92 212Q116 336 243 484L124 453 159 536Z"/>
        <path fill="${c.cloth[0]}" d="M278 444Q208 309 137 303L88 215 158 285Q233 314 278 444Z"/>
        <path fill="${c.rim}" d="M103 266Q161 363 248 401 135 367 103 266Z"/>`)}
      ${portrait(side)}
    </g>
    <path fill="url(#shade)" d="M-800 366H800V560H-800Z"/>
  </svg>`;
}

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
  arrow: `<path ${LINE} stroke-width="4" d="M6 24H42M27 9l15 15-15 15"/>`,
};

export const iconSVG = (name) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" fill="currentColor">${ICONS[name] || ''}</svg>`;

/** SVG markup as an image source, for <img>, canvas and CSS alike. */
export const svgURI = (svg) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** All the art as custom properties of the menu screens, for background-image and mask. */
export function boiArtCSS() {
  const art = {};
  for (const [side, k] of [['garantido', 'g'], ['caprichoso', 'c']]) {
    art[`--scene-${k}`] = boiSceneSVG(side);
    art[`--emblem-${k}`] = emblemSVG(side);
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
