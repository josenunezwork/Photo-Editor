import { describe, expect, it, vi } from 'vitest';

import { clearRecoveryCheckpointAfterCompletedAction } from './recoveryCheckpointCleanup';

describe('clearRecoveryCheckpointAfterCompletedAction', () => {
  it('reports a retry after a failed deletion without changing the completed document action', async () => {
    const clear = vi.fn().mockResolvedValueOnce(false).mockResolvedValueOnce(true);
    let retry: (() => void) | undefined;
    const reportFailure = vi.fn((nextRetry: () => void) => { retry = nextRetry; });

    await expect(clearRecoveryCheckpointAfterCompletedAction('saved-tab', clear, reportFailure)).resolves.toBe(false);
    expect(reportFailure).toHaveBeenCalledTimes(1);
    expect(clear).toHaveBeenCalledWith('saved-tab');

    retry?.();
    await vi.waitFor(() => expect(clear).toHaveBeenCalledTimes(2));
    expect(reportFailure).toHaveBeenCalledTimes(1);
  });

  it('does not offer a retry when cleanup succeeds', async () => {
    const reportFailure = vi.fn();

    await expect(clearRecoveryCheckpointAfterCompletedAction('closed-tab', async () => true, reportFailure)).resolves.toBe(true);
    expect(reportFailure).not.toHaveBeenCalled();
  });
});
