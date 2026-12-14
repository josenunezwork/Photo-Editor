import type { ToolId } from '@/model/EditorValueTypes';
import { isNarrowPanelDockWorkspace } from './panelDock';

/** Stable key for the Essentials "More tools" menu-button stop in the roving order. */
export const TOOLBAR_MORE_STOP_KEY = 'more-tools';

export interface ToolbarStop {
  /** Stable roving key: a `ToolId` for tool buttons, or `TOOLBAR_MORE_STOP_KEY` for the menu trigger. */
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

/**
 * How many columns the Pro rail needs: one while the whole column fits the height it is given,
 * otherwise two. `available` is the rail's height less its padding and colour foot, which does not
 * depend on the column count, so the choice cannot oscillate. The one-column test uses that layout's
 * own `gap`; an unmeasured rail (no layout, as in jsdom) keeps one column. A phone-width window (the
 * shell's narrow layout) cannot afford the wider rail's canvas width, so it keeps one column and
 * its scroll cue.
 */
export function toolbarColumnCount(
  count: number,
  buttonHeight: number,
  available: number,
  windowWidth: number,
  gap = 4,
): 1 | 2 {
  if (count <= 0 || buttonHeight <= 0 || available <= 0 || isNarrowPanelDockWorkspace(windowWidth)) {
    return 1;
  }

  return count * buttonHeight + (count - 1) * gap <= available + 0.5 ? 1 : 2;
}
