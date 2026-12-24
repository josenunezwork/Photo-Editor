// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { LibraryProject } from '@/lib/library/types';
import type { RecoveryInventoryReadResult, RecoveryProjectLink, StoredSession } from '@/lib/platform/sessionRecovery';
import { createDocument } from '@/model/Document';
import { createRasterLayer } from '@/model/Layer';
import { EMPTY_SAVED_SELECTIONS } from '@/model/SavedSelection';

const readRecoveryInventory = vi.fn<() => Promise<RecoveryInventoryReadResult>>();
vi.mock('@/lib/platform/sessionRecovery', async (importOriginal) => ({
  ...await importOriginal<typeof import('@/lib/platform/sessionRecovery')>(),
  readRecoveryInventory: () => readRecoveryInventory(),
}));

const { saveTiledRecoverySession, loadRecoverySession } = await import('@/lib/platform/sessionRecovery');
const { useRecoveryReview } = await import('./useRecoveryReview');
const { useEditorStore } = await import('@/state/editorStore');
const { useDocumentTabsStore } = await import('@/state/documentTabsStore');
const { useLibraryStore } = await import('@/state/libraryStore');
const { recoveryCopyNewerThanSave } = await import('@/ui/canvas/recoverySessionNewer');
const { RECOVERY_STARTUP_NOTICE_COPY } = await import('@/ui/canvas/recoverySessionCopy');

// The newer-than-saved line reads the Library: only for a live review request, and it follows the
// Library while the startup notice is on screen.
const CREATED = 1_700_000_000_000;
const LINK: RecoveryProjectLink = { projectId: 'project-a', refId: 'ref-photo', projectCreatedAt: CREATED,
  head: { tileDocumentId: 'tile-v1', revisionAtAdd: 1 } };
// The sentence the notice appends for a newer copy, derived from the copy the code uses so it cannot drift.
const NEWER = RECOVERY_STARTUP_NOTICE_COPY.single('x', '5 min ago', true)
  .slice(RECOVERY_STARTUP_NOTICE_COPY.single('x', '5 min ago').length).trim();

function project(): LibraryProject {
  return { id: 'project-a', name: 'Spring', createdAt: CREATED, updatedAt: CREATED,
    documents: [{ id: 'ref-photo', source: { kind: 'snapshot', tileDocumentId: 'tile-v1' }, revisionAtAdd: 1 }] } as unknown as LibraryProject;
}

async function linkedCopy(tabId: string): Promise<StoredSession> {
  const layer = createRasterLayer({ name: 'Pixels', width: 1, height: 1 });
  const base = createDocument({ name: 'Honey jar', width: 1, height: 1, layers: [layer] });
  await saveTiledRecoverySession({
    document: { ...base, revision: base.revision + 1 }, savedSelections: EMPTY_SAVED_SELECTIONS, tabId,
    viewport: { zoom: 1, panX: 0, panY: 0 },
    readLayerPixels: () => ({ width: 1, height: 1, data: new Uint8Array([10, 20, 30, 255]) }),
    readMaskPixels: () => null, projectLink: LINK,
  });
  const session = await loadRecoverySession(tabId);
  if (!session) throw new Error('no checkpoint');
  return session;
}

const settle = () => act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

