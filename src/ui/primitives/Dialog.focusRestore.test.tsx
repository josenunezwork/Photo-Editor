// @vitest-environment jsdom
//
// Where focus goes when a dialog closes.
//
// Radix composes `DialogContent`'s close-auto-focus as `preventDefault()` plus
// `context.triggerRef.current?.focus()`. There is no `<Dialog.Trigger>` anywhere
// in the product — every editor dialog is opened from store or menu state — so
// the trigger ref is null, Radix's own restore-to-previous is already suppressed
// by its own `preventDefault`, and focus landed on `<body>`. A keyboard user who
// closed Canvas Size restarted a 192-stop Tab walk at "Skip to canvas".
//
// The primitive now captures the opener in a layout effect and restores it a
// frame after close, falling back to the canvas workspace when the opener has
// unmounted. Both halves are pinned here, and the third case proves the 46
// `<Dialog>` hosts and 18 `<ConfirmDialog>` hosts inherit it from one place.
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { StrictMode, useState } from 'react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';
import { rememberDialogOpener, withRememberedDialogOpener } from './useDialogFocusRestore';

// Radix's focus scope measures its surface; jsdom ships no ResizeObserver.

// jsdom has no frame loop, so the restore's deferred frame would never run.
// The queue is drained by `settle()` *after* React has flushed the commit, which
// is what the real deferral buys: Radix's focus scope tears down first and the
// restore lands last. Draining it synchronously inside the effect would lose the
// same race the production code exists to win.
let frameQueue: FrameRequestCallback[] = [];

vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => {
  frameQueue.push(callback);
  return frameQueue.length;
});

afterEach(() => {
  frameQueue = [];
  cleanup();
});

async function settle(): Promise<void> {
  await act(async () => {});
  await act(async () => {
    const queued = frameQueue;
    frameQueue = [];
    for (const callback of queued) callback(0);
  });
}

function OpenerHost({
  keepOpener = true,
  open,
  useConfirm = false,
}: {
  readonly keepOpener?: boolean;
  readonly open: boolean;
  readonly useConfirm?: boolean;
}) {
  const [, setClosed] = useState(false);

  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1} />
      {keepOpener ? (
        <button type="button">Open Canvas Size</button>
      ) : null}
      {useConfirm ? (
        <ConfirmDialog
          body="This discards the layer."
          confirmLabel="Delete Layer"
          onConfirm={() => {}}
          onOpenChange={() => setClosed(true)}
          open={open}
          title="Delete Layer?"
        />
      ) : (
        <Dialog onOpenChange={() => setClosed(true)} open={open} title="Canvas Size">
          <p>Body</p>
        </Dialog>
      )}
    </TooltipProvider>
  );
}

