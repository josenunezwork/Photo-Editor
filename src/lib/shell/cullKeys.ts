import { SHORTCUTS } from './shortcutLabels';

/**
 * Pure keyboard mapper for the IMP9 Lightroom-style cull overlay (see
 * `src/ui/projects/CullMode.tsx`). Kept out of the React component — exactly like
 * `toolbarNav.ts` factors the toolbar's roving-tabindex intent — so the culling
 * key model is unit-testable in the Node vitest env with no DOM, and the overlay
 * only has to interpret a typed action union.
 *
 * The model, straight from the design brief:
 * - `ArrowRight` / `ArrowLeft` navigate to the next / previous document;
 * - `Home` / `End` go to the first / last document;
 * - `Shift+ArrowRight` goes to the next unflagged document, starting over from
 *   the first one after the last;
 * - `Space` advances to the next document (a bare "keep going" key);
 * - `1`–`5` set that star rating, then AUTO-ADVANCE to the next document;
 * - `0` clears the rating and does NOT advance (stay to re-judge);
 * - `p` flags the document a pick, then AUTO-ADVANCE;
 * - `x` flags the document a reject, then AUTO-ADVANCE;
 * - `u` clears the flag and does NOT advance;
 * - `Cmd+Z` / `Ctrl+Z` undoes the newest mark made in this Cull session;
 * - `6`–`9` are CONSUMED (swallowed, no-op) so the global keymap can't set the
 *   background layer opacity out from under a live cull;
 * - `Z` toggles between fit and 100% inspection;
 * - `L` keeps the 100% view while browsing;
 * - `C` opens or closes a side-by-side comparison;
 * - `F` opens the list that narrows Cull to unflagged photos, picks, rejects or unrated photos;
 * - `ArrowUp` / `ArrowDown` outline the other photo and `S` swaps the two, in
 *   Compare only; in single view the overlay lets both through;
 * - `Escape` closes the overlay.
 *
 * In single view, setting a rating or flag advances immediately while the write
 * drains in the background. Compare holds both selections while marking.
 * `navigate` carries its direction. Every other key returns `null` so the caller
 * leaves default behavior intact (notably `Enter`, which stays free to activate
 * a focused button, and `Tab`, which the overlay's own focus trap handles).
 */

export type CullAction =
  | { type: 'navigate'; delta: 1 | -1 }
  | { type: 'jump'; to: 'first' | 'last' | 'next-unflagged' }
  | { type: 'rate'; rating: 1 | 2 | 3 | 4 | 5 }
  | { type: 'clear-rating' }
  | { type: 'flag'; flag: 'pick' | 'reject' }
  | { type: 'clear-flag' }
  | { type: 'undo' }
  | { type: 'zoom' }
  | { type: 'lock-zoom' }
  | { type: 'compare' }
  | { type: 'filter' }
  | { type: 'switch-side' }
  | { type: 'swap' }
  | { type: 'info' }
  | { type: 'consume' }
  | { type: 'close' };

export interface CullKeyModifiers {
  readonly altKey?: boolean;
  readonly ctrlKey?: boolean;
  readonly metaKey?: boolean;
  readonly shiftKey?: boolean;
}

/**
 * Maps a keydown `key` (and optional modifier flags) to a {@link CullAction},
 * or `null` for keys the overlay does not own. Letter keys are matched
 * case-insensitively (so a stray Shift on `P`/`X`/`U` still works); digit,
 * arrow, space, and escape keys are unaffected by the lower-casing.
 * `Cmd/Ctrl+Z` without Shift/Alt maps to `{ type: 'undo' }`; other modified
 * chords (except `Escape`) return `null`. Pure — no DOM, no side effects.
 */
