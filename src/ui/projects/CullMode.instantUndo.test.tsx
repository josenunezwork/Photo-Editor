// @vitest-environment jsdom
import { Profiler } from 'react';
import { IDBFactory } from 'fake-indexeddb';
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { loadProjectStrict, mutateProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { inProjectTurn, newestProjectChange } from '@/state/projectUndoStack';
import { PROJECT_GRID_VIEW_STORAGE_PREFIX } from './projectGridScrollState';
import { readProjectGridView, writeProjectGridView } from './projectGridViewState';
import { undoProjectGridChange } from './projectGridUndo';

vi.mock('@/lib/library/projectDocuments', () => ({ loadProjectDocumentComposite: vi.fn(async () => null) }));
const showToast = vi.fn();
vi.mock('@/ui/canvas/CanvasActionsContext', () => ({ useOptionalCanvasActions: () => ({ showToast }) }));

import { CullMode } from './CullMode';
import { cullUndoFailed, cullUndoStatus } from './cullModeCopy';
import { CULL_PREVIEW_KEYS } from './cullPreviewCopy';

Object.defineProperty(HTMLElement.prototype, 'scrollIntoView', { value: () => undefined, configurable: true });

function makeDoc(id: string, title = `Photo ${id}`, extra: Partial<LibraryDocumentRef> = {}): LibraryDocumentRef {
  return {
    id,
    title,
    width: 1000,
    height: 1000,
    layerCount: 1,
    thumbnail: null,
    source: { kind: 'placeholder', reason: 'remote-pending' },
    addedAt: 1,
    ...extra,
  };
}

function makeProject(id: string, documents: LibraryDocumentRef[]): LibraryProject {
  return { id, name: 'Catalogue 500', createdAt: 1, updatedAt: 1, documents };
}

function currentId(): string | null {
  return document.querySelector('[data-cull-film-current="true"]')?.getAttribute('data-cull-film-item') ?? null;
}

const initialLibrary = useLibraryStore.getState();

beforeEach(() => {
  vi.stubGlobal('indexedDB', new IDBFactory());
});

afterEach(() => {
  cleanup();
  showToast.mockClear();
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  useLibraryStore.setState(initialLibrary);
  localStorage.clear();
});

describe('CullMode instant marking at 500 photos and session-only Cmd+Z Undo', () => {
  it('measures instant marking at 500 photos: 0 blocking waits, 0 layout-shift banners, 1 debounced view write, and 0 extra renders over bare navigation', async () => {
    const docs = Array.from({ length: 500 }, (_, i) => makeDoc(`photo-${i}`, `Product ${i}`));
    const proj = await saveProject(makeProject('proj-500', docs));

    // Hold every IDB mark write until explicitly released so we measure the exact burst behaviour.
    const realRating = useLibraryStore.getState().setDocumentRating;
    const realFlag = useLibraryStore.getState().setDocumentFlag;
    const held: Array<() => void> = [];
    const gate = () => new Promise<void>((resolve) => { held.push(resolve); });

    const setDocumentRating = vi.fn(async (pid: string, refId: string, rating: number | null) => {
      await gate();
      return realRating(pid, refId, rating);
    });
    const setDocumentFlag = vi.fn(async (pid: string, refId: string, flag: 'pick' | 'reject' | null) => {
      await gate();
      return realFlag(pid, refId, flag);
    });

    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: {
        source: 'library',
        projectId: 'proj-500',
        initialIndex: 0,
        documentIds: docs.map((d) => d.id),
        rememberPosition: true,
      },
      setDocumentRating,
      setDocumentFlag,
    });

    const setItemSpy = vi.spyOn(localStorage, 'setItem');
    let renders = 0;
    let counting = false;

    render(
      <Profiler id="cull-500" onRender={() => { if (counting) renders += 1; }}>
        <CullMode />
      </Profiler>,
    );

    expect(currentId()).toBe('photo-0');

    // Baseline: 10 bare ArrowRight navigations (selection + preview reset + arrival highlight = 3 renders/step).
    counting = true;
    for (let i = 0; i < 10; i += 1) fireEvent.keyDown(window, { key: 'ArrowRight' });
    counting = false;
    const navBaselineRenders = renders;
    expect(currentId()).toBe('photo-10');

    // Step back to photo-0 and reset counters before measuring 10 rapid marks.
    for (let i = 0; i < 10; i += 1) fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(currentId()).toBe('photo-0');
    renders = 0;
    setItemSpy.mockClear();

    // Burst 10 rapid marks on a 500-photo project while IDB write #1 is still in flight.
    // Before Card 5: 0/10 advances before first write, 10 saving-banner mounts (layout jumps),
    // 10 synchronous localStorage writes, and extra persistencePending/queueRevision renders per mark.
    const keys = ['p', 'x', '4', 'p', 'x', '5', 'p', 'x', '3', 'p'];
    let savingBannerMounts = 0;
    counting = true;
    for (const key of keys) {
      fireEvent.keyDown(window, { key });
      if (document.querySelector('[data-cull-persistence-saving]')) {
        savingBannerMounts += 1;
      }
    }
    counting = false;
    const burstRenders = renders;

    const syncGridViewWritesDuringBurst = setItemSpy.mock.calls.filter(
      ([key]) => key === PROJECT_GRID_VIEW_STORAGE_PREFIX + 'proj-500',
    ).length;

    // After Card 5:
    // 1. All 10 marks advanced immediately before the first IDB write settled.
    expect(currentId()).toBe('photo-10');
    // 2. Zero layout-shifting saving banners mounted during the 10-mark burst.
    expect(savingBannerMounts).toBe(0);
    // 3. Zero synchronous localStorage writes during the 10-mark burst (debounced 150 ms).
    expect(syncGridViewWritesDuringBurst).toBe(0);
    // 4. Zero extra renders per mark compared to bare navigation (exact parity with ArrowRight).
    expect(burstRenders).toBeLessThanOrEqual(navBaselineRenders);

    // Wait for the single debounced cullPhotoId persistence write.
    await waitFor(() => {
      const writes = setItemSpy.mock.calls.filter(
        ([key]) => key === PROJECT_GRID_VIEW_STORAGE_PREFIX + 'proj-500',
      );
      expect(writes.length).toBe(1);
    });
    expect(readProjectGridView('proj-500').cullPhotoId).toBe('photo-10');

    // Release all 10 queued IDB writes and confirm every mark persisted accurately in order.
    while (held.length > 0 || setDocumentRating.mock.calls.length + setDocumentFlag.mock.calls.length < 10) {
      await act(async () => {
        held.shift()?.();
        await Promise.resolve();
      });
    }
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-500'))!;
      expect(stored.documents.slice(0, 10).map((d) => [d.flag ?? null, d.rating ?? null])).toEqual([
        ['pick', null],
        ['reject', null],
        [null, 4],
        ['pick', null],
        ['reject', null],
        [null, 5],
        ['pick', null],
        ['reject', null],
        [null, 3],
        ['pick', null],
      ]);
    });
  });

  it('undoes pick, reject, and rating slips made in this Cull session with Cmd+Z / Ctrl+Z, stepping back and announcing each undo', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma'), makeDoc('d', 'Delta')];
    const proj = await saveProject(makeProject('proj-undo', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-undo', initialIndex: 0, documentIds: ['a', 'b', 'c', 'd'] },
    });
    render(<CullMode />);

    // Mark Alpha (pick), Beta (reject), Gamma (4 stars) -> lands on Delta.
    await act(async () => {
      fireEvent.keyDown(window, { key: 'p' });
      fireEvent.keyDown(window, { key: 'x' });
      fireEvent.keyDown(window, { key: '4' });
    });
    expect(currentId()).toBe('d');
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-undo'))!;
      expect(stored.documents.map((d) => [d.flag ?? null, d.rating ?? null])).toEqual([
        ['pick', null], ['reject', null], [null, 4], [null, null],
      ]);
    });

    // Cmd+Z reverts Gamma's 4-star rating and steps back to Gamma.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(currentId()).toBe('c');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe('Undid the 4-star rating on “Gamma”.');
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-undo'))!;
      const inStore = useLibraryStore.getState().projects.find((p) => p.id === 'proj-undo')!;
      expect(stored.documents[2]?.rating).toBeUndefined();
      expect(inStore.documents[2]?.rating).toBeUndefined();
    });
    await act(async () => { await Promise.resolve(); });

    // Ctrl+Z reverts Beta's reject and steps back to Beta.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', ctrlKey: true }); });
    expect(currentId()).toBe('b');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe('Undid the reject on “Beta”.');
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-undo'))!;
      const inStore = useLibraryStore.getState().projects.find((p) => p.id === 'proj-undo')!;
      expect(stored.documents[1]?.flag).toBeUndefined();
      expect(inStore.documents[1]?.flag).toBeUndefined();
    });
    await act(async () => { await Promise.resolve(); });

    // Cmd+Z reverts Alpha's pick and steps back to Alpha.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(currentId()).toBe('a');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe('Undid the pick on “Alpha”.');
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-undo'))!;
      const inStore = useLibraryStore.getState().projects.find((p) => p.id === 'proj-undo')!;
      expect(stored.documents[0]?.flag).toBeUndefined();
      expect(inStore.documents[0]?.flag).toBeUndefined();
    });
  });

  it('cancels an unstarted queued mark on immediate Cmd+Z with 0 IDB writes for the cancelled slip, and undoes an in-flight mark once it settles', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')];
    const proj = await saveProject(makeProject('proj-inflight-undo', docs));
    const realFlag = useLibraryStore.getState().setDocumentFlag;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    const flagSpy = vi.fn(async (pid: string, refId: string, flag: 'pick' | 'reject' | null) => {
      if (refId === 'a') await firstGate;
      return realFlag(pid, refId, flag);
    });
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-inflight-undo', initialIndex: 0, documentIds: ['a', 'b', 'c'] },
      setDocumentFlag: flagSpy,
    });
    render(<CullMode />);

    // Press P on Alpha (in-flight) and X on Beta (queued behind Alpha) -> screen is on Gamma.
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: 'x' });
    expect(currentId()).toBe('c');
    expect(flagSpy).toHaveBeenCalledTimes(1);

    // Undo Beta while it is still queued: Beta's write is cancelled before it ever touches IDB!
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('b');

    // Undo Alpha while Alpha's write is in flight: waits for Alpha to commit, then reverts it in IDB!
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('a');

    await act(async () => { releaseFirst(); });
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-inflight-undo'))!;
      expect(stored.documents.map((d) => d.flag ?? null)).toEqual([null, null, null]);
    });
    // Beta was never written to IDB at all!
    expect(flagSpy).toHaveBeenCalledTimes(1);
    expect(flagSpy).toHaveBeenCalledWith('proj-inflight-undo', 'a', 'pick');
  });

  it('never touches pre-Cull project changes or the editor Undo stack when pressing Cmd+Z in Cull', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-scope', docs));
    useLibraryStore.setState({ hydrated: true, projects: [proj] });

    // Record a pre-Cull rating on Alpha (as if made on the project grid before opening Cull).
    await useLibraryStore.getState().setDocumentRating('proj-scope', 'a', 5);

    // Spy on the editor store's undo to guarantee Cull Cmd+Z never invokes editor Undo.
    const editorUndoSpy = vi.spyOn(useEditorStore.getState(), 'undo');

    useLibraryStore.setState({
      cullRequest: { source: 'library', projectId: 'proj-scope', initialIndex: 1, documentIds: ['a', 'b'] },
    });
    render(<CullMode />);

    // Pressing Cmd+Z with no marks made in this Cull session must do nothing.
    const event = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { window.dispatchEvent(event); });
    expect(event.defaultPrevented).toBe(true);
    expect(editorUndoSpy).not.toHaveBeenCalled();

    // Mark Beta as pick in this session, undo it, then press Cmd+Z again.
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    expect(document.querySelector('[data-cull-complete]')).not.toBeNull();
    // Cmd+Z at End-of-Cull exits End-of-Cull and undoes Beta's pick.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    expect(currentId()).toBe('b');

    // Extra Cmd+Z must NOT reach past the Cull session to undo Alpha's pre-Cull 5-star rating.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-scope'))!;
      expect(stored.documents[0]?.rating).toBe(5);
      expect(stored.documents[1]?.flag).toBeUndefined();
    });
    expect(editorUndoSpy).not.toHaveBeenCalled();
  });

  it('guards page unload while a mark is still saving and flushes all marks before Escape closes', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')];
    const proj = await saveProject(makeProject('proj-close-durability', docs));
    const realFlag = useLibraryStore.getState().setDocumentFlag;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });

    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: {
        source: 'library',
        projectId: 'proj-close-durability',
        initialIndex: 0,
        documentIds: ['a', 'b', 'c'],
        rememberPosition: true,
      },
      setDocumentFlag: async (pid, refId, flag) => {
        if (refId === 'a') await firstGate;
        return realFlag(pid, refId, flag);
      },
    });
    render(<CullMode />);

    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: 'x' });

    // beforeunload warns while marks are still draining and flushes cullPhotoId synchronously.
    const unloadDuringSave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadDuringSave);
    expect(unloadDuringSave.defaultPrevented).toBe(true);
    expect(readProjectGridView('proj-close-durability').cullPhotoId).toBe('c');

    // Escape right after marking waits for both marks to commit to IDB before closing Cull.
    fireEvent.keyDown(window, { key: 'Escape' });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();

    await act(async () => { releaseFirst(); });
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    const stored = (await loadProjectStrict('proj-close-durability'))!;
    expect(stored.documents.map((d) => d.flag ?? null)).toEqual(['pick', 'reject', null]);

    // Once saved and closed, beforeunload does not block unloading.
    const unloadAfterSave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadAfterSave);
    expect(unloadAfterSave.defaultPrevented).toBe(false);
  });

  it('keeps saving marks pressed right before Cull unmounts, and asks before the page unloads until they are stored', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')];
    const proj = await saveProject(makeProject('proj-unmount', docs));
    const realFlag = useLibraryStore.getState().setDocumentFlag;
    let releaseFirst!: () => void;
    const firstGate = new Promise<void>((resolve) => { releaseFirst = resolve; });
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-unmount', initialIndex: 0, documentIds: ['a', 'b', 'c'] },
      setDocumentFlag: async (pid, refId, flag) => {
        if (refId === 'a') await firstGate;
        return realFlag(pid, refId, flag);
      },
    });
    const view = render(<CullMode />);
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: 'x' });

    // The project is left at once: the overlay unmounts with one write running and one waiting.
    view.unmount();
    const unloadWhileSaving = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadWhileSaving);
    expect(unloadWhileSaving.defaultPrevented).toBe(true);

    await act(async () => { releaseFirst(); });
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-unmount'))!;
      expect(stored.documents.map((d) => d.flag ?? null)).toEqual(['pick', 'reject', null]);
    });
    const unloadAfterSave = new Event('beforeunload', { cancelable: true });
    window.dispatchEvent(unloadAfterSave);
    expect(unloadAfterSave.defaultPrevented).toBe(false);
    expect(showToast).not.toHaveBeenCalled();
  });

  it('reports a write that fails after Cull has gone and still saves the marks behind it', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')];
    const proj = await saveProject(makeProject('proj-unmount-fail', docs));
    const realFlag = useLibraryStore.getState().setDocumentFlag;
    let failFirst!: () => void;
    const firstGate = new Promise<void>((_resolve, reject) => { failFirst = () => reject(new Error('disk full')); });
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-unmount-fail', initialIndex: 0, documentIds: ['a', 'b', 'c'] },
      setDocumentFlag: async (pid, refId, flag) => {
        if (refId === 'a') await firstGate;
        return realFlag(pid, refId, flag);
      },
    });
    const view = render(<CullMode />);
    fireEvent.keyDown(window, { key: 'p' });
    fireEvent.keyDown(window, { key: 'x' });
    view.unmount();

    await act(async () => { failFirst(); });
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-unmount-fail'))!;
      expect(stored.documents.map((d) => d.flag ?? null)).toEqual([null, 'reject', null]);
    });
    expect(showToast).toHaveBeenCalledTimes(1);
    expect(showToast.mock.calls[0]?.[0]).toContain('Alpha');
    expect(showToast.mock.calls[0]?.[1]).toBe('error');
  });

  it('leaves a mark changed since elsewhere and says so instead of announcing a silent undo', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-changed-since', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-changed-since', initialIndex: 0, documentIds: ['a', 'b'] },
    });
    render(<CullMode />);
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-changed-since'))!.documents[0]?.flag).toBe('pick');
    });

    // Another tab rejects Alpha after this tab picked it.
    await mutateProject('proj-changed-since', (stored) => ({
      ...stored,
      updatedAt: stored.updatedAt + 1,
      documents: stored.documents.map((d) => (d.id === 'a' ? { ...d, flag: 'reject' as const } : d)),
    }), 'not-the-person');

    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    await waitFor(() => expect(showToast).toHaveBeenCalledTimes(1));
    expect(showToast.mock.calls[0]?.[1]).toBe('error');
    expect((await loadProjectStrict('proj-changed-since'))!.documents[0]?.flag).toBe('reject');
  });

  it('leaves Cmd+Z to a text field and to a dialog open above Cull', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-text-undo', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-text-undo', initialIndex: 0, documentIds: ['a', 'b'] },
    });
    render(<CullMode />);
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-text-undo'))!.documents[0]?.flag).toBe('pick');
    });

    const field = document.createElement('input');
    document.body.append(field);
    const inField = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { field.dispatchEvent(inField); });
    expect(inField.defaultPrevented).toBe(false);
    field.remove();

    const dialog = document.createElement('div');
    dialog.setAttribute('role', 'dialog');
    dialog.setAttribute('aria-modal', 'true');
    document.body.append(dialog);
    const inDialog = new KeyboardEvent('keydown', { key: 'z', metaKey: true, bubbles: true, cancelable: true });
    await act(async () => { dialog.dispatchEvent(inDialog); });
    expect(inDialog.defaultPrevented).toBe(false);
    dialog.remove();

    expect(currentId()).toBe('b');
    expect((await loadProjectStrict('proj-text-undo'))!.documents[0]?.flag).toBe('pick');
  });

  it('steps back through two marks on the same photo (pick -> reject -> Cmd+Z restores pick -> Cmd+Z restores unflagged)', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-same-photo-undo', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-same-photo-undo', initialIndex: 0, documentIds: ['a', 'b'] },
    });
    render(<CullMode />);

    // Pick Alpha (advances to Beta), step back to Alpha, then reject Alpha.
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-same-photo-undo'))!.documents[0]?.flag).toBe('pick');
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-same-photo-undo')!.documents[0]?.flag).toBe('pick');
    });
    await act(async () => { await Promise.resolve(); });
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(currentId()).toBe('a');
    await act(async () => { fireEvent.keyDown(window, { key: 'x' }); });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-same-photo-undo'))!.documents[0]?.flag).toBe('reject');
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-same-photo-undo')!.documents[0]?.flag).toBe('reject');
    });
    await act(async () => { await Promise.resolve(); });

    // First Cmd+Z restores Alpha from reject back to pick (not unflagged).
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(currentId()).toBe('a');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe(cullUndoStatus('flag', 'reject', 'Alpha'));
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-same-photo-undo'))!.documents[0]?.flag).toBe('pick');
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-same-photo-undo')!.documents[0]?.flag).toBe('pick');
    });
    await act(async () => { await Promise.resolve(); });

    // Second Cmd+Z restores Alpha from pick back to unflagged.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(currentId()).toBe('a');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe(cullUndoStatus('flag', 'pick', 'Alpha'));
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-same-photo-undo'))!.documents[0]?.flag).toBeUndefined();
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-same-photo-undo')!.documents[0]?.flag).toBeUndefined();
    });
  });

  it('undoes clearing an existing rating (0) and clearing an existing flag (U), restoring prior values with exact announcements', async () => {
    const docs = [makeDoc('a', 'Alpha', { rating: 4, flag: 'pick' }), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-clear-undo', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-clear-undo', initialIndex: 0, documentIds: ['a', 'b'] },
    });
    render(<CullMode />);

    // Clear flag (U) then clear rating (0); neither auto-advances.
    await act(async () => { fireEvent.keyDown(window, { key: 'u' }); });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-clear-undo'))!.documents[0]?.flag).toBeUndefined();
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-clear-undo')!.documents[0]?.flag).toBeUndefined();
    });
    await act(async () => { await Promise.resolve(); });
    await act(async () => { fireEvent.keyDown(window, { key: '0' }); });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-clear-undo'))!.documents[0]?.rating).toBeUndefined();
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-clear-undo')!.documents[0]?.rating).toBeUndefined();
    });
    await act(async () => { await Promise.resolve(); });
    expect(currentId()).toBe('a');

    // First Cmd+Z restores 4-star rating.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe(cullUndoStatus('rating', null, 'Alpha'));
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-clear-undo'))!.documents[0]?.rating).toBe(4);
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-clear-undo')!.documents[0]?.rating).toBe(4);
    });
    await act(async () => { await Promise.resolve(); });

    // Second Cmd+Z restores pick flag.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe(cullUndoStatus('flag', null, 'Alpha'));
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-clear-undo'))!.documents[0]?.flag).toBe('pick');
      expect(useLibraryStore.getState().projects.find((p) => p.id === 'proj-clear-undo')!.documents[0]?.flag).toBe('pick');
    });
  });

  it('undoes pointer-clicked marks in LIFO order and resets the session undo stack when Cull reopens', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-pointer-reopen', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-pointer-reopen', initialIndex: 0, documentIds: ['a', 'b'] },
    });
    render(<CullMode />);

    // Click rating and pick buttons (no auto-advance), then undo the pick with Cmd+Z while keeping the rating.
    await act(async () => { fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="Rate 3 stars"]')!); });
    await waitFor(async () => { expect((await loadProjectStrict('proj-pointer-reopen'))!.documents[0]?.rating).toBe(3); });
    await act(async () => { fireEvent.click(document.querySelector<HTMLButtonElement>('button[aria-label="Flag as pick"]')!); });
    await waitFor(async () => { expect((await loadProjectStrict('proj-pointer-reopen'))!.documents[0]?.flag).toBe('pick'); });

    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    await waitFor(async () => {
      const stored = (await loadProjectStrict('proj-pointer-reopen'))!;
      expect(stored.documents[0]?.flag).toBeUndefined();
      expect(stored.documents[0]?.rating).toBe(3);
    });

    // Close Cull via Escape and reopen it on the same mounted CullMode -> session undo stack resets and must NOT undo visit 1's 3-star rating.
    await act(async () => { fireEvent.keyDown(window, { key: 'Escape' }); });
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    const realUndo = useLibraryStore.getState().undoProjectChange;
    const undoSpy = vi.fn(realUndo);
    await act(async () => {
      useLibraryStore.setState({
        cullRequest: { source: 'library', projectId: 'proj-pointer-reopen', initialIndex: 0, documentIds: ['a', 'b'] },
        undoProjectChange: undoSpy,
      });
    });
    await waitFor(() => expect(currentId()).toBe('a'));
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(undoSpy).not.toHaveBeenCalled();
    expect(document.querySelector('[data-cull-current-status]')?.textContent).not.toBe(cullUndoStatus('rating', 3, 'Alpha'));
    expect((await loadProjectStrict('proj-pointer-reopen'))!.documents[0]?.rating).toBe(3);
  });

  it('undoes Compare-mode marks without closing Compare, restoring the marked photo into its pane and focusing its side', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')];
    const proj = await saveProject(makeProject('proj-compare-undo', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-compare-undo', initialIndex: 0, documentIds: ['a', 'b', 'c'] },
    });
    render(<CullMode />);

    // Open Compare (reference = Alpha, challenger = Beta). Pick Alpha on reference side.
    fireEvent.keyDown(window, { key: 'c' });
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('a');
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('b');
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => { expect((await loadProjectStrict('proj-compare-undo'))!.documents[0]?.flag).toBe('pick'); });

    // Focus Challenger (Beta), rate 4 stars, then advance Challenger to Gamma.
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-cull-focus-side="challenger"]')!);
    await act(async () => { fireEvent.keyDown(window, { key: '4' }); });
    await waitFor(async () => { expect((await loadProjectStrict('proj-compare-undo'))!.documents[1]?.rating).toBe(4); });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('c');

    // First Cmd+Z stays in Compare, brings Beta back into the challenger pane, focuses challenger, and undoes Beta's rating.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('a');
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('b');
    expect(document.querySelector('[data-cull-focus-side="challenger"]')?.getAttribute('aria-pressed')).toBe('true');
    await waitFor(async () => { expect((await loadProjectStrict('proj-compare-undo'))!.documents[1]?.rating).toBeUndefined(); });

    // Second Cmd+Z stays in Compare, focuses reference (Alpha), and undoes Alpha's pick.
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('a');
    expect(document.querySelector('[data-cull-focus-side="reference"]')?.getAttribute('aria-pressed')).toBe('true');
    await waitFor(async () => { expect((await loadProjectStrict('proj-compare-undo'))!.documents[0]?.flag).toBeUndefined(); });
  });

  it('ignores Cmd+Z while a save failure recovery bar is active or while Escape is waiting to close, and waits for a queued Undo before closing', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')];
    const proj = await saveProject(makeProject('proj-undo-guards', docs));
    const realFlag = useLibraryStore.getState().setDocumentFlag;
    let rejectBeta!: (err: Error) => void;
    let releaseGamma!: () => void;
    const flagSpy = vi.fn(async (pid: string, refId: string, flag: 'pick' | 'reject' | null) => {
      if (refId === 'b') {
        await new Promise<void>((_res, rej) => { rejectBeta = rej; });
      }
      if (refId === 'c') {
        await new Promise<void>((res) => { releaseGamma = res; });
      }
      return realFlag(pid, refId, flag);
    });
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-undo-guards', initialIndex: 0, documentIds: ['a', 'b', 'c'] },
      setDocumentFlag: flagSpy,
    });
    render(<CullMode />);

    // Pick Alpha (commits), then pick Beta (fails) -> persistence failure banner appears.
    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => { expect((await loadProjectStrict('proj-undo-guards'))!.documents[0]?.flag).toBe('pick'); });
    fireEvent.keyDown(window, { key: 'x' });
    await waitFor(() => expect(rejectBeta).toBeTypeOf('function'));
    await act(async () => { rejectBeta(new Error('disk full')); });
    expect(document.querySelector('[data-cull-persistence-error]')).not.toBeNull();

    // Cmd+Z while persistenceFailure is active is ignored (stays on Beta, Alpha stays picked).
    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    expect(currentId()).toBe('b');
    expect(document.querySelector('[data-cull-persistence-error]')).not.toBeNull();
    expect((await loadProjectStrict('proj-undo-guards'))!.documents[0]?.flag).toBe('pick');

    // Continue Without Saving moves to Gamma; pick Gamma (in-flight), press Cmd+Z (queues undo), then Escape -> waits for both write + undo!
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-cull-persistence-continue]')!);
    expect(currentId()).toBe('c');
    fireEvent.keyDown(window, { key: 'p' });
    await waitFor(() => expect(releaseGamma).toBeTypeOf('function'));
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    fireEvent.keyDown(window, { key: 'Escape' });
    // Closing is waiting on Gamma's in-flight write + queued undo; another Cmd+Z while closing must NOT undo Alpha.
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(useLibraryStore.getState().cullRequest).not.toBeNull();

    await act(async () => { releaseGamma(); });
    await waitFor(() => expect(useLibraryStore.getState().cullRequest).toBeNull());
    const stored = (await loadProjectStrict('proj-undo-guards'))!;
    expect(stored.documents.map((d) => d.flag ?? null)).toEqual(['pick', null, null]);
  });

  it('shows a plain error toast if the underlying Undo write throws', async () => {
    const docs = [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')];
    const proj = await saveProject(makeProject('proj-undo-throw', docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: 'proj-undo-throw', initialIndex: 0, documentIds: ['a', 'b'] },
      undoProjectChange: vi.fn(async () => { throw new Error('idb error'); }),
    });
    render(<CullMode />);

    await act(async () => { fireEvent.keyDown(window, { key: 'p' }); });
    await waitFor(async () => { expect((await loadProjectStrict('proj-undo-throw'))!.documents[0]?.flag).toBe('pick'); });

    await act(async () => { fireEvent.keyDown(window, { key: 'z', metaKey: true }); });
    await waitFor(() => expect(showToast).toHaveBeenCalledExactlyOnceWith(cullUndoFailed('Alpha'), 'error'));
  });
});

