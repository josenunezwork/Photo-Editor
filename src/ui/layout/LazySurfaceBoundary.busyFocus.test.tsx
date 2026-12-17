// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { RecoveryCheckpointResult } from '@/lib/platform/recoveryCheckpointPort';
import { LazySurfaceFailure } from './LazySurfaceBoundary';
import { LAZY_SURFACE_COPY as COPY } from './lazySurfaceCopy';

afterEach(() => { cleanup(); });

function held() {
  let settle!: (value: RecoveryCheckpointResult) => void;
  const promise = new Promise<RecoveryCheckpointResult>((resolve) => { settle = resolve; });
  return { promise, settle: (value: RecoveryCheckpointResult) => settle(value) };
}
const saved: RecoveryCheckpointResult = { ok: true, saved: 1, failed: [] };

it('keeps Reload and Try Again focusable while the opening save runs; clicks start nothing', async () => {
  const opening = held();
  const checkpoint = vi.fn(() => opening.promise);
  const reload = vi.fn(), onRetry = vi.fn();
  render(<LazySurfaceFailure name="Export" offerReload checkpoint={checkpoint} reload={reload} onRetry={onRetry} />);
  const primary = screen.getByRole<HTMLButtonElement>('button', { name: COPY.saving });
  const retry = screen.getByRole<HTMLButtonElement>('button', { name: COPY.retry });
  for (const button of [primary, retry]) {
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(button.disabled).toBe(false);
    act(() => button.focus());
    fireEvent.click(button);
    fireEvent.click(button);
    expect(document.activeElement).toBe(button);
  }
  expect(checkpoint).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
  expect(onRetry).not.toHaveBeenCalled();
  await act(async () => { opening.settle(saved); });
  await waitFor(() => expect(primary.hasAttribute('aria-disabled')).toBe(false));
  expect(retry.hasAttribute('aria-disabled')).toBe(false);
});

it('keeps Reload to Update focused through its own save; a second click saves and reloads once', async () => {
  const second = held();
  const checkpoint = vi.fn<() => Promise<RecoveryCheckpointResult>>().mockResolvedValueOnce(saved).mockImplementationOnce(() => second.promise);
  const reload = vi.fn();
  render(<LazySurfaceFailure name="Export" offerReload checkpoint={checkpoint} reload={reload} onClose={vi.fn()} />);
  const primary = await screen.findByRole<HTMLButtonElement>('button', { name: COPY.reloadToUpdate });
  act(() => primary.focus());
  fireEvent.click(primary);
  expect(primary.textContent).toBe(COPY.saving);
  expect(primary.getAttribute('aria-disabled')).toBe('true');
  expect(primary.disabled).toBe(false);
  expect(document.activeElement).toBe(primary);
  fireEvent.click(primary);
  await act(async () => { await Promise.resolve(); });
  expect(checkpoint).toHaveBeenCalledTimes(2);
  // Close is not the reload's own work: it stays available while the save runs.
  expect(screen.getByRole('button', { name: COPY.close }).hasAttribute('aria-disabled')).toBe(false);
  await act(async () => { second.settle(saved); });
  await waitFor(() => expect(reload).toHaveBeenCalledOnce());
});
