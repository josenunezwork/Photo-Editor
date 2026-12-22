import {
  KEYWORD_CONNECTOR_TOKENS,
  rankPaletteCommands,
  type MatchRange,
  type PaletteCommand,
  type PaletteCommandMatch,
  type PaletteMatchClass,
} from './commandPalette';

/**
 * What a person typing in Search Commands gets, on top of `rankPaletteCommands`. Ask ranks its editor tools with
 * that function directly, so widening it there would change which tool Ask offers for a sentence; widen it here.
 */
export interface PaletteSearchResult {
  matches: PaletteCommandMatch[];
  /** The words searched instead, when the typed ones found nothing and a near spelling did. */
  correctedQuery: string | null;
}

const WORD = /[\p{L}\p{N}°:%]+/gu;
const SPELLINGS: Readonly<Record<string, string>> = {
  centre: 'center', colour: 'color', colours: 'colors', grey: 'gray', greys: 'grays',
};
/** Shorter words have too many neighbours one letter away ("move", "more") to guess at. */
const SHORTEST_CORRECTED_WORD = 4;
const WHOLE_WORD_BONUS = 2;
/** "resize canvas": Canvas Size, named by one of the words, comes before a command that only its aliases connect. */
const NAMED_ALIAS_BONUS = 24;

interface Word { text: string; start: number }

function wordsOf(text: string): Word[] {
  return Array.from(text.toLowerCase().matchAll(WORD), (match) => ({ text: match[0], start: match.index }));
}

/** "tool" is the Tools group and "selection" is the Select menu. */
function sharesStem(groupWord: string, word: string): boolean {
  return groupWord.startsWith(word) || (groupWord.length > 3 && word.startsWith(groupWord));
}

/** A query whose every word is in the command's title, its menu or its aliases, in any order, with one in the title. */
function matchEveryWord(queryWords: readonly string[], command: PaletteCommand, title: string): Omit<PaletteCommandMatch, 'command' | 'recent'> | null {
  const titleWords = wordsOf(title);
  const groupWords = wordsOf(command.group);
  const aliasWords = new Set(wordsOf((command.keywords ?? '') + ' ' + command.title).map((word) => word.text));
  const ranges: MatchRange[] = [];
  const aliases: string[] = [];
  let score = 6;

  for (const word of queryWords) {
    const whole = titleWords.find((candidate) => candidate.text === word);
    const hit = whole ?? (word.length > 1 ? titleWords.find((candidate) => candidate.text.startsWith(word)) : undefined);
    if (hit) {
      ranges.push([hit.start, hit.start + word.length]);
      score += word.length * 4 + (whole ? 3 : 0);
    } else if (word.length > 2 && groupWords.some((candidate) => sharesStem(candidate.text, word))) {
      score += word.length;
    } else if (aliasWords.has(word)) {
      aliases.push(word);
      score += word.length;
    } else if (!KEYWORD_CONNECTOR_TOKENS.has(word)) {
      return null;
    }
  }

  if (ranges.length === 0) return null;
  score -= Math.max(0, titleWords.length - ranges.length) * 0.5;
  // An alias row carries no title range: the palette reads a range as "the title was typed" when it seats Ask's row.
  if (aliases.length > 0) return { matchClass: 1, matchHint: { kind: 'keyword', label: aliases.join(' ') }, ranges: [], score: score + NAMED_ALIAS_BONUS };
  return { matchClass: 0, ranges: mergedRanges(ranges), score };
}

function mergedRanges(ranges: readonly MatchRange[]): MatchRange[] {
  const merged: Array<[number, number]> = [];
  for (const [start, end] of [...ranges].sort((a, b) => a[0] - b[0])) {
    const last = merged[merged.length - 1];
    if (last && start <= last[1]) last[1] = Math.max(last[1], end);
    else merged.push([start, end]);
  }
  return merged;
}

/** "select" is the whole first word of Select and Mask, and only the start of Selective Color. */
function wholeWordBonus(match: PaletteCommandMatch, title: string): number {
  const first = match.ranges[0];
  if (match.matchClass !== 0 || !first) return 0;
  return wordsOf(title).some((word) => word.start === first[0] && word.start + word.text.length === first[1]) ? WHOLE_WORD_BONUS : 0;
}

/** Edits between two words: a letter added, dropped or changed, or two neighbours swapped. Stops counting past `limit`. */
function editDistance(a: string, b: string, limit: number): number {
  if (Math.abs(a.length - b.length) > limit) return limit + 1;
  let beforeLast: number[] = [];
  let last = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i += 1) {
    const row = [i];
    for (let j = 1; j <= b.length; j += 1) {
      const same = a[i - 1] === b[j - 1];
      let best = Math.min(last[j]! + 1, row[j - 1]! + 1, last[j - 1]! + (same ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) best = Math.min(best, beforeLast[j - 2]! + 1);
      row.push(best);
    }
    if (Math.min(...row) > limit) return limit + 1;
    beforeLast = last;
    last = row;
  }
  return last[b.length]!;
}

