import { currentPlatformLabel, shortcutGlyphLabel } from '@/lib/shell/shortcutLabels';

import { countNoun } from '@/lib/shell/copyFormat';
import { menuCommandsCopy } from '@/lib/shell/menuCommandsCopy';
import { stripMenuCommandTitle } from '@/lib/shell/menuCommands';
import { PLAIN_MENU_LABEL_WORDS, plainMenuWordsNeedSubmenu } from '@/lib/shell/plainMenuLabels';

import type { PaletteCommand } from './commandPaletteCore';

export const COMMAND_PALETTE_SHORTCUT_MATCH_COPY = 'Shortcut match';

/**
 * Display-only names, keyed by catalogue title: the palette prints the menu's
 * plain words for these commands and ranks on them, with the catalogue title
 * kept as a search keyword ("clahe" still finds Local Contrast). The catalogue
 * title stays the automation identity (AGENTS.md rule 6): ids, pins, recents
 * and Ask read it.
 */
export const COMMAND_PALETTE_DISPLAY_TITLES: Readonly<Record<string, string>> = Object.fromEntries(
  Object.entries(PLAIN_MENU_LABEL_WORDS)
    .filter(([registered]) => !plainMenuWordsNeedSubmenu(registered))
    .map(([registered, plain]) => [stripMenuCommandTitle(registered), stripMenuCommandTitle(plain)]),
);

export function commandPaletteDisplayTitle(command: { readonly title: string }): string {
  return Object.hasOwn(COMMAND_PALETTE_DISPLAY_TITLES, command.title)
    ? COMMAND_PALETTE_DISPLAY_TITLES[command.title] ?? command.title
    : command.title;
}

/** Commands name the missing document in their own words: "… first", "… before merging layers", "… to select an object". */
const NEEDS_DOCUMENT = /^Open (?:or create )?a document (?:first|before|to)\b/u;

/** What a row waits on when it is something the whole list shares: an open document, or a return to the editor. */
export function commandPaletteSharedNeed(reason: string | null): 'document' | 'editor' | null {
  if (reason === null) return null;
  if (reason === menuCommandsCopy.returnToEditor) return 'editor';
  return NEEDS_DOCUMENT.test(reason) ? 'document' : null;
}

/**
 * On the hub every unavailable row waits on one of these two things. The palette
 * says it once, on a line under the search field, instead of beside each row; the
 * row keeps its own reason in its tooltip, its accessible name and the footer.
 */
export function commandPaletteSharedReasonLine(reason: string | null): string | null {
  const need = commandPaletteSharedNeed(reason);
  if (need === null) return null;
  return need === 'document' ? 'Dimmed commands need an open document.' : 'Dimmed commands work in the editor.';
}

/** The reason line when the palette opens with nothing typed and lists only what runs; `count` is the rows left out. */
export function commandPaletteHiddenReasonLine(count: number, reason: string): string {
  const what = commandPaletteSharedNeed(reason) === 'editor'
    ? (count === 1 ? 'works in the editor' : 'work in the editor')
    : (count === 1 ? 'needs an open document' : 'need an open document');
  return `${countNoun(count, 'more command')} ${what}. Type to find one.`;
}

/** Under the search field when the typed words found nothing and a near spelling did. */
export function commandPaletteCorrectedLine(correctedQuery: string): string {
  return `Showing results for “${correctedQuery}”`;
}

export const COMMAND_PALETTE_CONTINUITY_COPY = {
  resume: 'Resume',
  forget: 'Forget',
  /** Accessible names of the two controls: the visible words are short, the names still say what is resumed or forgotten. */
  resumeLabel: 'Resume Previous Search',
  forgetLabel: 'Forget Previous Search',
  previousSearch: 'Previous search:',
  emptyQuery: 'Browse commands',
  previousScope: (group: string): string => `Group: “${group}”`,
  selectionMissing: 'The inspected command is no longer in these results. Choose a result with the arrow keys or pointer before running a command.',
  selectionMissingGroup: 'The inspected command is no longer in this group. Choose Show All to review other groups with the current search, or enter a new query.',
  selectionMissingSearch: 'The inspected command is no longer in these results. Clear Search or enter a new query to find a command.',
  missingSelectionHint: 'Choose a result before pressing Enter',
  missingSelectionGroupHint: 'Show All with the current search, or enter a new query',
  missingSelectionSearchHint: 'Clear Search or enter a new query',
  missingGroupTitle: (group: string): string => `No results in “${group}”`,
  missingGroupBody: 'This group has no commands in the current search. Show All to review other groups while keeping your search words.',
  showAll: 'Show All',
} as const;

