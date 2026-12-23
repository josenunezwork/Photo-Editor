/** The canvas text edit's wrapper. Its typing belongs to it even while a Bold button or the photo holds focus. */
const CANVAS_TEXT_EDIT = '[data-inline-text-editor]';
/** Within one of these, moving focus is that surface's own business: Send leaves Ask's box for the card it opened. */
const SURFACE = '[data-ask-experience], [role="dialog"], [role="alertdialog"], [data-gimpshop-focus-layer="true"]';
const OPEN_LAYER = '[role="dialog"]:not([data-state="closed"]), [role="alertdialog"]:not([data-state="closed"]), [data-gimpshop-focus-layer="true"][data-state="open"]';
const PRESSED_INPUTS = new Set(['button', 'checkbox', 'color', 'file', 'image', 'radio', 'range', 'reset', 'submit']);

function takesTyping(element: Element): boolean {
  if (element instanceof HTMLTextAreaElement) return !element.readOnly;
  if (element instanceof HTMLInputElement) return !element.readOnly && !PRESSED_INPUTS.has(element.type);
  return element.closest('[contenteditable]:not([contenteditable="false"])') !== null;
}

/**
 * Whether the keyboard belongs to something the person is in the middle of, outside `target`'s own surface: a field with
 * the caret in it, an open dialog or menu, or an open canvas text edit.
 */
export function keyboardIsHeldFrom(target: Element): boolean {
  const { activeElement, body } = target.ownerDocument;
  const active = activeElement === body ? null : activeElement;
  if (active === target || target.closest(SURFACE)?.contains(active) || active?.closest(SURFACE)?.contains(target)) return false;
  // A field its surface has just hidden keeps focus for a moment; nobody is typing in it.
  if (active?.closest('[hidden], [inert]')) return false;
  if (active && (takesTyping(active) || active.closest(OPEN_LAYER))) return true;
  return target.ownerDocument.querySelector(CANVAS_TEXT_EDIT)?.contains(target) === false;
}

/**
 * Focus nobody asked for just now: something finished loading, an answer arrived, a panel mounted or a surface went.
 * Such a move goes through here, never through `focus()`, or the next letters typed land in `target`. A press or a
 * shortcut that means "go there" calls `focus()` itself. Returns whether `target` was free to take it.
 */
export function focusUnlessTyping(target: HTMLElement | null | undefined, options: FocusOptions = { preventScroll: true }): boolean {
  if (!target || keyboardIsHeldFrom(target)) return false;
  target.focus(options);
  return true;
}
