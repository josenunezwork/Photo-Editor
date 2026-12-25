import type { ContextualCommandSuggestion, ContextualSuggestionPreview } from './contextualCommands';
import { OP_PRESETS, type OpPreset } from '@/engine/ops/presets';
import type { HistogramData } from '@/model/Histogram';
import { countNoun } from './copyFormat';
import { menuEffectPreviewPreset } from './menuEffectPreview';
import type { ExperienceMode } from './experienceMode';
import { loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import type { ToolId } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';

/** One worded step and the drawings beside it. */
export const NEXT_STEPS_STRIP_MAX_ITEMS = 6;

/**
 * How long a pointer rests on a suggestion before it is auditioned on the
 * canvas — the Inspector's Looks list waits the same 120 ms, so passing over
 * the strip on the way somewhere else never flickers the photo.
 */
export const NEXT_STEPS_STRIP_PREVIEW_DELAY_MS = 120;

const NEXT_STEPS_STRIP_COLLAPSED_KEY = 'gimpshop:contextualActionBarCollapsed';

/**
 * Whether the next-steps strip should open collapsed.
 *
 * The strip floats over the bottom-left of the image, so hiding it is a
 * deliberate choice about the picture and not a transient one: held in component
 * state instead, every reload would put the strip back over the photo.
 *
 * Expanded is the default on anything but an explicit `'true'`: a missing key, a
 * malformed value and a storage that refuses to be read all leave a fresh
 * profile exactly as it shipped.
 */
export function loadNextStepsStripCollapsed(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(NEXT_STEPS_STRIP_COLLAPSED_KEY) : null;
    return raw === 'true';
  } catch {
    return false;
  }
}

