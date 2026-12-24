/**
 * BOI ART — the share card uses the river scene and the launcher takes just
 * the portrait from it. The menus have their own festival artwork below.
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

const MENU_LOOKS = {
  garantido: {
    ink: '#1d0409', rim: '#ff9d52', glint: 0.8,
    coat: ['#fffaf0', '#f6e4d2', '#d3a28e'], shade: '#b06a5e', brow: '#6b2a18',
    horn: ['#fff0b8', '#f0b04a', '#8c4712'], tip: '#6d2a0d', band: '#b4531a',
    skin: ['#ffc4b0', '#ef9583', '#b9524e'], nose: '#4d1016',
    trim: ['#ff5648', '#dc1228', '#8c0719'], metal: ['#ffe6a0', '#f2ae36'],
    lace: ['#fffaf0', '#eccab2', '#d9a88f'], iris: ['#c2562a', '#5e1a0c'],
  },
  caprichoso: {
    ink: '#01040c', rim: '#63d0ff', glint: 0.26,
    coat: ['#3b4f7d', '#151f39', '#070c18'], shade: '#010309', brow: '#5f86c8',
    horn: ['#ffffff', '#c3d6f2', '#4e74b4'], tip: '#1d5fd0', band: '#2f7fe6',
    skin: ['#6d86b8', '#38507f', '#17233f'], nose: '#050a18',
    trim: ['#4fb0ff', '#1462e6', '#08339a'], metal: ['#f4f9ff', '#9fc4f2'],
    lace: ['#f6faff', '#a9c6ee', '#7fa6dc'], iris: ['#4db4ff', '#0d45b0'],
  },
};

const menuLook = (side) => MENU_LOOKS[side] || MENU_LOOKS.garantido;
const lin = (id, x1, y1, x2, y2, stops) => `<linearGradient id="${id}" gradientUnits="userSpaceOnUse" x1="${x1}" y1="${y1}" x2="${x2}" y2="${y2}">${
  stops.map(([o, c, a]) => `<stop offset="${o}" stop-color="${c}"${a === undefined ? '' : ` stop-opacity="${a}"`}/>`).join('')}</linearGradient>`;

/* The ruff runs from cheek to cheek around the chin. */
const RUFF = { from: -0.16 * Math.PI, sweep: 1.32 * Math.PI };
const onRuff = (a, r) => `${Math.round(160 + Math.cos(a) * r * 1.05)} ${Math.round(232 + Math.sin(a) * r)}`;
const ruffRays = (count, r0, r1) => Array.from({ length: count }, (_, i) => {
  const a = RUFF.from + ((i + 0.5) * RUFF.sweep) / count;
  return `M${onRuff(a, r0)}L${onRuff(a, r1)}`;
}).join('');
function ruffEdge(r, count, depth, sharp) {
  const step = RUFF.sweep / count;
  let d = `M${onRuff(RUFF.from, r)}`;
  for (let i = 0; i < count; i++) {
    const a = RUFF.from + i * step, tip = r * (1 + depth);
    d += sharp ? `Q${onRuff(a + step * 0.24, tip)} ${onRuff(a + step / 2, tip)}Q${onRuff(a + step * 0.76, tip)} ${onRuff(a + step, r)}`
      : `Q${onRuff(a + step / 2, r * (1 + depth * 2))} ${onRuff(a + step, r)}`;
  }
  return `${d}L160 170Z`;
}

