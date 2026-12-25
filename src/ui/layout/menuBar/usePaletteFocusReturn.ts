import { useCallback, useMemo, type RefObject } from 'react';

import { canvasPathIsOpen } from '@/lib/shell/canvasDraftUndo';

/**
 * The focus is for the keyboard, not a request to explain the control: its tooltip stays shut until the person moves
 * the pointer onto it or focus leaves it, so it is not left hanging over the bar after a command runs.
 */
function focusQuietly(control: HTMLElement | SVGElement): void {
  control.dataset.tooltipQuiet = 'true';
  control.focus({ preventScroll: true });
}

/**
 * Where the keyboard goes when Search Commands closes: back to what it was on. With nothing to go back to, a command
 * that ran leaves it on the photo, because on the launcher the next Enter opens the search again instead of applying
 * a crop; a search that was only closed leaves it on the launcher.
 */
export function usePaletteFocusReturn(open: boolean, launcherRef: RefObject<HTMLButtonElement | null>): (ran?: boolean) => void {
  // Read while the search is about to appear, before anything in it can take the focus.
  const opener = useMemo(() => {
    const active = open ? globalThis.document.activeElement : null;
    // A point of a curve is drawing, not HTML.
    return (active instanceof HTMLElement || active instanceof SVGElement) && active !== globalThis.document.body && !active.closest('[role="menu"], [role="dialog"]') ? active : null;
  }, [open]);

  return useCallback((ran = false) => {
    const launcher = launcherRef.current;
    const canvasWorkspace = globalThis.document.getElementById('canvas-workspace');
    // Under the Project Hub the canvas is inert: focus sent there would be lost.
    const canvasTakesKeys = canvasWorkspace !== null && !canvasWorkspace.inert;
    // Transform Selection's box works from the keyboard, and the next arrow key must reach it.
    const selectionBox = canvasTakesKeys && canvasWorkspace.querySelector<HTMLElement>('[data-transform-selection="box"]');

    if (selectionBox) {
      selectionBox.focus({ preventScroll: true });
      return;
    }
    // An open path is finished with Enter, which any button would take for itself.
    if (canvasTakesKeys && canvasPathIsOpen()) {
      canvasWorkspace.focus({ preventScroll: true });
      return;
    }
    if (opener && opener !== launcher && opener.isConnected && !opener.closest('[inert]')) {
      focusQuietly(opener);
      if (globalThis.document.activeElement === opener) return;
    }
    if (ran && canvasTakesKeys) {
      canvasWorkspace.focus({ preventScroll: true });
      return;
    }
    if (launcher && launcher.getClientRects().length > 0) {
      focusQuietly(launcher);
      return;
    }
    (canvasWorkspace ?? launcher)?.focus();
  }, [launcherRef, opener]);
}
