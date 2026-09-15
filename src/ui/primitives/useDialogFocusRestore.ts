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
      restoreRef.current = openerFor(globalThis.document.activeElement);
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