/** Key light from the upper left, a coloured rim from behind on the right. */
function menuHeadSVG(side) {
  const c = menuLook(side), star = side === 'caprichoso';
  let pairs = 0;
  const twice = (s) => { const id = `p${pairs++}`; return `<g id="${id}">${s}</g><use href="#${id}" transform="matrix(-1 0 0 1 320 0)"/>`; };
  const eye = (x) => `<ellipse cx="${x}" cy="189" rx="15" ry="18" fill="url(#i)"/><ellipse cx="${x}" cy="190" rx="10" ry="13" fill="${c.nose}"/><ellipse cx="${x - 6}" cy="181" rx="5.4" ry="6.4" fill="#fff"/><circle cx="${x + 5}" cy="199" r="2.8" fill="#fff" opacity=".75"/>`;
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 -6 320 354"><defs>${[
    lin('c', 100, 100, 226, 240, [[0, c.coat[0]], [0.42, c.coat[1]], [1, c.coat[2]]]),
    lin('h', 236, 12, 246, 148, [[0, c.tip], [0.3, c.horn[2]], [0.56, c.horn[1]], [0.86, c.horn[0]]]),
    lin('e', 226, 150, 296, 212, [[0, c.skin[2]], [0.5, c.skin[1]], [1, c.skin[0]]]),
    lin('m', 130, 208, 180, 306, [[0, c.skin[0]], [0.46, c.skin[1]], [1, c.skin[2]]]),
    lin('r', 100, 190, 210, 320, [[0, c.trim[0]], [0.4, c.trim[1]], [1, c.trim[2]]]),
    lin('l', 70, 190, 240, 330, [[0.4, c.lace[0]], [1, c.lace[1]]]),
    lin('g', 0, 110, 0, 330, [[0, c.metal[0]], [1, c.metal[1]]]),
    lin('i', 0, 170, 0, 206, [[0, c.iris[1]], [1, c.iris[0]]]),
    lin('k', 40, 0, 300, 60, [[0.2, c.rim, 0.2], [0.9, c.rim, 1]]),
  ].join('')}<path id="L" d="${ruffEdge(98, 13, 0.07)}"/><path id="P" d="${ruffEdge(78, 9, 0.17, true)}"/>`
    + '<path id="E" d="M218 151C241 137 270 146 286 168 296 183 301 198 303 214 275 221 243 212 221 195Z"/>'
    + '<path id="H" d="M205 113C230 109 250 95 257 73 263 55 262 31 256 7 280 29 293 59 290 88 286 123 260 145 224 148Z"/>'
    + '<path id="F" d="M160 101C189 101 213 109 224 130 233 149 230 177 222 201 215 223 212 238 209 258H111C108 238 105 223 98 201 90 177 87 149 96 130 107 109 131 101 160 101Z"/>'
    + `<path id="B" d="${mark(side)}"/><g id="S"><use href="#L"/>${twice('<use href="#E"/><use href="#H"/>')}<use href="#F"/></g></defs>`
    + `<g stroke-linejoin="round" stroke-linecap="round"><use href="#S" stroke="url(#k)" stroke-width="13"/><use href="#S" stroke="${c.ink}" stroke-width="9"/>`
    /* ruff */
    + `<use href="#L" fill="url(#l)"/><path d="${ruffRays(13, 86, 102)}" stroke="${c.lace[2]}" stroke-width="2.4"/><use href="#P" fill="url(#r)" stroke="${c.ink}" stroke-width="7"/><use href="#P" fill="none" stroke="url(#g)" stroke-width="3.4"/><path d="${ruffRays(9, 74, 82)}" stroke="url(#g)" stroke-width="7"/>`
    /* ears and horns */
    + `<g stroke="${c.ink}" stroke-width="2.6">${twice('<use href="#E" fill="url(#c)"/><use href="#H" fill="url(#h)"/>')}<use href="#F" fill="url(#c)"/></g>`
    + twice(`<path d="M229 161C249 153 268 160 280 177 287 187 291 197 293 207 270 209 246 202 229 189Z" fill="url(#e)"/><path d="M229 168C241 174 251 185 257 201 245 199 236 195 229 189Z" fill="${c.shade}" opacity=".5"/>`
      + `<path d="M232 111C250 103 263 90 269 72 273 58 272 45 268 31 281 53 285 80 276 100 268 117 254 128 238 131Z" fill="${c.horn[0]}" opacity=".5"/><path d="M228 111C234 121 237 132 237 144L247 141C247 129 243 116 237 106Z" fill="${c.band}"/><path d="M228 111C234 121 237 132 237 144M237 106C243 116 247 129 247 141" fill="none" stroke="url(#g)" stroke-width="2.4"/>`)
    /* face */
    + `<path d="M213 113C219 118 223 125 226 133 232 152 228 178 221 200 214 223 211 238 208 257H196C204 232 214 208 217 182 220 158 219 134 213 113Z" fill="${c.shade}" opacity=".5"/><path d="M110 132C117 118 134 110 156 108 138 114 122 124 114 142 109 153 106 144 110 132Z" fill="#fff" opacity="${c.glint}"/>`
    + `<g transform="translate(160 146)"><use href="#B" stroke="${c.ink}" stroke-width="12"/><use href="#B" fill="${c.trim[1]}" stroke="url(#g)" stroke-width="7"/>${star
      ? `<path d="M0-34V17L-20.6 28.6-15.6 5.6-33-10.2-9.6-12.6Z" fill="${c.trim[0]}" opacity=".6"/>`
      : `<path d="M31-14C33-1 23 12 0 29 12 14 19 0 18-24 26-24 30-20 31-14Z" fill="${c.trim[2]}" opacity=".7"/><path d="M-25-9C-26-19-19-26-10-24-18-20-22-16-25-9Z" fill="#fff" opacity=".85"/>`}</g>`
    /* eyes */
    + twice('<path d="M181 189C180 170 191 159 204 160 217 161 226 174 225 190 224 205 214 214 203 214 191 214 182 205 181 189Z" fill="#fffdf8"/>') + eye(204) + eye(120)
    + twice(`${star ? `<path d="M180 181C183 165 193 158 205 159 217 160 226 168 227 180 213 169 194 169 180 181Z" fill="${c.coat[1]}"/>` : ''}<path d="${star
      ? 'M177 186C194 170 214 170 229 184L235 179 230 176 237 169 228 168 232 160 221 163C203 151 181 163 177 186Z'
      : 'M178 188C186 168 204 163 219 174 224 179 227 184 228 189L235 184 230 180 237 174 228 172 232 164 222 165C204 151 181 163 178 188Z'}" fill="${c.ink}"/><path d="M${star ? '192 151C202 144 214 145 224 154' : '193 150C203 142 215 143 224 151'}" fill="none" stroke="${c.brow}" stroke-width="4.5"/>`)
    /* muzzle */
    + `<path d="M160 213C196 204 235 222 236 256 237 288 201 305 160 305 119 305 83 288 84 256 85 222 124 204 160 213Z" fill="url(#m)" stroke="${c.ink}" stroke-width="4"/><path d="M98 246C103 228 126 217 154 221 162 222 166 222 176 220 160 230 120 228 98 246Z" fill="#fff" opacity="${c.glint * 0.7}"/><path d="M232 247C238 283 200 303 160 303 144 303 128 301 116 295 166 300 222 288 232 247Z" fill="${c.shade}" opacity=".5"/>`
    + twice(`<g transform="rotate(-24 191 243)"><ellipse cx="191" cy="246" rx="14" ry="9" fill="${c.skin[0]}" opacity=".7"/><ellipse cx="191" cy="243" rx="13" ry="8.5" fill="${c.nose}"/></g>`)
    + `<path d="M108 264C114 268 114 268 118 270 142 286 178 286 202 270 206 268 206 268 212 264" fill="none" stroke="${c.nose}" stroke-width="5.4"/><path d="M144 292C154 295 166 295 176 292" fill="none" stroke="${c.skin[0]}" stroke-width="4" opacity=".6"/></g></svg>`;
}

