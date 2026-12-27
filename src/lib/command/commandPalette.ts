import { commandPhraseRank } from './commandAliases';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { commandSearchCloseCopy, commandSearchClearCopy } from '@/lib/shell/askEntryCopy';
import { COMMAND_PALETTE_SHORTCUT_MATCH_COPY, commandPaletteDisplayTitle, commandPaletteVisualGroup } from '@/lib/command/commandPaletteCopy';
import {
  fuzzyMatch,
  joinCommandKeywords,
  type FuzzyMatch,
  type MatchRange,
  type PaletteCommand,
} from '@/lib/command/commandPaletteCore';
import { countNoun } from '@/lib/shell/copyFormat';

export {
  commandPaletteLauncherMeta,
  fuzzyMatch,
  type FuzzyMatch,
  type MatchRange,
  type PaletteCommand,
  type PaletteLauncherMeta,
} from '@/lib/command/commandPaletteCore';

/**
 * Pure logic for the global command palette (Cmd/Ctrl+K).
 *
 * The palette is driven by the same data-model the menu bar already builds, so
 * there is a single source of truth for every action. This module owns the
 * fuzzy matcher and ranking used to filter that command list; it has no React
 * or store dependencies and is unit-tested in isolation.
 */


export interface PaletteCommandMatch {
  command: PaletteCommand;
  /** True when this command appears in the user's command-palette MRU list. */
  recent: boolean;
  /** An exact requested title stays active even when unavailable. */
  exactTitle?: true;
  score: number;
  /** Highlight ranges within `command.title` (empty when matched via group/keywords). */
  ranges: MatchRange[];
  /** Optional visible cue when a hidden keyword/alias produced the match. */
  matchHint?: PaletteCommandMatchHint;
  /** Set for a typed query only; see `PaletteMatchClass`. */
  matchClass?: PaletteMatchClass;
}

/**
 * How directly a typed query names a command; it outranks availability, so on the Project Hub an unavailable
 * "Exposure" still sits above an available command that only a hidden keyword found.
 * 0: a title match whose first matched letter starts the title or a word of it, a shortcut chord, or a whole
 *    `COMMAND_PHRASES` phrase. 1: a whole-word alias. 2: a mid-word title, the group, or a partial-word alias.
 */
export type PaletteMatchClass = 0 | 1 | 2;

export type PaletteCommandMatchHint =
  | { kind: 'keyword'; label: string }
  | { kind: 'shortcut' };

export interface PaletteEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

export interface PaletteFooterMeta {
  resultSummary: string;
  runHint: string;
}

export interface PalettePaginationMeta {
  end: number;
  page: number;
  pageCount: number;
  start: number;
}

export interface PaletteQueryInsight {
  groupBreakdown: Array<{ count: number; group: string }>;
  matchSource: string;
  primaryGroup: string;
  primaryTitle: string;
  resultSummary: string;
}

export interface PaletteGroupFilterItem {
  active: boolean;
  ariaLabel: string;
  count: number;
  group: string | null;
  label: string;
}


export interface PaletteCloseMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface PaletteClearQueryMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface PaletteSuggestedQuery {
  ariaLabel: string;
  label: string;
  query: string;
}

export interface PaletteSuggestedQueryItem extends PaletteSuggestedQuery {
  resultCount: number;
  resultLabel: string;
}

export interface PaletteRecentCommandItem {
  ariaLabel: string;
  caption: string;
  command: PaletteCommand;
  disabledReason: string | null;
}

const RECENCY_BONUS_MAX = 3;
const RECENCY_BONUS_MIN = 0.4;
const RECENCY_BONUS_STEP = 0.2;

const ESSENTIALS_SUGGESTED_QUERIES: PaletteSuggestedQuery[] = [
  { ariaLabel: 'Find commands to enhance a photo', label: 'Enhance', query: 'enhance photo' },
  { ariaLabel: 'Find commands to remove a selected object', label: 'Remove object', query: 'remove object' },
  { ariaLabel: 'Find commands to crop or reframe a photo', label: 'Crop', query: 'crop photo' },
  { ariaLabel: 'Find commands to add a headline or text', label: 'Add text', query: 'add headline' },
  { ariaLabel: 'Find commands to export for the web', label: 'Export', query: 'export for web' },
];

