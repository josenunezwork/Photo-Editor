import type { ContextualCommandSuggestion, ContextualSuggestionPreview } from './contextualCommands';
import { OP_PRESETS, type OpPreset } from '@/engine/ops/presets';
import { autoContrastMap } from '@/lib/autoEnhance';
import type { HistogramData } from '@/model/Histogram';
import { MAX_CONTEXTUAL_COMMANDS } from './contextualCommands';
import { countNoun } from './copyFormat';
import type { ExperienceMode } from './experienceMode';
import { loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import type { ToolId } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';

export const CONTEXTUAL_ACTION_BAR_MAX_ITEMS = MAX_CONTEXTUAL_COMMANDS;

/**
 * How long a pointer rests on a suggestion before it is auditioned on the
 * canvas — the Inspector's Looks list waits the same 120 ms, so passing over
 * the strip on the way somewhere else never flickers the photo.
 */
export const CONTEXTUAL_ACTION_BAR_PREVIEW_DELAY_MS = 120;

const CONTEXTUAL_ACTION_BAR_COLLAPSED_KEY = 'gimpshop:contextualActionBarCollapsed';

/**
 * Whether the suggestion strip should open collapsed.
 *
 * The strip floats over the bottom-left of the image, so hiding it is a
 * deliberate choice about the picture and not a transient one: held in component
 * state instead, every reload would put the strip back over the photo.
 *
 * Expanded is the default on anything but an explicit `'true'`: a missing key, a
 * malformed value and a storage that refuses to be read all leave a fresh
 * profile exactly as it shipped.
 */
export function loadContextualActionBarCollapsed(): boolean {
  try {
    const raw = typeof localStorage !== 'undefined' ? localStorage.getItem(CONTEXTUAL_ACTION_BAR_COLLAPSED_KEY) : null;
    return raw === 'true';
  } catch {
    return false;
  }
}

export function persistContextualActionBarCollapsed(collapsed: boolean): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(CONTEXTUAL_ACTION_BAR_COLLAPSED_KEY, collapsed.toString());
    }
  } catch {
    // ignore storage quota / availability errors
  }
}

export type ContextualActionBarEmphasis = 'primary' | 'secondary';
export type ContextualActionBarHiddenReason =
  | 'command-center'
  | 'direct-manipulation'
  | 'experience-mode'
  | 'no-document'
  | 'no-suggestions'
  | 'zen-mode';

export interface ContextualActionBarVisibilityInput {
  /** `toolHidesContextualActionBar(activeTool)`; a boolean so a store selector can read it without a re-render per tool switch. */
  activeToolHidesBar: boolean;
  commandCenterOpen: boolean;
  experienceMode: ExperienceMode;
  hasDocument: boolean;
  suggestionCount: number;
  zenMode: boolean;
}

export interface ContextualActionBarVisibilityMeta {
  hiddenReason: ContextualActionBarHiddenReason | null;
  visible: boolean;
}

export interface ContextualActionBarItemMeta {
  ariaLabel: string;
  emphasis: ContextualActionBarEmphasis;
  id: string;
  label: string;
  shortcut: string | null;
  suggestion: ContextualCommandSuggestion;
  tooltip: string;
}

export interface ContextualActionBarMoreActionsMeta {
  ariaLabel: string;
  tooltip: string;
}

export interface ContextualActionBarDisclosureMeta {
  ariaLabel: string;
  label: string;
  nextCollapsed: boolean;
  tooltip: string;
}

export interface ContextualActionBarAskMeta {
  ariaLabel: string;
  label: string;
  tooltip: string;
}

/**
 * The strip's last slot: asking, offered where the person already is. It is
 * navigation only — the Ask entry opens on the current photo and sends
 * nothing — so the copy says what opens, never that anything changes.
 */
export function contextualActionBarAskMeta(hasSelection: boolean): ContextualActionBarAskMeta {
  const label = hasSelection ? 'Ask About This Area…' : 'Ask…';
  const subject = hasSelection ? 'the selected area' : 'this photo';

  return {
    ariaLabel: label + ' Open Ask to describe a change to ' + subject + '; nothing changes until you keep a draft.',
    label,
    tooltip: 'Describe a change to ' + subject + ' and review the draft on your photo.',
  };
}

/** With the Ask slot shown, it takes the last of the three suggestion seats. */
export function contextualActionBarSuggestionSlots(askShown: boolean): number {
  return askShown ? CONTEXTUAL_ACTION_BAR_MAX_ITEMS - 1 : CONTEXTUAL_ACTION_BAR_MAX_ITEMS;
}

/**
 * The look-slot preset that auditions a suggestion: the shipped look itself,
 * or for Auto Contrast the one Levels node the command would append, with the
 * values it would compute from the same layer histogram. `captureHistogram`
 * is a read; a missing or empty histogram means the command would refuse, so
 * there is nothing to audition. The click still runs the command itself and
 * recomputes the identical values, so the audition shows what the click keeps.
 */
