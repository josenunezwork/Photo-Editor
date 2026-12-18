import { useEffect, type RefObject } from 'react';

/** The line or grid a tile sat in: a tile that leaves hands focus to the next tile there. */
const TILE_ZONES = '[data-first-row-tiles], [data-project-doc-grid]';
const TILE_TAB_STOP = '[data-project-photo-target][tabindex="0"]';
/** The band is the page's landing place: it is focusable, it is named by its own line, and it is never an action. */
const BAND = '[data-catalogue-band]';
/** A dialog or popover in its exit: Radix marks the leaving layer closed until it unmounts. */
const CLOSING_DIALOG = '[role="dialog"][data-state="closed"], [role="alertdialog"][data-state="closed"]';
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
    /** Focus sits on `<body>` because its last holder on this page left, not because the background was clicked. */
    const lost = () => {
      const active = document.activeElement;
      if (active && active !== document.body) return false;
      if (!last || last.isConnected) return false;
      // A dialog still on the page and closing (Radix keeps it mounted with `data-state="closed"` through its exit)
      // returns focus itself once it has left (its opener, else its fallback, such as the neighbour of a removed photo),
      // and its leaving is a body mutation that brings this look back, so the loss, and the settle that counts from
      // it, starts only then. Landing first would put focus on the band and the dialog's own return would then stand
      // down. An open one does not count: a modal keeps focus inside itself, and an open popover returns none.
      if (document.querySelector(CLOSING_DIALOG)) return false;
      // A closed dialog's own controls are gone too; only one whose opener on this page has also gone needs a landing.
      return lastOnPage || (pageLast !== null && !pageLast.isConnected);
    };

    let timer: number | null = null;
    const arm = (delay: number) => {
      timer ??= window.setTimeout(() => { timer = null; check(); }, delay);
    };
    const check = () => {
      if (!lost()) return;
      const now = Date.now();
      lostAt ??= now;
      const since = now - lostAt;
      if (since > LOST_FOCUS_WAIT_MS) { last = null; lostAt = null; return; }
      // The first turn counts from the loss itself: a look armed by an earlier change must not land before the page's
      // own hand-off (a closing dialog returns focus a frame after it goes) has had its moment.
      if (since < LOST_FOCUS_SETTLE_MS) { arm(LOST_FOCUS_SETTLE_MS - since); return; }
      land();
    };
    const onChange = () => {
      if (lost()) lostAt ??= Date.now();
      arm(LOST_FOCUS_SETTLE_MS);
    };

    document.addEventListener('focusin', onFocusIn);
    const observer = new MutationObserver(onChange);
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
