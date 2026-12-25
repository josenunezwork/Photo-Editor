/** What Tab stops on. `tabindex="-1"` members of a roving group are left to their group's own stop. */
const TAB_STOP = 'a[href], button:not(:disabled), input:not(:disabled):not([type="hidden"]), select:not(:disabled), textarea:not(:disabled), summary, [tabindex]:not([tabindex="-1"])';
/** Surfaces that place focus themselves when a control of theirs goes. */
const OWN_LANDING = '[data-ask-experience], [data-agent-workspace-preserved], [data-project-detail], [data-editor-notice-seat]';
/** A layer in front keeps focus, and a closing one hands it back on its own. The History list is a list box too, but part of the page. */
const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
/** The surfaces' own hand-offs (a dialog returning to its opener, a renamed row) get this long first. */
export const LOST_FOCUS_RETURN_MS = 150;

const shown = (element: Element) => element.getClientRects().length > 0 && !element.closest('[inert], [aria-hidden="true"]');
const stopsIn = (element: Element) => Array.from(element.querySelectorAll<HTMLElement>(TAB_STOP));

/**
 * A pressed button that takes itself away ("Add frame", "Record", Esc on an untouched adjustment) drops keyboard focus
 * on `<body>`: the ring disappears and a screen reader starts over at the top of the page. This puts it on the control
 * now standing where the last one stood, in the nearest part of the panel that is still there.
 *
 * Opening, making or switching a document makes the whole shell inert for a moment, which blurs the control that asked;
 * that control gets its focus back when the shell wakes.
 *
 * Only after a key: a pointer user who presses such a button expects Space to pan and letters to pick tools, as they do
 * with nothing focused. Never while focus is anywhere else, so a surface that places focus itself is not overruled.
 */
export function watchLostFocus(shell: HTMLElement): () => void {
  let last: HTMLElement | null = null;
  /** From the nearest parent out: how many Tab stops came before the control there. */
  let trail: { readonly parent: HTMLElement; readonly before: number }[] = [];
  let byKey = false;
  let own = false;
  let slept = false;
  let timer: number | null = null;

  const forget = () => { last = null; trail = []; own = slept = false; };
  const onFocusIn = (event: FocusEvent) => {
    const target = event.target;
    // A dialog or menu opened from the control does not replace it: the control may be gone when the layer closes.
    if (!(target instanceof HTMLElement) || !shell.contains(target)) return;
    forget();
    if (target === shell) return;
    last = target;
    own = target.closest(OWN_LANDING) !== null;
    if (own || target.id === 'canvas-workspace') return;
    // Out to the panel, rail or strip itself and no further: past that, the canvas is the better place.
    for (let parent = target.parentElement; parent && parent !== shell && parent.id !== 'canvas-workspace' && parent.tagName !== 'MAIN'; parent = parent.parentElement) {
      const before = stopsIn(parent).filter(stop => stop !== target && stop.compareDocumentPosition(target) & Node.DOCUMENT_POSITION_FOLLOWING).length;
      trail.push({ parent, before });
    }
  };
  /** A field that lets go by itself (Enter, Escape) has handed the keyboard back; when it goes later, nothing was lost. */
  const onFocusOut = (event: FocusEvent) => {
    if (event.target === last && last && document.activeElement === document.body && !shell.hasAttribute('inert') && !gone(last)) forget();
  };
  const gone = (control: HTMLElement) => !control.isConnected || control.matches(':disabled') || !shown(control);
  const lost = () => last !== null && byKey && !shell.hasAttribute('inert')
    && (document.activeElement === null || document.activeElement === document.body)
    && (gone(last) ? !own : slept);
  const land = () => {
    timer = null;
    if (!lost() || Array.from(document.querySelectorAll(LAYER)).some(layer => !shell.contains(layer))) return;
    const control = last;
    const places = trail;
    forget();
    if (control && !gone(control)) { control.focus({ preventScroll: true }); return; }
    for (const { parent, before } of places) {
      if (!parent.isConnected || !shown(parent)) continue;
      const stops = stopsIn(parent).filter(shown);
      const next = stops[Math.min(before, stops.length - 1)];
      next?.focus();
      if (next && document.activeElement === next) return;
    }
    document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
  };
  const look = () => {
    if (shell.hasAttribute('inert')) slept = last !== null;
    if (timer === null && lost()) timer = window.setTimeout(land, LOST_FOCUS_RETURN_MS);
  };
  const onKey = () => { byKey = true; };
  const onPointer = () => { byKey = false; };

  document.addEventListener('focusin', onFocusIn);
  document.addEventListener('focusout', onFocusOut);
  window.addEventListener('keydown', onKey, true);
  window.addEventListener('pointerdown', onPointer, true);
  // A removed or newly disabled control gives no blur event, so the page is watched instead.
  const observer = new MutationObserver(look);
  observer.observe(shell, { attributeFilter: ['disabled', 'hidden', 'inert'], childList: true, subtree: true });
  observer.observe(document.body, { childList: true });
  return () => {
    document.removeEventListener('focusin', onFocusIn);
    document.removeEventListener('focusout', onFocusOut);
    window.removeEventListener('keydown', onKey, true);
    window.removeEventListener('pointerdown', onPointer, true);
    observer.disconnect();
    if (timer !== null) window.clearTimeout(timer);
  };
}
