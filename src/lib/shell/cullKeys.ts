/**
 * Pure keyboard mapper for the IMP9 Lightroom-style cull overlay (see
 * `src/ui/projects/CullMode.tsx`). Kept out of the React component — exactly like
 * `toolbarNav.ts` factors the toolbar's roving-tabindex intent — so the culling
 * key model is unit-testable in the Node vitest env with no DOM, and the overlay
 * only has to interpret a typed action union.
 *
 * The model, straight from the design brief:
 * - `ArrowRight` / `ArrowLeft` navigate to the next / previous document;
 * - `Space` advances to the next document (a bare "keep going" key);
 * - `1`–`5` set that star rating, then AUTO-ADVANCE to the next document;
 * - `0` clears the rating and does NOT advance (stay to re-judge);
 * - `p` flags the document a pick, then AUTO-ADVANCE;
 * - `x` flags the document a reject, then AUTO-ADVANCE;
 * - `u` clears the flag and does NOT advance;
 * - `6`–`9` are CONSUMED (swallowed, no-op) so the global keymap can't set the
 *   background layer opacity out from under a live cull;
 * - `Z` toggles between fit and 100% inspection;
 * - `L` keeps the 100% view while browsing;
 * - `Escape` closes the overlay.
 *
 * Auto-advance is a documented invariant of the action *type*, not a field: the
 * overlay advances after a `rate` or `flag` action and stays put after a
 * `clear-rating` / `clear-flag` action. `navigate` carries its own direction.
 * Every other key returns `null` so the caller leaves default behavior intact
 * (notably `Enter`, which stays free to activate a focused button, and `Tab`,
 * which the overlay's own focus trap handles).
 */

export type CullAction =
  | { type: 'navigate'; delta: 1 | -1 }
  | { type: 'rate'; rating: 1 | 2 | 3 | 4 | 5 }
  | { type: 'clear-rating' }
  | { type: 'flag'; flag: 'pick' | 'reject' }
  | { type: 'clear-flag' }
  | { type: 'zoom' }
  | { type: 'lock-zoom' }
  | { type: 'consume' }
  | { type: 'close' };

/**
 * Maps a keydown `key` to a {@link CullAction}, or `null` for keys the overlay
 * does not own. Letter keys are matched case-insensitively (so a stray Shift on
 * `P`/`X`/`U` still works); digit, arrow, space, and escape keys are unaffected
 * by the lower-casing. Pure — no DOM, no event, no side effects.
 */
export function cullKeyAction(key: string): CullAction | null {
  // Normalize single-character keys so 'P' and 'p' fold together; multi-char
  // named keys ('ArrowRight', 'Escape', …) pass through untouched.
  const normalized = key.length === 1 ? key.toLowerCase() : key;

  switch (normalized) {
    case 'ArrowRight':
      return { type: 'navigate', delta: 1 };
    case 'ArrowLeft':
      return { type: 'navigate', delta: -1 };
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
 * Whether a {@link CullAction} auto-advances to the next document after it is
 * applied — true for a `rate` or `flag` mutation, false otherwise. Exposed so
 * the overlay's advance rule is pinned by the same unit tests as the mapper
 * rather than re-encoded inline in the component.
 */
export function cullActionAdvances(action: CullAction): boolean {
  return action.type === 'rate' || action.type === 'flag';
}

/**
 * Human-readable legend for the cull key model above, the single source of truth
 * for the keyboard-shortcuts cheat-sheet's "Cull Mode" section (see
 * `KEYBOARD_SHORTCUT_SECTIONS` in `keymap.ts`) and the wave-2 in-overlay legend.
 * Keeping it beside {@link cullKeyAction} means the documented keys and the keys
 * the overlay actually honors can never drift.
 */
export const CULL_SHORTCUT_HINTS: ReadonlyArray<{ action: string; shortcut: string }> = [
  { action: 'Previous or next photo', shortcut: '← →' },
  { action: 'Keep going to next photo', shortcut: 'Space' },
  { action: 'Set star rating and go to next photo', shortcut: '1–5' },
  { action: 'Clear rating', shortcut: '0' },
  { action: 'Flag as pick and go to next photo', shortcut: 'P' },
  { action: 'Flag as reject and go to next photo', shortcut: 'X' },
  { action: 'Clear flag', shortcut: 'U' },
  { action: 'Toggle 100% zoom', shortcut: 'Z' },
  { action: 'Lock 100% zoom while browsing (desktop)', shortcut: 'L' },
  { action: 'Close cull mode', shortcut: 'Esc' },
];
