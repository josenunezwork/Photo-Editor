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
  shortcut?: string;
  keywords?: string;
  enabled: boolean;
  disabledReason?: string;
  /** The command deliberately transfers focus after the palette closes. */
  managesFocusOnClose?: boolean;
  run: () => unknown | Promise<unknown>;
  automation?: EditorCommandAutomationMeta;
  humanOnly?: boolean;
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

const WORD_BOUNDARY_CHARS = new Set([' ', '-', '_', '/', '.', '(', '+', '&', ':']);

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

/** Greedy subsequence matcher shared with Project Hub search. */
export function fuzzyMatch(query: string, text: string): FuzzyMatch | null {
  const normalizedQuery = query.trim().toLowerCase();
  if (normalizedQuery.length === 0) return { score: 0, ranges: [] };

  const lower = text.toLowerCase();
  const matched: number[] = [];
  let score = 0;
  let searchFrom = 0;
  let previousIndex = -2;
  for (let i = 0; i < normalizedQuery.length; i += 1) {
    const foundIndex = lower.indexOf(normalizedQuery[i], searchFrom);
    if (foundIndex === -1) return null;
    let bonus = 1;
    if (foundIndex === previousIndex + 1) bonus += 3;
    if (foundIndex === 0) bonus += 6;
    else if (WORD_BOUNDARY_CHARS.has(lower[foundIndex - 1])) bonus += 4;
    if (i > 0 && foundIndex > previousIndex + 1) bonus -= Math.min((foundIndex - previousIndex - 1) * 0.5, 3);
    score += bonus;
    matched.push(foundIndex);
    previousIndex = foundIndex;
    searchFrom = foundIndex + 1;
  }
  return { score: score + Math.max(0, 12 - lower.length) * 0.1, ranges: mergeRanges(matched) };
}

function pluralize(count: number, singular: string, plural = singular + 's'): string {
  return countNoun(count, singular, plural);
}

export function commandPaletteLauncherMeta(totalCommands: number, shortcut: string, _mode: ExperienceMode = 'pro'): PaletteLauncherMeta {
  const count = Math.max(0, Math.floor(Number.isFinite(totalCommands) ? totalCommands : 0));
  const countLabel = count > 0 ? pluralize(count, 'command') : 'commands';
  return { ...commandSearchLauncherCopy(countLabel, shortcut), shortcut };
}
