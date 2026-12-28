/**
 * The videos: what is played, what is cut to what, and what is written on it.
 *
 * CLIPS are stretches of gameplay. `from` is the beat of the song where one starts; how long it has to
 * be is worked out from the cuts. `set` is the state the run starts in. The rest is optional:
 *   difficulty, style   'hard' and 'classic' unless given
 *   bare                without the HUD
 *   miss                nobody plays: every note is missed
 *   lift                the crowd warms up quickly
 *   results             the results screen, with these numbers, beating `previous`
 */
const VERMELHO = 'garantido-vermelho', PERRECHEIRO = 'garantido-perrecheiro';
const VIVA = 'caprichoso-viva-cultura-popular', MALU = 'caprichoso-malu-dudu';

const hot = { combo: 58, galera: 93, score: 214350 };
const hotter = { ...hot, combo: 131 };

export const CLIPS = {
  red: { song: VERMELHO, from: 98, set: hot },
  redBare: { song: VERMELHO, from: 98, set: hot, bare: true },
  redDrum: { song: VERMELHO, from: 110, style: 'bateria', set: { ...hot, combo: 96, score: 341200 } },
  redEndBare: { song: VERMELHO, from: 156, set: hotter, bare: true },
  blue: { song: VIVA, from: 150, set: { ...hot, score: 268900 } },
  blueBare: { song: VIVA, from: 150, set: hot, bare: true },
  blueDrum: { song: VIVA, from: 118, style: 'bateria', set: { ...hot, combo: 102, score: 377150 } },
  blueEnd: { song: VIVA, from: 156, set: { ...hotter, score: 498250 } },
  blueEndBare: { song: VIVA, from: 156, set: hotter, bare: true },
  ...story('c', MALU, [104, 110, 118, 124, 160], {
    score: 467850, counts: [958, 37, 5, 0], accuracy: 0.9848, maxCombo: 1000, previous: 412300,
  }),
  ...story('g', PERRECHEIRO, [192, 198, 206, 212, 240], {
    score: 389350, counts: [793, 31, 4, 0], accuracy: 0.9847, maxCombo: 828, previous: 342100,
  }),
};

/** One stretch of a song handed from clip to clip: easy, hard, lost, won back, and the record. */
function story(side, song, [easy, hard, cold, back, record], results) {
  return {
    [`${side}Easy`]: { song, from: easy, difficulty: 'normal', set: { combo: 0, galera: 64, score: 3120 } },
    [`${side}Hard`]: { song, from: hard, set: { combo: 21, galera: 80, score: 48200 } },
    [`${side}Cold`]: { song, from: cold, set: { combo: 47, galera: 84, score: 91450 }, miss: true },
    [`${side}Back`]: { song, from: back, set: { combo: 9, galera: 58, score: 93200 }, lift: true },
    [`${side}Record`]: { song, from: record, results },
  };
}

/**
 * CUTS, in order. `n` is the length in beats of the clip that is heard.
 *   v, at          clip on screen and the beat of it where the cut starts
 *   v2             second clip, on the lower half of a split screen
 *   a, aAt         clip heard, when it is not the one on screen
 *   text           lines of the phrase; it leaves after a moment unless `stay`. `y` moves it
 *   tag            small plate under the phrase
 *   side           colour of the lettering: g, c, or x for the grey of a mistake
 *   soft           carries on from the cut before: no flash, no impact
 *   card           final card with the logo, and what its plate says
 */
const facil = (side, turn, recordY) => [
  { v: `${side}Easy`, at: 0, n: 6, text: ['PARECE FÁCIL,', 'NÉ?'], side },
  { v: `${side}Hard`, at: 0, n: 4, text: ['AGORA NO', 'DIFÍCIL'], side },
  { v: `${side}Hard`, at: 4, n: 4, text: ['SEGURA ESSA!'], side, soft: true },
  { v: `${side}Cold`, at: 0, n: 3, text: ['ERROU?'], side: 'x' },
  { v: `${side}Cold`, at: 3, n: 3, text: ['A GALERA', 'ESFRIA'], side: 'x', soft: true },
  { v: `${side}Back`, at: 0, n: turn, text: ['VOLTA PRO', 'RITMO'], side },
  { v: `${side}Back`, at: turn, n: 12 - turn, text: ['E A ARENA', 'EXPLODE!'], side },
  { v: `${side}Record`, at: 0, a: `${side}Back`, aAt: 12, n: 5, text: ['BATA SEU RECORDE'], y: recordY, stay: true, side },
  { card: 'DESAFIE UM AMIGO', a: `${side}Back`, aAt: 17, n: 7, side },
];

export const VIDEOS = {
  'de-que-lado-voce-ta': [
    { v: 'redBare', v2: 'blueBare', at: 0, a: 'red', n: 4, text: ['DE QUE LADO', 'VOCÊ TÁ?'] },
    { v: 'red', at: 4, n: 4, text: ['GARANTIDO'], tag: 'BATUCADA', side: 'g' },
    { v: 'blue', at: 0, n: 4, text: ['CAPRICHOSO'], tag: 'MARUJADA DE GUERRA', side: 'c' },
    { v: 'blue', at: 4, n: 4, text: ['20 TOADAS'], side: 'c' },
    { v: 'red', at: 8, n: 4, text: ['2 JEITOS', 'DE TOCAR'], side: 'g' },
    { v: 'redDrum', at: 0, n: 4, text: ['BATA NO COURO'], side: 'g' },
    { v: 'blueDrum', at: 0, n: 4, text: ['BATA NO ARO'], side: 'c' },
    { v: 'redEndBare', v2: 'blueEndBare', at: 0, a: 'blueEnd', n: 4, text: ['1 ARENA'] },
    { v: 'blueEnd', at: 4, n: 4, text: ['E A GALERA', 'DECIDE'], side: 'c' },
    { card: 'ESCOLHA SEU BOI', a: 'blueEnd', aAt: 8, n: 7, side: 'c' },
  ],
  'parece-facil-caprichoso': facil('c', 5, 1490),
  'parece-facil-garantido': facil('g', 4, 1448),
};