describe('CullMode with the mouse, and jumping through a long set', () => {
  const flagButton = (flag: 'pick' | 'reject') => document.querySelector<HTMLButtonElement>(`[data-cull-flag-${flag}]`)!;
  const choose = async (name: string) => {
    Element.prototype.hasPointerCapture ??= () => false;
    fireEvent.keyDown(window, { key: 'f' });
    const option = [...document.querySelectorAll<HTMLElement>('[role="listbox"]:not([data-cull-film]) [role="option"]')].find((node) => node.textContent === name)!;
    option.focus();
    await act(async () => { fireEvent.keyDown(option, { key: 'Enter' }); });
  };
  const openSet = async (id: string, docs: LibraryDocumentRef[], rememberPosition = false) => {
    const proj = await saveProject(makeProject(id, docs));
    useLibraryStore.setState({
      hydrated: true,
      projects: [proj],
      cullRequest: { source: 'library', projectId: id, initialIndex: 0, documentIds: docs.map((doc) => doc.id), ...(rememberPosition ? { rememberPosition } : {}) },
    });
    render(<CullMode />);
  };

  it('moves on when a click sets Pick or Reject, stays when it clears one, and undoes each click as one mark on its own photo', async () => {
    await openSet('proj-mouse', [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta'), makeDoc('c', 'Gamma')]);
    const flags = async () => (await loadProjectStrict('proj-mouse'))!.documents.map((doc) => doc.flag ?? null);

    fireEvent.click(flagButton('pick'));
    expect(currentId()).toBe('b');
    fireEvent.click(flagButton('reject'));
    expect(currentId()).toBe('c');
    await waitFor(async () => { expect(await flags()).toEqual(['pick', 'reject', null]); });

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('b');
    await waitFor(async () => { expect(await flags()).toEqual(['pick', null, null]); });
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('a');
    await waitFor(async () => { expect(await flags()).toEqual([null, null, null]); });

    // Clearing stays on the photo.
    fireEvent.click(flagButton('pick'));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.click(flagButton('pick'));
    expect(currentId()).toBe('a');
    expect(flagButton('pick').getAttribute('aria-pressed')).toBe('false');
    await waitFor(async () => { expect(await flags()).toEqual([null, null, null]); });
  });

  it('keeps both photos in place when a flag is clicked in Compare', async () => {
    await openSet('proj-mouse-compare', [makeDoc('a'), makeDoc('b'), makeDoc('c')]);
    fireEvent.keyDown(window, { key: 'c' });
    fireEvent.click(flagButton('pick'));
    expect(currentId()).toBe('a');
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('b');
    // End takes the last photo to the right-hand side; Home skips the pinned photo.
    fireEvent.keyDown(window, { key: 'End' });
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('c');
    fireEvent.keyDown(window, { key: 'Home' });
    expect(document.querySelector('[data-cull-pane="challenger"]')?.getAttribute('data-cull-pane-document')).toBe('b');
    expect(document.querySelector('[data-cull-pane="reference"]')?.getAttribute('data-cull-pane-document')).toBe('a');
  });

  it('chooses the other photo with ↑ or ↓ and swaps the two with S in Compare, and leaves those keys alone in single view', async () => {
    await openSet('proj-compare-keys', [makeDoc('a'), makeDoc('b'), makeDoc('c')]);
    const pane = (side: string) => document.querySelector(`[data-cull-pane="${side}"]`)?.getAttribute('data-cull-pane-document');
    // fireEvent returns false when the key was taken.
    expect(fireEvent.keyDown(window, { key: 'ArrowDown' })).toBe(true);
    expect(fireEvent.keyDown(window, { key: 's' })).toBe(true);

    fireEvent.keyDown(window, { key: 'c' });
    fireEvent.keyDown(window, { key: 'ArrowDown' });
    expect(currentId()).toBe('b');
    fireEvent.keyDown(window, { key: 'x' });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-compare-keys'))!.documents.map((doc) => doc.flag ?? null)).toEqual([null, 'reject', null]);
    });
    fireEvent.keyDown(window, { key: 'ArrowUp' });
    expect(currentId()).toBe('a');
    fireEvent.keyDown(window, { key: 's' });
    expect([pane('reference'), pane('challenger')]).toEqual(['b', 'a']);
  });

  it('goes to the first, last and next unflagged photo, starting over after the last and from the end band', async () => {
    await openSet('proj-jump', [
      makeDoc('a', 'Alpha', { flag: 'pick' }), makeDoc('b'), makeDoc('c', 'Gamma', { flag: 'reject' }), makeDoc('d'),
    ]);
    fireEvent.keyDown(window, { key: 'End' });
    expect(currentId()).toBe('d');
    fireEvent.keyDown(window, { key: 'Home' });
    expect(currentId()).toBe('a');
    const next = () => fireEvent.keyDown(window, { key: 'ArrowRight', shiftKey: true });
    next();
    expect(currentId()).toBe('b');
    next();
    expect(currentId()).toBe('d');
    next();
    expect(currentId()).toBe('b');

    // Picking the last photo ends Cull with one photo passed by; the key goes straight to it.
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: 'p' });
    expect(document.querySelector('[data-cull-complete]')).not.toBeNull();
    next();
    expect(document.querySelector('[data-cull-complete]')).toBeNull();
    expect(currentId()).toBe('b');
    fireEvent.keyDown(window, { key: 'x' });
    next();
    expect(currentId()).toBe('c');
    expect(document.querySelector('[data-cull-current-status]')?.textContent).toBe('Every photo is flagged.');
    expect(document.querySelector('[data-cull-preview-kind]')?.textContent).toBe('Every photo is flagged.');
  });

  it('narrows Cull to unflagged photos with F, keeps marked ones in the set, saves every mark, and undoes one outside it', async () => {
    await openSet('proj-show', [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta', { flag: 'pick' }), makeDoc('c', 'Gamma'), makeDoc('d', 'Delta')]);
    const counter = () => document.querySelector('[data-cull-counter]')?.textContent;
    fireEvent.keyDown(window, { key: 'x' });
    expect(currentId()).toBe('b');
    await choose('Unflagged');
    // Beta is a pick, so the next unflagged photo comes up.
    expect(currentId()).toBe('c');
    expect(counter()).toBe('1 of 2 · 4 in project');
    await waitFor(() => expect(document.querySelector('[role="listbox"]:not([data-cull-film])')).toBeNull());
    fireEvent.keyDown(window, { key: 'p' });
    expect(currentId()).toBe('d');
    expect(counter()).toBe('2 of 2 · 4 in project · 1 pick');
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-show'))!.documents.map((doc) => doc.flag ?? null)).toEqual(['reject', 'pick', 'pick', null]);
    });

    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('c');
    // Alpha was rejected before the choice: Undo shows every photo again and goes to it.
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('a');
    expect(counter()).toBe('1 of 4 · 1 pick');
  });

  it('returns to the photo on screen after a failed save took it to one the choice left out', async () => {
    let fail: (error: Error) => void = () => undefined;
    await openSet('proj-show-fail', [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta', { flag: 'pick' }), makeDoc('c', 'Gamma'), makeDoc('d', 'Delta')]);
    act(() => useLibraryStore.setState({ setDocumentFlag: () => new Promise((_resolve, reject) => { fail = reject; }) }));
    fireEvent.keyDown(window, { key: 'x' });
    await choose('Unflagged');
    expect(currentId()).toBe('c');
    await act(async () => fail(new Error('offline')));
    expect(currentId()).toBe('a');
    await act(async () => { fireEvent.click(document.querySelector('[data-cull-persistence-continue]')!); });
    expect(currentId()).toBe('c');
  });

  it('says under the photo what Undo took back, until the next key', async () => {
    await openSet('proj-undo-line', [makeDoc('a', 'Alpha'), makeDoc('b', 'Beta')]);
    const line = () => document.querySelector('[data-cull-preview-kind]')?.textContent;
    fireEvent.keyDown(window, { key: 'x' });
    expect(line()).toBe(CULL_PREVIEW_KEYS);
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    expect(currentId()).toBe('a');
    expect(line()).toBe('Undid the reject on “Alpha”.');
    fireEvent.keyDown(window, { key: 'p' });
    expect(line()).toBe(CULL_PREVIEW_KEYS);
  });

  it('says where it picked up, until the first key', async () => {
    writeProjectGridView('proj-resume', { cullPhotoId: 'c' });
    await openSet('proj-resume', [makeDoc('a'), makeDoc('b'), makeDoc('c'), makeDoc('d')], true);
    const line = () => document.querySelector('[data-cull-preview-kind]')?.textContent;
    expect(currentId()).toBe('c');
    expect(line()).toBe('Picked up at photo 3 · Home goes to the first');
    fireEvent.keyDown(window, { key: 'Home' });
    expect(currentId()).toBe('a');
    expect(line()).toBe(CULL_PREVIEW_KEYS);
  });

  it('says nothing about picking up when Cull opens on the first photo', async () => {
    writeProjectGridView('proj-fresh', { cullPhotoId: 'a' });
    await openSet('proj-fresh', [makeDoc('a'), makeDoc('b')], true);
    expect(document.querySelector('[data-cull-preview-kind]')?.textContent).toBe(CULL_PREVIEW_KEYS);
  });

  it('takes back marks around Reject the Other N in the order they were made', async () => {
    const flags = async () => (await loadProjectStrict('proj-reject-order'))!.documents.map((doc) => doc.flag ?? null);
    await openSet('proj-reject-order', [makeDoc('a'), makeDoc('b'), makeDoc('c')]);
    fireEvent.keyDown(window, { key: 'p' });
    await waitFor(async () => expect(await flags()).toEqual(['pick', null, null]));
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    fireEvent.click(document.querySelector('[data-cull-reject-others="true"]')!);
    await waitFor(async () => expect(await flags()).toEqual(['pick', 'reject', 'reject']));
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    fireEvent.keyDown(window, { key: 'p' });
    await waitFor(async () => expect((await flags()).filter((flag) => flag === 'pick')).toHaveLength(2));

    // The mark made after it, then the whole press, then the pick made before it.
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(async () => expect(await flags()).toEqual(['pick', 'reject', 'reject']));
    await waitFor(async () => {
      fireEvent.keyDown(window, { key: 'z', metaKey: true });
      expect(await flags()).toEqual(['pick', null, null]);
    });
  });

  it('offers Reject the Other N at the end of Cull only with picks and unflagged photos, and undoes all of them in one step', async () => {
    const rejectBtn = () => document.querySelector<HTMLButtonElement>('[data-cull-reject-others="true"]');

    // No picks yet: walking past every photo to the end band never offers to reject the set.
    await openSet('proj-no-picks', [makeDoc('a'), makeDoc('b'), makeDoc('c')]);
    for (let i = 0; i < 3; i += 1) fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(document.querySelector('[data-cull-complete="true"]')).not.toBeNull();
    expect(rejectBtn()).toBeNull();
    cleanup();

    // Picks + existing rejects + unflagged (e.g. a second pass after new photos arrived).
    const docs = [
      makeDoc('p1', 'Pick 1', { flag: 'pick' }),
      makeDoc('r1', 'Old reject', { flag: 'reject' }),
      makeDoc('u1', 'New 1'),
      makeDoc('u2', 'New 2'),
      makeDoc('u3', 'New 3'),
    ];
    await openSet('proj-reject-others', docs);
    fireEvent.keyDown(window, { key: 'End' });
    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(rejectBtn()?.textContent).toBe('Reject the Other 3');

    const markSpy = vi.spyOn(useLibraryStore.getState(), 'setDocumentsMark');
    fireEvent.click(rejectBtn()!);
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-reject-others'))!.documents.map((doc) => doc.flag ?? null))
        .toEqual(['pick', 'reject', 'reject', 'reject', 'reject']);
    });
    expect(markSpy).toHaveBeenCalledTimes(1);
    expect(rejectBtn()).toBeNull();

    // One Cmd+Z in Cull restores all three newly rejected photos while keeping earlier rejects untouched.
    fireEvent.keyDown(window, { key: 'z', metaKey: true });
    await waitFor(async () => {
      expect((await loadProjectStrict('proj-reject-others'))!.documents.map((doc) => doc.flag ?? null))
        .toEqual(['pick', 'reject', null, null, null]);
    });
    expect(rejectBtn()?.textContent).toBe('Reject the Other 3');

    // Reject again, leave Cull, and prove one project-page Undo step reverts all three.
    fireEvent.click(rejectBtn()!);
    await waitFor(() => expect(rejectBtn()).toBeNull());
    act(() => useLibraryStore.getState().closeCull());
    const newest = newestProjectChange('proj-reject-others', 1);
    expect(newest?.field).toBe('flag');
    expect(newest?.changes.map((c) => [c.id, c.before, c.after])).toEqual([
      ['u1', null, 'reject'],
      ['u2', null, 'reject'],
      ['u3', null, 'reject'],
    ]);
    await act(async () => {
      await inProjectTurn('proj-reject-others', () => undoProjectGridChange(newest!));
    });
    expect((await loadProjectStrict('proj-reject-others'))!.documents.map((doc) => doc.flag ?? null))
      .toEqual(['pick', 'reject', null, null, null]);
  });
});