describe('Dialog focus restore', () => {
  it('forwards arguments and synchronous or asynchronous results without replacing them', async () => {
    const parameters = Object.freeze(Object.assign(Object.create(null) as Record<string, number>, { threshold: 20 }));
    const receipt = { documentRevisionAfter: 2 };
    const run = vi.fn((values: typeof parameters, mode: string) => ({ values, mode, receipt }));
    const wrapped = withRememberedDialogOpener(run);
    expect(wrapped(parameters, 'replace')).toEqual({ values: parameters, mode: 'replace', receipt });
    expect(run).toHaveBeenCalledWith(parameters, 'replace');
    const pending = Promise.resolve(receipt);
    expect(withRememberedDialogOpener(() => pending)()).toBe(pending);
    await expect(pending).resolves.toBe(receipt);
  });

  it('returns focus to the control that opened the dialog', async () => {
    const view = render(<OpenerHost open={false} />);
    const opener = screen.getByRole('button', { name: 'Open Canvas Size' });
    opener.focus();
    expect(document.activeElement).toBe(opener);

    view.rerender(<OpenerHost open />);
    await settle();

    view.rerender(<OpenerHost open={false} />);
    await settle();

    expect(document.activeElement).toBe(opener);
  });

  it('returns focus to the local fallback when the opener is still present but disabled', async () => {
    function Host({ open }: { open: boolean }) {
      return <TooltipProvider>
        <button type="button" disabled={open === false && !initial}>Open Review</button>
        <button id="review-fallback" type="button">Done</button>
        <Dialog onOpenChange={() => {}} open={open} title="Review"
          returnFocusFallback={() => document.getElementById('review-fallback')}>
          <p>Review the photos.</p>
        </Dialog>
      </TooltipProvider>;
    }
    let initial = true;
    const view = render(<Host open={false} />);
    screen.getByRole('button', { name: 'Open Review' }).focus();
    view.rerender(<Host open />);
    await settle();
    initial = false;
    view.rerender(<Host open={false} />);
    await settle();
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Done' }));
  });

  it.each([false, true])('resolves the completion target after the dialog exits (focus claimed: %s)', async (claimed) => {
    let connectedAtResolution: boolean | undefined;
    let surface: HTMLElement | null = null;
    const returnFocusTarget = vi.fn(() => {
      connectedAtResolution = surface!.isConnected;
      return screen.getByRole('heading', { name: 'Review Results' });
    });
    function Host({ open }: { open: boolean }) {
      return <TooltipProvider>
        <button type="button">Open Review</button>
        <button type="button">Continue</button>
        <h3 tabIndex={-1}>Review Results</h3>
        <Dialog open={open} onOpenChange={() => {}} returnFocusTarget={returnFocusTarget} showCloseButton={false} title="Review">
          <p>Review the photos.</p>
        </Dialog>
      </TooltipProvider>;
    }
    const view = render(<Host open={false} />);
    screen.getByRole('button', { name: 'Open Review' }).focus();
    view.rerender(<Host open />);
    surface = screen.getByRole('dialog', { name: 'Review' });
    expect(document.activeElement).toBe(surface);
    expect(returnFocusTarget).not.toHaveBeenCalled();

    view.rerender(<Host open={false} />);
    const next = screen.getByRole('button', { name: 'Continue' });
    if (claimed) next.focus();
    await waitFor(() => expect(returnFocusTarget).toHaveBeenCalledOnce());
    expect(connectedAtResolution).toBe(false);
    expect(document.activeElement).toBe(claimed ? next : screen.getByRole('heading', { name: 'Review Results' }));
  });

  it('lands on the canvas workspace when the opener has unmounted', async () => {
    const view = render(<OpenerHost open={false} />);
    const opener = screen.getByRole('button', { name: 'Open Canvas Size' });
    opener.focus();

    view.rerender(<OpenerHost open />);
    await settle();

    // The opener goes away while the dialog is up — a layer row, a recent file
    // or a hub card that the dialog's own action removed.
    view.rerender(<OpenerHost keepOpener={false} open={false} />);
    await settle();

    expect(document.activeElement?.id).toBe('canvas-workspace');
    expect(document.activeElement).not.toBe(document.body);
  });

  it.each([false, true])('preserves a newer focused control with ordinary closed state (ancestor: %s)', async (ancestor) => {
    const view = render(<OpenerHost open={false} />);
    screen.getByRole('button', { name: 'Open Canvas Size' }).focus();
    view.rerender(<OpenerHost open />);
    await settle();
    view.rerender(<OpenerHost open={false} />);
    const closed = document.createElement('div'), destination = document.createElement('button');
    (ancestor ? closed : destination).setAttribute('data-state', 'closed');
    closed.append(destination);
    document.body.append(closed);
    try {
      destination.focus();
      await settle();
      expect(document.activeElement).toBe(destination);
    } finally { closed.remove(); }
  });

  it('restores focus held inside a marked closing modal', async () => {
    const view = render(<OpenerHost open={false} />);
    const opener = screen.getByRole('button', { name: 'Open Canvas Size' });
    opener.focus();
    view.rerender(<OpenerHost open />);
    await settle();
    view.rerender(<OpenerHost open={false} />);
    const closing = document.createElement('div'), destination = document.createElement('button');
    closing.setAttribute('data-gimpshop-focus-layer', 'true');
    closing.setAttribute('data-state', 'closed');
    closing.append(destination);
    document.body.append(closing);
    try {
      destination.focus();
      await settle();
      expect(document.activeElement).toBe(opener);
    } finally { closing.remove(); }
  });

  it('restores through ConfirmDialog, so every host of the primitive inherits it', async () => {
    const view = render(<OpenerHost open={false} useConfirm />);
    const opener = screen.getByRole('button', { name: 'Open Canvas Size' });
    opener.focus();

    view.rerender(<OpenerHost open useConfirm />);
    await settle();

    view.rerender(<OpenerHost open={false} useConfirm />);
    await settle();

    expect(document.activeElement).toBe(opener);
  });
});

