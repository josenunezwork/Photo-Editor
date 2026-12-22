// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createEmptyDocumentTab } from '@/lib/document/documentTabs';
import { loadRecoverySession, readRecoveryInventory, saveTiledRecoverySession, type StoredSession } from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useRecoveryReview } from '@/ui/canvas/hooks/useRecoveryReview';
import { restoreRecoveryBatch, type RecoveryRestoreBatchControls } from './recoveryRestoreBatch';
import { recoveryRestoreBatchSummary } from './recoverySessionCopy';

/** Startup only tells (a notice, no review); the review opens when asked, as from the notice or the Hub. */
async function openReview(result: { current: ReturnType<typeof useRecoveryReview> }, rows: number) {
  await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
  expect(result.current.open).toBe(false);
  act(() => { result.current.review(); });
  await waitFor(() => expect(result.current.open && result.current.phase === 'ready' && result.current.rows.length === rows).toBe(true));
}

async function seed() {
  const clock = vi.spyOn(Date, 'now');
  try {
    for (const [index, tabId] of ['first', 'second', 'third'].entries()) {
      clock.mockReturnValue(3000 - index * 1000);
      await expect(saveTiledRecoverySession({
        document: createDocument({ name: tabId, width: 1, height: 1 }),
        tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => null, readMaskPixels: () => null,
      })).resolves.toMatchObject({ status: 'saved' });
    }
  } finally {
    clock.mockRestore();
  }
  const inventory = await readRecoveryInventory();
  expect(inventory.status).toBe('read');
  if (inventory.status !== 'read') throw new Error('Recovery inventory unavailable');
  expect(inventory.sessions.map((session) => session.tabId)).toEqual(['first', 'second', 'third']);
}

