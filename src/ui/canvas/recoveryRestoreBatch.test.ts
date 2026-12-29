import { describe, expect, it, vi } from 'vitest';

import type { RecoveryInventoryReadResult, StoredSession } from '@/lib/platform/sessionRecovery';
import { createEmptyDocumentTab, MAX_DOCUMENT_TABS, type DocumentTabSession } from '@/lib/document/documentTabs';
import { recoveryCopyIsGone, recoveryRestoreRefusal, restoreRecoveryBatch, type RecoveryRestoreStatus } from './recoveryRestoreBatch';
import { recoveryRestoreBatchSummary } from './recoverySessionCopy';

const inventory = vi.hoisted(() => ({ read: vi.fn<() => Promise<RecoveryInventoryReadResult>>() }));
vi.mock('@/lib/platform/lazySessionRecovery', () => ({ readRecoveryInventory: inventory.read }));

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

  it('takes a copy for gone only when the store was read and no longer has it', async () => {
    inventory.read.mockResolvedValueOnce({ status: 'read', sessions: [offer('other')] });
    await expect(recoveryCopyIsGone(offer('taken'))).resolves.toBe(true);
    inventory.read.mockResolvedValueOnce({ status: 'read', sessions: [offer('taken')] });
    await expect(recoveryCopyIsGone(offer('taken'))).resolves.toBe(false);
    inventory.read.mockResolvedValueOnce({ status: 'unconfirmed' });
    await expect(recoveryCopyIsGone(offer('taken'))).resolves.toBe(false);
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

describe('Restore All with more copies than tabs', () => {
  const openTab = (id: string): DocumentTabSession => ({ ...createEmptyDocumentTab(id), kind: 'document' });

  it('fills the free tabs, keeps every other copy and says so', async () => {
    const tabs: DocumentTabSession[] = [];
    const sessions = Array.from({ length: MAX_DOCUMENT_TABS + 5 }, (_, index) => offer('copy-' + index.toString()));
    // The last copy's document is open already, so it is skipped rather than kept.
    tabs.push(openTab(sessions.at(-1)!.tabId!));
    const open = vi.fn((session: StoredSession) => { tabs.push(openTab(session.tabId!)); });
    const result = await restoreRecoveryBatch(sessions, async (session) => {
      const refusal = recoveryRestoreRefusal(session, tabs, tabs[0]!.id, true);
      if (refusal) return refusal;
      open(session);
      return 'restored';
    }, { shouldContinue: () => true, canPresent: () => true, onProgress: () => undefined });

    expect(open).toHaveBeenCalledTimes(MAX_DOCUMENT_TABS - 1);
    expect(result.retained).toEqual([]);
    expect(result.unattempted).toEqual(sessions.slice(MAX_DOCUMENT_TABS - 1, -1));
    expect(result.statuses.at(-1)).toBe('skipped');
    expect(recoveryRestoreBatchSummary(result.statuses)).toBe(
      '23 recovery copies restored, 1 skipped, 5 kept. Up to 24 documents can stay open at once. Save and close a tab, then restore the rest from File → Review Recovery Copies…',
    );
  });

  it('still uses the empty tab when it is the last one free', () => {
    const empty = createEmptyDocumentTab('empty');
    const tabs = [empty, ...Array.from({ length: MAX_DOCUMENT_TABS - 1 }, (_, index) => openTab('open-' + index.toString()))];
    expect(recoveryRestoreRefusal(offer('copy'), tabs, empty.id, false)).toBeNull();
    expect(recoveryRestoreRefusal(offer('copy'), tabs, 'open-0', true)).toBe('kept');
    expect(recoveryRestoreRefusal(offer('open-3'), tabs, 'open-0', true)).toBe('skipped');
  });
});
