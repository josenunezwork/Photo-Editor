import type { ToolId } from '@/model/EditorValueTypes';

/** Stable key for the Essentials "More tools" menu-button stop in the roving order. */
export const TOOLBAR_MORE_STOP_KEY = 'more-tools';

export interface ToolbarStop {
  /** Stable roving key: the first tool of a button's slot, or `TOOLBAR_MORE_STOP_KEY` for the menu trigger. */
  key: string;
  /** The tool this button chooses, or `null` for the "More tools" menu-button trigger. */
  toolId: ToolId | null;
}

export type ToolbarRovingAction = { type: 'focus'; key: string };

/**
 * Maps a keydown on the vertical tool palette to a roving-tabindex intent,
 * following the WAI-ARIA APG toolbar pattern with explicit activation:
 * ArrowUp/ArrowDown move focus with wrap-around; Home/End jump to the ends.
 * Choosing a tool belongs to its native button click, so exploration cannot
 * abandon an unfinished canvas interaction. The "More tools" menu-button
 * trigger participates as the last stop but is
 * focus-only — moving onto it never selects, and once it already holds focus
 * ArrowDown is deferred (returns `null`) so its native open-on-arrow
 * menu-button behavior is preserved, while ArrowUp roves to the previous stop. Home/End still rove away from it. Returns
 * `null` for unhandled keys so the caller leaves default behavior intact.
 */
export function toolbarRovingKeyboardAction(
  key: string,
  currentKey: string,
  stops: readonly ToolbarStop[],
): ToolbarRovingAction | null {
  if (stops.length === 0) {
    return null;
  }

  const lastIndex = stops.length - 1;
  const currentIndex = stops.findIndex((stop) => stop.key === currentKey);
  const anchor = currentIndex < 0 ? 0 : currentIndex;

  let targetIndex: number;

  switch (key) {
    case 'ArrowDown':
    case 'ArrowUp':
      // ArrowDown on the menu-button trigger opens its menu; ArrowUp has no
      // native meaning there, so it roves like on every other stop.
      if (key === 'ArrowDown' && stops[anchor].toolId === null) {
        return null;
      }

      targetIndex = key === 'ArrowDown'
        ? (anchor + 1) % stops.length
        : (anchor - 1 + stops.length) % stops.length;
      break;
    case 'Home':
      targetIndex = 0;
      break;
    case 'End':
      targetIndex = lastIndex;
      break;
    default:
      return null;
  }

  const target = stops[targetIndex];

  return { type: 'focus', key: target.key };
}