/** The query with each unknown word replaced by the nearest title word, else alias word; null when one has none. */
function nearSpelling(commands: readonly PaletteCommand[], query: string, displayTitle: (command: PaletteCommand) => string): string | null {
  const titleWords = new Set(commands.flatMap((command) => wordsOf(displayTitle(command)).map((word) => word.text)));
  const aliasWords = new Set(commands.flatMap((command) => wordsOf(command.group + ' ' + command.title + ' ' + (command.keywords ?? '')).map((word) => word.text)));
  let changed = false;
  const corrected: string[] = [];

  for (const { text } of wordsOf(query)) {
    if (titleWords.has(text) || aliasWords.has(text) || KEYWORD_CONNECTOR_TOKENS.has(text)) {
      corrected.push(text);
      continue;
    }
    if (text.length < SHORTEST_CORRECTED_WORD) return null;
    let nearest: string | null = null;
    let distance = text.length >= 8 ? 3 : 2;
    for (const candidate of [...titleWords, ...aliasWords]) {
      if (candidate.length < SHORTEST_CORRECTED_WORD || candidate[0] !== text[0]) continue;
      // Only the last letter changed is another form of the word, not a slip: "darker" is a request, not "darken".
      if (candidate.length === text.length && candidate.slice(0, -1) === text.slice(0, -1)) continue;
      const edits = editDistance(text, candidate, distance - 1);
      if (edits < distance) {
        distance = edits;
        nearest = candidate;
      }
    }
    if (nearest === null) return null;
    corrected.push(nearest);
    changed = true;
  }

  return changed ? corrected.join(' ') : null;
}

/** A phrase such as "blur" ranks Gaussian Blur first; when the title says the word too, light it there instead of citing an alias. */
function namedByTitle(match: PaletteCommandMatch, query: string, title: string): PaletteCommandMatch {
  if (match.matchClass !== 0 || match.matchHint?.kind !== 'keyword') return match;
  const words = wordsOf(query).map((word) => word.text);
  const titleWords = wordsOf(title);
  const spelled = words.map((word) => titleWords.find((candidate) => candidate.text === word));
  if (spelled.length === 0 || spelled.some((word) => word === undefined)) return match;
  const { matchHint: _alias, ...rest } = match;
  return { ...rest, ranges: mergedRanges(spelled.flatMap((word) => (word ? [[word.start, word.start + word.text.length] as const] : []))) };
}

function searchWords(
  commands: readonly PaletteCommand[],
  query: string,
  recentCommandIds: readonly string[],
  displayTitle: (command: PaletteCommand) => string,
): PaletteCommandMatch[] {
  const ranked = rankPaletteCommands(commands, query, commands.length, recentCommandIds, displayTitle);
  const queryWords = wordsOf(query).map((word) => word.text);
  const byId = new Map(ranked.map((match) => [match.command.id, match]));

  if (queryWords.length > 1) {
    const recent = new Set(recentCommandIds);
    for (const command of commands) {
      const previous = byId.get(command.id);
      if (previous?.matchClass === 0) continue;
      const found = matchEveryWord(queryWords, command, displayTitle(command));
      if (found && (!previous || (found.matchClass as PaletteMatchClass) < (previous.matchClass ?? 2))) {
        byId.set(command.id, { ...found, command, recent: recent.has(command.id) });
      }
    }
  }

  // Same order as `rankPaletteCommands`, with the whole-word bonus; the sort is stable, so ties keep its order.
  return [...byId.values()]
    .map((match) => ({ match, score: match.score + wholeWordBonus(match, displayTitle(match.command)) }))
    .sort((a, b) => Number(b.match.exactTitle ?? false) - Number(a.match.exactTitle ?? false)
      || (a.match.matchClass ?? 2) - (b.match.matchClass ?? 2)
      || Number(b.match.command.enabled) - Number(a.match.command.enabled)
      || b.score - a.score)
    .map(({ match }) => namedByTitle(match, query, displayTitle(match.command)));
}

export const COMMAND_PALETTE_UNAVAILABLE_SECTION = 'Unavailable';

/** The heading a row sits under when nothing is typed; null for a recent one, which the Recent chips above already name. */
export function commandPaletteHomeSection(match: PaletteCommandMatch): string | null {
  if (!match.command.enabled) return COMMAND_PALETTE_UNAVAILABLE_SECTION;
  return match.recent ? null : match.command.group;
}

/** Commands registered outside their menu (Histogram, in View) join it, so each heading appears once. */
function inSections(matches: readonly PaletteCommandMatch[]): PaletteCommandMatch[] {
  const sections = new Map<string | null, PaletteCommandMatch[]>();
  for (const match of matches) {
    const section = commandPaletteHomeSection(match);
    const rows = sections.get(section);
    if (rows) rows.push(match);
    else sections.set(section, [match]);
  }
  return [...sections.values()].flat();
}

export function searchPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
  recentCommandIds: readonly string[],
  displayTitle: (command: PaletteCommand) => string,
): PaletteSearchResult {
  if (query.trim().length === 0) {
    const listed = rankPaletteCommands(commands, query, commands.length, recentCommandIds, displayTitle);
    return { matches: inSections(listed), correctedQuery: null };
  }
  const spelled = query.replace(WORD, (word) => SPELLINGS[word.toLowerCase()] ?? word);
  const matches = searchWords(commands, spelled, recentCommandIds, displayTitle);
  const correctedQuery = matches.length === 0 ? nearSpelling(commands, spelled, displayTitle) : null;
  if (correctedQuery === null) return { matches, correctedQuery };
  const corrected = searchWords(commands, correctedQuery, recentCommandIds, displayTitle);
  return { matches: corrected, correctedQuery: corrected.length > 0 ? correctedQuery : null };
}
