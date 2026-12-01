// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { readRecoveryDeparture, recordRecoveryDeparture } from '@/lib/platform/recoveryDeparture';
import {
  isTiledRecoverySession,
  loadRecoverySession,
  saveTiledRecoverySession,
  type StoredTiledSession,
} from '@/lib/platform/sessionRecovery';
import { createDocument, type Document } from '@/model/Document';
import { useDocumentTabsStore } from '@/state/documentTabsStore';
import { useEditorStore } from '@/state/editorStore';
import { useRecoveryReview } from '@/ui/canvas/hooks/useRecoveryReview';

/** Startup only tells (a notice, no review); the review opens when asked, as from the notice or the Hub. */
async function openReview(result: { current: ReturnType<typeof useRecoveryReview> }, rows: number) {
  await waitFor(() => expect(result.current.startupNotice).not.toBeNull());
  expect(result.current.open).toBe(false);
  act(() => { result.current.review(); });
  await waitFor(() => expect(result.current.open && result.current.phase === 'ready' && result.current.rows.length === rows).toBe(true));
}

async function saveOffer(tabId: string, document: Document): Promise<StoredTiledSession> {
  await expect(saveTiledRecoverySession({
    document, tabId, viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => null, readMaskPixels: () => null,
  })).resolves.toMatchObject({ status: 'saved' });
  const session = await loadRecoverySession(tabId);
  if (!session || !isTiledRecoverySession(session)) throw new Error('Missing saved tiled offer');
  return session;
}

const noRestore = async () => { throw new Error('Deletion review must not invoke restoration'); };

describe('exact recovery deletion review ownership', () => {
  beforeEach(() => {
    window.sessionStorage.clear();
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

  it('requires confirmation, preserves cancelled selection, and deletes only the selected reviewed checkpoint', async () => {
    const selected = await saveOffer('selected', createDocument({ name: 'Chosen', width: 2, height: 2 }));
    const untouched = await saveOffer('untouched', createDocument({ name: 'Unchosen', width: 2, height: 2 }));
    recordRecoveryDeparture([[selected.tabId, []], [untouched.tabId, []]]);
    const { result } = renderHook(() => useRecoveryReview(noRestore));
    await openReview(result, 2);
    const key = result.current.rows.find((row) => row.summary.includes(selected.name))!.key;
    act(() => { result.current.select([key]); });
    act(() => { result.current.reviewDeletion(); });
    expect(result.current.deletion?.rows.map((row) => row.key)).toEqual([key]);
    expect(result.current.deletion?.rows[0]?.witness?.checkpointId).toBe(selected.checkpointId);
    await expect(loadRecoverySession(selected.tabId)).resolves.toEqual(selected);
    await expect(loadRecoverySession(untouched.tabId)).resolves.toEqual(untouched);
    act(() => { result.current.leaveDeletion(); });
    expect(result.current.deletion).toBeUndefined();
    expect(result.current.rows.filter((row) => row.selected).map((row) => row.key)).toEqual([key]);
    await expect(loadRecoverySession(selected.tabId)).resolves.toEqual(selected);
    expect([...readRecoveryDeparture().keys()]).toEqual([selected.tabId, untouched.tabId]);

    act(() => { result.current.reviewAllDeletion(); });
    expect(result.current.deletion?.rows).toHaveLength(2);
    act(() => { result.current.leaveDeletion(); });
    expect(result.current.rows.filter((row) => row.selected).map((row) => row.key)).toEqual([key]);
    act(() => { result.current.reviewDeletion(); });
    act(() => { result.current.confirmDeletion(); });
    await waitFor(() => expect(result.current.deletion?.rows[0]?.outcome).toBe('cleared'));
    expect(result.current.rows.map((row) => row.summary)).toEqual([expect.stringContaining(untouched.name)]);
    await expect(loadRecoverySession(selected.tabId)).resolves.toBeNull();
    await expect(loadRecoverySession(untouched.tabId)).resolves.toEqual(untouched);
    expect([...readRecoveryDeparture().keys()]).toEqual([untouched.tabId]);
  });

  it('keeps the originally reviewed witness when storage changes before confirmation', async () => {
    const document = createDocument({ name: 'Original', width: 2, height: 2 });
    const offered = await saveOffer('replace-after-review', document);
    recordRecoveryDeparture([[offered.tabId, []]]);
    const { result } = renderHook(() => useRecoveryReview(noRestore));
    await openReview(result, 1);
    act(() => { result.current.reviewAllDeletion(); });
    const witness = result.current.deletion?.rows[0]?.witness;
    const replacement = await saveOffer(offered.tabId, { ...document, name: 'Replacement', revision: document.revision + 1 });
    expect(replacement.checkpointId).not.toBe(witness?.checkpointId);
    act(() => { result.current.confirmDeletion(); });
    await waitFor(() => expect(result.current.deletion?.rows[0]?.outcome).toBe('superseded'));
    expect(result.current.deletion?.rows[0]?.witness).toBe(witness);
    expect(result.current.rows).toHaveLength(1);
    expect(result.current.rows[0]?.summary).toContain(offered.name);
    await expect(loadRecoverySession(offered.tabId)).resolves.toEqual(replacement);
    expect(readRecoveryDeparture().has(offered.tabId)).toBe(true);
  });

  it('a stale confirmation cannot delete a checkpoint after its review is cancelled', async () => {
    const offered = await saveOffer('cancelled', createDocument({ name: 'Cancelled review', width: 2, height: 2 }));
    const { result } = renderHook(() => useRecoveryReview(noRestore));
    await openReview(result, 1);
    act(() => { result.current.reviewAllDeletion(); });
    const staleConfirm = result.current.confirmDeletion;
    act(() => { result.current.leaveDeletion(); });
    await act(async () => { staleConfirm(); });
    expect(result.current.phase).toBe('ready');
    expect(result.current.deletion).toBeUndefined();
    await expect(loadRecoverySession(offered.tabId)).resolves.toEqual(offered);
    act(() => { result.current.reviewAllDeletion(); });
    await act(async () => { staleConfirm(); });
    expect(result.current.deletion?.rows[0]?.outcome).toBe('ready');
    await expect(loadRecoverySession(offered.tabId)).resolves.toEqual(offered);
  });
});
