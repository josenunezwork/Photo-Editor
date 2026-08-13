import type { EditorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import type { ExperienceMode } from '@/lib/experienceMode';

/**
 * Pure logic for the global command palette (Cmd/Ctrl+K).
 *
 * The palette is driven by the same data-model the menu bar already builds, so
 * there is a single source of truth for every action. This module owns the
 * fuzzy matcher and ranking used to filter that command list; it has no React
 * or store dependencies and is unit-tested in isolation.
 */

export interface PaletteCommand {
  /** Stable identity for React keys and active-descendant tracking. */
  id: string;
  /** Primary, human-readable command label (what the row highlights). */
  title: string;
  /** Source group, e.g. the owning menu or "Tools". Shown as a dim hint. */
  group: string;
  /** Optional displayed keyboard shortcut, e.g. "Cmd+N". */
  shortcut?: string;
  /** Extra search terms that never render but widen matching. */
  keywords?: string;
  /** Whether the command can run in the current document state. */
  enabled: boolean;
  /** Optional reason shown when a disabled command cannot run. */
  disabledReason?: string;
  /** Invoked when the command is chosen. */
  run: () => unknown | Promise<unknown>;
  /** Optional machine-facing identity and safety metadata for the automation registry. */
  automation?: EditorCommandAutomationMeta;
  /** Human-only commands remain searchable but are withheld from the agent registry. */
  humanOnly?: boolean;
}

/** Inclusive-exclusive `[start, end)` character spans to highlight in a string. */
export type MatchRange = readonly [number, number];

export interface FuzzyMatch {
  score: number;
  ranges: MatchRange[];
}

export interface PaletteCommandMatch {
  command: PaletteCommand;
  /** True when this command appears in the user's command-palette MRU list. */
  recent: boolean;
  score: number;
  /** Highlight ranges within `command.title` (empty when matched via group/keywords). */
  ranges: MatchRange[];
  /** Optional visible cue when a hidden keyword/alias produced the match. */
  matchHint?: PaletteCommandMatchHint;
}

export interface PaletteCommandMatchHint {
  kind: 'keyword';
  label: string;
}

export interface PaletteEmptyState {
  actionLabel: string;
  body: string;
  title: string;
}

export interface PaletteFooterMeta {
  resultSummary: string;
  runHint: string;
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

export interface PaletteLauncherMeta {
  ariaLabel: string;
  compactLabel: string;
  label: string;
  shortcut: string;
  tooltip: string;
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

const WORD_BOUNDARY_CHARS = new Set([' ', '-', '_', '/', '.', '(', '+', '&', ':']);
const RECENCY_BONUS_MAX = 3;
const RECENCY_BONUS_MIN = 0.4;
const RECENCY_BONUS_STEP = 0.2;

const ESSENTIALS_SUGGESTED_QUERIES: PaletteSuggestedQuery[] = [
  { ariaLabel: 'Find commands to enhance a photo', label: 'Enhance', query: 'enhance photo' },
  { ariaLabel: 'Find commands to remove a selected object', label: 'Remove object', query: 'remove object' },
  { ariaLabel: 'Find commands to crop or reframe a photo', label: 'Crop', query: 'crop photo' },
  { ariaLabel: 'Find commands to add a headline or text', label: 'Add text', query: 'add headline' },
  { ariaLabel: 'Find commands to export for the web', label: 'Export', query: 'export for web' },
  { ariaLabel: 'Find handoff commands', label: 'Handoff', query: 'handoff' },
];

const PRO_SUGGESTED_QUERIES: PaletteSuggestedQuery[] = [
  { ariaLabel: 'Search command palette for handoff commands', label: 'Handoff', query: 'handoff' },
  { ariaLabel: 'Search command palette for text commands', label: 'Text', query: 'text' },
  { ariaLabel: 'Search command palette for layer commands', label: 'Layers', query: 'layer' },
  { ariaLabel: 'Search command palette for panel and workspace commands', label: 'Panels', query: 'panel' },
  { ariaLabel: 'Search command palette for view commands', label: 'View', query: 'view' },
  { ariaLabel: 'Search command palette for color commands', label: 'Color', query: 'color' },
  { ariaLabel: 'Search command palette for effects and presets', label: 'Effects', query: 'effect preset' },
  { ariaLabel: 'Search command palette for benchmark and performance commands', label: 'Benchmark', query: 'benchmark' },
];

function suggestedQueriesForMode(mode: ExperienceMode): readonly PaletteSuggestedQuery[] {
  return mode === 'essentials' ? ESSENTIALS_SUGGESTED_QUERIES : PRO_SUGGESTED_QUERIES;
}

function pluralize(count: number, singular: string, plural = singular + 's'): string {
  return count.toString() + ' ' + (count === 1 ? singular : plural);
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

function mergeRanges(indices: readonly number[]): MatchRange[] {
  const ranges: Array<[number, number]> = [];

  for (const index of indices) {
    const last = ranges[ranges.length - 1];

    if (last && last[1] === index) {
      last[1] = index + 1;
    } else {
      ranges.push([index, index + 1]);
    }
  }

  return ranges;
}

/**
 * Greedy subsequence fuzzy match. Returns a score plus the contiguous character
 * ranges that matched, or `null` when `query` is not a subsequence of `text`.
 * An empty query is a neutral match against everything.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const normalizedQuery = query.trim().toLowerCase();

  if (normalizedQuery.length === 0) {
    return { score: 0, ranges: [] };
  }

  const lower = text.toLowerCase();
  const matched: number[] = [];
  let score = 0;
  let searchFrom = 0;
  let previousIndex = -2;

  for (let i = 0; i < normalizedQuery.length; i += 1) {
    const character = normalizedQuery[i];
    const foundIndex = lower.indexOf(character, searchFrom);

    if (foundIndex === -1) {
      return null;
    }

    let bonus = 1;

    if (foundIndex === previousIndex + 1) {
      bonus += 3; // contiguous run with the previous match
    }

    if (foundIndex === 0) {
      bonus += 6; // very start of the string
    } else if (WORD_BOUNDARY_CHARS.has(lower[foundIndex - 1])) {
      bonus += 4; // start of a word
    }

    if (i > 0 && foundIndex > previousIndex + 1) {
      bonus -= Math.min((foundIndex - previousIndex - 1) * 0.5, 3); // penalize gaps
    }

    score += bonus;
    matched.push(foundIndex);
    previousIndex = foundIndex;
    searchFrom = foundIndex + 1;
  }

  // Nudge shorter targets ahead of longer ones on otherwise-equal matches.
  score += Math.max(0, 12 - lower.length) * 0.1;

  return { score, ranges: mergeRanges(matched) };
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

function bestKeywordMatch(query: string, keywords?: string): KeywordMatch | null {
  const trimmedKeywords = keywords?.trim();
  const trimmedQuery = query.trim();

  if (!trimmedKeywords || !trimmedQuery) {
    return null;
  }

  const normalizedKeywords = trimmedKeywords.toLowerCase();
  const normalizedQuery = trimmedQuery.toLowerCase();

  if (normalizedKeywords.includes(normalizedQuery)) {
    const phraseMatch = fuzzyMatch(trimmedQuery, trimmedKeywords);

    if (phraseMatch) {
      return { label: trimmedQuery, match: phraseMatch };
    }
  }

  const keywordTokens = trimmedKeywords.split(/\s+/);
  const queryTokens = trimmedQuery.split(/\s+/);
  const matchedLabels: string[] = [];
  let totalScore = 0;

  for (const queryToken of queryTokens) {
    let bestToken: KeywordMatch | null = null;

    for (const keywordToken of keywordTokens) {
      const tokenMatch = fuzzyMatch(queryToken, keywordToken);

      if (tokenMatch && (!bestToken || tokenMatch.score > bestToken.match.score)) {
        bestToken = { label: keywordToken, match: tokenMatch };
      }
    }

    if (!bestToken) {
      return null;
    }

    matchedLabels.push(bestToken.label);
    totalScore += bestToken.match.score;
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
 * are fuzzy-matched against the title first, then group + keywords, sorted so
 * runnable commands and stronger matches surface first.
 */
export function rankPaletteCommands(
  commands: readonly PaletteCommand[],
  query: string,
  limit = 60,
  recentCommandIds: readonly string[] = [],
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

  const matches: Array<{
    command: PaletteCommand;
    hint?: PaletteCommandMatchHint;
    index: number;
    ranges: MatchRange[];
    score: number;
  }> = [];

  commands.forEach((command, index) => {
    const titleMatch = fuzzyMatch(trimmed, command.title);
    const groupMatch = fuzzyMatch(trimmed, command.group);
    const keywordMatch = bestKeywordMatch(trimmed, command.keywords);
    const candidates: MatchCandidate[] = [];

    if (titleMatch) {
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
      candidates.push({
        hint: { kind: 'keyword', label: keywordMatch.label },
        priority: 0,
        ranges: [],
        score: keywordMatch.match.score - 1,
      });
    }

    const strongest = strongestCandidate(candidates);

    if (!strongest) {
      return;
    }

    const recentScore = recencyBonus(recentRanks, command.id);

    matches.push({
      command,
      hint: strongest.hint,
      score: strongest.score + recentScore,
      ranges: strongest.ranges,
      index,
    });
  });

  return matches
    .sort((a, b) => byEnabledThen(a, b, b.score - a.score))
    .slice(0, limit)
    .map(({ command, hint, score, ranges }) => ({
      command,
      recent: recentRanks.has(command.id),
      score,
      ranges,
      matchHint: hint,
    }));
}

/** Index of the next selectable (enabled) match when navigating with the keyboard. */
export function nextSelectableIndex(
  matches: readonly PaletteCommandMatch[],
  from: number,
  direction: 1 | -1,
): number {
  if (matches.length === 0) {
    return -1;
  }

  const count = matches.length;

  for (let step = 1; step <= count; step += 1) {
    const candidate = (((from + direction * step) % count) + count) % count;

    if (matches[candidate]?.command.enabled) {
      return candidate;
    }
  }

  return matches.findIndex((match) => match.command.enabled);
}

/** First selectable (enabled) match index, or `-1` when none can run. */
export function firstSelectableIndex(matches: readonly PaletteCommandMatch[]): number {
  return matches.findIndex((match) => match.command.enabled);
}

/**
 * First row that should be visually active. Prefer runnable commands, but keep a
 * disabled row active when every result is disabled so the footer can explain it.
 */
export function firstActiveResultIndex(matches: readonly PaletteCommandMatch[]): number {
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

export function canActivatePaletteResultByPointer(matches: readonly PaletteCommandMatch[], index: number): boolean {
  const match = matches[index];

  if (!match) {
    return false;
  }

  return true;
}

export function commandPaletteEmptyState(
  query: string,
  mode: ExperienceMode = 'pro',
): PaletteEmptyState | null {
  const trimmed = query.trim();

  if (trimmed.length === 0) {
    return null;
  }

  if (mode === 'essentials') {
    return {
      actionLabel: 'Clear search',
      body: 'No actions match “' + trimmed + '”. Try “remove object”, “brighten photo”, or “export for web”.',
      title: 'No matching commands',
    };
  }

  return {
    actionLabel: 'Clear search',
    body: 'No commands match “' + trimmed + '”. Clear the search to browse every action.',
    title: 'No matching commands',
  };
}

export function commandPaletteFooterMeta(
  matches: readonly PaletteCommandMatch[],
  totalCommands: number,
  query: string,
  activeIndex: number,
): PaletteFooterMeta {
  const disabledCount = matches.filter((match) => !match.command.enabled).length;
  const resultBase = query.trim().length === 0
    ? matches.length === totalCommands
      ? pluralize(totalCommands, 'command')
      : matches.length.toString() + ' of ' + pluralize(totalCommands, 'command')
    : pluralize(matches.length, 'result');
  const resultSummary = disabledCount > 0 ? resultBase + ' - ' + disabledCount.toString() + ' disabled' : resultBase;
  const selected = activeIndex >= 0 ? matches[activeIndex] : undefined;
  const selectedDisabledReason = selected ? normalizedDisabledReason(selected.command) : null;
  const runHint = selected?.command.enabled
    ? 'Enter to run ' + selected.command.title
    : selected
      ? selected.command.title + ' unavailable' + (selectedDisabledReason ? ' - ' + selectedDisabledReason : '')
      : 'No runnable command';

  return {
    resultSummary,
    runHint,
  };
}

function matchSourceLabel(match: PaletteCommandMatch): string {
  if (match.matchHint?.kind === 'keyword') {
    return 'Alias: ' + match.matchHint.label;
  }

  if (match.ranges.length > 0) {
    return 'Title match';
  }

  return match.command.group + ' match';
}

function commandGroupBreakdown(matches: readonly PaletteCommandMatch[]): Array<{ count: number; group: string }> {
  const counts = new Map<string, { count: number; firstIndex: number }>();

  matches.forEach((match, index) => {
    const current = counts.get(match.command.group);

    if (current) {
      current.count += 1;
    } else {
      counts.set(match.command.group, { count: 1, firstIndex: index });
    }
  });

  return Array.from(counts, ([group, meta]) => ({ count: meta.count, firstIndex: meta.firstIndex, group }))
    .sort((a, b) => {
      if (a.count !== b.count) {
        return b.count - a.count;
      }

      return a.firstIndex - b.firstIndex;
    })
    .slice(0, 3)
    .map(({ count, group }) => ({ count, group }));
}

export function commandPaletteGroupFilterItems(
  matches: readonly PaletteCommandMatch[],
  activeGroup: string | null,
): PaletteGroupFilterItem[] {
  if (matches.length === 0) {
    return [];
  }

  const groups = commandGroupBreakdown(matches);
  const activeGroupValue = groups.some((item) => item.group === activeGroup) ? activeGroup : null;

  return [
    {
      active: activeGroupValue === null,
      ariaLabel: 'Filter command palette to all ' + pluralize(matches.length, 'result'),
      count: matches.length,
      group: null,
      label: 'All',
    },
    ...groups.map((item) => ({
      active: item.group === activeGroupValue,
      ariaLabel: 'Filter command palette to ' + pluralize(item.count, 'result') + ' in ' + item.group,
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

  const primary = matches.find((match) => match.command.enabled) ?? matches[0];

  if (!primary) {
    return null;
  }

  const runnableCount = matches.filter((match) => match.command.enabled).length;
  const unavailableCount = matches.length - runnableCount;
  const resultSummary = pluralize(runnableCount, 'runnable result')
    + (unavailableCount > 0 ? ' - ' + pluralize(unavailableCount, 'unavailable result') : '');

  return {
    groupBreakdown: commandGroupBreakdown(matches),
    matchSource: matchSourceLabel(primary),
    primaryGroup: primary.command.group,
    primaryTitle: primary.command.title,
    resultSummary,
  };
}

export function commandPaletteOptionAriaLabel(match: PaletteCommandMatch): string {
  const parts = [match.command.title, match.command.group];

  if (match.matchHint?.kind === 'keyword') {
    parts.push('matched alias ' + match.matchHint.label);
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

export function commandPaletteLauncherMeta(
  totalCommands: number,
  shortcut: string,
  mode: ExperienceMode = 'pro',
): PaletteLauncherMeta {
  const count = Math.max(0, Math.floor(Number.isFinite(totalCommands) ? totalCommands : 0));
  const countLabel = count > 0 ? pluralize(count, 'command') : 'commands';

  if (mode === 'essentials') {
    return {
      ariaLabel: 'Open command center, ' + countLabel + ', shortcut ' + shortcut,
      compactLabel: 'Actions',
      label: 'What do you want to do?',
      shortcut,
      tooltip: 'Describe an outcome or search ' + countLabel + ', tools, filters, and menus (' + shortcut + ')',
    };
  }

  return {
    ariaLabel: 'Open command palette, ' + countLabel + ', shortcut ' + shortcut,
    compactLabel: 'Commands',
    label: 'Search commands',
    shortcut,
    tooltip: 'Search ' + countLabel + ', tools, filters, and menus (' + shortcut + ')',
  };
}

export function commandPaletteCloseMeta(
  mode: ExperienceMode = 'pro',
  shortcut = 'Esc',
): PaletteCloseMeta {
  const surface = mode === 'essentials' ? 'command center' : 'command palette';

  return {
    ariaLabel: 'Close ' + surface + ', shortcut ' + shortcut,
    tooltip: 'Close ' + surface + ' (' + shortcut + ')',
  };
}

export function commandPaletteClearQueryMeta(
  query: string,
  mode: ExperienceMode = 'pro',
): PaletteClearQueryMeta {
  const trimmed = query.trim();
  const surface = mode === 'essentials' ? 'command center' : 'command palette';

  if (trimmed.length === 0) {
    return {
      ariaLabel: 'Clear ' + surface + ' search',
      tooltip: 'Clear search',
    };
  }

  return {
    ariaLabel: 'Clear ' + surface + ' search "' + trimmed + '"',
    tooltip: 'Clear search "' + trimmed + '"',
  };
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
      const resultCount = rankPaletteCommands(commands, item.query, commands.length).length;
      const resultLabel = pluralize(resultCount, 'command');

      return {
        ...item,
        ariaLabel: item.ariaLabel + ', ' + resultLabel,
        resultCount,
        resultLabel,
      };
    })
    .filter((item) => item.resultCount > 0);
}

/**
 * IMP39 — the "Plan this with the agent…" offer row.
 *
 * When a query reads as an outcome sentence rather than a command name, the
 * palette may append ONE extra result that opens the Agent Run workspace with
 * the query drafted as the goal. Everything below is the pure, agent-free half
 * of that feature: the outcome heuristic and the row's view-model. The verdict
 * that actually admits the row (`agentGoalPreflight`'s `likely-supported`)
 * lives behind a dynamic import in the UI layer so this module — which sits on
 * the eager boot path — never touches the on-demand agent graph (ADR 0024).
 *
 * The row is draft-only by construction: its `run` is supplied by the caller
 * and must do exactly two things — publish the goal draft and invoke the
 * existing "Agent Run" open command. Nothing here can start a run, prepare a
 * plan, or grant consent.
 */

/** The Window-menu command that opens the Agent Run workspace. */
export const COMMAND_PALETTE_AGENT_OPEN_COMMAND_ID = 'editor.window.agent-run';
/** Synthetic row id. Never registered with the automation registry. */
export const COMMAND_PALETTE_AGENT_OFFER_ROW_ID = 'command-palette:agent-goal-offer';
export const COMMAND_PALETTE_AGENT_OFFER_TITLE = 'Plan this with the agent…';
export const COMMAND_PALETTE_AGENT_OFFER_GROUP = 'Agent Run';

/**
 * The outcome-sentence heuristic. A query is a candidate goal only when it has
 * at least two words AND the top-ranked result is not an exact or prefix title
 * match — someone typing "gaussian bl" is reaching for Gaussian Blur…, not
 * describing an outcome. Returns the trimmed goal text, or `null`.
 *
 * Purely syntactic and deliberately cheap (a few string ops per keystroke);
 * the real capability verdict runs debounced and lazily in the UI layer.
 */
export function commandPaletteAgentOfferCandidateGoal(
  query: string,
  matches: readonly PaletteCommandMatch[],
): string | null {
  const goal = query.trim();

  if (goal.length === 0 || goal.split(/\s+/).length < 2) {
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

export function commandPaletteAgentOfferAriaLabel(goalText: string): string {
  return 'Plan this with the agent, drafts “' + goalText
    + '” as the Agent Run goal, draft only, nothing runs without your review';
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
): PaletteCommandMatch {
  return {
    command: {
      id: COMMAND_PALETTE_AGENT_OFFER_ROW_ID,
      title: COMMAND_PALETTE_AGENT_OFFER_TITLE,
      group: COMMAND_PALETTE_AGENT_OFFER_GROUP,
      enabled: true,
      humanOnly: true,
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
    const ariaParts = ['Recent command ' + command.title, command.group];

    if (command.shortcut) {
      ariaParts.push('shortcut ' + command.shortcut);
    }

    if (!command.enabled) {
      ariaParts.push(disabledReason ? 'unavailable: ' + disabledReason : 'unavailable');
    }

    items.push({
      ariaLabel: ariaParts.join(', '),
      caption: command.shortcut ?? command.group,
      command,
      disabledReason,
    });

    if (items.length >= limit) {
      break;
    }
  }

  return items;
}
