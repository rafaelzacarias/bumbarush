const MIN_CURINGA = 5;
const MIN_SECTION_INDEX = 2;
const REPEAT_MIN_GAP_SECONDS = 12;
const REPEAT_MIN_SPAN_SECONDS = 20;

function normalizeLyric(value) {
  return String(value || '')
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\([^)]*\)/g, ' ')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function spacedOccurrences(occurrences) {
  const selected = [];
  for (const occurrence of occurrences) {
    if (!selected.length || occurrence.time - selected.at(-1).time >= REPEAT_MIN_GAP_SECONDS) {
      selected.push(occurrence);
    }
  }
  return selected;
}

function repeatScores(sections, lyrics, beatAtTime) {
  const scores = sections.map(() => 0);
  const lines = (lyrics || [])
    .map((line, index) => ({ index, time: Math.max(0, +line.time || 0), text: normalizeLyric(line.text) }))
    .filter((line) => line.text);
  const groups = new Map();

  for (let length = 2; length <= 4; length++) {
    for (let index = 0; index <= lines.length - length; index++) {
      const key = lines.slice(index, index + length).map((line) => line.text).join('\n');
      const occurrences = groups.get(key) || [];
      occurrences.push({ index, time: lines[index].time, length });
      groups.set(key, occurrences);
    }
  }

  for (const group of groups.values()) {
    const occurrences = spacedOccurrences(group);
    if (occurrences.length < 2
        || occurrences.at(-1).time - occurrences[0].time < REPEAT_MIN_SPAN_SECONDS) continue;
    const weight = (occurrences.length - 1) * occurrences[0].length;
    for (const occurrence of occurrences) {
      const beat = beatAtTime(occurrence.time);
      let sectionIndex = sections.findLastIndex((section) => section.beat <= beat);
      sectionIndex = Math.max(0, sectionIndex);
      scores[sectionIndex] += weight;
    }
  }

  return scores;
}

function chooseSpaced(ranked, budget, initial = []) {
  for (let gap = 2; gap >= 1; gap--) {
    const selected = [...initial];
    for (const candidate of ranked) {
      if (selected.length >= budget) break;
      if (selected.includes(candidate)) continue;
      if (selected.some((entry) => Math.abs(entry.index - candidate.index) < gap)) continue;
      selected.push(candidate);
    }
    if (selected.length >= budget) return selected;
  }
  return [...initial];
}

function strongest(entries) {
  return [...entries].sort((a, b) => b.repeatScore - a.repeatScore
    || b.section.energy - a.section.energy
    || a.index - b.index)[0] || null;
}

export function planCuringa(sections, lyrics, beatAtTime) {
  if (!sections?.length) return [];
  const budget = Math.max(MIN_CURINGA, Math.round(sections.length / 5));
  const scores = repeatScores(sections, lyrics, beatAtTime);
  const candidates = sections.map((section, index) => ({
    index,
    section,
    repeatScore: scores[index],
  })).filter((candidate) => candidate.index >= MIN_SECTION_INDEX);
  const repeated = [...candidates]
    .filter((candidate) => candidate.repeatScore > 0)
    .sort((a, b) => b.repeatScore - a.repeatScore
      || b.section.energy - a.section.energy
      || a.index - b.index);
  const fallback = [...candidates]
    .sort((a, b) => b.section.energy - a.section.energy || a.index - b.index);

  const midpoint = sections.length * 0.5;
  const halfSeeds = [
    strongest(candidates.filter((candidate) => candidate.index < midpoint)),
    strongest(candidates.filter((candidate) => candidate.index >= midpoint)),
  ].filter(Boolean);
  let selected = chooseSpaced(repeated, budget, halfSeeds);
  if (selected.length < budget) selected = chooseSpaced(fallback, budget, selected);
  if (selected.length < budget) {
    for (const candidate of fallback) {
      if (selected.length >= budget) break;
      if (!selected.includes(candidate)) selected.push(candidate);
    }
  }

  const firstHalf = selected.filter((candidate) => candidate.index < midpoint);
  const secondHalf = selected.filter((candidate) => candidate.index >= midpoint);
  const galera = [strongest(firstHalf), strongest(secondHalf)].filter(Boolean);
  for (const candidate of [...selected].sort((a, b) => b.repeatScore - a.repeatScore
    || b.section.energy - a.section.energy || a.index - b.index)) {
    if (galera.length >= 2) break;
    if (!galera.includes(candidate)) galera.push(candidate);
  }

  return selected
    .sort((a, b) => a.index - b.index)
    .map((candidate) => ({
      b: candidate.section.beat - 1,
      fx: galera.includes(candidate) ? 'galera' : 'apito',
      mult: candidate.section.energy >= 3 ? 4 : 2,
    }));
}
