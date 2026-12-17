// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONFIRM_DIALOG_BUSY_LABEL, ConfirmDialog } from './ConfirmDialog';
import { CONFIRMATION_FAILED } from './confirmDialogCopy';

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

describe('ConfirmDialog visits', () => {
  it('does not carry a failed confirmation error into the next visit', async () => {
    const onOpenChange = vi.fn();
    const onConfirm = vi.fn().mockRejectedValue(new Error('kit A failed'));
    const props = { confirmLabel: 'Delete', onConfirm, onOpenChange, title: 'Delete Kit' };
    const { rerender } = render(<ConfirmDialog {...props} body="Delete kit A?" open />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect((await screen.findByRole('alert')).textContent).toBe(CONFIRMATION_FAILED);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onOpenChange).toHaveBeenCalledWith(false);
    rerender(<ConfirmDialog {...props} body="Delete kit A?" open={false} />);
    rerender(<ConfirmDialog {...props} body="Delete kit B?" open />);
    expect(screen.getByText('Delete kit B?')).toBeTruthy();
    expect(screen.queryByRole('alert')).toBeNull();
  });

  it('ignores a settlement from an earlier visit', async () => {
    const pending = deferred();
    const props = { body: 'Delete?', confirmLabel: 'Delete', onConfirm: () => pending.promise, onOpenChange: vi.fn(), title: 'Delete' };
    const { rerender } = render(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);
    await act(async () => {
      pending.reject(new Error('late'));
      await pending.promise.catch(() => undefined);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    expect(screen.getByRole('button', { name: 'Delete' })).toBeTruthy();
  });

  it('keeps keyboard focus on Confirm after a rejection', async () => {
    render(<ConfirmDialog body="Delete?" confirmLabel="Delete" onConfirm={vi.fn().mockRejectedValue(new Error('x'))} onOpenChange={vi.fn()} open title="Delete" />);
    const confirm = screen.getByRole('button', { name: 'Delete' });
    confirm.focus();
    fireEvent.click(confirm);
    await screen.findByRole('alert');
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Delete' }));
  });

  it('refocuses Confirm after a rejection when focus fell to the body', async () => {
    const pending = deferred();
    render(<ConfirmDialog body="Delete?" confirmLabel="Delete" onConfirm={() => pending.promise} onOpenChange={vi.fn()} open title="Delete" />);
    const confirm = screen.getByRole('button', { name: 'Delete' });
    fireEvent.click(confirm);
    // A browser blurs a button that becomes natively disabled; jsdom's focus
    // scope keeps it, so stand in for that blur at the moment of settlement.
    const active = vi.spyOn(document, 'activeElement', 'get').mockReturnValue(document.body);
    const focus = vi.spyOn(confirm, 'focus');
    await act(async () => {
      pending.reject(new Error('x'));
      await pending.promise.catch(() => undefined);
    });
    active.mockRestore();
    await screen.findByRole('alert');
    expect(focus).toHaveBeenCalled();
  });

  it('no-ops Confirm and Cancel while pending, marked aria-disabled', async () => {
    const pending = deferred();
    const onConfirm = vi.fn(() => pending.promise);
    const onOpenChange = vi.fn();
    render(<ConfirmDialog body="Delete?" confirmLabel="Delete" onConfirm={onConfirm} onOpenChange={onOpenChange} open title="Delete" />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    const busy = screen.getByRole('button', { name: CONFIRM_DIALOG_BUSY_LABEL });
    const cancel = screen.getByRole('button', { name: 'Cancel' });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    expect(cancel.getAttribute('aria-disabled')).toBe('true');
    expect(busy.hasAttribute('disabled')).toBe(false);
    expect(cancel.hasAttribute('disabled')).toBe(false);
    fireEvent.click(busy);
    fireEvent.click(cancel);
    expect(onConfirm).toHaveBeenCalledOnce();
    expect(onOpenChange).not.toHaveBeenCalled();
    await act(async () => {
      pending.resolve();
      await pending.promise;
    });
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('closes on a resolved confirmation', async () => {
    const onOpenChange = vi.fn();
    render(<ConfirmDialog body="Delete?" confirmLabel="Delete" onConfirm={vi.fn().mockResolvedValue(undefined)} onOpenChange={onOpenChange} open title="Delete" />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    await act(async () => undefined);
    expect(onOpenChange).toHaveBeenCalledWith(false);
    expect(screen.queryByRole('alert')).toBeNull();
  });
});
