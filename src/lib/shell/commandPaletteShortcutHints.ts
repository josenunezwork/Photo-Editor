export interface CommandPaletteShortcutHint {
  /** The cheat sheet's row text — a full phrase, and what its search matches. */
  action: string;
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
  { action: 'Move through results', shortcut: '↑ / ↓' },
  { action: 'Run the active result', shortcut: 'Enter' },
  { action: 'Pin or unpin the active result', shortcut: 'Alt+S' },
  { action: 'Jump to first or last result', shortcut: 'Cmd+Home / Cmd+End' },
  { action: 'Close Search Commands', shortcut: 'Esc' },
];
