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
}

const WORD = /[\p{L}\p{N}°:%]+/gu;
const SPELLINGS: Readonly<Record<string, string>> = {
  centre: 'center', colour: 'color', colours: 'colors', grey: 'gray', greys: 'grays',
};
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
    .map(({ match }) => match);
}

export function searchPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
  recentCommandIds: readonly string[],
  displayTitle: (command: PaletteCommand) => string,
): PaletteSearchResult {
  if (query.trim().length === 0) {
    return { matches: rankPaletteCommands(commands, query, commands.length, recentCommandIds, displayTitle) };
  }
  const spelled = query.replace(WORD, (word) => SPELLINGS[word.toLowerCase()] ?? word);
  return { matches: searchWords(commands, spelled, recentCommandIds, displayTitle) };
}