const PRO_SUGGESTED_QUERIES: PaletteSuggestedQuery[] = [
  { ariaLabel: 'Search for adjustment commands', label: 'Adjust', query: 'adjust' },
  { ariaLabel: 'Search for selection commands', label: 'Select', query: 'select' },
  { ariaLabel: 'Search for layer commands', label: 'Layers', query: 'layer' },
  { ariaLabel: 'Search for filter commands', label: 'Filters', query: 'filter' },
  { ariaLabel: 'Search for text commands', label: 'Text', query: 'text' },
  { ariaLabel: 'Search for view commands', label: 'View', query: 'view' },
  { ariaLabel: 'Search for export commands', label: 'Export', query: 'export' },
];

function suggestedQueriesForMode(mode: ExperienceMode): readonly PaletteSuggestedQuery[] {
  return mode === 'essentials' ? ESSENTIALS_SUGGESTED_QUERIES : PRO_SUGGESTED_QUERIES;
}

function normalizedDisabledReason(command: PaletteCommand): string | null {
  if (command.enabled) {
    return null;
  }

  const reason = command.disabledReason?.trim();
  return reason && reason.length > 0 ? reason : null;
}

export function commandPaletteDisabledReasonLabel(command: PaletteCommand): string | null {
  if (command.enabled) {
    return null;
  }

  return normalizedDisabledReason(command) ?? 'Unavailable';
}


function byEnabledThen(
  a: { command: PaletteCommand; index: number },
  b: { command: PaletteCommand; index: number },
  tieBreak: number,
): number {
  if (a.command.enabled !== b.command.enabled) {
    return a.command.enabled ? -1 : 1;
  }

  if (tieBreak !== 0) {
    return tieBreak;
  }

  return a.index - b.index;
}

function recencyRankMap(recentCommandIds: readonly string[]): Map<string, number> {
  const ranks = new Map<string, number>();

  for (const rawId of recentCommandIds) {
    const id = rawId.trim();

    if (id.length === 0 || ranks.has(id)) {
      continue;
    }

    ranks.set(id, ranks.size);
  }

  return ranks;
}

function recencyRank(ranks: ReadonlyMap<string, number>, id: string): number {
  return ranks.get(id) ?? Number.POSITIVE_INFINITY;
}

function recencyBonus(ranks: ReadonlyMap<string, number>, id: string): number {
  const rank = ranks.get(id);

  if (rank === undefined) {
    return 0;
  }

  return Math.max(RECENCY_BONUS_MIN, RECENCY_BONUS_MAX - rank * RECENCY_BONUS_STEP);
}

function byRecentThenOriginal(
  ranks: ReadonlyMap<string, number>,
  a: { command: PaletteCommand; index: number },
  b: { command: PaletteCommand; index: number },
): number {
  const rankA = recencyRank(ranks, a.command.id);
  const rankB = recencyRank(ranks, b.command.id);

  if (rankA !== rankB) {
    return rankA - rankB;
  }

  return 0;
}

interface MatchCandidate {
  hint?: PaletteCommandMatchHint;
  priority: number;
  ranges: MatchRange[];
  score: number;
}

interface KeywordMatch {
  label: string;
  match: FuzzyMatch;
}

const SHORTCUT_MODIFIER = /^(⌘|⌃|⌥|⇧|command|control|option|shift|cmd|ctrl|alt)/i;
const SHORTCUT_MODIFIER_ALIASES: Record<string, string> = {
  '⌘': 'meta', command: 'meta', cmd: 'meta',
  '⌃': 'control', control: 'control', ctrl: 'control',
  '⌥': 'alt', option: 'alt', alt: 'alt',
  '⇧': 'shift', shift: 'shift',
};

/** `aliasPrimaryModifier` folds Cmd and Ctrl into one key, as the keymap does (metaKey || ctrlKey). */
export function shortcutChord(value: string, aliasPrimaryModifier = false): string | null {
  let remaining = value.trim();
  const modifiers = new Set<string>();

  while (true) {
    const match = SHORTCUT_MODIFIER.exec(remaining);
    if (!match) break;

    const token = match[0];
    const afterToken = remaining.slice(token.length);
    if (/^[a-z]/i.test(token) && afterToken.length > 0 && !/^[\s+⌘⌃⌥⇧]/.test(afterToken)) {
      return null;
    }

    const modifier = SHORTCUT_MODIFIER_ALIASES[token.toLowerCase()];
    const normalized = aliasPrimaryModifier && (modifier === 'meta' || modifier === 'control') ? 'primary' : modifier;
    if (modifiers.has(normalized)) return null;
    modifiers.add(normalized);

    remaining = afterToken.trimStart();
    if (remaining.startsWith('+') && (remaining.length > 1 || /^[a-z]/i.test(token))) {
      remaining = remaining.slice(1).trimStart();
    }
  }

  if (modifiers.size === 0) return null;

  const key = remaining.trim().toLowerCase();
  if (!/^(?:[a-z0-9]+|[^\s\w])$/u.test(key)) return null;

  return `${[...modifiers].sort().join('+')}:${key}`;
}