/*
 * A dialog opened from a MENU, which is a different opener problem.
 *
 * Radix focuses the menu's own `<div role="menu">`, and that node unmounts with
 * the menu, so capturing it restores to a disconnected element and falls through
 * to the canvas. `openerFor` used to answer that by asking the document for the
 * one trigger marked `[aria-expanded="true"][aria-haspopup]` — but Radix flips
 * that attribute to `false` the moment the menu closes while the content stays
 * mounted for its exit animation, so a lazily mounted dialog (Export for Web)
 * asked at exactly the wrong instant, found nothing, and kept the dying menu.
 * Escaping out of it landed on `SECTION Canvas workspace` at all four measured
 * viewports while the five eagerly mounted form dialogs returned to `BUTTON
 * File`.
 *
 * The host below reproduces that instant literally: the trigger already reports
 * `aria-expanded="false"` when the dialog opens, so only the menu's own
 * `aria-labelledby` can name the honest opener.
 */
function MenuOpenerHost({
  menuMounted = true,
  open,
}: {
  readonly menuMounted?: boolean;
  readonly open: boolean;
}) {
  const [, setClosed] = useState(false);

  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1} />
      {/* Already collapsed: the menu is closing, its content is still up. */}
      <button aria-expanded="false" aria-haspopup="menu" id="file-menu-trigger" type="button">
        File
      </button>
      {menuMounted ? (
        <div aria-labelledby="file-menu-trigger" id="file-menu-content" role="menu" tabIndex={-1}>
          <button role="menuitem" type="button">
            Export for Web…
          </button>
        </div>
      ) : null}
      <Dialog onOpenChange={() => setClosed(true)} open={open} title="Export for Web">
        <p>Body</p>
      </Dialog>
    </TooltipProvider>
  );
}

