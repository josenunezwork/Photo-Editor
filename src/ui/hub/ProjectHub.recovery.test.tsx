// @vitest-environment jsdom
import { cleanup, renderHook, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { DocumentTabSummary } from '@/lib/document/documentTabs';
import type { RecoveryInventoryReadResult, StoredSession } from '@/lib/platform/sessionRecovery';

const readRecoveryInventory = vi.fn<() => Promise<RecoveryInventoryReadResult>>();
vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform/sessionRecovery')>(),
  readRecoveryInventory: () => readRecoveryInventory(),
}));

const { useRecoveryCheckpointsWaiting } = await import('./ProjectHub');

function session(tabId: string): StoredSession {
  return { tabId, savedAt: 1 } as StoredSession;
}

function tab(id: string): DocumentTabSummary {
  return { id, title: id, kind: 'document', dirty: false, memoryBytes: 0 } as DocumentTabSummary;
}

beforeEach(() => { readRecoveryInventory.mockReset(); });
afterEach(cleanup);

describe('useRecoveryCheckpointsWaiting', () => {
  it('stays hidden when the inventory reads empty or unavailable', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [] });
    const empty = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(1));
    expect(empty.result.current).toBe(false);

    readRecoveryInventory.mockResolvedValue({ status: 'unavailable' });
    const unavailable = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(2));
    expect(unavailable.result.current).toBe(false);
  });

  it('shows when a stored checkpoint belongs to a tab that is not open, and hides once that tab is open', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session('tab-a')] });
    const hook = renderHook(({ tabs }) => useRecoveryCheckpointsWaiting(true, tabs), { initialProps: { tabs: [] as DocumentTabSummary[] } });
    await waitFor(() => expect(hook.result.current).toBe(true));

    hook.rerender({ tabs: [tab('tab-a')] });
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(2));
    await waitFor(() => expect(hook.result.current).toBe(false));
  });

  it('shows when the inventory cannot be confirmed, so a failure is never hidden', async () => {
    readRecoveryInventory.mockResolvedValue({ status: 'unconfirmed' });
    const unconfirmed = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(unconfirmed.result.current).toBe(true));
  });

  it('shows when the inventory read throws', async () => {
    readRecoveryInventory.mockImplementation(async () => { throw new Error('read failed'); });
    const thrown = renderHook(() => useRecoveryCheckpointsWaiting(true, []));
    await waitFor(() => expect(thrown.result.current).toBe(true));
  });

  it('does not read the inventory when the hub has no recovery review to offer', () => {
    const hook = renderHook(() => useRecoveryCheckpointsWaiting(false, []));
    expect(hook.result.current).toBe(false);
    expect(readRecoveryInventory).not.toHaveBeenCalled();
  });
});