/** Connector words a phrase query may contain without any alias carrying them. */
export const KEYWORD_CONNECTOR_TOKENS = new Set([
  'a', 'an', 'and', 'as', 'at', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with',
]);

function bestKeywordMatch(query: string, keywords: string | undefined, allowFuzzy = false): KeywordMatch | null {
  const trimmedKeywords = keywords?.trim();
  const trimmedQuery = query.trim();

  if (!trimmedKeywords || !trimmedQuery) {
    return null;
  }

  const normalizedKeywords = trimmedKeywords.toLowerCase();
  const normalizedQuery = trimmedQuery.toLowerCase();

  const keywordWords = normalizedKeywords.split(/[^\p{L}\p{N}°:]+/u).filter(Boolean);
  const queryWords = normalizedQuery.split(/[^\p{L}\p{N}°:]+/u).filter(Boolean);
  const exactPhrase = queryWords.length > 0 && (` ${keywordWords.join(' ')} `).includes(` ${queryWords.join(' ')} `);

  if (exactPhrase || allowFuzzy && normalizedKeywords.includes(normalizedQuery)) {
    const phraseMatch = fuzzyMatch(trimmedQuery, trimmedKeywords);

    if (phraseMatch) {
      return { label: trimmedQuery, match: phraseMatch };
    }
  }

  const keywordTokens = allowFuzzy ? trimmedKeywords.split(/\s+/) : keywordWords;
  const queryTokens = allowFuzzy ? trimmedQuery.split(/\s+/) : queryWords;
  const matchedLabels: string[] = [];
  let totalScore = 0;

  for (const queryToken of queryTokens) {
    let bestToken: KeywordMatch | null = null;

    for (const keywordToken of keywordTokens) {
      const tokenMatch = allowFuzzy || queryToken === keywordToken ? fuzzyMatch(queryToken, keywordToken) : null;

      if (tokenMatch && (!bestToken || tokenMatch.score > bestToken.match.score)) {
        bestToken = { label: keywordToken, match: tokenMatch };
      }
    }

    if (!bestToken) {
      // Connector words carry no intent: "scale layer TO selection bounds" is
      // still that command's phrase even though no alias contains "to". The
      // cohesive matcher will not find a scattered t…o inside "selection", so
      // the exemption has to be stated here rather than fall out of matching.
      // A query that is nothing but connectors still matches nothing
      // (`matchedLabels` stays empty).
      if (queryTokens.length > 1 && KEYWORD_CONNECTOR_TOKENS.has(queryToken)) {
        continue;
      }

      return null;
    }

    matchedLabels.push(bestToken.label);
    totalScore += bestToken.match.score;
  }

  if (matchedLabels.length === 0) {
    return null;
  }

  return {
    label: matchedLabels.join(' '),
    match: { score: totalScore, ranges: [] },
  };
}

function strongestCandidate(candidates: readonly MatchCandidate[]): MatchCandidate | null {
  let strongest: MatchCandidate | null = null;

  for (const candidate of candidates) {
    if (
      !strongest ||
      candidate.score > strongest.score ||
      (candidate.score === strongest.score && candidate.priority > strongest.priority)
    ) {
      strongest = candidate;
    }
  }

  return strongest;
}

/**
 * Filter and rank commands for a query. With an empty query every command is
 * returned in declaration order (runnable commands first). Otherwise commands
 * are fuzzy-matched against the title, group and keywords; a complete modifier
 * chord also matches the shortcut displayed by the command. Order: an exact
 * title request, then match class (`PaletteMatchClass`), then runnable before
 * unavailable, then score, then declaration order.
 *
 * `displayTitle` is the palette's own: when it names a command differently from
 * its catalogue title, the shown words rank as the title (so `ranges` index the
 * shown title) and the catalogue title becomes a keyword. Ask leaves it out and
 * ranks catalogue titles; `match.command` is always the registered command.
 */
