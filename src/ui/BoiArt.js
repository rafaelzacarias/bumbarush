/**
 * BOI ART — one drawing of each boi, after the real ones, for every screen: the
 * menus, the share card's river scene and the app icon. The menus' own festival
 * artwork is below it.
 */

const SCENES = {
  garantido: { sky: ['#ff9253', '#cc233b', '#430f29'], sun: ['#ffedac', '#ff914d'], bank: '#59152c', rim: '#ffedac', ink: '#240f1c' },
  caprichoso: { sky: ['#58e1ff', '#1754c0', '#101946'], sun: ['#edfcff', '#78dfff'], bank: '#112b65', rim: '#95eaff', ink: '#040716' },
};

const HEART = 'M0 29C-23 12-33-1-31-14-29-28-10-32 0-16 10-32 29-28 31-14 33-1 23 12 0 29Z';
const STAR = 'M0-34 9.6-12.6 33-10.2 15.6 5.6 20.6 28.6 0 16.8-20.6 28.6-15.6 5.6-33-10.2-9.6-12.6Z';

const stops = (colors) => colors.map((color, i) => `<stop offset="${i / (colors.length - 1)}" stop-color="${color}"/>`).join('');
const gradient = (id, colors) => `<linearGradient id="${id}" x2="0" y2="1">${stops(colors)}</linearGradient>`;
const mark = (side) => side === 'caprichoso' ? STAR : HEART;

export const boiHeadSVG = (side) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -6 320 354">${drawBoi(side)}</svg>`;

