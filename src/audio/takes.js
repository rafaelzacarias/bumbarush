/** Where each take sits in the recordings under public/audio, in seconds. The tools that cut them lay them out. */

/** audio/apito.wav, tools/make-apito.mjs */
export const APITO_TAKES = {
  apitoLong: { at: [0, 0.5, 1], length: 0.5 },
  apitoShort: { at: [1.5, 1.75, 2, 2.25], length: 0.25 },
};

/** audio/hei.wav, tools/make-hei.mjs */
export const HEI_TAKES = { hei: { at: [0, 0.5, 1], length: 0.5 } };
/** From the start of a take to where the vowel opens: the breath of the H comes before the beat. */
export const HEI_LEAD = 0.1;