export function rankPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
  limit = 60,
  recentCommandIds: readonly string[] = [],
  displayTitle?: (command: PaletteCommand) => string,
): PaletteCommandMatch[] {
  const trimmed = query.trim();
  const recentRanks = recencyRankMap(recentCommandIds);

  if (trimmed.length === 0) {
    return commands
      .map((command, index) => ({ command, index }))
      .sort((a, b) => byEnabledThen(a, b, byRecentThenOriginal(recentRanks, a, b)))
      .slice(0, limit)
      .map(({ command }) => ({
        command,
        recent: recentRanks.has(command.id),
        score: recencyBonus(recentRanks, command.id),
        ranges: [] as MatchRange[],
      }));
  }

  const queryChord = shortcutChord(trimmed, true);
  const normalizedQuery = trimmed.toLowerCase().replace(/\s+/g, ' ');
  const searched = commands.map(command => {
    const title = displayTitle?.(command) ?? command.title;
    return { title, keywords: title === command.title ? command.keywords : joinCommandKeywords(command.keywords, command.title) };
  });
  const titleMatches = searched.map(({ title }) => fuzzyMatch(trimmed, title));
  const wordMatches = searched.map(({ keywords }) => bestKeywordMatch(trimmed, keywords));
  // Intentional words and phrases exclude incidental alias substrings. Partial
  // and fuzzy aliases run only when nothing is named by a word, a phrase or any
  // title: "exp" finds Exposure, so no alias that merely contains "exp" joins it.
  const hasExplicitMatch = wordMatches.some(Boolean) || titleMatches.some(Boolean) || commands.some((command, index) => {
    const queryWords = normalizedQuery.split(/[^\p{L}\p{N}°:]+/u).filter(Boolean);
    return commandPhraseRank(command.title, trimmed) !== null
      || queryWords.length > 0 && [searched[index]!.title, command.group].some(text => {
        const words = text.toLowerCase().split(/[^\p{L}\p{N}°:]+/u);
        return fuzzyMatch(trimmed, text) !== null && queryWords.every(word => words.includes(word));
      });
  });
  const matches: Array<{
    command: PaletteCommand;
    /** The query is this command's whole title: no alias, group or keyword hit may rank above it. */
    exactTitle: boolean;
    hint?: PaletteCommandMatchHint;
    index: number;
    matchClass: PaletteMatchClass;
    ranges: MatchRange[];
    score: number;
  }> = [];

  commands.forEach((command, index) => {
    const { title, keywords } = searched[index]!;
    const titleMatch = titleMatches[index] ?? null;
    const groupMatch = fuzzyMatch(trimmed, command.group);
    const wordMatch = wordMatches[index] ?? null;
    const keywordMatch = wordMatch ?? (hasExplicitMatch ? null : bestKeywordMatch(trimmed, keywords, true));
    const candidates: MatchCandidate[] = [];
    let matchClass: PaletteMatchClass = 2;

    if (titleMatch) {
      if (startsWord(title, titleMatch.ranges[0]?.[0] ?? 0)) matchClass = 0;
      candidates.push({
        priority: 2,
        ranges: titleMatch.ranges,
        // Title hits are strongly preferred over incidental group/keyword hits.
        score: titleMatch.score + 6,
      });
    }

    if (groupMatch) {
      candidates.push({
        priority: 1,
        ranges: [],
        score: groupMatch.score - 1,
      });
    }

    if (keywordMatch) {
      if (wordMatch && matchClass > 1) matchClass = 1;
      candidates.push({
        hint: { kind: 'keyword', label: keywordMatch.label },
        priority: 0,
        ranges: [],
        score: keywordMatch.match.score - 1,
      });
    }

    const phraseRank = commandPhraseRank(command.title, trimmed);
    if (phraseRank !== null) {
      matchClass = 0;
      candidates.push({ hint: { kind: 'keyword', label: trimmed }, priority: 4, ranges: [], score: 200 - phraseRank });
    }

    if (queryChord && command.shortcut && shortcutChord(command.shortcut, true) === queryChord) {
      matchClass = 0;
      candidates.push({
        hint: { kind: 'shortcut' },
        priority: 3,
        ranges: [],
        score: 100,
      });
    }

    const strongest = strongestCandidate(candidates);

    if (!strongest) {
      return;
    }

    const recentScore = recencyBonus(recentRanks, command.id);
    const isExactTitle = (text: string) => text.trim().toLowerCase().replace(/\s+/g, ' ') === normalizedQuery;

    matches.push({
      command,
      exactTitle: titleMatch !== null && isExactTitle(title) || title !== command.title && isExactTitle(command.title),
      hint: strongest.hint,
      matchClass,
      score: strongest.score + recentScore,
      ranges: strongest.ranges,
      index,
    });
  });

  return matches
    .sort((a, b) => Number(b.exactTitle) - Number(a.exactTitle) || a.matchClass - b.matchClass || byEnabledThen(a, b, b.score - a.score))
    .slice(0, limit)
    .map(({ command, exactTitle, hint, matchClass, score, ranges }) => ({
      ...(exactTitle ? { exactTitle: true as const } : {}),
      command,
      recent: recentRanks.has(command.id),
      score,
      ranges,
      matchHint: hint,
      matchClass,
    }));
}