describe('recovery review Stop ownership', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    useEditorStore.setState({ document: null });
    useDocumentTabsStore.getState().publish([], null);
  });
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('settles the issued step once, retains the original suffix, and requires a fresh explicit restore', async () => {
    await seed();
    let release!: (status: 'restored') => void;
    const held = new Promise<'restored'>((resolve) => { release = resolve; });
    let releaseNext!: (status: 'restored') => void;
    const nextHeld = new Promise<'restored'>((resolve) => { releaseNext = resolve; });
    const nativeRestore = vi.fn<(session: StoredSession) => Promise<'restored'>>()
      .mockImplementationOnce(() => held).mockImplementationOnce(() => nextHeld).mockResolvedValue('restored');
    const restoreSessions = vi.fn(async (sessions: StoredSession[], controls: RecoveryRestoreBatchControls) => {
      const result = await restoreRecoveryBatch(sessions, nativeRestore, controls);
      return { ...result, notice: recoveryRestoreBatchSummary(result.statuses) };
    });
    const { result, rerender } = renderHook(() => useRecoveryReview(restoreSessions));
    await openReview(result, 3);
    const originalRows = result.current.rows;
    act(() => { result.current.restore(); });
    expect(nativeRestore).toHaveBeenCalledTimes(1);
    const staleStop = result.current.stopRestore;
    act(() => { result.current.stopRestore(); });
    expect(result.current.restoreBatch).toMatchObject({ stopRequested: true, settled: false });
    act(() => { result.current.restore(); });
    expect(restoreSessions).toHaveBeenCalledTimes(1);
    await act(async () => { release('restored'); await held; });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(result.current.restoreBatch?.rows.map((row) => row.status)).toEqual(['restored', 'unattempted', 'unattempted']);
    expect(result.current.restoreBatch?.settled).toBe(true);
    expect(result.current.rows.map((row) => row.key)).toEqual(originalRows.slice(1).map((row) => row.key));
    for (const tabId of ['first', 'second', 'third']) await expect(loadRecoverySession(tabId)).resolves.not.toBeNull();
    rerender();
    act(() => { staleStop(); });
    expect(restoreSessions).toHaveBeenCalledTimes(1);
    expect(nativeRestore).toHaveBeenCalledTimes(1);

    act(() => { result.current.restore(); });
    expect(result.current.phase).toBe('restoring');
    act(() => { staleStop(); });
    expect(result.current.restoreBatch?.stopRequested).toBe(false);
    await act(async () => { releaseNext('restored'); await nextHeld; });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(restoreSessions).toHaveBeenCalledTimes(2);
    expect(nativeRestore.mock.calls.map(([session]) => session.tabId)).toEqual(['first', 'second', 'third']);
    expect(result.current.rows).toHaveLength(0);
    expect(result.current.restoreBatch?.rows.map((row) => row.status)).toEqual(['restored', 'restored', 'restored']);
  });

  it('closing review does not delete checkpoints or cancel already admitted restoration', async () => {
    await seed();
    let release!: (status: 'restored') => void;
    const held = new Promise<'restored'>((resolve) => { release = resolve; });
    const nativeRestore = vi.fn<(session: StoredSession) => Promise<'restored'>>()
      .mockImplementationOnce(() => held).mockResolvedValue('restored');
    let settled!: Promise<unknown>;
    const restoreSessions = (sessions: StoredSession[], controls: RecoveryRestoreBatchControls) => {
      const pending = restoreRecoveryBatch(sessions, nativeRestore, controls).then((batch) => ({
        ...batch, notice: recoveryRestoreBatchSummary(batch.statuses),
      }));
      settled = pending;
      return pending;
    };
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await openReview(result, 3);
    act(() => { result.current.restore(); });
    act(() => { result.current.close(); });
    expect(result.current.open).toBe(false);
    await act(async () => { release('restored'); await settled; });
    expect(nativeRestore.mock.calls.map(([session]) => session.tabId)).toEqual(['first', 'second', 'third']);
    expect(result.current.open).toBe(false);
    expect(result.current.rows).toEqual([]);
    for (const tabId of ['first', 'second', 'third']) await expect(loadRecoverySession(tabId)).resolves.not.toBeNull();
  });

  it('unmount lets the issued restore finish and retires future dispatch', async () => {
    await seed();
    let release!: (status: 'restored') => void;
    const held = new Promise<'restored'>((resolve) => { release = resolve; });
    const nativeRestore = vi.fn(() => held);
    let settled!: ReturnType<typeof restoreRecoveryBatch>;
    const restoreSessions = (sessions: StoredSession[], controls: RecoveryRestoreBatchControls) => {
      settled = restoreRecoveryBatch(sessions, nativeRestore, controls);
      return settled.then((batch) => ({ ...batch, notice: recoveryRestoreBatchSummary(batch.statuses) }));
    };
    const { result, unmount } = renderHook(() => useRecoveryReview(restoreSessions));
    await openReview(result, 3);
    act(() => { result.current.restore(); });
    unmount();
    release('restored');
    const batch = await settled;
    expect(nativeRestore).toHaveBeenCalledTimes(1);
    expect(batch.statuses).toEqual(['restored', 'unattempted', 'unattempted']);
    expect(batch.unattempted.map((session) => session.tabId)).toEqual(['second', 'third']);
  });

  it('reports one confirmed deletion once, even when the review closes while it runs, and none when nothing went', async () => {
    await seed();
    const onDeleted = vi.fn();
    const { result } = renderHook(() => useRecoveryReview(vi.fn(), undefined, onDeleted));
    await openReview(result, 3);
    act(() => { result.current.reviewAllDeletion(); });
    expect(onDeleted).not.toHaveBeenCalled();
    act(() => { result.current.confirmDeletion(); });
    act(() => { result.current.close(); });
    await waitFor(() => expect(onDeleted).toHaveBeenCalledTimes(1));
    for (const tabId of ['first', 'second', 'third']) await expect(loadRecoverySession(tabId)).resolves.toBeNull();
    await act(async () => { await Promise.resolve(); });
    expect(onDeleted).toHaveBeenCalledTimes(1);

    await seed();
    act(() => { result.current.review(); });
    await waitFor(() => expect(result.current.open && result.current.phase === 'ready' && result.current.rows.length === 3).toBe(true));
    // Every copy's document is open by now, so each deletion is refused and no room was made.
    act(() => { result.current.reviewAllDeletion(); });
    useDocumentTabsStore.getState().publish(['first', 'second', 'third'].map((id) => createEmptyDocumentTab(id)), 'first');
    act(() => { result.current.confirmDeletion(); });
    await waitFor(() => expect(result.current.deletion?.rows.every((row) => row.outcome === 'protected')).toBe(true));
    expect(onDeleted).toHaveBeenCalledTimes(1);
  });
});