export function persistNextStepsStripCollapsed(collapsed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(NEXT_STEPS_STRIP_COLLAPSED_KEY, collapsed.toString());
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

export type NextStepsStripEmphasis = 'primary' | 'secondary';
export type NextStepsStripHiddenReason =
  | 'command-center'
  | 'direct-manipulation'
  | 'experience-mode'
  | 'no-document'
  | 'no-suggestions'
  | 'zen-mode';

export interface NextStepsStripVisibilityInput {
  /** `toolHidesNextStepsStrip(activeTool)`; a boolean so a store selector can read it without a re-render per tool switch. */
  activeToolHidesBar: boolean;
  commandCenterOpen: boolean;
  experienceMode: ExperienceMode;
  hasDocument: boolean;
  suggestionCount: number;
  zenMode: boolean;
}

export interface NextStepsStripVisibilityMeta {
  hiddenReason: NextStepsStripHiddenReason | null;
  visible: boolean;
}

export interface NextStepsStripItemMeta {
  ariaLabel: string;
  emphasis: NextStepsStripEmphasis;
  id: string;
  label: string;
  rationale: string;
  shortcut: string | null;
  suggestion: ContextualCommandSuggestion;
}

export interface NextStepsStripMoreActionsMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface NextStepsStripDisclosureMeta {
  ariaLabel: string;
  nextCollapsed: boolean;
  tooltip: string;
}

export interface NextStepsStripAskMeta {
  ariaLabel: string;
  label: string;
  /** For a strip too narrow for the full label. */
  shortLabel: string;
  tooltip: string;
}

/**
 * The strip's last slot, after the suggestions: asking, offered where the person already is. It is
 * navigation only — the Ask entry opens on the current photo and sends
 * nothing — so the copy says what opens, never that anything changes.
 */
export function nextStepsStripAskMeta(hasSelection: boolean): NextStepsStripAskMeta {
  const label = hasSelection ? 'Ask About This Area…' : 'Ask…';
  const subject = hasSelection ? 'the selected area' : 'this photo';

  return {
    ariaLabel: label + ' Open Ask to describe a change to ' + subject + '; nothing changes until you keep a draft.',
    label,
    shortLabel: 'Ask…',
    tooltip: 'Describe a change to ' + subject + ' and review the draft on your photo.',
  };
}

/**
 * The look-slot preset that auditions a suggestion: the shipped look itself,
 * or for an automatic correction the one node the command would append, with
 * the values it would compute from the same layer histogram. `captureHistogram`
 * is a read; a missing or empty histogram means the command would refuse, so
 * there is nothing to audition. The click still runs the command itself and
 * recomputes the identical values, so the audition shows what the click keeps.
 */
export function contextualPreviewPreset(
  preview: ContextualSuggestionPreview,
  captureHistogram: () => HistogramData | null | undefined,
): OpPreset | null {
  if (preview.kind === 'place') return null;
  if (preview.kind === 'look') {
    return OP_PRESETS.find((preset) => preset.id === preview.presetId) ?? null;
  }
  return menuEffectPreviewPreset({ auto: preview.auto }, AUTO_PREVIEW_LABELS[preview.auto], captureHistogram);
}

const AUTO_PREVIEW_LABELS = { color: 'Auto Color', contrast: 'Auto Contrast', 'white-balance': 'Auto White Balance' } as const;

export interface NextStepsStripRecentCommandAdapter {
  load: () => readonly string[];
  persist: (ids: readonly string[]) => void;
}

const browserRecentCommandAdapter: NextStepsStripRecentCommandAdapter = {
  load: loadRecentCommands,
  persist: persistRecentCommands,
};

function sentence(value: string, fallback: string): string {
  const normalized = value.trim() || fallback;
  return /[.!?]$/.test(normalized) ? normalized : normalized + '.';
}

function countLabel(totalCommands: number): string {
  return Number.isFinite(totalCommands) && totalCommands >= 1 ? countNoun(totalCommands, 'command') : 'all commands';
}

export function nextStepsStripSuggestionCountLabel(suggestionCount: number): string {
  return countNoun(suggestionCount, 'next action');
}

/** Crop and Free Transform keep the canvas clear of suggestions; what acts on a selection stays while there is one. */
export function toolHidesNextStepsStrip(tool: ToolId): boolean {
  return toolHasFamily(tool, 'direct-manipulation');
}

/** With a brush in hand nothing on the strip acts or shows itself on the photo by a stray pass: its steps wait under More. */
export function toolQuietsNextStepsStrip(tool: ToolId): boolean {
  return toolHasFamily(tool, 'brush-cursor') && !toolHasFamily(tool, 'selection');
}

export function nextStepsStripVisibilityMeta(
  input: NextStepsStripVisibilityInput,
): NextStepsStripVisibilityMeta {
  let hiddenReason: NextStepsStripHiddenReason | null = null;

  if (input.experienceMode !== 'essentials') {
    hiddenReason = 'experience-mode';
  } else if (!input.hasDocument) {
    hiddenReason = 'no-document';
  } else if (input.zenMode) {
    hiddenReason = 'zen-mode';
  } else if (input.commandCenterOpen) {
    hiddenReason = 'command-center';
  } else if (input.activeToolHidesBar) {
    hiddenReason = 'direct-manipulation';
  } else if (!Number.isFinite(input.suggestionCount) || input.suggestionCount <= 0) {
    hiddenReason = 'no-suggestions';
  }

  return {
    hiddenReason,
    visible: hiddenReason === null,
  };
}

export function nextStepsStripItemMetas(
  suggestions: readonly ContextualCommandSuggestion[],
): NextStepsStripItemMeta[] {
  return suggestions.map((suggestion, index) => {
    const { command } = suggestion;
    const label = suggestion.label?.trim() || command.title;
    const rationale = sentence(suggestion.rationale, 'Suggested for the current editor state');
    const shortcut = command.shortcut?.trim() || null;
    const shortcutSentence = shortcut ? ' Shortcut ' + shortcut + '.' : '';

    return {
      ariaLabel: 'Run ' + label.replace(/…$/, '') + '. ' + rationale + shortcutSentence,
      emphasis: index === 0 ? 'primary' : 'secondary',
      id: command.id,
      label,
      rationale,
      shortcut,
      suggestion,
    };
  });
}

export function nextStepsStripMoreActionsMeta(
  totalCommands: number,
  shortcut: string,
): NextStepsStripMoreActionsMeta {
  const commands = countLabel(totalCommands);
  const normalizedShortcut = shortcut.trim() || null;
  const shortcutAria = normalizedShortcut ? ', shortcut ' + normalizedShortcut : '';
  const shortcutTooltip = normalizedShortcut ? ' (' + normalizedShortcut + ')' : '';

  return {
    ariaLabel: 'Open Search Commands for more actions, ' + commands + shortcutAria,
    tooltip: 'Search ' + commands + shortcutTooltip,
  };
}

/** Both states are drawings, so the accessible name carries the count the pill once printed. */
export function nextStepsStripDisclosureMeta(collapsed: boolean, suggestionCount: number): NextStepsStripDisclosureMeta {
  if (collapsed) {
    const countLabel = nextStepsStripSuggestionCountLabel(suggestionCount);

    return {
      ariaLabel: 'Show contextual actions, ' + countLabel,
      nextCollapsed: false,
      tooltip: 'Show next steps',
    };
  }

  return {
    ariaLabel: 'Hide contextual actions',
    nextCollapsed: true,
    tooltip: 'Hide next steps',
  };
}

export function runNextStepsStripSuggestion(
  suggestion: ContextualCommandSuggestion,
  recentCommands: NextStepsStripRecentCommandAdapter = browserRecentCommandAdapter,
): boolean {
  if (!suggestion.command.enabled) {
    return false;
  }

  const nextRecentCommandIds = recentCommandsWith(recentCommands.load(), suggestion.command.id);

  recentCommands.persist(nextRecentCommandIds);
  suggestion.command.run();
  return true;
}
