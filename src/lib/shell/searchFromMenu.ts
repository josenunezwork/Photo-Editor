import { hasOpenModalLayer } from './focusLayer';

/** Marks the Escape below, so that a menu with something typed closes instead of only taking the letters back. */
const LEAVE_FOR_SEARCH_CODE = 'LeaveMenuForSearch';

let words = '';

/** What was typed in a menu's filter, for the Search Commands about to open. */
export function keepWordsForSearch(typed: string): void {
  words = typed;
}

export function takeWordsForSearch(): string {
  const kept = words;
  words = '';
  return kept;
}

/**
 * Cmd/Ctrl+K pressed in an open menu or list closes it, and the search opens with what was typed there. Every menu
 * closes on Escape (Radix listens on the document, in the capture phase), so one is sent to the row that has the focus;
 * it does not bubble, or the canvas would cancel a crop with it. False where the keys belong to a dialog.
 */
export function leaveMenuForSearch(event: Pick<KeyboardEvent, 'target'>): boolean {
  if (typeof Element === 'undefined' || !(event.target instanceof Element) || hasOpenModalLayer()) return false;
  const surface = event.target.closest('[role="menu"][data-state="open"], [role="listbox"][data-state="open"]');
  if (!surface) return false;
  keepWordsForSearch(surface.querySelector<HTMLElement>('[data-menu-filter]')?.dataset.menuFilter ?? '');
  closeMenuAt(event.target);
  return true;
}

/** The Escape described above, sent to a row of the menu or list to close. */
export function closeMenuAt(row: Element): void {
  row.dispatchEvent(new KeyboardEvent('keydown', { cancelable: true, code: LEAVE_FOR_SEARCH_CODE, key: 'Escape' }));
}

export function leavesMenuForSearch(event: object): boolean {
  return 'code' in event && event.code === LEAVE_FOR_SEARCH_CODE;
}