/** Whether `index` is the first letter of `text` or of a word in it. */
function startsWord(text: string, index: number): boolean {
  return index === 0 || !/[\p{L}\p{N}]/u.test(text[index - 1] ?? '');
}

/** First selectable (enabled) match index, or `-1` when none can run. */
export function firstSelectableIndex(matches: readonly PaletteCommandMatch[]): number {
  return matches.findIndex((match) => match.command.enabled);
}

/**
 * An exact request, or a first row the query names directly (class 0), stays
 * active with its reason. Otherwise prefer runnable commands, or the first
 * disabled row when none can run.
 */
export function firstActiveResultIndex(matches: readonly PaletteCommandMatch[]): number {
  if (matches[0]?.exactTitle || matches[0]?.matchClass === 0) return 0;

  const firstSelectable = firstSelectableIndex(matches);

  if (firstSelectable >= 0) {
    return firstSelectable;
  }

  return matches.length > 0 ? 0 : -1;
}

/** Next row to inspect while navigating, including unavailable results. */
export function nextActiveResultIndex(
  matches: readonly PaletteCommandMatch[],
  from: number,
  direction: 1 | -1,
): number {
  if (matches.length === 0) {
    return -1;
  }

  const count = matches.length;
  const normalizedFrom = from >= 0 && from < count ? from : (direction === 1 ? -1 : 0);
  return (((normalizedFrom + direction) % count) + count) % count;
}

/** Any existing row takes pointer focus, runnable or not, so a disabled row's reason can be inspected. */
export function canActivatePaletteResultByPointer(matches: readonly PaletteCommandMatch[], index: number): boolean {
  return matches[index] !== undefined;
}

export function commandPaletteEmptyState(
  query: string,
  _mode: ExperienceMode = 'pro',
): PaletteEmptyState | null {
  const trimmed = query.trim();

  if (trimmed.length === 0) {
    return null;
  }

  // One title and one body in both workspaces; the title carries the query, so the body does not repeat it.
  const body = 'Try a shorter word, such as “blur” or “export”.';
  const title = 'No commands match “' + trimmed + '”.';

  return { actionLabel: 'Clear Search', body, title };
}

export function commandPaletteFooterMeta(
  matches: readonly PaletteCommandMatch[],
  totalCommands: number,
  query: string,
  activeIndex: number,
  totalMatchCount = matches.length,
  totalDisabledCount = matches.filter((match) => !match.command.enabled).length,
): PaletteFooterMeta {
  const resultBase = query.trim().length === 0
    ? matches.length === totalCommands
      ? countNoun(totalCommands, 'command')
      : matches.length.toString() + ' of ' + countNoun(totalCommands, 'command')
    : countNoun(totalMatchCount, 'result');
  const resultSummary = totalDisabledCount > 0 ? resultBase + ' · ' + totalDisabledCount.toString() + ' unavailable' : resultBase;
  const selected = activeIndex >= 0 ? matches[activeIndex] : undefined;
  const selectedDisabledReason = selected ? normalizedDisabledReason(selected.command) : null;
  const runHint = selected?.command.enabled
    ? 'Enter to run ' + commandPaletteDisplayTitle(selected.command)
    : selected
      ? selectedDisabledReason ?? 'Unavailable'
      : 'Choose a command';

  return {
    resultSummary,
    runHint,
  };
}

/** Keeps the visual row cap from changing the match set that filtering reports. */
export function commandPalettePaginationMeta(
  totalMatchCount: number,
  pageSize: number,
  requestedPage: number,
): PalettePaginationMeta | null {
  if (totalMatchCount <= pageSize) {
    return null;
  }

  const pageCount = Math.ceil(totalMatchCount / pageSize);
  const page = Math.min(Math.max(0, requestedPage), pageCount - 1);
  const start = page * pageSize;

  return {
    end: Math.min(totalMatchCount, start + pageSize),
    page,
    pageCount,
    start,
  };
}

