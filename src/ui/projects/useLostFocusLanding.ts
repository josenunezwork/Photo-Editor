import { useEffect, type RefObject } from 'react';
import { isWorkspaceBehind, lastProjectTileSpot, projectSpotLanding, projectTileTarget, rememberProjectTileSpot } from './projectTileSpot';

/** The line or grid a tile sat in: a tile that leaves hands focus to the next tile there. */
const TILE_ZONES = '[data-first-row-tiles], [data-project-doc-grid], [data-project-families-grid]';
const TILE_TAB_STOP = '[data-project-photo-target][tabindex="0"]';
/** The drafts bar speaks for the grid under it: once it is discarded, focus goes to the grid's photos. */
const DRAFTS_BAR = '[data-ask-set-grid-bar]';
/** The band is the page's landing place: it is focusable, it is named by its own line, and it is never an action. */
const BAND = '[data-catalogue-band]';
/** Always there, so the last resort once the wait for the band is over. */
const BACK = '[data-project-detail-back]';
/** A photo's details are drawn in the page but outside its tile: focus moving into them has not left the tile. */
const TILE_DETAILS = '[data-project-doc-details]';
/** Layers in front of the page. One that goes without returning focus gives it back to the page. */
const LAYER = '[role="dialog"], [role="alertdialog"], [role="menu"], [role="listbox"]';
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
 * moment focus sits on `<body>`, or on the workspace behind the page (where a dialog whose opener is gone leaves it),
 * while its last holder is gone. Focus then goes back to the control a closed layer was opened from, to the tile the
 * person was on, to the next tile of the same group, line or grid, or else to the band, without scrolling. Nothing
 * moves while focus is anywhere else, and a control that places focus itself when it goes is never overruled: the look
 * comes a moment after the change, not with it.
 */
export function useLostFocusLanding(pane: RefObject<HTMLElement>): void {
  useEffect(() => {
    const root = pane.current;
    if (!root || typeof MutationObserver === 'undefined') return undefined;
    /** The last element to take focus anywhere, and whether it was on this page. */
    let last: HTMLElement | null = null;
    let lastOnPage = false;
    let lastInLayer = false;
    /** The last element on this page to take focus (a dialog opened from it does not replace it), and its tile zone. */
    let pageLast: HTMLElement | null = null;
    let zone: Element | null = null;
    let fromDraftsBar = false;
    let lostAt: number | null = null;

    const onFocusIn = (event: FocusEvent) => {
      lostAt = null;
      const target = event.target instanceof HTMLElement ? event.target : null;
      // Nobody chose the workspace: who held focus before it still says whether focus was lost.
      if (target && isWorkspaceBehind(root, target)) { arm(LOST_FOCUS_SETTLE_MS); return; }
      last = target;
      lastOnPage = target !== null && target !== root && root.contains(target);
      lastInLayer = target !== null && !lastOnPage && target.closest(LAYER) !== null;
      if (!lastOnPage || !target) return;
      pageLast = target;
      if (target.closest(TILE_DETAILS)) return;
      zone = target.closest(TILE_ZONES);
      fromDraftsBar = target.closest(DRAFTS_BAR) !== null;
      rememberProjectTileSpot(root, target);
    };
    /** A right-click opens a photo's menu without always focusing the photo. */
    const onContextMenu = (event: MouseEvent) => {
      const target = event.target instanceof Element ? event.target : null;
      if (target && !target.closest(TILE_DETAILS)) rememberProjectTileSpot(root, target);
    };
    const focused = (target: HTMLElement | null): boolean => {
      if (!target?.isConnected || target.matches(':disabled') || target.closest('[hidden], [inert]')) return false;
      target.focus({ preventScroll: true });
      return document.activeElement === target;
    };
    const land = (): boolean => {
      const spot = lastProjectTileSpot(root);
      return focused(pageLast)
        || (spot !== null && focused(projectSpotLanding(root, spot)))
        || (zone?.isConnected === true && focused(zone.querySelector<HTMLElement>(TILE_TAB_STOP)))
        || (spot !== null && focused(projectTileTarget(root, spot.id)))
        || focused(root.querySelector<HTMLElement>(BAND))
        || (fromDraftsBar && focused(root.querySelector<HTMLElement>(`[data-project-doc-grid] ${TILE_TAB_STOP}`)));
    };
    /** Focus sits on `<body>` because its last holder on this page left, not because the background was clicked. */
    const lost = () => {
      const active = document.activeElement;
      const behind = active !== null && isWorkspaceBehind(root, active);
      if (active && active !== document.body && !behind) return false;
      if (!last || last.isConnected) return false;
      // A dialog still on the page and closing (Radix keeps it mounted with `data-state="closed"` through its exit)
      // returns focus itself once it has left (its opener, else its fallback, such as the neighbour of a removed photo),
      // and its leaving is a body mutation that brings this look back, so the loss, and the settle that counts from
      // it, starts only then. Landing first would put focus on the band and the dialog's own return would then stand
      // down. An open one does not count: a modal keeps focus inside itself, and an open popover returns none.
      if (document.querySelector(CLOSING_DIALOG)) return false;
      // A layer that has gone gives focus back to the page. Anything else off the page (Ask beside it) places its own,
      // unless the last control used here has gone as well.
      return lastOnPage || (lastInLayer && pageLast !== null) || (!behind && pageLast !== null && !pageLast.isConnected);
    };

    let timer: number | null = null;
    let due = 0;
    /** The earlier of two looks wins, so the long wait for a band never delays a change that brings it back. */
    const arm = (delay: number) => {
      const at = Date.now() + delay;
      if (timer !== null) {
        if (due <= at) return;
        window.clearTimeout(timer);
      }
      due = at;
      timer = window.setTimeout(() => { timer = null; check(); }, delay);
    };
    const check = () => {
      if (!lost()) return;
      const now = Date.now();
      lostAt ??= now;
      const since = now - lostAt;
      if (since > LOST_FOCUS_WAIT_MS) {
        if (!land()) focused(root.querySelector<HTMLElement>(BACK));
        last = null;
        lostAt = null;
        return;
      }
      // The first turn counts from the loss itself: a look armed by an earlier change must not land before the page's
      // own hand-off (a closing dialog returns focus a frame after it goes) has had its moment.
      if (since < LOST_FOCUS_SETTLE_MS) { arm(LOST_FOCUS_SETTLE_MS - since); return; }
      if (!land()) arm(LOST_FOCUS_WAIT_MS - since + 1);
    };
    const onChange = () => {
      if (lost()) lostAt ??= Date.now();
      arm(LOST_FOCUS_SETTLE_MS);
    };

    document.addEventListener('focusin', onFocusIn);
    root.addEventListener('contextmenu', onContextMenu, true);
    const observer = new MutationObserver(onChange);
    observer.observe(root, { childList: true, subtree: true });
    // Dialogs and popovers are portalled to the body: their leaving is seen there.
    observer.observe(document.body, { childList: true });
    return () => {
      document.removeEventListener('focusin', onFocusIn);
      root.removeEventListener('contextmenu', onContextMenu, true);
      observer.disconnect();
      if (timer !== null) window.clearTimeout(timer);
    };
  }, [pane]);
}