describe('Dialog focus restore from a menu', () => {
  it('returns focus to the menu trigger the closing menu names, not to the canvas', async () => {
    const view = render(<MenuOpenerHost open={false} />);
    const menu = document.getElementById('file-menu-content');

    expect(menu).not.toBeNull();
    menu?.focus();
    expect(document.activeElement).toBe(menu);

    // The dialog mounts while focus is still inside the dying menu.
    view.rerender(<MenuOpenerHost open />);
    await settle();

    // The menu finishes its exit animation and unmounts under the dialog.
    view.rerender(<MenuOpenerHost menuMounted={false} open />);
    await settle();

    view.rerender(<MenuOpenerHost menuMounted={false} open={false} />);
    await settle();

    expect(document.activeElement?.id).toBe('file-menu-trigger');
    expect(document.activeElement?.id).not.toBe('canvas-workspace');
  });

  it('does not answer with a submenu trigger, which unmounts with its own parent', async () => {
    // A submenu's content is labelled by an item INSIDE the parent menu. That
    // item dies with the menu, so naming it would reintroduce the same defect
    // one level down; the fall-through keeps the surviving outer trigger.
    function SubmenuHost({ open }: { readonly open: boolean }) {
      const [, setClosed] = useState(false);

      return (
        <TooltipProvider>
          <div id="canvas-workspace" tabIndex={-1} />
          <button aria-expanded="true" aria-haspopup="menu" id="layer-menu-trigger" type="button">
            Layer
          </button>
          <div aria-labelledby="layer-menu-trigger" role="menu">
            <button id="transform-item" role="menuitem" type="button">
              Transform
            </button>
            <div aria-labelledby="transform-item" id="transform-submenu" role="menu" tabIndex={-1}>
              <button role="menuitem" type="button">
                Rotate 90° CW
              </button>
            </div>
          </div>
          <Dialog onOpenChange={() => setClosed(true)} open={open} title="Rotate">
            <p>Body</p>
          </Dialog>
        </TooltipProvider>
      );
    }

    const view = render(<SubmenuHost open={false} />);
    document.getElementById('transform-submenu')?.focus();

    view.rerender(<SubmenuHost open />);
    await settle();

    view.rerender(<SubmenuHost open={false} />);
    await settle();

    expect(document.activeElement?.id).toBe('layer-menu-trigger');
  });
});


/*
 * A LAZY dialog opened from a menu, which is the same problem one beat later.
 *
 * `MenuOpenerHost` above still has the dying menu mounted when the dialog mounts,
 * so `aria-labelledby` can name the trigger. Preferences does not: it is one of the
 * `menuBarDialogs` chunk (`MenuBar.tsx`), so its first open awaits an `import()`
 * and the menu is gone — unmounted, trigger back to `aria-expanded="false"` —
 * before the dialog ever commits. Nothing in the document names the opener at that
 * point, `openerFor` keeps `<body>`, and Escape landed on the canvas workspace.
 *
 * `rememberDialogOpener` is the answer: MenuBar calls it inside the item's own
 * handler, while the menu is still open. These cases pin that the slot is honoured,
 * that it is consumed exactly once, and that it expires rather than leaking into an
 * unrelated dialog opened later without a menu.
 */
function LazyMenuDialogHost({ open }: { readonly open: boolean }) {
  const [, setClosed] = useState(false);

  return (
    <TooltipProvider>
      <div id="canvas-workspace" tabIndex={-1} />
      {/* The menu closed and unmounted while the dialog chunk loaded. */}
      <button aria-expanded="false" aria-haspopup="menu" id="edit-menu-trigger" type="button">
        Edit
      </button>
      <Dialog onOpenChange={() => setClosed(true)} open={open} title="Preferences">
        <p>Body</p>
      </Dialog>
    </TooltipProvider>
  );
}