function matchSourceLabel(match: PaletteCommandMatch): string {
  if (match.matchHint?.kind === 'keyword') {
    return 'Alias: ' + match.matchHint.label;
  }

  if (match.matchHint?.kind === 'shortcut') {
    return COMMAND_PALETTE_SHORTCUT_MATCH_COPY;
  }

  if (match.ranges.length > 0) {
    return 'Title match';
  }

  return match.command.group + ' match';
}

function commandGroupBreakdown(matches: readonly PaletteCommandMatch[]): Array<{ count: number; group: string }> {
  const counts = new Map<string, { count: number; firstIndex: number }>();

  matches.forEach((match, index) => {
    const group = commandPaletteVisualGroup(match.command);
    const current = counts.get(group);

    if (current) {
      current.count += 1;
    } else {
      counts.set(group, { count: 1, firstIndex: index });
    }
  });

  return Array.from(counts, ([group, meta]) => ({ count: meta.count, firstIndex: meta.firstIndex, group }))
    .sort((a, b) => {
      if (a.count !== b.count) {
        return b.count - a.count;
      }

      return a.firstIndex - b.firstIndex;
    })
    .map(({ count, group }) => ({ count, group }));
}

export function commandPaletteGroupFilterItems(
  matches: readonly PaletteCommandMatch[],
  activeGroup: string | null,
): PaletteGroupFilterItem[] {
  if (matches.length === 0 && activeGroup === null) {
    return [];
  }

  // A chip for every group ran to eight for "exp" and slid off the 616 px strip
  // unseen; only the four largest groups of two or more earn one. The active
  // group always keeps its chip (even at 0) so the filter can be seen and
  // cleared, and the palette reads that 0 to show its missing-group state.
  const qualifying = new Set(
    commandGroupBreakdown(matches).filter((item) => item.count >= 2).slice(0, 4).map((item) => item.group),
  );
  if (activeGroup === null && qualifying.size < 2) {
    return [];
  }

  const groups = commandGroupBreakdown(matches).filter((item) => qualifying.has(item.group) || item.group === activeGroup);
  if (activeGroup !== null && !groups.some((item) => item.group === activeGroup)) {
    groups.push({ count: 0, group: activeGroup });
  }

  return [
    {
      active: activeGroup === null,
      ariaLabel: 'Show all ' + countNoun(matches.length, 'result'),
      count: matches.length,
      group: null,
      label: 'All',
    },
    ...groups.map((item) => ({
      active: item.group === activeGroup,
      ariaLabel: 'Show ' + countNoun(item.count, 'result') + ' in ' + item.group,
      count: item.count,
      group: item.group,
      label: item.group,
    })),
  ];
}

export function commandPaletteQueryInsight(
  matches: readonly PaletteCommandMatch[],
  query: string,
): PaletteQueryInsight | null {
  if (query.trim().length === 0 || matches.length === 0) {
    return null;
  }

  const primary = matches[firstActiveResultIndex(matches)];

  if (!primary) {
    return null;
  }

  const runnableCount = matches.filter((match) => match.command.enabled).length;
  const unavailableCount = matches.length - runnableCount;
  // Spoken only (the live region): the "All N" chip is the one visible count.
  const resultSummary = countNoun(matches.length, 'result')
    + (unavailableCount > 0 ? ', ' + unavailableCount.toString() + ' unavailable' : '');

  return {
    groupBreakdown: commandGroupBreakdown(matches),
    matchSource: matchSourceLabel(primary),
    primaryGroup: commandPaletteVisualGroup(primary.command),
    primaryTitle: primary.command.title,
    resultSummary,
  };
}

/**
 * The hidden keyword a row was found by, as a whole word: a partial alias hit
 * keeps the typed fragment in `matchHint.label` ("exp"), which Ask's catalogue
 * compares against the query, so the word the row shows ("export") is derived
 * here for display and never written back into the hint.
 */
