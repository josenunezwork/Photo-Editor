import { useEffect, type RefObject } from 'react';

/** The line or grid a tile sat in: a tile that leaves hands focus to the next tile there. */
const TILE_ZONES = '[data-first-row-tiles], [data-project-doc-grid]';
const TILE_TAB_STOP = '[data-project-photo-target][tabindex="0"]';
/** The band is the page's landing place: it is focusable, it is named by its own line, and it is never an action. */
const BAND = '[data-catalogue-band]';
/** How long a landing waits for the band while the page redraws it. */
export const LOST_FOCUS_WAIT_MS = 2000;
/**
 * How long the page's own hand-offs get first: an Undo that goes places focus on a photo, and a closing dialog returns
 * it to its opener. This landing is the last resort, so it looks only once they have had their turn.
 */
export const LOST_FOCUS_SETTLE_MS = 100;

/**
 * Keeps keyboard focus on the project page when the control that held it leaves: a pressed "Not This One", "Put Back"
 * or "Use Originals" takes its own line or tile away, a finished Keep redraws the band, and a look-through opened
 * from a tile closes after that tile was kept. A removed element gives no blur, so the page is watched for the
 * moment focus sits on `<body>` while its last holder is gone. Focus then lands on the next tile of the same line or
 * grid, or else on the band, without scrolling. Nothing moves while focus is anywhere else, and a control that places
 * focus itself when it goes is never overruled: the look comes a moment after the change, not with it.
 */
export function useLostFocusLanding(pane: RefObject<HTMLElement>): void {
  useEffect(() => {
    const root = pane.current;
    if (!root || typeof MutationObserver === 'undefined') return undefined;
    /** The last element to take focus anywhere, and whether it was on this page. */
    let last: HTMLElement | null = null;
    let lastOnPage = false;
    /** The last element on this page to take focus (a dialog opened from it does not replace it), and its tile zone. */
    let pageLast: HTMLElement | null = null;
    let zone: Element | null = null;
    let lostAt: number | null = null;

    const onFocusIn = (event: FocusEvent) => {
      lostAt = null;
      const target = event.target instanceof HTMLElement ? event.target : null;
      last = target;
      lastOnPage = target !== null && target !== root && root.contains(target);
      if (lastOnPage && target) { pageLast = target; zone = target.closest(TILE_ZONES); }
    };
    const land = (): boolean => {
      const tile = zone?.isConnected ? zone.querySelector<HTMLElement>(TILE_TAB_STOP) : null;
      const target = tile ?? root.querySelector<HTMLElement>(BAND);
      if (!target) return false;
      target.focus({ preventScroll: true });
      return document.activeElement === target;
    };
    const check = () => {
      const active = document.activeElement;
      if (active && active !== document.body) return;
      if (!last || last.isConnected) return;
      // A dialog still on the page is closing: it returns focus itself once it has left (its opener, else its fallback,
      // such as the neighbour of a removed photo), and its leaving is a body mutation that brings this look back.
      // Landing first would put focus on the band and the dialog's own return would then stand down.
      if (document.querySelector('[role="dialog"], [role="alertdialog"]')) return;
      // A closed dialog's own controls are gone too; only one whose opener on this page has also gone needs a landing.
      if (!lastOnPage && (!pageLast || pageLast.isConnected)) return;
      const now = Date.now();
      lostAt ??= now;
      if (now - lostAt > LOST_FOCUS_WAIT_MS) { last = null; lostAt = null; return; }
      land();
    };

    let timer: number | null = null;
    const schedule = () => {
      timer ??= window.setTimeout(() => { timer = null; check(); }, LOST_FOCUS_SETTLE_MS);
    };

    document.addEventListener('focusin', onFocusIn);
    const observer = new MutationObserver(schedule);
    observer.observe(root, { childList: true, subtree: true });
    // Dialogs and popovers are portalled to the body: their leaving is seen there.
    observer.observe(document.body, { childList: true });
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [pane]);
}