export function cullKeyAction(key: string, modifiers?: CullKeyModifiers): CullAction | null {
  // Normalize single-character keys so 'P' and 'p' fold together; multi-char
  // named keys ('ArrowRight', 'Escape', …) pass through untouched.
  const normalized = key.length === 1 ? key.toLowerCase() : key;

  if (modifiers && (modifiers.metaKey || modifiers.ctrlKey || modifiers.altKey)) {
    if (normalized === 'Escape') {
      return { type: 'close' };
    }
    if ((modifiers.metaKey || modifiers.ctrlKey) && !modifiers.shiftKey && !modifiers.altKey && normalized === 'z') {
      return { type: 'undo' };
    }
    return null;
  }

  switch (normalized) {
    case 'ArrowRight':
      return modifiers?.shiftKey ? { type: 'jump', to: 'next-unflagged' } : { type: 'navigate', delta: 1 };
    case 'ArrowLeft':
      return { type: 'navigate', delta: -1 };
    case 'Home':
      return { type: 'jump', to: 'first' };
    case 'End':
      return { type: 'jump', to: 'last' };
    case ' ':
      return { type: 'navigate', delta: 1 };
    case '0':
      return { type: 'clear-rating' };
    case '1':
    case '2':
    case '3':
    case '4':
    case '5':
      return { type: 'rate', rating: Number(normalized) as 1 | 2 | 3 | 4 | 5 };
    case 'z':
      return { type: 'zoom' };
    case 'l':
      return { type: 'lock-zoom' };
    case 'c':
      return { type: 'compare' };
    case 'f':
      return { type: 'filter' };
    case 'ArrowUp':
    case 'ArrowDown':
      return { type: 'switch-side' };
    case 's':
      return { type: 'swap' };
    case 'i':
      return { type: 'info' };
    case 'p':
      return { type: 'flag', flag: 'pick' };
    case 'x':
      return { type: 'flag', flag: 'reject' };
    case 'u':
      return { type: 'clear-flag' };
    case '6':
    case '7':
    case '8':
    case '9':
      // Swallow the higher digits: the global keymap binds them to background
      // layer opacity, which must not mutate while culling.
      return { type: 'consume' };
    case 'Escape':
      return { type: 'close' };
    default:
      return null;
  }
}

/**
 * Compare leaves navigation to the user so repeated marks address the same side.
 */
export function cullActionAdvances(action: CullAction, comparing = false): boolean {
  return !comparing && (action.type === 'rate' || action.type === 'flag');
}

/**
 * Human-readable legend for the cull key model above, the single source of truth
 * for the keyboard-shortcuts cheat-sheet's "Cull" section (see
 * `KEYBOARD_SHORTCUT_SECTIONS` in `shortcutHelp.ts`) and the wave-2 in-overlay legend.
 * Keeping it beside {@link cullKeyAction} means the documented keys and the keys
 * the overlay actually honors can never drift.
 */
export const CULL_SHORTCUT_HINTS: ReadonlyArray<{ action: string; shortcut: string }> = [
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

const COMPARE_ACTION_OVERRIDES: Readonly<Record<string, string>> = {
  '← →': 'Change the photo on the right',
  Space: 'Next photo on the right',
  'Home / End': 'First or last on the right',
  'Shift+→': 'Next unflagged on the right',
  '1–5': 'Rate the outlined photo',
  P: 'Pick the outlined photo',
  X: 'Reject the outlined photo',
  C: 'Stop comparing',
  '↑ / ↓': 'Choose the other photo',
  S: 'Swap: pin the photo on the right',
  Z: 'Zoom both to 100%',
};

const COMPARE_ONLY_SHORTCUTS = new Set(['↑ / ↓', 'S']);

const DESKTOP_ONLY_SHORTCUTS = new Set(['C', 'F', 'L']);

/**
 * Shortcut legend rows for Cull's in-overlay `?` popover, derived from
 * {@link CULL_SHORTCUT_HINTS} so both legends stay in sync.
 */
export function cullShortcutRows(
  comparison: boolean,
  desktop = true,
): ReadonlyArray<{ readonly action: string; readonly shortcut: string }> {
  if (!comparison) {
    return CULL_SHORTCUT_HINTS.filter((hint) => !COMPARE_ONLY_SHORTCUTS.has(hint.shortcut)
      && (desktop || !DESKTOP_ONLY_SHORTCUTS.has(hint.shortcut)));
  }
  return CULL_SHORTCUT_HINTS.map((hint) => ({
    shortcut: hint.shortcut,
    action: COMPARE_ACTION_OVERRIDES[hint.shortcut] ?? hint.action,
  }));
}
