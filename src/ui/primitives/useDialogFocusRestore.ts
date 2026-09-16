import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/**
 * Return focus to whatever opened a dialog, once that dialog closes.
 *
 * Radix's modal content calls `preventDefault()` on its close-auto-focus and refocuses its
 * own `Dialog.Trigger`. No editor dialog has a Radix trigger — every one is opened from
 * store or menu state — so the trigger is null and focus lands on `<body>`. A layout effect
 * captures the opener before Radix's passive auto-focus effect moves focus, and the restore
 * is deferred one frame so it wins the close-time focus race.
 *
 * Extracted from `Dialog` so `ExportDialog`, which builds its own `DialogPrimitive.Content`
 * for a legitimately different surface, gets the same behaviour from the same code rather
 * than a second copy of the shape. It was the one dialog in the product still dropping
 * focus while the rest restored it.
 *
 * The caller must also render `onCloseAutoFocus={(event) => event.preventDefault()}` on its
 * content, or Radix's own dead-trigger restore races the frame this schedules.
 */
/**
 * How long a remembered opener stays valid, in milliseconds.
 *
 * The slot exists to carry a menu trigger across the gap between the menu item's
 * handler and the dialog's first commit. For an eagerly mounted dialog that gap is
 * one commit; for a lazy one it is a dynamic `import()` of the dialog chunk, which
 * on a cold cache over a slow link is the only part that can take real time. Three
 * seconds covers that and still expires long before the user could open an
 * unrelated dialog by some other route and collect a stale trigger.
 */
const PENDING_DIALOG_OPENER_TTL_MS = 3000;

let pendingDialogOpener: HTMLElement | null = null;
let pendingDialogOpenerTimer: ReturnType<typeof setTimeout> | undefined;

/**
 * Record the control that is about to open a dialog, at OPEN INTENT.
 *
 * `openerFor` below can only ask who holds focus when the dialog MOUNTS, and a
 * lazily loaded dialog mounts an `import()` later — by then the menu has closed,
 * unmounted, and flipped its trigger back to `aria-expanded="false"`, so nothing in
 * the document still names the button the user actually pressed. The menu item's
 * own handler runs while the menu is open, which is the last moment the answer
 * exists; this stores it there.
 *
 * The slot is consumed once and cleared on read, and expires on a timer, so a
 * dialog opened later by some other route (the command palette, a shortcut, a
 * panel button) cannot inherit a menu trigger it was never opened from. Passing a
 * non-element — which is what a palette invocation of the same command produces,
 * since no menu trigger is expanded — clears the slot rather than filling it.
 */
export function rememberDialogOpener(element: Element | null): void {
  if (pendingDialogOpenerTimer !== undefined) {
    clearTimeout(pendingDialogOpenerTimer);
    pendingDialogOpenerTimer = undefined;
  }

  pendingDialogOpener = element instanceof HTMLElement ? element : null;
  if (pendingDialogOpener === null) return;

  pendingDialogOpenerTimer = setTimeout(() => {
    pendingDialogOpener = null;
    pendingDialogOpenerTimer = undefined;
  }, PENDING_DIALOG_OPENER_TTL_MS);
}

/**
 * Wrap a menu item's handler so activating it remembers the menu's trigger.
 *
 * Radix runs `onSelect` before it closes the menu, so the one
 * `[aria-expanded="true"][aria-haspopup]` in the document at that instant is the
 * menu bar button the user pressed. Applied once, centrally, to every item that
 * declares `opensDialog`, so every lazy dialog opened from any menu restores to its
 * trigger rather than only the handful that happen to mount eagerly.
 */
export function withRememberedDialogOpener<T extends () => unknown>(onSelect: T): () => unknown {
  return () => {
    rememberDialogOpener(globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]'));

    return onSelect();
  };
}

function consumePendingDialogOpener(): HTMLElement | null {
  const remembered = pendingDialogOpener;
  rememberDialogOpener(null);

  return remembered !== null && remembered.isConnected ? remembered : null;
}

