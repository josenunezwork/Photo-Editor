/**
 * Explicit contract for a portalled focus owner that may temporarily sit
 * above another modal surface. Role alone is not enough: this marker keeps
 * outer focus scopes fail-closed while allowing the app's reviewed Dialog,
 * Select, and Dropdown primitives to own focus until they close.
 */
export const OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR =
  '[data-gimpshop-focus-layer="true"][data-state="open"]';

export const RADIX_FOCUS_GUARD_SELECTOR = '[data-radix-focus-guard]';

export function isInsideOpenGimpshopFocusLayer(target: Element): boolean {
  return target.closest(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) !== null;
}

export function isActiveRadixFocusGuard(target: Element): boolean {
  return (
    target.matches(RADIX_FOCUS_GUARD_SELECTOR) &&
    document.querySelector(OPEN_GIMPSHOP_FOCUS_LAYER_SELECTOR) !== null
  );
}

// Radix popovers share the dialog role and open state. The Popper wrapper
// distinguishes these nonmodal surfaces.
const OPEN_MODAL_LAYER_SELECTOR = [
  '[role="dialog"][aria-modal="true"]:not([data-state="closed"])',
  '[role="alertdialog"][aria-modal="true"]:not([data-state="closed"])',
  '[role="dialog"][data-state="open"]:not([aria-modal="false"], [data-radix-popper-content-wrapper] *)',
  '[role="alertdialog"][data-state="open"]:not([aria-modal="false"], [data-radix-popper-content-wrapper] *)',
].join(', ');

export function isInsideOpenModalLayer(target: Element): boolean {
  return target.closest(OPEN_MODAL_LAYER_SELECTOR) !== null;
}

export function hasOpenModalLayer(): boolean {
  return typeof document !== 'undefined' && document.querySelector(OPEN_MODAL_LAYER_SELECTOR) !== null;
}
