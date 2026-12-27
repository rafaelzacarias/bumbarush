/**
 * A challenge is a link that carries the toada, how it was played and the score to beat:
 *   ?desafio=garantido-vermelho.hard.bateria.27560
 * It is a dare between friends, so nothing checks that the score was really played.
 */
const PARAM = 'desafio';
const TOP_SCORE = 99999999;

export function challengeLink({ songId, difficulty, playStyle, score }, base) {
  const url = new URL('./', base);
  url.searchParams.set(PARAM, [songId, difficulty, playStyle, Math.round(score)].join('.'));
  return url.href;
}

/** @returns {{songId:string, difficulty:string, playStyle:string, score:number}|null} null unless it can be played */
export function readChallenge(search, songs) {
  const [songId, difficulty, playStyle, points, ...rest] = (new URLSearchParams(search).get(PARAM) || '').split('.');
  const song = songs.find((s) => s.id === songId);
  const score = /^\d+$/.test(points) ? Number(points) : 0;
  if (!song || rest.length || score < 1 || score > TOP_SCORE) return null;
  if (difficulty !== 'normal' && !(difficulty === 'hard' && song.charts?.hard)) return null;
  if (playStyle !== 'classic' && playStyle !== 'bateria') return null;
  return { songId, difficulty, playStyle, score };
}

export const sameRun = (a, b) => !!a && !!b
  && a.songId === b.songId && a.difficulty === b.difficulty && a.playStyle === b.playStyle;