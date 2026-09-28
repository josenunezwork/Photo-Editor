/** The drawer owns its content, open Radix layers, and a Select exiting over it. */
export function isNarrowPanelOwnedFocus(content: HTMLElement, target: Element): boolean {
  if (content.contains(target)) return true;
  const nestedFocusLayer = target.closest(
    '[data-gimpshop-focus-layer="true"][data-state="open"], [role="dialog"][data-state="open"], [role="alertdialog"][data-state="open"]',
  );
  if (nestedFocusLayer && nestedFocusLayer !== content) return true;
  // Radix can focus an option after Enter has started the Select exit. Keep
  // that connected portal's focus until its close-autofocus restores the trigger.
  const closingSelect = target.closest('[data-gimpshop-focus-layer="true"][role="listbox"][data-state="closed"]');
  return closingSelect !== null && closingSelect.isConnected;
}
