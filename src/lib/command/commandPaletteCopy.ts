import type { PaletteCommand } from './commandPaletteCore';

export const COMMAND_PALETTE_SHORTCUT_MATCH_COPY = 'Shortcut match';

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
 * The palette's own keyboard model, published once so the footer strip, the
 * keyboard cheat sheet and the handler in `CommandPalette.tsx` cannot drift.
 *
 * Every row was checked against that handler: Arrow keys and Enter move and run
 * the active result, `Alt+S` toggles its pin, and Home/End jump only while a
 * modifier is held — bare Home/End belong to the text caret under the WAI-ARIA
 * combobox pattern, so the published chord is the modified one and never the
 * bare key.
 */
export const COMMAND_PALETTE_SHORTCUT_HINTS: readonly CommandPaletteShortcutHint[] = [
  { action: 'Move through results', footer: '↑↓ move', shortcut: '↑ ↓' },
  { action: 'Run the active result', footer: 'Enter run', shortcut: 'Enter' },
  { action: 'Pin or unpin the active result', footer: 'Alt+S pin', shortcut: 'Alt+S' },
  { action: 'Jump to first or last result', footer: 'Cmd+Home/End jump', shortcut: 'Cmd+Home / Cmd+End' },
  { action: 'Close the palette', footer: 'Esc close', shortcut: 'Esc' },
];

export const COMMAND_PALETTE_PAGE_COPY = {
  navigationAriaLabel: 'Command result pages',
  nextAriaLabel: 'Next command result page',
  nextLabel: 'Next',
  pageLabel: (page: number, pageCount: number) => 'Page ' + page + ' of ' + pageCount,
  previousAriaLabel: 'Previous command result page',
  previousLabel: 'Previous',
  summary: (start: number, end: number, total: number) => 'Showing ' + start + '–' + end + ' of ' + total,
} as const;

export function commandPaletteFavoriteCommandAriaLabel(command: PaletteCommand): string {
  const parts = [
    (command.enabled ? 'Run favorite command ' : 'Favorite command ') + command.title,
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