export function contextualPreviewPreset(
  preview: ContextualSuggestionPreview,
  captureHistogram: () => HistogramData | null | undefined,
): OpPreset | null {
  if (preview.kind === 'look') {
    return OP_PRESETS.find((preset) => preset.id === preview.presetId) ?? null;
  }

  const histogram = captureHistogram();

  if (!histogram || histogram.sampleCount === 0) {
    return null;
  }

  return {
    id: 'contextual-preview:auto-contrast',
    label: 'Auto Contrast',
    nodes: [{ params: { levels: autoContrastMap(histogram) }, type: 'levels' }],
  };
}

export interface ContextualActionBarRecentCommandAdapter {
  load: () => readonly string[];
  persist: (ids: readonly string[]) => void;
}

const browserRecentCommandAdapter: ContextualActionBarRecentCommandAdapter = {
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

export function contextualActionBarSuggestionCountLabel(suggestionCount: number): string {
  return countNoun(suggestionCount, 'next action');
}

/** Direct-manipulation tools (crop, transform, ...) keep the canvas clear of the suggestion bar. */
export function toolHidesContextualActionBar(tool: ToolId): boolean {
  return toolHasFamily(tool, 'direct-manipulation');
}

export function contextualActionBarVisibilityMeta(
  input: ContextualActionBarVisibilityInput,
): ContextualActionBarVisibilityMeta {
  let hiddenReason: ContextualActionBarHiddenReason | null = null;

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

export function contextualActionBarItemMetas(
  suggestions: readonly ContextualCommandSuggestion[],
): ContextualActionBarItemMeta[] {
  return suggestions.slice(0, CONTEXTUAL_ACTION_BAR_MAX_ITEMS).map((suggestion, index) => {
    const { command } = suggestion;
    const label = suggestion.label?.trim() || command.title;
    const rationale = sentence(suggestion.rationale, 'Suggested for the current editor state');
    const shortcut = command.shortcut?.trim() || null;
    const shortcutSentence = shortcut ? ' Shortcut ' + shortcut + '.' : '';

    return {
      ariaLabel: 'Run ' + label + '. ' + rationale + shortcutSentence,
      emphasis: index === 0 ? 'primary' : 'secondary',
      id: command.id,
      label,
      shortcut,
      suggestion,
      tooltip: rationale.replace(/[.!?]$/, '')
        + (suggestion.preview ? ' · Hover to preview' : '')
        + (shortcut ? ' (' + shortcut + ')' : ''),
    };
  });
}

export function contextualActionBarMoreActionsMeta(
  totalCommands: number,
  shortcut: string,
): ContextualActionBarMoreActionsMeta {
  const commands = countLabel(totalCommands);
  const normalizedShortcut = shortcut.trim() || null;
  const shortcutAria = normalizedShortcut ? ', shortcut ' + normalizedShortcut : '';
  const shortcutTooltip = normalizedShortcut ? ' (' + normalizedShortcut + ')' : '';

  return {
    ariaLabel: 'Open command palette for more actions, ' + commands + shortcutAria,
    tooltip: 'Search ' + commands + ' in the command palette' + shortcutTooltip,
  };
}

/**
 * WCAG 2.5.3, Label in Name: the words printed on each control must appear in
 * its accessible name, or a speech-input user saying what they can see operates
 * nothing and a screen-reader user hears a name their sighted colleague is not
 * using. Both labels were previously dead — the collapsed pill rendered the
 * suggestion count while being named "Show contextual actions", and the
 * expanded control rendered a literal "Hide" while being named "Collapse
 * contextual actions" — so the count comes in as a parameter and each `label`
 * is now the visible text, quoted inside its own `ariaLabel`.
 */
export function contextualActionBarDisclosureMeta(collapsed: boolean, suggestionCount: number): ContextualActionBarDisclosureMeta {
  if (collapsed) {
    const countLabel = contextualActionBarSuggestionCountLabel(suggestionCount);

    return {
      ariaLabel: 'Show contextual actions, ' + countLabel,
      label: countLabel,
      nextCollapsed: false,
      tooltip: 'Show suggested actions for the current document',
    };
  }

  return {
    ariaLabel: 'Hide contextual actions',
    label: 'Hide',
    nextCollapsed: true,
    tooltip: 'Collapse suggested actions to a compact control',
  };
}

export function runContextualActionBarSuggestion(
  suggestion: ContextualCommandSuggestion,
  recentCommands: ContextualActionBarRecentCommandAdapter = browserRecentCommandAdapter,
): boolean {
  if (!suggestion.command.enabled) {
    return false;
  }

  const nextRecentCommandIds = recentCommandsWith(recentCommands.load(), suggestion.command.id);

  recentCommands.persist(nextRecentCommandIds);
  suggestion.command.run();
  return true;
}