export function commandPaletteKeywordCue(match: PaletteCommandMatch): string | null {
  if (match.matchHint?.kind !== 'keyword') {
    return null;
  }

  const label = match.matchHint.label.trim();
  const words = (match.command.keywords ?? '').toLowerCase().split(/[^\p{L}\p{N}°:]+/u).filter(Boolean);
  const needle = label.toLowerCase();
  const whole = words.find((word) => word.includes(needle));

  if (whole) {
    return whole;
  }

  // The start of a word only: "it" is not a typed part of "white".
  return needle.split(/\s+/).filter(Boolean).map((part) => (part.length > 2 ? words.find((word) => word.startsWith(part)) : null) ?? part).join(' ');
}

export function commandPaletteOptionAriaLabel(match: PaletteCommandMatch): string {
  const parts = [commandPaletteDisplayTitle(match.command), commandPaletteVisualGroup(match.command)];
  const keywordCue = commandPaletteKeywordCue(match);

  if (keywordCue) {
    parts.push('matches ' + keywordCue);
  }

  if (match.recent) {
    parts.push('recently used');
  }

  if (match.command.shortcut) {
    parts.push('shortcut ' + match.command.shortcut);
  }

  if (!match.command.enabled) {
    const reason = normalizedDisabledReason(match.command);
    parts.push(reason ? 'unavailable: ' + reason : 'unavailable');
  }

  return parts.join(', ');
}

export function commandPaletteCloseMeta(
  _mode: ExperienceMode = 'pro',
  shortcut = 'Esc',
): PaletteCloseMeta {
  return commandSearchCloseCopy(shortcut);
}

export function commandPaletteClearQueryMeta(
  query: string,
  _mode: ExperienceMode = 'pro',
): PaletteClearQueryMeta {
  const trimmed = query.trim();
  return commandSearchClearCopy(trimmed);
}

export function commandPaletteSuggestedQueries(
  commandCount: number,
  mode: ExperienceMode = 'pro',
): PaletteSuggestedQuery[] {
  if (commandCount <= 0) {
    return [];
  }

  return suggestedQueriesForMode(mode).map((item) => ({ ...item }));
}

export function commandPaletteSuggestedQueryItems(
  commands: readonly PaletteCommand[],
  mode: ExperienceMode = 'pro',
): PaletteSuggestedQueryItem[] {
  if (commands.length === 0) {
    return [];
  }

  return suggestedQueriesForMode(mode)
    .map((item) => {
      const results = rankPaletteCommands(commands, item.query, commands.length, [], commandPaletteDisplayTitle);
      const resultCount = results.length;
      const resultLabel = countNoun(resultCount, 'command');

      return {
        item: {
          ...item,
          ariaLabel: item.ariaLabel + ', ' + resultLabel,
          resultCount,
          resultLabel,
        },
        // On the hub most suggestions lead to lists with nothing usable.
        usable: results.some((match) => match.command.enabled),
      };
    })
    .filter(({ usable }) => usable)
    .map(({ item }) => item);
}

/**
 * The palette's synthetic Ask row.
 *
 * When a query reads as an outcome sentence rather than a command name, the
 * palette may append ONE extra result that carries the query to Ask. This
 * module holds the pure half of that feature: the outcome heuristic and the
 * row's view-model. The UI layer (`src/ui/layout/commandPaletteAgentOffer.ts`)
 * replaces the row's title and group with Ask copy, and the served-request
 * verdict arrives lazily so this module, which sits on the eager boot path,
 * never touches the on-demand agent graph (ADR 0024).
 *
 * The row's `run` is supplied by the caller. Nothing here can start a run,
 * prepare a plan, or grant consent.
 */

/** The Window-menu command that opens Ask; the row is offered only while it is enabled. */
export const COMMAND_PALETTE_AGENT_OPEN_COMMAND_ID = 'editor.window.agent-run';
/** Synthetic row id. Never registered with the automation registry. */
export const COMMAND_PALETTE_AGENT_OFFER_ROW_ID = 'command-palette:agent-goal-offer';
export const COMMAND_PALETTE_AGENT_OFFER_TITLE = 'Plan this with the agent…';
export const COMMAND_PALETTE_AGENT_OFFER_GROUP = 'Agent Run';

/**
 * The outcome-sentence heuristic. A query is a candidate goal when it has at
 * least two words, or a single unmatched word with at least three letters, AND
 * the top-ranked result is not an exact or prefix title match — someone typing
 * "gaussian bl" is reaching for Gaussian Blur…, not describing an outcome.
 * Returns the trimmed goal text, or `null`.
 *
 * Purely syntactic and deliberately cheap (a few string ops per keystroke);
 * the real capability verdict runs debounced and lazily in the UI layer.
 */
