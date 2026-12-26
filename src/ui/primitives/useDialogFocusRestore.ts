import { useCallback, useEffect, useLayoutEffect, useRef } from 'react';

/**
 * How long a remembered opener stays valid, in milliseconds.
 *
 * The slot exists to carry a menu trigger across the gap between the menu item's
 * handler and the dialog's first commit. For an eagerly mounted dialog that gap is
 * one commit; for a lazy one it is a dynamic `import()` of the whole `menuBarDialogs`
 * chunk, and that is not a formality: a cold `Edit › Preferences` measured 4.2 s
 * between the item's activation and the dialog taking focus (1280×720, dev server),
 * so a three-second window expires mid-load and drops the user on the canvas.
 * Fifteen seconds clears a cold chunk on a slow link with room to spare.
 *
 * The window can be generous because it is not the only guard, and because the worst
 * case it admits is benign. The slot is consumed on read, refilled or emptied by the
 * next dialog-opening gesture, and validated with `isConnected` — so to misapply it a
 * user would have to activate a dialog-opening menu item and then, within fifteen
 * seconds, open a DIFFERENT dialog by a non-menu route that mounts first, and would
 * then be returned to the menu button they had just pressed themselves.
 */
const PENDING_DIALOG_OPENER_TTL_MS = 15000;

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
export function withRememberedDialogOpener<Args extends unknown[], Result>(onSelect: (...args: Args) => Result): (...args: Args) => Result {
  return (...args) => {
    rememberDialogOpener(globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]'));

    return onSelect(...args);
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
  /*
   * `<body>` is not an opener, it is the absence of one — the very state this hook
   * exists to prevent — and it is what holds focus at the first commit of a dialog
   * that mounts open. Answering with it made the restore focus `<body>` on purpose
   * and skip the canvas fallback: measured on `Preferences` opened from the command
   * palette, which landed on `BODY` where the tree before this change reached
   * `SECTION Canvas workspace`.
   */
  if (active === globalThis.document.body || active === globalThis.document.documentElement) return null;

  const menu = active.closest('[role="menu"], [data-radix-menu-content]');
  if (menu === null) return active;

  const labelledBy = menu.getAttribute('aria-labelledby');
  const named = labelledBy === null ? null : globalThis.document.getElementById(labelledBy);
  if (named instanceof HTMLElement && named.closest('[role="menu"]') === null) return named;

  const trigger = globalThis.document.querySelector('[aria-expanded="true"][aria-haspopup]');

  return trigger instanceof HTMLElement ? trigger : active;
}

const isDialogFrame = (element: Element) => element.matches('[role="dialog"], [role="alertdialog"]');

/**
 * Return focus to whatever opened a dialog, once that dialog closes.
 *
 * Radix's modal content calls `preventDefault()` on its close-auto-focus and refocuses its
 * own `Dialog.Trigger`. No editor dialog has a Radix trigger — every one is opened from
 * store or menu state — so the trigger is null and focus lands on `<body>`. A layout effect
 * captures the opener before Radix moves focus. Most callers restore one frame after close.
 * With a preferred completion target, Dialog calls the returned restore after Radix removes
 * the closing scope, so the trap cannot pull focus back from the destination.
 *
 * `ExportDialog` builds its own `DialogPrimitive.Content` for a legitimately different
 * surface, so the shape lives here rather than inside `Dialog`: one implementation, both
 * callers.
 *
 * The caller must also render `onCloseAutoFocus={(event) => event.preventDefault()}` on its
 * content, or Radix's own dead-trigger restore races the frame this schedules.
 */
export function useDialogFocusRestore(
  open: boolean,
  returnFocusFallback?: () => HTMLElement | null,
  returnFocusTarget?: () => HTMLElement | null,
): () => void {
  const restoreRef = useRef<HTMLElement | null>(null);
  const fallbackRef = useRef(returnFocusFallback);
  const targetRef = useRef(returnFocusTarget);
  useLayoutEffect(() => {
    fallbackRef.current = returnFocusFallback;
    targetRef.current = returnFocusTarget;
  }, [returnFocusFallback, returnFocusTarget]);
  const waitForExit = returnFocusTarget !== undefined;
  // Starts `false` even when the dialog mounts open: a host that mounts the dialog on
  // demand would otherwise never record an opener at all.
  const openRef = useRef(false);

  const restoreFocus = useCallback((target: HTMLElement | null, preferred: HTMLElement | null = null) => {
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
     * thing: nobody has claimed it. Ordinary controls also carry closed
     * Tooltip or menu state, so only a marked focus layer relinquishes a claim.
     */
    const active = globalThis.document.activeElement;
    const claimed = active instanceof HTMLElement
      && active.isConnected
      && active !== globalThis.document.body
      && active !== globalThis.document.documentElement
      && active.closest('[data-gimpshop-focus-layer="true"][data-state="closed"]') === null;
    /*
     * The frame of the dialog behind is no claimant either. When that dialog loses a line while nobody holds the focus,
     * Radix focuses its frame, and a confirmation closed over it left the person there instead of on the pressed button.
     */
    const behind = claimed && isDialogFrame(active) ? active : null;
    if (claimed && !behind) return;

    const fallback = fallbackRef.current?.();
    for (const candidate of [preferred, target, fallback]) {
      if (!candidate?.isConnected || candidate.matches(':disabled') || candidate.closest('[hidden], [inert]')) continue;
      if (behind && !behind.contains(candidate)) continue;
      candidate.focus({ preventScroll: candidate === target });
      if (globalThis.document.activeElement === candidate) return;
    }
    if (!behind) globalThis.document.getElementById('canvas-workspace')?.focus({ preventScroll: true });
  }, []);

  useLayoutEffect(() => {
    const wasOpen = openRef.current;
    openRef.current = open;

    if (!open) {
      if (!wasOpen || waitForExit) return;
      const target = restoreRef.current;
      restoreRef.current = null;
      window.requestAnimationFrame(() => restoreFocus(target));
      return;
    }

    /*
     * Capture on the open transition — and on any later commit that finds us holding
     * no opener, which is how this survives StrictMode.
     *
     * The dev build runs setup → cleanup → setup on mount. The cleanup below is the
     * unmount restore, so on a dialog that MOUNTS open (every lazy one: its chunk
     * resolves and it commits already open) a cleanup that cleared the ref would
     * give capture, discard, and then a second setup that sees `open === wasOpen`
     * and captures nothing — leaving the opener null and Escape on the canvas, on
     * the first open of a session only. The cleanup deliberately leaves `restoreRef`
     * alone, so the second setup keeps what the first one captured.
     */
    if (wasOpen) return;

    // The remembered opener wins: it was captured while the menu was still open,
    // which is strictly better evidence than whatever holds focus now.
    restoreRef.current = consumePendingDialogOpener() ?? openerFor(globalThis.document.activeElement);
  }, [open, restoreFocus, waitForExit]);

  /*
   * Several hosts unmount the dialog rather than flipping `open` to false, so closing never
   * runs the transition above. Without this the user's focus is dropped on the floor every
   * time those dialogs close.
   */
  useEffect(
    () => () => {
      // Deliberately leaves `restoreRef` intact: under StrictMode this cleanup is
      // followed by a second setup on the same refs, and clearing it there is exactly
      // what used to lose the opener.
      if (openRef.current && !waitForExit) {
        const target = restoreRef.current;
        window.requestAnimationFrame(() => restoreFocus(target));
      }
    },
    [restoreFocus, waitForExit],
  );

  /*
   * A field that commits on leaving it can take a line of the dialog away while the focus is on its way to the next
   * field. Radix answers each such removal by focusing the dialog's frame, and the press was lost: a size typed, the
   * file limit pressed, and its number typed into nothing. The field that was pressed or tabbed to gets the focus after all.
   */
  useEffect(() => {
    if (!open) return undefined;
    let next: HTMLElement | null = null;
    const leave = ({ relatedTarget }: FocusEvent) => {
      if (!(relatedTarget instanceof HTMLElement) || isDialogFrame(relatedTarget)) return;
      next = relatedTarget;
      // Radix does it before this task ends; whoever focuses the frame later means it.
      setTimeout(() => { if (next === relatedTarget) next = null; });
    };
    const arrive = ({ target }: FocusEvent) => {
      if (next && target instanceof Element && isDialogFrame(target) && target.contains(next)) next.focus();
    };
    globalThis.document.addEventListener('focusout', leave, true);
    globalThis.document.addEventListener('focusin', arrive, true);
    return () => {
      globalThis.document.removeEventListener('focusout', leave, true);
      globalThis.document.removeEventListener('focusin', arrive, true);
    };
  }, [open]);

  return useCallback(() => {
    if (!targetRef.current) return;
    const target = restoreRef.current;
    restoreRef.current = null;
    restoreFocus(target, targetRef.current());
  }, [restoreFocus]);
}
