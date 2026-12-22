import { SHORTCUTS } from '@/lib/shell/shortcutLabels';

/**
 * Human-readable legend for the cull key model in `cullKeys.ts`, the single source of truth
 * for the keyboard-shortcuts cheat-sheet's "Cull" section (see
 * `KEYBOARD_SHORTCUT_SECTIONS` in `shortcutHelp.ts`) and the wave-2 in-overlay legend.
 * `cullKeys.test.ts` holds it to the keys the overlay honours. It is a file of its own because this sheet is installed
 * with the app and the overlay is not.
 */
export const CULL_SHORTCUT_HINTS: ReadonlyArray<{ action: string; shortcut: string; }> = [
  { action: 'Previous or next photo', shortcut: '← →' },
  { action: 'Next photo', shortcut: 'Space' },
  { action: 'First or last photo', shortcut: 'Home / End' },
  { action: 'Next unflagged photo', shortcut: 'Shift+→' },
  { action: 'Rate, then next photo', shortcut: '1–5' },
  { action: 'Clear rating', shortcut: '0' },
  { action: 'Pick, then next photo', shortcut: 'P' },
  { action: 'Reject, then next photo', shortcut: 'X' },
  { action: 'Clear flag', shortcut: 'U' },
  { action: 'Undo last mark', shortcut: SHORTCUTS.undo },
  { action: 'Zoom to 100%', shortcut: 'Z' },
  { action: 'Keep 100% between photos', shortcut: 'L' },
  { action: 'Compare two photos', shortcut: 'C' },
  { action: 'Choose the other photo in Compare', shortcut: '↑ / ↓' },
  { action: 'Swap the two photos in Compare', shortcut: 'S' },
  { action: 'Choose which photos to go through', shortcut: 'F' },
  { action: 'Photo Info', shortcut: 'I' },
  { action: 'Show these keys', shortcut: '?' },
  { action: 'Close Cull', shortcut: 'Esc' },
];
