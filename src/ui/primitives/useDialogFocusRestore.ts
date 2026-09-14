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
       * deliberately, and a blanket restore one frame later would steal it back — which is
       * worse than the `<body>` this exists to prevent. `<body>` and `<html>` are the two
       * resting places that mean nobody claimed it.
       */
      const active = globalThis.document.activeElement;
      const claimed = active !== null
        && active !== globalThis.document.body
        && active !== globalThis.document.documentElement;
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
      const active = globalThis.document.activeElement;
      restoreRef.current = active instanceof HTMLElement ? active : null;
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