describe('Dialog focus restore for a lazily mounted menu dialog', () => {
  afterEach(() => {
    rememberDialogOpener(null);
  });

  it('returns focus to the menu trigger recorded at open intent, not to the canvas', async () => {
    const view = render(<LazyMenuDialogHost open={false} />);
    const trigger = document.getElementById('edit-menu-trigger');

    expect(trigger).not.toBeNull();
    // What MenuBar does inside the `Preferences…` item's own handler, while the
    // menu is still open and its trigger still expanded.
    rememberDialogOpener(trigger);

    // The chunk resolves some frames later; by now focus is nowhere in particular.
    (document.activeElement as HTMLElement | null)?.blur();
    view.rerender(<LazyMenuDialogHost open />);
    await settle();

    view.rerender(<LazyMenuDialogHost open={false} />);
    await settle();

    expect(document.activeElement?.id).toBe('edit-menu-trigger');
    expect(document.activeElement?.id).not.toBe('canvas-workspace');
  });

  it('keeps the opener through the StrictMode remount a dialog that mounts open performs', async () => {
    /*
     * Every lazy dialog MOUNTS open: its chunk resolves and it commits with
     * `open` already true. The dev build then runs setup → cleanup → setup on it,
     * and the cleanup is this hook's unmount restore — so the opener was captured,
     * discarded by that cleanup, and never recaptured, because the second setup saw
     * no `open` transition. The first `Edit › Preferences` of a session landed on the
     * canvas for that reason alone; the second open, no longer a mount, was correct.
     */
    const trigger = document.createElement('button');
    trigger.type = 'button';
    trigger.id = 'strict-menu-trigger';
    document.body.append(trigger);

    try {
      rememberDialogOpener(trigger);

      const view = render(
        <StrictMode>
          <LazyMenuDialogHost open />
        </StrictMode>,
      );
      await settle();

      view.rerender(
        <StrictMode>
          <LazyMenuDialogHost open={false} />
        </StrictMode>,
      );
      await settle();

      expect(document.activeElement).toBe(trigger);
    } finally {
      trigger.remove();
    }
  });

  it('does not lend the recorded trigger to a second dialog opened without a menu', async () => {
    const first = render(<LazyMenuDialogHost open={false} />);
    const trigger = document.getElementById('edit-menu-trigger');

    rememberDialogOpener(trigger);
    first.rerender(<LazyMenuDialogHost open />);
    await settle();
    first.rerender(<LazyMenuDialogHost open={false} />);
    await settle();
    cleanup();

    expect(trigger?.isConnected).toBe(false);

    // The command palette opens the same dialog: no menu was ever expanded, so the
    // slot is empty and the ordinary opener rules apply.
    const view = render(<OpenerHost open={false} />);
    const opener = screen.getByRole('button', { name: 'Open Canvas Size' });
    opener.focus();

    view.rerender(<OpenerHost open />);
    await settle();
    view.rerender(<OpenerHost open={false} />);
    await settle();

    expect(document.activeElement).toBe(opener);
  });

  it('never answers with <body>, which is what holds focus when a lazy dialog first commits', async () => {
    /*
     * A dialog that mounts open is committed before anything has focus, so the
     * opener query runs with `document.activeElement === document.body`. `<body>`
     * is not an opener — it is the dropped-focus state this hook exists to prevent —
     * and treating it as one made the restore focus `<body>` deliberately and skip
     * the canvas fallback. Measured on `Preferences` opened from the command
     * palette: it landed on `BODY` where it must reach a real element.
     */
    function BodyOpenerHost({ open }: { readonly open: boolean }) {
      const [, setClosed] = useState(false);

      return (
        <TooltipProvider>
          <div id="canvas-workspace" tabIndex={-1} />
          <Dialog onOpenChange={() => setClosed(true)} open={open} title="Preferences">
            <p>Body</p>
          </Dialog>
        </TooltipProvider>
      );
    }

    (document.activeElement as HTMLElement | null)?.blur();
    expect(document.activeElement).toBe(document.body);

    const view = render(<BodyOpenerHost open />);
    await settle();

    view.rerender(<BodyOpenerHost open={false} />);
    await settle();

    expect(document.activeElement).not.toBe(document.body);
    expect(document.activeElement?.id).toBe('canvas-workspace');
  });

  it('clears the slot when the opener is not an element, which is what a palette run records', async () => {
    render(<LazyMenuDialogHost open={false} />);
    rememberDialogOpener(document.getElementById('edit-menu-trigger'));
    // `withRememberedDialogOpener` runs for palette invocations too; with no menu
    // expanded its query returns null, and that must empty the slot rather than
    // leave the previous menu's trigger sitting in it.
    rememberDialogOpener(null);
    cleanup();

    const view = render(<OpenerHost open={false} />);
    const opener = screen.getByRole('button', { name: 'Open Canvas Size' });
    opener.focus();

    view.rerender(<OpenerHost open />);
    await settle();
    view.rerender(<OpenerHost open={false} />);
    await settle();

    expect(document.activeElement).toBe(opener);
  });
});