export function commandPaletteAgentOfferCandidateGoal(
  query: string,
  matches: readonly PaletteCommandMatch[],
): string | null {
  const goal = query.trim();

  if (goal.length === 0 || (goal.split(/\s+/).length < 2 && (matches.length > 0 || (goal.match(/\p{L}/gu)?.length ?? 0) < 3))) {
    return null;
  }

  const top = matches[0];

  if (top) {
    const title = top.command.title.trim().toLowerCase();
    const normalizedGoal = goal.toLowerCase();

    if (title === normalizedGoal || title.startsWith(normalizedGoal)) {
      return null;
    }
  }

  return goal;
}

/** The subtitle names the goal verbatim, in the product's curly quotes. */
export function commandPaletteAgentOfferSubtitle(goalText: string): string {
  return '“' + goalText + '”';
}

/**
 * Build the appended offer row. It is shaped as an ordinary
 * `PaletteCommandMatch` so keyboard navigation, active-descendant tracking,
 * and pointer activation reuse the existing paths unchanged; ranking is
 * untouched because the row is appended after `rankPaletteCommands` ran.
 */
export function commandPaletteAgentOfferMatch(
  goalText: string,
  run: () => void,
  managesFocusOnClose = false,
): PaletteCommandMatch {
  return {
    command: {
      id: COMMAND_PALETTE_AGENT_OFFER_ROW_ID,
      title: COMMAND_PALETTE_AGENT_OFFER_TITLE,
      group: COMMAND_PALETTE_AGENT_OFFER_GROUP,
      enabled: true,
      humanOnly: true,
      ...(managesFocusOnClose ? { managesFocusOnClose: true } : {}),
      run,
    },
    recent: false,
    score: 0,
    ranges: [],
  };
}

export function commandPaletteRecentCommandItems(
  commands: readonly PaletteCommand[],
  recentCommandIds: readonly string[],
  limit = 4,
): PaletteRecentCommandItem[] {
  if (limit <= 0 || commands.length === 0 || recentCommandIds.length === 0) {
    return [];
  }

  const commandsById = new Map(commands.map((command) => [command.id, command]));
  const items: PaletteRecentCommandItem[] = [];
  const seen = new Set<string>();

  for (const rawId of recentCommandIds) {
    const id = rawId.trim();

    if (id.length === 0 || seen.has(id)) {
      continue;
    }

    seen.add(id);
    const command = commandsById.get(id);

    if (!command) {
      continue;
    }

    const disabledReason = normalizedDisabledReason(command);
    const visualGroup = commandPaletteVisualGroup(command);
    const ariaParts = ['Recent command ' + commandPaletteDisplayTitle(command), visualGroup];

    if (command.shortcut) {
      ariaParts.push('shortcut ' + command.shortcut);
    }

    if (!command.enabled) {
      ariaParts.push(disabledReason ? 'unavailable: ' + disabledReason : 'unavailable');
    }

    items.push({
      ariaLabel: ariaParts.join(', '),
      caption: command.shortcut ?? visualGroup,
      command,
      disabledReason,
    });

    if (items.length >= limit) {
      break;
    }
  }

  return items;
}

/** Edit-menu commands that change pixels; the rest of Edit moves History, swatches or a transform mode. */
const EDIT_COMMANDS_THAT_CHANGE_PIXELS = /^editor\.edit\.(?:content-aware-fill|cut-pixels|remove-red-eye|smooth-fill)/;

/**
 * MAGIC2 P4: whether running a row changes the document at once. Read from the command's own automation
 * metadata — its side-effect class, and whether it asks for input first — so the badge cannot disagree with what
 * the agent contract already says about the same command. Image, Filter and Layer commands that run without a
 * dialog apply; so do the Edit commands that change pixels, and look, layer-effect and type-style presets. A row
 * that opens a dialog changes nothing until that dialog is confirmed, and selection, view, window, swatch and
 * History commands do not change the photo; none of them is marked.
 */
export function commandPaletteRowAppliesAtOnce(command: PaletteCommand): boolean {
  if (command.id.startsWith('preset:')) return true;
  const automation = command.automation;
  if (!automation || automation.requiresInput) return false;
  if (automation.sideEffect !== 'reversible-edit' && automation.sideEffect !== 'destructive') return false;
  return command.group === 'Image' || command.group === 'Filter' || command.group === 'Layer'
    || (command.group === 'Edit' && EDIT_COMMANDS_THAT_CHANGE_PIXELS.test(automation.id));
}
