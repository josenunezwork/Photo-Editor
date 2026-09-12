import { describe, expect, it, vi } from 'vitest';

import { discardRecoverySessionCheckpoints } from './recoverySessionDiscard';

describe('discardRecoverySessionCheckpoints', () => {
  it('keeps only checkpoints whose persistent delete failed, including a rejected delete', async () => {
    const clearSession = vi.fn(async (tabId: string) => {
      if (tabId === 'failed') return false;
      if (tabId === 'rejected') throw new Error('IndexedDB closed');
      return true;
    });
    const sessions = [{ tabId: 'cleared' }, { tabId: 'failed' }, { tabId: 'rejected' }];

    await expect(discardRecoverySessionCheckpoints(sessions, clearSession)).resolves.toEqual({
      discarded: [sessions[0]],
      retained: [sessions[1], sessions[2]],
    });
    expect(clearSession).toHaveBeenCalledTimes(3);
  });

  it('waits for every delete before reporting a successful discard', async () => {
    let resolveClear: ((cleared: boolean) => void) | undefined;
    const clearSession = vi.fn(() => new Promise<boolean>((resolve) => { resolveClear = resolve; }));
    const pending = discardRecoverySessionCheckpoints([{ tabId: 'pending' }], clearSession);

    let settled = false;
    void pending.then(() => { settled = true; });
    await Promise.resolve();
    expect(settled).toBe(false);

    resolveClear?.(true);
    await expect(pending).resolves.toEqual({ discarded: [{ tabId: 'pending' }], retained: [] });
  });

  it('reports all-failed and all-success batches without dropping any row prematurely', async () => {
    const sessions = [{ tabId: 'first' }, { tabId: 'second' }];

    await expect(discardRecoverySessionCheckpoints(sessions, async () => false)).resolves.toEqual({
      discarded: [],
      retained: sessions,
    });
    await expect(discardRecoverySessionCheckpoints(sessions, async () => true)).resolves.toEqual({
      discarded: sessions,
      retained: [],
    });
  });

  it('makes a retry operate only on the previously retained checkpoint', async () => {
    const firstClear = vi.fn(async (tabId: string) => tabId === 'cleared');
    const sessions = [{ tabId: 'cleared' }, { tabId: 'retry' }];
    const first = await discardRecoverySessionCheckpoints(sessions, firstClear);
    const retryClear = vi.fn(async () => true);

    await expect(discardRecoverySessionCheckpoints(first.retained, retryClear)).resolves.toEqual({
      discarded: [{ tabId: 'retry' }],
      retained: [],
    });
    expect(retryClear).toHaveBeenCalledWith('retry');
    expect(retryClear).toHaveBeenCalledTimes(1);
  });
});
