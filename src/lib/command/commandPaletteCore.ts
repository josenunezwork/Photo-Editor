import type { EditorCommandAutomationMeta } from '@/lib/automation/recipe/editorCommands';
import type { ExperienceMode } from '@/lib/shell/experienceMode';
import { commandSearchLauncherCopy } from '@/lib/shell/askEntryCopy';
import { countNoun } from '@/lib/shell/copyFormat';

/**
 * The small, eager command-palette seam. MenuBar and Project Hub need these
 * data contracts during boot, while palette ranking and presentation load only
 * after the operator opens the surface.
 */
export interface PaletteCommand {
  id: string;
  title: string;
  group: string;
  actionKey?: string;
  aliasIds?: readonly string[];
  /** Titles of the commands folded into this row by `uniquePaletteActions`; each still finds it. */
  aliasTitles?: readonly string[];
  /** Set only on a row that stands for commands in more than one menu. */
  menuLocation?: string;
  /** Where the menus keep it, submenus included: "Image › Adjustments". Absent when no menu shows it. */
  menuPath?: string;
  shortcut?: string;
  keywords?: string;
  enabled: boolean;
  disabledReason?: string;
  /** Disabled only because the document is already as the command would leave it; see `EditorCommandSource`. */
  alreadySatisfied?: boolean;
  /** The command deliberately transfers focus after the palette closes. */
  managesFocusOnClose?: boolean;
  run: () => unknown | Promise<unknown>;
  automation?: EditorCommandAutomationMeta;
  humanOnly?: boolean;
  /** A `humanOnly` command that only opens a window. Ask may show its button; programs never get it. */
  opensWindow?: true;
}

/** Presentation aliases share one result; the command registry retains every original id. */
export function uniquePaletteActions(commands: readonly PaletteCommand[]): PaletteCommand[] {
  const results = new Map<string, PaletteCommand>();
  for (const command of commands) {
    const key = command.actionKey ?? command.id;
    const previous = results.get(key);
    if (!previous) {
      results.set(key, command);
      continue;
    }
    const locations = [...new Set([...(previous.menuLocation ?? previous.group).split(' · '), command.menuLocation ?? command.group])];
    const aliasTitles = [...new Set([...(previous.aliasTitles ?? []), command.title, ...(command.aliasTitles ?? [])])].filter((title) => title !== previous.title);
    results.set(key, { ...previous, aliasIds: [...new Set([...(previous.aliasIds ?? []), command.id, ...(command.aliasIds ?? [])])],
      ...(aliasTitles.length > 0 ? { aliasTitles } : {}),
      ...(locations.length > 1 ? { menuLocation: locations.join(' · ') } : {}),
      keywords: joinCommandKeywords(previous.keywords, command.group + ' ' + (command.keywords ?? '')) });
  }
  return [...results.values()];
}

/** Resolve saved aliases in memory; persisted command-id lists keep their existing format. */
export function resolvePaletteActionIds(commands: readonly PaletteCommand[], ids: readonly string[]): string[] {
  const canonical = new Map<string, string>();
  for (const command of commands) {
    canonical.set(command.id, command.id);
    for (const alias of command.aliasIds ?? []) canonical.set(alias, command.id);
  }
  return [...new Set(ids.map(id => canonical.get(id) ?? id))];
}

/**
 * Join a command's base keywords with its curated aliases, de-duplicated and
 * space-joined; `undefined` when nothing applies so callers can leave
 * `PaletteCommand.keywords` unset.
 *
 * It lives in this eager seam rather than beside the alias table because
 * MenuBar merges keywords on every render while the ~24 kB alias table itself
 * is a first-use import — the merge must not drag the table onto the boot path.
 */
export function joinCommandKeywords(base?: string, aliases?: string): string | undefined {
  const parts = `${base ?? ''} ${aliases ?? ''}`.trim().split(/\s+/).filter(Boolean);

  if (parts.length === 0) {
    return undefined;
  }

  return [...new Set(parts)].join(' ');
}

/** Search names distinguish a local brush from a whole-photo filter. */
export function commandPaletteToolTitle(toolId: string, title: string): string {
  return toolId === 'blurSharpen' ? 'Blur / Sharpen Brush' : title;
}

export type MatchRange = readonly [number, number];

export interface FuzzyMatch {
  score: number;
  ranges: MatchRange[];
}

