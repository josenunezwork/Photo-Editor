import type { ContextualCommandSuggestion } from './contextualCommands';
import { MAX_CONTEXTUAL_COMMANDS } from './contextualCommands';
import type { ExperienceMode } from './experienceMode';
import { loadRecentCommands, persistRecentCommands, recentCommandsWith } from '@/lib/recent/recentCommands';
import type { ToolId } from '@/model/EditorValueTypes';
import { toolHasFamily } from '@/model/toolRegistry';

export const CONTEXTUAL_ACTION_BAR_MAX_ITEMS = MAX_CONTEXTUAL_COMMANDS;

const CONTEXTUAL_ACTION_BAR_COLLAPSED_KEY = 'gimpshop:contextualActionBarCollapsed';

/**
 * Whether the suggestion strip should open collapsed.
 *
 * The strip floats over the bottom-left of the image, so hiding it is a
 * deliberate choice about the picture, not a transient one — but it used to be
 * plain component state and every reload put the strip back over the photo.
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
  activeTool: ToolId;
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
  command: ContextualCommandSuggestion['command'];
  emphasis: ContextualActionBarEmphasis;
  group: string;
  id: string;
  label: string;
  rationale: string;
  shortcut: string | null;
  suggestion: ContextualCommandSuggestion;
  tooltip: string;
}

export interface ContextualActionBarMoreActionsMeta {
  ariaLabel: string;
  label: string;
  shortcut: string | null;
  tooltip: string;
}

export interface ContextualActionBarDisclosureMeta {
  ariaExpanded: boolean;
  ariaLabel: string;
  collapsed: boolean;
  label: string;
  nextCollapsed: boolean;
  tooltip: string;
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
  const count = Number.isFinite(totalCommands) ? Math.max(0, Math.floor(totalCommands)) : 0;
  return count > 0 ? count.toString() + ' ' + (count === 1 ? 'command' : 'commands') : 'all commands';
}

export function contextualActionBarSuggestionCountLabel(suggestionCount: number): string {
  const count = Number.isFinite(suggestionCount) ? Math.max(0, Math.floor(suggestionCount)) : 0;
  return count.toString() + ' next ' + (count === 1 ? 'action' : 'actions');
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
  } else if (toolHasFamily(input.activeTool, 'direct-manipulation')) {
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
      command,
      emphasis: index === 0 ? 'primary' : 'secondary',
      group: command.group,
      id: command.id,
      label,
      rationale,
      shortcut,
      suggestion,
      tooltip: label + '. ' + rationale + (shortcut ? ' Shortcut: ' + shortcut + '.' : ''),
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
    ariaLabel: 'Open command center for more actions, ' + commands + shortcutAria,
    label: 'More actions',
    shortcut: normalizedShortcut,
    tooltip: 'Search ' + commands + ' in the command center' + shortcutTooltip,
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
      ariaExpanded: false,
      ariaLabel: 'Show contextual actions, ' + countLabel,
      collapsed: true,
      label: countLabel,
      nextCollapsed: false,
      tooltip: 'Show suggested actions for the current document',
    };
  }

  return {
    ariaExpanded: true,
    ariaLabel: 'Hide contextual actions',
    collapsed: false,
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
