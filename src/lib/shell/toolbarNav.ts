import type { ToolId } from '@/model/EditorValueTypes';

/** Stable key for the Essentials "More tools" menu-button stop in the roving order. */
export const TOOLBAR_MORE_STOP_KEY = 'more-tools';

export interface ToolbarStop {
  /** Stable roving key: a `ToolId` for tool buttons, or `TOOLBAR_MORE_STOP_KEY` for the menu trigger. */
  key: string;
  /** The tool this stop selects, or `null` for the "More tools" menu-button trigger (focus-only). */
  toolId: ToolId | null;
}

export type ToolbarRovingAction =
  | { type: 'focus'; key: string }
  | { type: 'select'; key: string; toolId: ToolId };

/**
 * Maps a keydown on the vertical tool palette to a roving-tabindex intent,
 * following the WAI-ARIA APG toolbar pattern with automatic activation (mirrors
 * the document tab strip): ArrowUp/ArrowDown move focus with wrap-around and,
 * for tool stops, also select the tool; Home/End jump to the ends. The
 * "More tools" menu-button trigger participates as the last stop but is
 * focus-only — moving onto it never selects, and once it already holds focus
 * both arrows are deferred (return `null`) so its native open-on-arrow
 * menu-button behavior is preserved. Home/End still rove away from it. Returns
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
      if (stops[anchor].toolId === null) {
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

  return target.toolId === null
    ? { type: 'focus', key: target.key }
    : { type: 'select', key: target.key, toolId: target.toolId };
}
