// @vitest-environment jsdom
//
// On a Mac, Escape is Cancel. A confirmation (Delete Project, Delete Preset)
// cancels on Escape while it is idle, but never while its action is running —
// including a reopened visit whose earlier confirm is still in flight — and an
// outside click still does nothing.
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONFIRM_DIALOG_BUSY_LABEL, ConfirmDialog } from './ConfirmDialog';
import { Dialog } from './Dialog';
import { TooltipProvider } from './Tooltip';

afterEach(cleanup);

function deferred() {
  let resolve!: () => void;
  let reject!: (reason: unknown) => void;
  const promise = new Promise<void>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, reject, resolve };
}

function pressEscape() {
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
}

// Radix attaches its outside-pointer listener on a timer after mounting.
async function pointerDownOutside() {
  await act(async () => {
    await new Promise((resolve) => setTimeout(resolve, 0));
  });
  fireEvent.pointerDown(document.body);
}

const baseProps = { body: 'Delete the project?', confirmLabel: 'Delete', title: 'Delete Project' };

describe('ConfirmDialog Escape', () => {
  it('cancels an idle confirmation once and never confirms', () => {
    const onConfirm = vi.fn();
    const onOpenChange = vi.fn();
    render(<ConfirmDialog {...baseProps} onConfirm={onConfirm} onOpenChange={onOpenChange} open />);
    pressEscape();
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).not.toHaveBeenCalled();
  });

  it('does not close while a confirm is pending, and closes once it resolves', async () => {
    const pending = deferred();
    const onOpenChange = vi.fn();
    render(<ConfirmDialog {...baseProps} onConfirm={() => pending.promise} onOpenChange={onOpenChange} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(screen.getByRole('button', { name: CONFIRM_DIALOG_BUSY_LABEL })).toBeTruthy();
    pressEscape();
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('ignores Escape on a reopened visit until the earlier confirm settles', async () => {
    const first = deferred();
    const onConfirm = vi.fn(() => first.promise);
    const onOpenChange = vi.fn();
    const props = { ...baseProps, onConfirm, onOpenChange };
    const { rerender } = render(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);
    expect(screen.getByRole('button', { name: CONFIRM_DIALOG_BUSY_LABEL })).toBeTruthy();
    pressEscape();
    expect(onOpenChange).not.toHaveBeenCalled();

    await act(async () => {
      first.resolve();
      await first.promise;
    });
    // Visit 1's settlement does not close visit 2 (visit fence), but frees Escape.
    expect(onOpenChange).not.toHaveBeenCalled();
    pressEscape();
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(onConfirm).toHaveBeenCalledOnce();
  });

  it('cancels after a rejected confirm, with focus on Confirm', async () => {
    const onOpenChange = vi.fn();
    render(
      <ConfirmDialog
        {...baseProps}
        onConfirm={vi.fn().mockRejectedValue(new Error('nope'))}
        onOpenChange={onOpenChange}
        open
      />,
    );
    const confirm = screen.getByRole('button', { name: 'Delete' });
    // A real click focuses the button; fireEvent.click does not.
    confirm.focus();
    fireEvent.click(confirm);
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(confirm);
    pressEscape();
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('still ignores an outside pointer-down', async () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog {...baseProps} onConfirm={vi.fn()} onOpenChange={onOpenChange} open />);
    await pointerDownOutside();
    expect(onOpenChange).not.toHaveBeenCalled();
  });
});

describe('Dialog without escapeDismissable', () => {
  for (const dismissable of [true, false]) {
    it(`Escape and outside click both follow dismissable=${dismissable}`, async () => {
      const onOpenChange = vi.fn();
      render(
        <TooltipProvider>
          <Dialog dismissable={dismissable} onOpenChange={onOpenChange} open title="Plain">
            <button type="button">Inside</button>
          </Dialog>
        </TooltipProvider>,
      );
      pressEscape();
      expect(onOpenChange).toHaveBeenCalledTimes(dismissable ? 1 : 0);
      onOpenChange.mockClear();
      await pointerDownOutside();
      expect(onOpenChange).toHaveBeenCalledTimes(dismissable ? 1 : 0);
    });
  }
});