export interface PaletteLauncherMeta {
  ariaLabel: string;
  compactLabel: string;
  label: string;
  shortcut: string;
  tooltip: string;
}

const WORD_BOUNDARY_CHARS = new Set([' ', '-', '–', '—', '_', '/', '.', '(', '+', '&', ':']);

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
 * Cohesive-subsequence matcher shared with Project Hub search.
 *
 * The rule, in one sentence: after the first matched character, every further
 * character must be either contiguous with the previous one or sitting at a
 * word boundary. So `nl` still finds "New Layer" and any substring still
 * matches, but `hue` does not drag in "Hide R(u)l(e)rs" and `undo` does not drag
 * in "Copy Backgro(und) T(o)ken": a scattered mid-word hit crowds out the real
 * results, so it is simply not a match.
 *
 * Because a greedy left-to-right scan can strand itself on a bad first hit
 * ("Clear Layer" for `lay` would consume the `l` of "Clear"), the scan is run
 * from every occurrence of the query's first character and the best-scoring
 * successful run wins.
 */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const normalizedQuery = query.trim().replace(/\s+/g, ' ').toLowerCase();
  if (normalizedQuery.length === 0) return { score: 0, ranges: [] };

  const lower = lowerCaseSameLength(text);
  const lengthBonus = Math.max(0, 12 - lower.length) * 0.1;
  let best: FuzzyMatch | null = null;

  for (let start = lower.indexOf(normalizedQuery[0]); start !== -1; start = lower.indexOf(normalizedQuery[0], start + 1)) {
    const attempt = scanFrom(normalizedQuery, lower, start);
    if (attempt && (!best || attempt.score > best.score)) best = attempt;
  }

  return best ? { score: best.score + lengthBonus, ranges: best.ranges } : null;
}

/**
 * `text` in lower case with every character at the index it has in `text`, because the ranges a match returns are
 * drawn over the original. A character whose lower case is longer (Turkish İ becomes two units) stays as it is.
 */
function lowerCaseSameLength(text: string): string {
  const lower = text.toLowerCase();
  if (lower.length === text.length) return lower;
  let out = '';
  for (const char of text) {
    const lowered = char.toLowerCase();
    out += lowered.length === char.length ? lowered : char;
  }
  return out;
}

function isWordBoundary(lower: string, index: number): boolean {
  return index === 0 || WORD_BOUNDARY_CHARS.has(lower[index - 1]);
}

/**
 * One constrained greedy run: `start` matches the query's first character, and
 * each later character takes the earliest position that is contiguous with the
 * previous match or at a word boundary.
 */
function scanFrom(normalizedQuery: string, lower: string, start: number): FuzzyMatch | null {
  const matched: number[] = [start];
  let score = 1 + (start === 0 ? 6 : isWordBoundary(lower, start) ? 4 : 0);
  let previousIndex = start;

  for (let i = 1; i < normalizedQuery.length; i += 1) {
    let foundIndex = -1;
    for (
      let candidate = lower.indexOf(normalizedQuery[i], previousIndex + 1);
      candidate !== -1;
      candidate = lower.indexOf(normalizedQuery[i], candidate + 1)
    ) {
      if (candidate === previousIndex + 1 || isWordBoundary(lower, candidate)) {
        foundIndex = candidate;
        break;
      }
    }
    if (foundIndex === -1) return null;

    let bonus = 1;
    if (foundIndex === previousIndex + 1) bonus += 3;
    if (foundIndex === 0) bonus += 6;
    else if (WORD_BOUNDARY_CHARS.has(lower[foundIndex - 1])) bonus += 4;
    if (foundIndex > previousIndex + 1) bonus -= Math.min((foundIndex - previousIndex - 1) * 0.5, 3);
    score += bonus;
    matched.push(foundIndex);
    previousIndex = foundIndex;
  }

  return { score, ranges: mergeRanges(matched) };
}

export function commandPaletteLauncherMeta(totalCommands: number, shortcut: string, _mode: ExperienceMode = 'pro'): PaletteLauncherMeta {
  const count = Math.max(0, Math.floor(Number.isFinite(totalCommands) ? totalCommands : 0));
  const countLabel = count > 0 ? countNoun(count, 'command') : 'commands';
  return { ...commandSearchLauncherCopy(countLabel, shortcut), shortcut };
}