/** The wide riverbanks bleed off the edges; the horns fit in the centre square. */
export function boiSceneSVG(side) {
  const c = SCENES[side] || SCENES.garantido;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-800 0 1600 560" preserveAspectRatio="xMidYMid slice">
    <defs>
      <radialGradient id="sky" gradientUnits="userSpaceOnUse" cx="0" cy="306" r="475">${stops(c.sky)}</radialGradient>
      ${gradient('sun', c.sun)}${gradient('water', [c.sky[1], c.bank, c.ink])}
      <linearGradient id="shade" x2="0" y2="1">
        <stop stop-color="#080c16" stop-opacity="0"/><stop offset=".44" stop-color="#080c16" stop-opacity=".9"/><stop offset="1" stop-color="#080c16"/>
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
    <g transform="translate(-179.2 17) scale(1.12)">${drawBoi(side)}</g>
    <path fill="url(#shade)" d="M-800 330H800V560H-800Z"/>
  </svg>`;
}

const LOOKS = {
  garantido: {
    ink: '#1d0409', rim: '#ff9d52', glint: 0.9,
    coat: ['#fffefb', '#f6ece3', '#cfb3a8'], shade: '#8f6a69', line: '#b3918b',
    horn: ['#160b08', '#6e4220', '#cfa268', '#fff4dc'], ear: ['#f3e4d8', '#8d5d40', '#2b120a'],
    nose: ['#54454a', '#1d1216', '#0b0608'], sheen: '#a8959a', iris: ['#1a0a06', '#6b3a1c'],
    satin: ['#ffffff', '#f1e2d8', '#c3a097'],
    trim: ['#ff5648', '#dc1228', '#8c0719'], metal: ['#ffe6a0', '#f2ae36'], lace: '#eccab2',
  },
  caprichoso: {
    ink: '#01040c', rim: '#63d0ff', glint: 0.2,
    coat: ['#3c4356', '#161a26', '#06080f'], shade: '#010207', line: '#5d6a86',
    horn: ['#150803', '#c0640a', '#f7b440', '#fff5da'], ear: ['#120b0a', '#e8761a', '#ffd65e'],
    nose: ['#6d768a', '#272c39', '#0a0c13'], sheen: '#b4c1d6', iris: ['#c4690c', '#ffc24a'],
    satin: ['#ffffff', '#dbe7f5', '#8fa9cc'],
    trim: ['#4fb0ff', '#1462e6', '#08339a'], metal: ['#f4f9ff', '#9fc4f2'], lace: '#a9c6ee',
  },
};
const FITAS = ['#1f6fe0', '#f08a1c', '#5cb531', '#d3246e', '#f6c927', '#5a34b0', '#12a07c'];

const look = (side) => LOOKS[side] || LOOKS.garantido;
const lin = (id, x1, y1, x2, y2, stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${
  stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('')}</linearGradient>`;

/** The satin across the chest hangs from an arc; x runs from hem to hem, k down the cloth. */
const onSatin = (x, k) => `${Math.round(160 + (x - 160) * (1 + k * 0.05))} ${Math.round(330 - ((x - 160) / 116) ** 2 * 24 + k * 34)}`;

/**
 * 320 wide, from the horn tips at 0 to the hem of the satin at 348. A long face with
 * the nose painted black, bone horns burnt at the tips, leaf ears. Key light from the
 * upper left, a coloured rim from behind on the right.
 */
function drawBoi(side) {
  const c = look(side), star = side === 'caprichoso';
  let pairs = 0;
  const twice = (s) => { const id = `p${pairs++}`; return `<g id="${id}">${s}</g><use href="#${id}" transform="matrix(-1 0 0 1 320 0)"/>`; };
  // The lamp is on the left for both eyes, so the mirrored one carries its glint on the other side.
  const eye = (glint) => `<g clip-path="url(#y)"><circle cx="206" cy="184" r="11.5" fill="url(#i)"/><circle cx="206" cy="184" r="${star ? 5.6 : 7.6}" fill="#050203"/><circle cx="${206 + glint}" cy="179.5" r="3.4" fill="#fff"/></g>`;
  const lids = star ? 'M187 193C190 180 204 171 226 174 224 187 213 196 201 197 195 197 190 196 187 193Z' : 'M186 184C191 173 203 169 213 173 221 176 226 183 228 191 220 197 208 199 199 197 192 195 188 190 186 184Z';
  const fitas = star ? Array.from({ length: 15 }, (_, i) => {
    const x = 52 + i * 14.4, long = 0.72 + ((i * 7) % 5) * 0.06;
    return `<path d="M${onSatin(x, 0)}L${onSatin(x + 10, 0)} ${onSatin(x + 10, long)} ${onSatin(x, long - 0.08)}Z" fill="${FITAS[(i * 3) % 7]}"/>`;
  }).join('') : '';
  const folds = Array.from({ length: 8 }, (_, i) => `M${onSatin(60 + i * 28.6, 0.12)}L${onSatin(60 + i * 28.6, 0.95)}`).join('');
  return `<defs>${[
    lin('c', 104, 96, 224, 262, [[0, c.coat[0]], [0.48, c.coat[1]], [1, c.coat[2]]]),
    lin('b', 70, 220, 262, 330, [[0, c.coat[0]], [0.4, c.coat[1]], [1, c.coat[2]]]),
    lin('h', 262, 0, 244, 118, [[0.05, c.horn[0]], [0.36, c.horn[1]], [0.62, c.horn[2]], [0.9, c.horn[3]]]),
    lin('e', 220, 150, 310, 184, [[0.05, c.ear[0]], [0.5, c.ear[1]], [1, c.ear[2]]]),
    lin('n', 0, 266, 0, 326, [[0, c.nose[0]], [0.4, c.nose[1]], [1, c.nose[2]]]),
    lin('s', 60, 300, 256, 346, [[0, c.satin[0]], [0.5, c.satin[1]], [1, c.satin[2]]]),
    lin('t', -14, -24, 14, 26, [[0, c.trim[0]], [0.5, c.trim[1]], [1, c.trim[2]]]),
    lin('i', 0, 173, 0, 195, [[0, c.iris[0]], [1, c.iris[1]]]),
    lin('k', 40, 0, 300, 60, [[0.2, c.rim, 0.2], [0.9, c.rim, 1]]),
  ].join('')}`
    + '<path id="N" d="M113 196C84 226 57 262 44 306Q160 354 276 306C263 262 236 226 207 196Z"/>'
    + `<path id="S" d="M${onSatin(44, 0)}Q160 354 ${onSatin(276, 0)}L${onSatin(276, 1)}Q160 388 ${onSatin(44, 1)}Z"/>`
    + '<path id="E" d="M208 141C238 126 281 138 313 181 282 197 236 193 210 169Z"/>'
    + '<path id="H" d="M192 97C226 101 253 92 265 72 276 52 274 25 261 0 287 24 300 57 293 88 285 121 254 140 214 141Z"/>'
    + '<path id="F" d="M160 91C183 90 203 98 213 113 222 128 224 147 222 165 220 184 211 199 206 217 201 234 199 250 200 266 201 277 207 288 206 303 205 325 188 340 160 340 132 340 115 325 114 303 113 288 119 277 120 266 121 250 119 234 114 217 109 199 100 184 98 165 96 147 98 128 107 113 117 98 137 90 160 91Z"/>'
    + `<path id="B" d="${mark(side)}"/><clipPath id="y"><path d="${lids}"/></clipPath>`
    + `<g id="A"><use href="#N"/><use href="#S"/>${twice('<use href="#E"/><use href="#H"/>')}<use href="#F"/></g></defs>`
    + '<g stroke-linejoin="round" stroke-linecap="round">'
    + `<use href="#A" stroke="url(#k)" stroke-width="13"/><use href="#A" stroke="${c.ink}" stroke-width="9"/>`
    /* chest and satin */
    + `<use href="#N" fill="url(#b)"/><path d="M207 208C216 250 214 300 200 326Q240 322 276 306 263 262 236 226Z" fill="${c.shade}" opacity=".34"/><path d="M118 214C120 262 134 316 160 342 186 316 200 262 202 214Z" fill="${c.shade}" opacity=".62"/>`
    + `<use href="#S" fill="url(#s)" stroke="${c.ink}" stroke-width="2.6"/><path d="${folds}" stroke="${c.satin[2]}" stroke-width="3" opacity=".7"/>${fitas}`
    + `<path d="M44 306Q160 354 276 306" fill="none" stroke="${star ? c.metal[1] : c.trim[1]}" stroke-width="5"/>`
    /* ears and horns */
    + `<g stroke="${c.ink}" stroke-width="2.6">${twice('<use href="#E" fill="url(#c)"/>')}</g>`
    + twice(`<path d="M219 150C243 138 275 148 301 178 274 187 240 184 219 167Z" fill="url(#e)"/><path d="M219 156C240 152 266 160 288 176 262 180 238 178 219 167Z" fill="${c.ink}" opacity="${star ? 0.28 : 0.34}"/>`)
    + `<g stroke="${c.ink}" stroke-width="2.6">${twice('<use href="#H" fill="url(#h)"/>')}<use href="#F" fill="url(#c)"/></g>`
    + twice('<path d="M210 104C240 103 262 92 272 72 279 57 279 40 274 25 285 45 288 67 279 86 268 106 242 116 214 116Z" fill="#fff" opacity=".34"/>'
      + `<path d="M226 104C232 112 235 122 234 134M240 100C247 109 250 118 249 130" fill="none" stroke="${c.horn[2]}" stroke-width="2.2" opacity=".8"/>`)
    /* the planes of the face: side in shadow, bridge and cheekbones in light */
    + `<path d="M205 105C220 120 224 145 222 165 220 184 211 199 206 217 201 234 199 250 200 266L188 268C184 244 188 224 194 206 204 186 212 150 205 105Z" fill="${c.shade}" opacity=".5"/>`
    + `<path d="M142 164C150 172 170 172 178 164 176 196 178 230 184 264 170 258 150 258 136 264 142 230 144 196 142 164Z" fill="#fff" opacity="${c.glint * 0.42}"/><path d="M108 128C116 108 136 98 158 98 138 106 122 118 116 136 112 148 106 142 108 128Z" fill="#fff" opacity="${c.glint}"/>`
    + twice(`<path d="M184 168C178 176 176 190 180 204 186 198 188 190 188 184Z" fill="${c.shade}" opacity=".5"/><path d="M188 206C198 208 206 205 212 199M184 164C190 157 204 154 217 160M190 154C197 149 207 148 214 151" fill="none" stroke="${c.line}" stroke-width="3"/>`)
    /* the heart or the star, high between the horns */
    + `<g transform="translate(160 ${star ? 127 : 124}) scale(.82)"><use href="#B" stroke="${star ? '#eef5ff' : c.trim[2]}" stroke-width="${star ? 9 : 4}" fill="url(#t)"/>${star
      ? `<path d="M0-34V17L-20.6 28.6-15.6 5.6-33-10.2-9.6-12.6Z" fill="${c.trim[0]}" opacity=".55"/>`
      : '<path d="M-24-9C-25-19-18-25-10-23-17-19-21-15-24-9Z" fill="#fff" opacity=".8"/>'}</g>`
    /* eyes */
    + twice(`<path d="${lids}" fill="${star ? '#f6ead0' : '#fbf3ea'}" stroke="${c.ink}" stroke-width="7"/>`)
    + `${eye(-4)}<g transform="matrix(-1 0 0 1 320 0)">${eye(4)}</g>`
    + twice(`<path d="${star ? 'M184 190C189 176 204 168 230 171' : 'M183 185C189 172 203 167 214 171 223 175 228 183 230 192'}" fill="none" stroke="${c.ink}" stroke-width="6"/>`)
    /* nose and mouth */
    + `<path d="M160 268C178 265 194 268 201 279 208 292 206 309 195 317 184 324 172 323 160 323 148 323 136 324 125 317 114 309 112 292 119 279 126 268 142 265 160 268Z" fill="url(#n)" stroke="${c.ink}" stroke-width="3"/>`
    + `<path d="M126 280C136 271 184 271 194 280 180 277 140 277 126 280Z" fill="${c.sheen}" opacity=".75"/>`
    + twice(`<path d="M174 298C175 286 187 281 195 287 200 292 198 302 191 304 192 297 184 293 174 298Z" fill="#030102"/><path d="M172 295C174 282 189 276 198 284" fill="none" stroke="${c.sheen}" stroke-width="3" opacity=".8"/>`)
    + `<path d="M160 304V322M127 322C140 332 180 332 193 322" fill="none" stroke="${star ? '#02040a' : c.ink}" stroke-width="3.6"/></g>`;
}

/** A cockade: pleated rosette, metal ring, and the heart or star on a pale disc. */
export function emblemSVG(side) {
  const c = look(side), star = side === 'caprichoso', shape = mark(side);
  const petals = Array.from({ length: 16 }, (_, i) => `<use href="#a" transform="rotate(${i * 22.5})" fill="${i % 2 ? c.trim[1] : c.trim[2]}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100"><defs><path id="a" d="M0 0-11-42Q0-54 11-42Z"/>${
    lin('g', 0, -36, 0, 36, [[0, '#fff6d6'], [0.35, c.metal[0]], [1, c.metal[1]]])}${lin('t', -14, -20, 16, 26, [[0, c.trim[0]], [0.5, c.trim[1]], [1, c.trim[2]]])
  }</defs><g stroke="${c.ink}" stroke-width="2" stroke-linejoin="round">${petals}<circle r="35" fill="url(#g)"/><circle r="28" fill="#fffaf0"/></g><path d="M-27 6A28 28 0 0 0 27 6 30 30 0 0 1-27 6Z" fill="${c.lace}" opacity=".8"/><g transform="translate(0 ${star ? 0 : 2}) scale(.6)"><path d="${shape}" fill="url(#t)" stroke="${c.ink}" stroke-width="3" stroke-linejoin="round"/></g></svg>`;
}

/** Two tiers of feathers opening from the bottom centre; the boi's head hides the quills. */
export function fanSVG(side) {
  const c = look(side), g = side !== 'caprichoso';
  const tones = g ? [['#5a0713', '#e01a2e', '#ff7a4a'], ['#8a3a22', '#f3cdb0', '#fffaf0'], ['#7a2c08', '#f0a02c', '#ffe9a8']]
    : [['#04173f', '#1668e0', '#58c0ff'], ['#3a5c94', '#b9d2f2', '#ffffff'], ['#0a3470', '#4a9ff0', '#c8ecff']];
  const plume = (id, len, w) => `<g id="${id}"><path d="M0 0C-${w}-${len * 0.3}-${w * 1.25}-${len * 0.78} 0-${len} ${w * 1.25}-${len * 0.78} ${w}-${len * 0.3} 0 0Z"/><path d="M0-30V-${len * 0.7}M0-${len * 0.5}l${w * 0.7}-9M0-${len * 0.5}l-${w * 0.7}-9M0-${len * 0.6}l${w * 0.7}-9M0-${len * 0.6}l-${w * 0.7}-9" fill="none"/></g>`;
  const eye = (y) => `<g stroke="none"><ellipse cy="-${y}" rx="7.5" ry="10" fill="#ffce4d"/><ellipse cy="-${y - 1}" rx="4.4" ry="6.6" fill="${c.trim[2]}"/></g>`;
  const tier = (id, count, spread, paint, y) => Array.from({ length: count }, (_, i) => {
    const deg = Math.round((i / (count - 1) - 0.5) * spread * 10) / 10;
    return `<g transform="rotate(${deg})"><use href="#${id}" fill="url(#${paint(i)})"/>${eye(y)}</g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-200 -204 400 214"><defs>${
    tones.map((t, i) => lin(`t${i}`, 0, -20, 0, i === 2 ? -138 : -190, [[0, t[0]], [0.55, t[1]], [1, t[2]]])).join('')
  }${plume('u', 198, 17)}${plume('v', 142, 15)}</defs><g stroke="${c.ink}" stroke-opacity=".55" stroke-width="2.2" stroke-linecap="round">${
    tier('u', 15, 172, (i) => `t${i % 2}`, 172)}${tier('v', 12, 158, () => 't2', 118)}</g></svg>`;
}

/** Nine-slice plaque with cut corners, the HUD's `--plate` in other enamels. */
const plateSVG = (fill, trim, inner, alpha = 1) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 48" width="48" height="48"><defs>${
  lin('f', 0, 0, 0, 48, fill.map((f, i) => [i / (fill.length - 1), f]))}${lin('t', 0, 0, 0, 48, trim.map((f, i) => [i / (trim.length - 1), f]))
}</defs><path d="M9 .75H39L47.25 9V39L39 47.25H9L.75 39V9Z" fill="url(#f)" fill-opacity="${alpha}" stroke="url(#t)" stroke-width="1.5"/><path d="M10.2 3.6H37.8L44.4 10.2V37.8L37.8 44.4H10.2L3.6 37.8V10.2Z" fill="none" stroke="${inner}" stroke-opacity=".3"/></svg>`;
const GOLD = ['#ffe3a0', '#d8942f', '#8a5317'], SILVER = ['#f4f9ff', '#9dbdea', '#4d6fa6'];
const PLATES = {
  '--panel': plateSVG(['#221722', '#120c16', '#0a070d'], GOLD, '#ffce4d', 0.96),
  '--frame-g': plateSVG(['#000', '#000'], GOLD, '#ffe6a0', 0),
  '--frame-c': plateSVG(['#000', '#000'], SILVER, '#dfe9ff', 0),
  '--card-g': plateSVG(['#fffaf0', '#f0ddbd'], GOLD, '#b4531a'),
  '--card-c': plateSVG(['#ffffff', '#cfdff5'], SILVER, '#1462e6'),
  '--key-gold': plateSVG(['#fff0b4', '#ffce4d', '#eba32a'], ['#fff8dc', '#ffe08a', '#a8661a'], '#fff'),
};

/** Woven strip, 64×24: two gems between rows of teeth. The title's mixes both bois' colours. */
const weave = ([top, a, aCore], [bottom, b, bCore]) => {
  const gem = (x, f, core) => `<path d="M${x} 3 ${x + 11} 12 ${x} 21 ${x - 11} 12Z" fill="${f}"/><path d="M${x} 8.5 ${x + 4.5} 12 ${x} 15.5 ${x - 4.5} 12Z" fill="${core}"/>`;
  const teeth = (y, h, f) => `<path d="${Array.from({ length: 8 }, (_, i) => `M${i * 8} ${y}h8l-4 ${h}Z`).join('')}" fill="${f}"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 64 24"><path d="M0 0H64V24H0Z" fill="#0b060c"/>${
    teeth(1.5, 4, top)}${teeth(22.5, -4, bottom)}${gem(16, a, aCore)}${gem(48, b, bCore)}<path d="M0 .75H64" stroke="${a}" stroke-width="1.5"/><path d="M0 23.25H64" stroke="${b}" stroke-width="1.5"/></svg>`;
};
const RED_WEAVE = ['#ff3a48', '#ffce4d', '#c4122a'], BLUE_WEAVE = ['#38a6ff', '#dfe9ff', '#1462e6'];
export const bandSVG = (side) => (side === 'caprichoso'
  ? weave(BLUE_WEAVE, ['#38a6ff', '#dfe9ff', '#ffce4d']) : weave(RED_WEAVE, ['#ff3a48', '#ffce4d', '#fff4cc']));

/** The arena's arch: a truss ring strung with bulbs, which are round-capped empty dashes. */
const archSVG = (metal, bulb) => `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-100 -100 200 200" fill="none"><g stroke="${metal}"><circle r="92" stroke-width="2.4"/><circle r="80" stroke-width="1.6"/><circle r="86" stroke-width="12" stroke-dasharray="1.2 10.057" stroke-opacity=".5"/></g><circle r="92" stroke="${bulb}" stroke-width="5" stroke-linecap="round" stroke-dasharray="0 14.451"/></svg>`;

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
  const art = { ...PLATES, '--band': weave(RED_WEAVE, BLUE_WEAVE), '--arch-g': archSVG('#9a5a24', '#ffe9b0'), '--arch-c': archSVG('#4f78b8', '#d8f3ff') };
  for (const [side, k] of [['garantido', 'g'], ['caprichoso', 'c']]) {
    Object.assign(art, {
      [`--boi-${k}`]: boiHeadSVG(side), [`--fans-${k}`]: fanSVG(side), [`--emblem-${k}`]: emblemSVG(side), [`--band-${k}`]: bandSVG(side),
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