describe('recovery review: newer-than-saved line and the Library', () => {
  beforeEach(() => {
    vi.stubGlobal('indexedDB', new IDBFactory());
    vi.stubGlobal('IDBKeyRange', IDBKeyRange);
    readRecoveryInventory.mockReset();
    window.sessionStorage.clear();
    useEditorStore.setState({ document: null, hubOpen: true });
    useDocumentTabsStore.getState().publish([], null);
  });
  afterEach(() => {
    cleanup();
    vi.unstubAllGlobals();
  });

  it('an unmounted startup read never hydrates the Library', async () => {
    const session = await linkedCopy('tab-unmounted');
    let resolveRead!: (value: RecoveryInventoryReadResult) => void;
    readRecoveryInventory.mockReturnValue(new Promise((resolve) => { resolveRead = resolve; }));
    const hydrateLibrary = vi.fn(async () => true);
    useLibraryStore.setState({ hydrated: false, projects: [], hydrateLibrary });
    const { unmount } = renderHook(() => useRecoveryReview(vi.fn()));
    await waitFor(() => expect(readRecoveryInventory).toHaveBeenCalledTimes(1));
    unmount();
    resolveRead({ status: 'read', sessions: [session] });
    await settle();
    expect(hydrateLibrary).not.toHaveBeenCalled();
  });

  it('a review closed while reading never hydrates the Library', async () => {
    const session = await linkedCopy('tab-closed');
    readRecoveryInventory.mockResolvedValueOnce({ status: 'read', sessions: [] });
    const hydrateLibrary = vi.fn(async () => true);
    useLibraryStore.setState({ hydrated: false, projects: [], hydrateLibrary });
    const { result } = renderHook(() => useRecoveryReview(vi.fn()));
    await settle();
    let resolveRead!: (value: RecoveryInventoryReadResult) => void;
    readRecoveryInventory.mockReturnValueOnce(new Promise((resolve) => { resolveRead = resolve; }));
    act(() => { result.current.review(); });
    act(() => { result.current.close(); });
    resolveRead({ status: 'read', sessions: [session] });
    await settle();
    expect(hydrateLibrary).not.toHaveBeenCalled();
  });

  it('the startup notice drops the line when the project leaves the Library without a reload', async () => {
    const session = await linkedCopy('tab-live');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session] });
    useLibraryStore.setState({ hydrated: true, projects: [project()], hydrateLibrary: vi.fn(async () => true) });
    const { result } = renderHook(() => useRecoveryReview(vi.fn()));
    await waitFor(() => expect(result.current.startupNotice?.message).toContain(NEWER));
    act(() => { useLibraryStore.setState({ projects: [] }); });
    await waitFor(() => expect(result.current.startupNotice?.message).not.toContain(NEWER));
    expect(result.current.startupNotice?.message).toContain('Honey jar');
  });

  it('stops following the Library after close() and after a direct restore from the notice', async () => {
    const closed = await linkedCopy('tab-close-watch');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [closed] });
    useLibraryStore.setState({ hydrated: true, projects: [project()], hydrateLibrary: vi.fn(async () => true) });
    const first = renderHook(() => useRecoveryReview(vi.fn()));
    await waitFor(() => expect(first.result.current.startupNotice?.message).toContain(NEWER));
    act(() => { first.result.current.close(); });
    act(() => { useLibraryStore.setState({ projects: [] }); });
    await settle();
    expect(recoveryCopyNewerThanSave(closed)).toBe(true);
    first.unmount();

    const restored = await linkedCopy('tab-restore-watch');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [restored] });
    useLibraryStore.setState({ projects: [project()] });
    const restoreSessions = vi.fn(async () => ({ retained: [], unattempted: [], notice: null }));
    const second = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(second.result.current.startupNotice?.message).toContain(NEWER));
    act(() => { second.result.current.startupNotice?.onRestore(); });
    await settle();
    expect(restoreSessions).toHaveBeenCalledTimes(1);
    act(() => { useLibraryStore.setState({ projects: [] }); });
    await settle();
    expect(recoveryCopyNewerThanSave(restored)).toBe(true);
  });

  it('a declined direct restore keeps the notice following the Library', async () => {
    const session = await linkedCopy('tab-declined-watch');
    readRecoveryInventory.mockResolvedValue({ status: 'read', sessions: [session] });
    useLibraryStore.setState({ hydrated: true, projects: [project()], hydrateLibrary: vi.fn(async () => true) });
    const restoreSessions = vi.fn(async () => ({ retained: [session], unattempted: [], notice: 'not confirmed' }));
    const { result } = renderHook(() => useRecoveryReview(restoreSessions));
    await waitFor(() => expect(result.current.startupNotice?.message).toContain(NEWER));
    act(() => { result.current.startupNotice?.onRestore(); });
    await waitFor(() => expect(result.current.phase).toBe('ready'));
    expect(restoreSessions).toHaveBeenCalledTimes(1);
    expect(result.current.startupNotice?.message).toContain(NEWER);
    act(() => { useLibraryStore.setState({ projects: [] }); });
    await settle();
    expect(result.current.startupNotice?.message).not.toContain(NEWER);
    expect(result.current.startupNotice?.message).toContain('Honey jar');
  });
});
