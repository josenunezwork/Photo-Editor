import { describe, expect, it, vi } from 'vitest';

import type { StoredSession } from '@/lib/platform/sessionRecovery';
import { restoreRecoveryBatch, type RecoveryRestoreStatus } from './recoveryRestoreBatch';

function offer(tabId: string): StoredSession {
  return { tabId, name: tabId, width: 1, height: 1, layerCount: 0, savedAt: 1, archive: new Uint8Array([1]) };
}

describe('serial recovery restore scheduling', () => {
  it('finishes the issued restore after Stop and never dispatches or automatically replays the suffix', async () => {
    const sessions = [offer('first'), offer('second'), offer('third')];
    let release!: (status: 'restored') => void;
    const held = new Promise<'restored'>((resolve) => { release = resolve; });
    const restore = vi.fn(() => held);
    let continuing = true;
    const progress: RecoveryRestoreStatus[][] = [];
    const pending = restoreRecoveryBatch(sessions, restore, {
      shouldContinue: () => continuing, canPresent: () => true,
      onProgress: (statuses) => { progress.push([...statuses]); },
    });
    expect(restore).toHaveBeenCalledExactlyOnceWith(sessions[0]);
    expect(progress).toEqual([['restoring', 'waiting', 'waiting']]);
    continuing = false;
    expect(restore).toHaveBeenCalledTimes(1);
    release('restored');
    const result = await pending;
    expect(result).toEqual({ retained: [], unattempted: sessions.slice(1), statuses: ['restored', 'unattempted', 'unattempted'] });
    expect(progress).toEqual([
      ['restoring', 'waiting', 'waiting'],
      ['restored', 'waiting', 'waiting'],
      ['restored', 'unattempted', 'unattempted'],
    ]);
    expect(progress[0]).toEqual(['restoring', 'waiting', 'waiting']);
    continuing = true;
    await Promise.resolve();
    expect(restore).toHaveBeenCalledTimes(1);
  });

  it('stops dispatch after an unexpected throw and retains the issued checkpoint as unconfirmed', async () => {
    const sessions = [offer('first'), offer('second'), offer('third')];
    const restore = vi.fn(async () => { throw new Error('Native settlement unknown'); });
    const onProgress = vi.fn();
    await expect(restoreRecoveryBatch(sessions, restore, {
      shouldContinue: () => true, canPresent: () => true, onProgress,
    })).resolves.toEqual({ retained: [sessions[0]], unattempted: sessions.slice(1), statuses: ['unconfirmed', 'unattempted', 'unattempted'] });
    expect(restore).toHaveBeenCalledExactlyOnceWith(sessions[0]);
    expect(onProgress).toHaveBeenLastCalledWith(['unconfirmed', 'unattempted', 'unattempted']);
  });

  it('keeps skipped and unconfirmed outcomes distinct while the admitted batch continues', async () => {
    const sessions = [offer('open'), offer('unknown'), offer('restored')];
    const restore = vi.fn<(session: StoredSession) => Promise<'restored' | 'skipped' | 'unconfirmed'>>()
      .mockResolvedValueOnce('skipped').mockResolvedValueOnce('unconfirmed').mockResolvedValueOnce('restored');
    await expect(restoreRecoveryBatch(sessions, restore, {
      shouldContinue: () => true, canPresent: () => true, onProgress: () => undefined,
    })).resolves.toEqual({ retained: [sessions[1]], unattempted: [], statuses: ['skipped', 'unconfirmed', 'restored'] });
    expect(restore.mock.calls.map(([session]) => session)).toEqual(sessions);
  });

  it('does not issue work when the owner is already retired', async () => {
    const sessions = [offer('first'), offer('second')];
    const restore = vi.fn(async () => 'restored' as const);
    await expect(restoreRecoveryBatch(sessions, restore, {
      shouldContinue: () => false, canPresent: () => false, onProgress: () => undefined,
    })).resolves.toEqual({ retained: [], unattempted: sessions, statuses: ['unattempted', 'unattempted'] });
    expect(restore).not.toHaveBeenCalled();
  });
});
