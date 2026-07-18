import type { ContextualCommandSuggestion } from './contextualCommands';
import { MAX_CONTEXTUAL_COMMANDS } from './contextualCommands';
import type { ExperienceMode } from './experienceMode';
import { loadRecentCommands, persistRecentCommands, recentCommandsWith } from './recentCommands';
import type { ToolId } from '@/model/EditorValueTypes';

export const CONTEXTUAL_ACTION_BAR_MAX_ITEMS = MAX_CONTEXTUAL_COMMANDS;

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

const DIRECT_MANIPULATION_TOOLS = new Set<ToolId>(['crop', 'transform']);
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
  } else if (DIRECT_MANIPULATION_TOOLS.has(input.activeTool)) {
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

export function contextualActionBarDisclosureMeta(collapsed: boolean): ContextualActionBarDisclosureMeta {
  if (collapsed) {
    return {
      ariaExpanded: false,
      ariaLabel: 'Show contextual actions',
      collapsed: true,
      label: 'Show actions',
      nextCollapsed: false,
      tooltip: 'Show suggested actions for the current document',
    };
  }

  return {
    ariaExpanded: true,
    ariaLabel: 'Collapse contextual actions',
    collapsed: false,
    label: 'Collapse',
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
