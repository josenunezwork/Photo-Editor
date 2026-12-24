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
 * The same intents for the two-column rail, which reads across and starts a new row at each family
 * (`familyOf`), so a family with an odd count leaves its last right-hand seat empty. The arrows follow
 * what is on screen: Up and Down run down the left column and on into the right one, wrapping at the
 * ends, so either key alone still reaches every tool; Left and Right take the tool beside this one and
 * stay put where there is none. Home and End are the first and last tool in rail order.
 */
export function toolbarGridKeyboardAction(
  key: string,
  currentKey: string,
  stops: readonly ToolbarStop[],
  familyOf: (stop: ToolbarStop) => string,
): ToolbarRovingAction | null {
  const columns: [ToolbarStop[], ToolbarStop[]] = [[], []];
  /** The stop sharing each stop's row. */
  const beside = new Map<string, string>();
  let left: ToolbarStop | null = null;

  for (const stop of stops) {
    if (left && familyOf(left) === familyOf(stop)) {
      columns[1].push(stop);
      beside.set(left.key, stop.key).set(stop.key, left.key);
      left = null;
    } else {
      columns[0].push(stop);
      left = stop;
    }
  }

  if (key === 'ArrowLeft' || key === 'ArrowRight') {
    const onLeft = columns[0].some((stop) => stop.key === currentKey);
    const target = onLeft === (key === 'ArrowRight') ? beside.get(currentKey) : undefined;

    return { type: 'focus', key: target ?? currentKey };
  }

  return toolbarRovingKeyboardAction(key, currentKey, key === 'Home' || key === 'End' ? stops : [...columns[0], ...columns[1]]);
}

/**
 * How many columns the Pro rail needs: one while the whole column fits the height it is given,
 * otherwise two. `available` is the rail's height less its padding and colour foot, which does not
 * depend on the column count, so the choice cannot oscillate. The one-column test uses that layout's
 * own `gap` and the height its family dividers add; an unmeasured rail (no layout, as in jsdom) keeps one column. A phone-width window (the
 * shell's narrow layout) cannot afford the wider rail's canvas width, so it keeps one column and
 * its scroll cue.
 */
export function toolbarColumnCount(
  count: number,
  buttonHeight: number,
  available: number,
  windowWidth: number,
  gap = 4,
  dividers = 0,
): 1 | 2 {
  if (count <= 0 || buttonHeight <= 0 || available <= 0 || isNarrowPanelDockWorkspace(windowWidth)) {
    return 1;
  }

  return count * buttonHeight + (count - 1) * gap + dividers <= available + 0.5 ? 1 : 2;
}
