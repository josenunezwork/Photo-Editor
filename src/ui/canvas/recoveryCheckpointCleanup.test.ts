import { describe, expect, it, vi } from 'vitest';

import { clearRecoveryCheckpointAfterCompletedAction } from './recoveryCheckpointCleanup';

describe('clearRecoveryCheckpointAfterCompletedAction', () => {
  it('reports a retry after a failed deletion without changing the completed document action', async () => {
    const clear = vi.fn().mockResolvedValueOnce({ outcome: 'failed', witness: { id: 'saved-v1' } }).mockResolvedValueOnce({ outcome: 'cleared', witness: null });
    let retry: (() => void) | undefined;
    const reportFailure = vi.fn((nextRetry: (() => void) | null) => { retry = nextRetry ?? undefined; });

    await expect(clearRecoveryCheckpointAfterCompletedAction('saved-tab', clear, reportFailure)).resolves.toBe('failed');
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledWith('saved-tab', null);

    retry?.();
    await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(2));
    expect(reportFailure).toHaveBeenCalledTimes(1);
  });

  it('does not offer a retry when cleanup succeeds', async () => {
    const reportFailure = vi.fn();

    await expect(clearRecoveryCheckpointAfterCompletedAction('closed-tab', async () => ({ outcome: 'cleared', witness: null }), reportFailure)).resolves.toBe('cleared');
    expect(reportFailure).not.toHaveBeenCalled();
  });

  it('makes a stale retry inert when a newer checkpoint has replaced its witness', async () => {
    const clear = vi.fn().mockResolvedValueOnce({ outcome: 'failed', witness: { id: 'before-save' } }).mockResolvedValueOnce({ outcome: 'superseded', witness: null });
    let retry: (() => void) | undefined;
    const reportFailure = vi.fn((nextRetry: (() => void) | null) => { retry = nextRetry ?? undefined; });

    await expect(clearRecoveryCheckpointAfterCompletedAction('saved-tab', clear, reportFailure)).resolves.toBe('failed');
    retry?.();
    await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(2));
    expect(clear).toHaveBeenLastCalledWith('saved-tab', { id: 'before-save' });
    expect(reportFailure).toHaveBeenCalledTimes(1);
  });
});
