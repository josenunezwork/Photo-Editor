/**
 * `still()`: one `<style data-gimpshop-driver-still>` that turns transitions and animations off and
 * hides the text caret (and, if asked, scrollbars) for clean stills. CSS only: no clock, no state.
 * Returns the undo, which removes that element.
 *
 * `clearToasts()`: dismisses each visible editor toast through its own Dismiss control, the same
 * handler a person's click runs.
 */
import type { DriverPart } from '@/driver/driverApi';

export const STILL_ATTRIBUTE = 'data-gimpshop-driver-still';
const TOAST_STACK_SELECTOR = '[data-canvas-toast-stack]';

export function stillCss(o: { caret?: boolean; scrollbars?: boolean } = {}): string {
  const rules = ['*, *::before, *::after { transition: none !important; animation: none !important; }'];
  if (o.caret !== false) rules.push('*, *::before, *::after { caret-color: transparent !important; }');
  if (o.scrollbars === true) {
    rules.push('* { scrollbar-width: none !important; }', '*::-webkit-scrollbar { display: none !important; }');
  }
  return rules.join('\n');
}

/** Adds the still style (replacing an earlier one) and returns its undo. */
export function still(doc: Document, o?: { caret?: boolean; scrollbars?: boolean }): () => void {
  doc.querySelectorAll(`style[${STILL_ATTRIBUTE}]`).forEach((element) => element.remove());
  const style = doc.createElement('style');
  style.setAttribute(STILL_ATTRIBUTE, '');
  style.textContent = stillCss(o);
  doc.head.appendChild(style);
  return () => { style.remove(); };
}

/** Clicks each visible toast's Dismiss control (its last button); returns how many it dismissed. */
export function clearToasts(doc: Document): number {
  let dismissed = 0;
  for (const stack of doc.querySelectorAll(TOAST_STACK_SELECTOR)) {
    for (const toast of Array.from(stack.children)) {
      const buttons = toast.querySelectorAll<HTMLButtonElement>('button');
      const dismiss = buttons[buttons.length - 1];
      if (dismiss) {
        dismiss.click();
        dismissed += 1;
      }
    }
  }
  return dismissed;
}

const part: DriverPart = {
  name: 'still',
  install: (ctx) => ({
    still: (o) => still(ctx.document, o),
    clearToasts: () => { clearToasts(ctx.document); },
  }),
};
export default part;
