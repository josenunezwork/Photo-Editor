// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { CONFIRM_DIALOG_BUSY_LABEL, ConfirmDialog } from './ConfirmDialog';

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

describe('ConfirmDialog in-flight confirmation across visits', () => {
  it('does not start the action a second time while the first visit is still running', async () => {
    const first = deferred();
    const onConfirm = vi.fn(() => first.promise);
    const onOpenChange = vi.fn();
    const props = { body: 'Delete?', confirmLabel: 'Delete', onConfirm, onOpenChange, title: 'Delete' };
    const { rerender } = render(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);

    const busy = screen.getByRole('button', { name: CONFIRM_DIALOG_BUSY_LABEL });
    expect(busy.getAttribute('aria-disabled')).toBe('true');
    fireEvent.click(busy);
    expect(onConfirm).toHaveBeenCalledOnce();

    await act(async () => {
      first.resolve();
      await first.promise;
    });
    // Visit 1's late settlement neither closes nor errors visit 2.
    expect(onOpenChange).not.toHaveBeenCalled();
    expect(screen.queryByRole('alert')).toBeNull();

    const second = deferred();
    onConfirm.mockImplementation(() => second.promise);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
    await act(async () => {
      second.resolve();
      await second.promise;
    });
    expect(onOpenChange).toHaveBeenCalledOnce();
    expect(onOpenChange).toHaveBeenCalledWith(false);
  });

  it('frees the reopened visit after the first visit fails, without showing its error', async () => {
    const first = deferred();
    const onConfirm = vi.fn(() => first.promise);
    const props = { body: 'Delete?', confirmLabel: 'Delete', onConfirm, onOpenChange: vi.fn(), title: 'Delete' };
    const { rerender } = render(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    rerender(<ConfirmDialog {...props} open={false} />);
    rerender(<ConfirmDialog {...props} open />);
    fireEvent.click(screen.getByRole('button', { name: CONFIRM_DIALOG_BUSY_LABEL }));
    expect(onConfirm).toHaveBeenCalledOnce();
    await act(async () => {
      first.reject(new Error('late'));
      await first.promise.catch(() => undefined);
    });
    expect(screen.queryByRole('alert')).toBeNull();
    onConfirm.mockResolvedValue(undefined);
    fireEvent.click(screen.getByRole('button', { name: 'Delete' }));
    expect(onConfirm).toHaveBeenCalledTimes(2);
  });
});