/** A cockade: pleated rosette, metal ring, and the heart or star on a pale disc. */
export function emblemSVG(side) {
  const c = menuLook(side), star = side === 'caprichoso', shape = mark(side);
  const petals = Array.from({ length: 16 }, (_, i) => `<use href="#a" transform="rotate(${i * 22.5})" fill="${i % 2 ? c.trim[1] : c.trim[2]}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="-50 -50 100 100"><defs><path id="a" d="M0 0-11-42Q0-54 11-42Z"/>${
    lin('g', 0, -36, 0, 36, [[0, '#fff6d6'], [0.35, c.metal[0]], [1, c.metal[1]]])}${lin('t', -14, -20, 16, 26, [[0, c.trim[0]], [0.5, c.trim[1]], [1, c.trim[2]]])
  }</defs><g stroke="${c.ink}" stroke-width="2" stroke-linejoin="round">${petals}<circle r="35" fill="url(#g)"/><circle r="28" fill="#fffaf0"/></g><path d="M-27 6A28 28 0 0 0 27 6 30 30 0 0 1-27 6Z" fill="${c.lace[1]}" opacity=".8"/><g transform="translate(0 ${star ? 0 : 2}) scale(.6)"><path d="${shape}" fill="url(#t)" stroke="${c.ink}" stroke-width="3" stroke-linejoin="round"/></g></svg>`;
}

/** Two tiers of feathers opening from the bottom centre; the boi's head hides the quills. */
export function fanSVG(side) {
  const c = menuLook(side), g = side !== 'caprichoso';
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

/** All the art as custom properties of the menu screens, for background-image and mask. */
export function boiArtCSS() {
  const art = { ...PLATES, '--band': weave(RED_WEAVE, BLUE_WEAVE), '--arch-g': archSVG('#9a5a24', '#ffe9b0'), '--arch-c': archSVG('#4f78b8', '#d8f3ff') };
  for (const [side, k] of [['garantido', 'g'], ['caprichoso', 'c']]) {
    Object.assign(art, {
      [`--boi-${k}`]: menuHeadSVG(side), [`--fans-${k}`]: fanSVG(side), [`--emblem-${k}`]: emblemSVG(side), [`--band-${k}`]: bandSVG(side),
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