/**
 * The element a restore should return focus to, given whatever holds it right now.
 *
 * Most dialogs are opened from a button, and that button is the answer. A dialog opened
 * from a MENU is not: Radix focuses the menu's own content `<div role="menu">`, and that
 * node unmounts with the menu, so capturing it means restoring to a disconnected element
 * and falling through to the canvas. The menu's trigger is the control the user actually
 * pressed and it survives, so it is the honest opener.
 *
 * It is asked for by NAME first. The `[aria-expanded="true"]` query below is true only
 * while the menu is still open, and Radix flips the trigger to `false` the instant the menu
 * closes while keeping the menu content mounted through its exit animation — so a dialog
 * that mounts lazily (Export for Web) captured the content div, which then unmounted, and
 * Escape landed the user on the canvas workspace instead of `File`. Radix also sets
 * `aria-labelledby: triggerId` on the content and that same `id` on the trigger, so the
 * opener is addressable from the closing menu and outlives it. The `closest('[role="menu"]')`
 * guard keeps a SUBMENU's trigger out of the result: that one is itself a menu item and
 * unmounts with its parent, which is the defect in a different shape.
 */
function openerFor(active: Element | null): HTMLElement | null {
  if (!(active instanceof HTMLElement)) return null;

  const menu = active.closest('[role="menu"], [data-radix-menu-content]');
  if (menu === null) return active;

  const labelledBy = menu.getAttribute('aria-labelledby');
  const named = labelledBy === null ? null : globalThis.document.getElementById(labelledBy);
  if (named instanceof HTMLElement && named.closest('[role="menu"]') === null) return named;

  const trigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]');

  return trigger instanceof HTMLElement ? trigger : active;
}

export function useDialogFocusRestore(open: boolean): void {
  const restoreRef = useRef<HTMLElement | null>(null);
  // Starts `false` even when the dialog mounts open: a host that mounts the dialog on
  // demand would otherwise never record an opener at all.
  const openRef = useRef(false);

  const restoreFocus = useCallback(() => {
    const target = restoreRef.current;
    restoreRef.current = null;
    window.requestAnimationFrame(() => {
      /*
       * Only rescue focus that fell on the floor. Some closing flows hand focus somewhere
       * deliberately — Agent Run's capability browser closes and then focuses the goal
       * field it just configured — and a blanket restore would steal it back, which is
       * worse than the `<body>` this exists to prevent.
       *
       * But a dialog in its exit animation is NOT a claimant. Radix keeps the closing
       * content mounted and focused, marked `data-state="closed"`, for the whole
       * animation — measured at fourteen frames for Preferences — so a frame-count race
       * cannot tell the two apart and would simply never restore. Focus inside a closed
       * subtree, on a disconnected node, or on `<body>` / `<html>` all mean the same
       * thing: nobody has claimed it.
       */
      const active = globalThis.document.activeElement;
      const claimed = active instanceof HTMLElement
        && active.isConnected
        && active !== globalThis.document.body
        && active !== globalThis.document.documentElement
        && active.closest('[data-state="closed"]') === null;
      if (claimed) return;

      if (target?.isConnected) {
        target.focus({ preventScroll: true });
        return;
      }
      // The opener unmounted while the dialog was up. The workspace is the one
      // always-present landing site, and focusing it announces the canvas.
      globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
    });
  }, []);

  useLayoutEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;
    if (open === wasOpen) return;
    if (open) {
      // The remembered opener wins: it was captured while the menu was still open,
      // which is strictly better evidence than whatever holds focus now.
      restoreRef.current = consumePendingDialogOpener() ?? openerFor(globalThis.document.activeElement);
      return;
    }
    restoreFocus();
  }, [open, restoreFocus]);

  /*
   * Several hosts unmount the dialog rather than flipping `open` to false, so closing never
   * runs the transition above. Without this the user's focus is dropped on the floor every
   * time those dialogs close.
   */
  useEffect(
    () => () => {
      if (openRef.current) restoreFocus();
    },
    [restoreFocus],
  );
}