export interface CommandPaletteShortcutHint {
  /** The cheat sheet's row text — a full phrase, and what its search matches. */
  action: string;
  /**
   * The same row rendered for the footer strip: the chord plus one verb, because
   * the strip is a single right-aligned line inside a 640 px dialog. Spelled with
   * `Cmd` for the same reason `shortcut` is.
   */
  footer: string;
  /**
   * Spelled with the literal token `Cmd`; `shortcutDisplayLabel` rewrites it to
   * `Ctrl` off macOS at render time. Never a platform glyph: a literal `⌥S` or
   * `⌘/Ctrl+Home/End` here reaches every viewer, including the Windows and Linux
   * users whose keyboards spell those `Alt+S` and `Ctrl+Home`.
   */
  shortcut: string;
}

/**
 * The palette's own keyboard model, published once so the keyboard cheat sheet
 * and the handler in `CommandPalette.tsx` cannot drift.
 *
 * Every row was checked against that handler: Arrow keys and Enter move and run
 * the active result, `Alt+S` toggles its pin, and Home/End jump only while a
 * modifier is held — bare Home/End belong to the text caret under the WAI-ARIA
 * combobox pattern, so the published chord is the modified one and never the
 * bare key.
 */
export const COMMAND_PALETTE_SHORTCUT_HINTS: readonly CommandPaletteShortcutHint[] = [
  { action: 'Move through results', footer: '↑↓ move', shortcut: '↑ / ↓' },
  { action: 'Run the active result', footer: 'Enter run', shortcut: 'Enter' },
  { action: 'Pin or unpin the active result', footer: 'Alt+S pin', shortcut: 'Alt+S' },
  { action: 'Jump to first or last result', footer: 'Cmd+Home/End jump', shortcut: 'Cmd+Home / Cmd+End' },
  { action: 'Close Search Commands', footer: 'Esc close', shortcut: 'Esc' },
];

/**
 * A footer row (`Alt+S pin`) spelled for the viewer: the chord before the last space goes through
 * `shortcutGlyphLabel`, so a Mac shows `⌥S pin` and `⌘Home/End jump`, and Windows shows `Alt+S pin` and
 * `Ctrl+Home/End jump`. The verb after it is left as written.
 */
export function commandPaletteFooterHintLabel(footer: string, platform = currentPlatformLabel()): string {
  const split = footer.lastIndexOf(' ');
  if (split <= 0) return shortcutGlyphLabel(footer, platform);
  return shortcutGlyphLabel(footer.slice(0, split), platform) + footer.slice(split);
}

export const COMMAND_PALETTE_PAGE_COPY = {
  navigationAriaLabel: 'Command result pages',
  nextAriaLabel: 'Next command result page',
  nextLabel: 'Next',
  previousAriaLabel: 'Previous command result page',
  previousLabel: 'Previous',
  summary: (start: number, end: number, total: number) => 'Showing ' + start + '–' + end + ' of ' + total,
} as const;

export function commandPaletteFavoriteCommandAriaLabel(command: PaletteCommand): string {
  const parts = [
    (command.enabled ? 'Run pinned command ' : 'Pinned command ') + commandPaletteDisplayTitle(command),
    command.group,
  ];

  if (command.shortcut) {
    parts.push('shortcut ' + command.shortcut);
  }

  if (!command.enabled) {
    const reason = command.disabledReason?.trim();
    parts.push(reason ? 'unavailable: ' + reason : 'unavailable');
  }

  return parts.join(', ');
}

/**
 * MAGIC2 P1 and P4: the one word each row that would change the photo carries, and the served-request row's copy.
 * `draft` marks a request the on-device planner serves: Enter opens Ask with it sent, the draft shows on the photo,
 * and nothing is kept until Keep. `applies` marks a command that changes the document the moment it runs.
 */
export const COMMAND_PALETTE_EFFECT_COPY = {
  draft: 'Draft',
  applies: 'Applies',
  appliesTitle: 'Runs at once and changes the document; Undo takes it back',
  servedGroup: 'Ask',
  servedHint: 'Enter to draft on the photo',
  servedSubtitle: (text: string): string => `“${text}” · on this device, nothing is kept until you choose Keep`,
  servedAriaLabel: (text: string, reply: string): string =>
    `Draft “${text}” on the photo in Ask: ${reply}. Runs on this device; nothing is kept until you choose Keep`,
} as const;
