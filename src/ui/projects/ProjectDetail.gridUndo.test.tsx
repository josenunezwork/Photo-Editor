// @vitest-environment jsdom
// Cmd+Z on the project page takes back the newest rating, flag, name, product detail or grouping, then the one before, against real storage.
import { IDBFactory } from 'fake-indexeddb';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict, mutateProject, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { PHOTO_TRIAGE_COPY } from '@/lib/library/projectPhotoTriage';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import { useLibraryStore } from '@/state/libraryStore';
import { newestProjectChange, newestTakenBackChange, recordedWrite } from '@/state/projectUndoStack';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PRODUCT_FAMILY_COPY } from './families-lazy/productFamilyCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as SELECTION } from './projectDetailCopy';
import { refusedChangeWords } from '@/ui/primitives/confirmDialogCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { getProjectUndoMenu } from './projectUndoMenu';
import { writeProjectGridView } from './projectGridViewState';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { installProjectDetailHarness, project, RoutedProjectDetail, versionedDocument } from './ProjectDetail.interactions.harness';

/** Holds or fails the next project writes once they reach storage, so a test can act while one is in flight. */
const storage = vi.hoisted(() => ({ next: null as null | ((write: () => Promise<unknown>) => Promise<unknown>) }));
vi.mock('@/lib/library/libraryDb', async (importOriginal) => {
  const real = await importOriginal<typeof import('@/lib/library/libraryDb')>();
  return { ...real, mutateProject: (...args: Parameters<typeof real.mutateProject>) => {
    const through = storage.next;
    storage.next = null;
    return through ? through(() => real.mutateProject(...args)) : real.mutateProject(...args);
  } };
});
vi.mock('./SyncControls', () => ({ CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null }));
vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null), estimateBrowserStorage: vi.fn(async () => null),
}));
vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false), supportsDirectoryPicker: vi.fn(() => false), getHandleFromDataTransferItem: vi.fn(),
}));
vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })), ingestSummaryToast: vi.fn(() => ''),
}));

installProjectDetailHarness();
beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
afterEach(() => { storage.next = null; useProjectTriageStore.setState({ view: null }); vi.unstubAllGlobals(); });

let sequence = 0;
async function open(grid: Parameters<typeof writeProjectGridView>[1] = {}) {
  sequence += 1;
  const id = `undo-order-${sequence}`;
  const photo = (ref: string, title: string): LibraryDocumentRef => ({ ...versionedDocument(), id: ref, title, width: 1000, height: 1000 });
  const saved = await saveProject(project(id, [photo('a', 'Alpha'), photo('b', 'Beta')]));
  useLibraryStore.setState({ projects: [saved], hubProjectId: id });
  writeProjectGridView(id, grid);
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  return id;
}
const tile = (ref: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${ref}"]`)!;
const stored = async (id: string, ref: string) => (await loadProjectStrict(id))!.documents.find(doc => doc.id === ref)!;
const marks = async (id: string) => (await loadProjectStrict(id))!.documents.map(doc => [doc.rating ?? null, doc.flag ?? null]);
const idle = () => waitFor(() => expect(document.querySelector<HTMLButtonElement>('[data-project-photo-target]')!.disabled).toBe(false));
const undoKey = async (target: Element = document.body) => { await idle(); fireEvent.keyDown(target, { key: 'z', metaKey: true }); };
const redoKey = async () => { await idle(); fireEvent.keyDown(document.body, { key: 'z', metaKey: true, shiftKey: true }); };
const press = async (ref: string, key: string) => { await idle(); fireEvent.keyDown(tile(ref), { key }); };
const reaches = (id: string, expected: unknown) => waitFor(async () => expect(await marks(id)).toEqual(expected));
/** Long enough for a wrongly started undo write to land. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
/** A write from another tab: it reaches storage without passing this tab's store. */
const elsewhere = (id: string, ref: string, patch: Partial<LibraryDocumentRef>) => act(async () => {
  await mutateProject(id, current => ({ ...current, updatedAt: current.updatedAt + 1,
    documents: current.documents.map(doc => doc.id === ref ? { ...doc, ...patch } : doc) }), undefined, false);
});
async function renameTo(user: ReturnType<typeof userEvent.setup>, ref: string, pattern: string) {
  await press(ref, 'F2');
  const input = await waitFor(() => {
    const found = document.querySelector<HTMLInputElement>('[role="dialog"] input');
    expect(found).not.toBeNull();
    return found!;
  });
  fireEvent.change(input, { target: { value: pattern } });
  await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.save }));
  await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
}
/** Puts an Ask photo review that found `refs` on the page. */
async function review(id: string, refs: string[]) {
  const current = (await loadProjectStrict(id))!;
  act(() => useProjectTriageStore.setState({ view: { projectId: id, createdAt: current.createdAt, token: {}, phase: 'ready', done: 2, total: 2,
    result: { request: { kind: 'blurry' }, photos: refs.map(ref => ({ id: ref, reason: 'Soft' })), summary: 'Soft photos', flag: 'reject' } as never,
    offer: captureTriageFlagChange(current, refs, 'reject'), undo: null, message: null, busy: false } }));
}
const visit = (id: string | null) => act(() => useLibraryStore.getState().selectHubProject(id));
async function flagBoth(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: SELECTION.moreLabel }));
  await user.click(await screen.findByRole('menuitem', { name: SELECTION.pick }));
}
/** The next project write lands in storage at once, but its caller hears about it only after `answer`. */
function holdNextWrite() {
  let answer!: (error?: Error) => void;
  const held = new Promise<void>((resolve, reject) => { answer = error => error ? reject(error) : resolve(); });
  storage.next = async write => { const result = await write(); await held; return result; };
  return (error?: Error) => act(async () => { answer(error); });
}
const BOTH = { selected: ['a', 'b'], selectionMode: true };

describe('one undo order in the project grid', () => {
  it('takes back a rating key before the batch flag made earlier, then the flag', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await press('a', '5');
    await reaches(id, [[5, 'pick'], [5, 'pick']]);

    await undoKey(tile('a'));
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await undoKey(tile('a'));
    await reaches(id, [[null, null], [null, null]]);
  });

  it('offers the batch result’s own Undo only while that batch is the newest change', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    expect(await screen.findByRole('button', { name: SELECTION.undoMarks })).toBeTruthy();
    // Toggle photo a out of the selection so pressing x on a edits only photo a without replacing the batch result.
    fireEvent.click(tile('a'));
    await press('a', 'x');
    await reaches(id, [[null, 'reject'], [null, 'pick']]);
    await waitFor(() => expect(screen.queryByRole('button', { name: SELECTION.undoMarks })).toBeNull());
    expect(screen.queryByRole('region', { name: SELECTION.results })).toBeNull();

    await undoKey();
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await idle();
    await user.click(await screen.findByRole('button', { name: SELECTION.undoMarks }));
    await reaches(id, [[null, null], [null, null]]);
  });

  it('takes back several changes to one photo step by step', async () => {
    const id = await open();
    await press('a', '2');
    await reaches(id, [[2, null], [null, null]]);
    await press('a', 'p');
    await reaches(id, [[2, 'pick'], [null, null]]);
    await press('a', '4');
    await reaches(id, [[4, 'pick'], [null, null]]);
    await undoKey();
    await reaches(id, [[2, 'pick'], [null, null]]);
    await undoKey();
    await reaches(id, [[2, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    await undoKey();
    await settle();
    expect(await marks(id)).toEqual([[null, null], [null, null]]);
  });

  it('takes back a star and a flag set in the details panel, with focus still on them', async () => {
    const user = userEvent.setup();
    const id = await open();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Alpha') }));
    await user.click(screen.getByRole('button', { name: 'Rate Alpha 4 stars' }));
    await reaches(id, [[4, null], [null, null]]);
    await idle();
    await user.click(document.querySelector('[data-project-doc-flag-toggle="a"]')!);
    await reaches(id, [[4, 'pick'], [null, null]]);
    await undoKey(document.querySelector('[data-project-doc-flag-toggle="a"]')!);
    await reaches(id, [[4, null], [null, null]]);
    await undoKey(document.querySelector('[data-project-doc-rating-star="4"]')!);
    await reaches(id, [[null, null], [null, null]]);
  });

  it('keeps a newer value set elsewhere, says so, and goes on to the change before', async () => {
    const id = await open();
    await press('b', 'x');
    await reaches(id, [[null, null], [null, 'reject']]);
    await press('a', '4');
    await reaches(id, [[4, null], [null, 'reject']]);
    await elsewhere(id, 'a', { rating: 1 });
    await undoKey();
    expect(await screen.findByText(SELECTION.marksNothingToUndo)).toBeTruthy();
    expect(await marks(id)).toEqual([[1, null], [null, 'reject']]);
    await undoKey();
    await reaches(id, [[1, null], [null, null]]);
  });

  it('never counts a change that failed to save, and keeps an undo that failed for another try', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    const { setDocumentFlag, undoProjectChange } = useLibraryStore.getState();
    useLibraryStore.setState({ setDocumentFlag: async () => { throw new Error('storage unavailable'); },
      undoProjectChange: async () => { throw new Error('storage unavailable'); } });
    await press('a', 'p');
    await screen.findByText(PROJECT_GRID_COPY.metadataFailed);
    await undoKey();
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, null]]);
    act(() => useLibraryStore.setState({ setDocumentFlag, undoProjectChange }));
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('says the device is full when that is why a mark was not saved', async () => {
    const id = await open();
    const full = Object.assign(new Error('full'), { name: 'QuotaExceededError' });
    const { setDocumentRating } = useLibraryStore.getState();
    useLibraryStore.setState({ setDocumentRating: async () => { throw full; } });
    await press('a', '3');
    expect(await screen.findByText(refusedChangeWords(full, ''))).toBeTruthy();
    expect(await marks(id)).toEqual([[null, null], [null, null]]);
    act(() => useLibraryStore.setState({ setDocumentRating }));
  });

  it('forgets the order on leaving the project, including a write that landed after leaving, and keeps what was saved', async () => {
    const id = await open();
    await press('a', '2');
    await reaches(id, [[2, null], [null, null]]);
    const write = useLibraryStore.getState().setDocumentRating;
    let land!: () => void;
    const held = new Promise<void>(resolve => { land = resolve; });
    useLibraryStore.setState({ setDocumentRating: async (...args) => { await held; return write(...args); } });
    await press('b', '5');
    visit(null);
    await act(async () => { land(); });
    await reaches(id, [[2, null], [5, null]]);
    visit(id);
    await undoKey();
    await settle();
    expect(await marks(id)).toEqual([[2, null], [5, null]]);
  });

  it('makes the last undone change again with Shift+Cmd+Z, whole, until something new is saved', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    const both = await loadProjectStrict(id);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    await redoKey();
    await waitFor(async () => expect((await loadProjectStrict(id))!.documents).toStrictEqual(both!.documents));
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    act(() => { void useLibraryStore.getState().setDocumentRating(id, 'b', 4); });
    await reaches(id, [[null, null], [4, null]]);
    await redoKey();
    await settle();
    expect(await marks(id)).toEqual([[null, null], [4, null]]);
  });

  it('redoes nothing when one of the photos changed elsewhere since, and says so', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    await elsewhere(id, 'b', { flag: 'reject' });
    await redoKey();
    expect(await screen.findByText(SELECTION.redoChanged)).toBeTruthy();
    expect(await marks(id)).toEqual([[null, null], [null, 'reject']]);
  });

  it('takes back a new project name, and refuses once another device renamed the project', async () => {
    const id = await open();
    const name = async () => (await loadProjectStrict(id))!.name;
    await act(async () => { await useLibraryStore.getState().renameProject(id, 'Doors'); });
    await undoKey();
    await waitFor(async () => expect(await name()).toBe('Portrait project'));
    await redoKey();
    await waitFor(async () => expect(await name()).toBe('Doors'));
    await act(async () => { await mutateProject(id, current => ({ ...current, name: 'Locks', updatedAt: current.updatedAt + 1 }), undefined, false); });
    await undoKey();
    expect(await screen.findByText(SELECTION.projectNameNothingToUndo)).toBeTruthy();
    expect(await name()).toBe('Locks');
  });

  it('puts no archive, notes or color in the order, and says a removed photo stays removed before it goes on to the step before', async () => {
    const id = await open();
    await press('b', '2');
    await reaches(id, [[null, null], [2, null]]);
    await press('a', '3');
    await reaches(id, [[3, null], [2, null]]);
    const library = useLibraryStore.getState();
    const createdAt = (await loadProjectStrict(id))!.createdAt;
    const rated = newestProjectChange(id, createdAt);
    await act(async () => {
      await library.setProjectNotes(id, 'Notes');
      await library.setProjectColor(id, 'blue');
    });
    expect(newestProjectChange(id, createdAt)).toBe(rated);
    await act(async () => { await library.removeDocumentFromProject(id, 'a'); });
    await undoKey();
    expect(await screen.findByText(SELECTION.removalNotUndoneThen('Rating'))).toBeTruthy();
    expect((await loadProjectStrict(id))!.documents.map(doc => [doc.id, doc.rating])).toEqual([['b', 2]]);
    // The rating of the removed photo is no step any more: the one before it is next.
    await undoKey();
    await reaches(id, [[null, null]]);
    await act(async () => {
      await library.archiveProject(id, true);
      await library.archiveProject(id, false);
    });
    expect(newestProjectChange(id, createdAt)).toBeNull();
  });

  it('keeps a new saved result out of the order, and undoing an older rating leaves that result in place', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    const createdAt = (await loadProjectStrict(id))!.createdAt;
    const rated = newestProjectChange(id, createdAt);
    await act(async () => { await useLibraryStore.getState().pushDocumentVersion(id, 'a', { tileDocumentId: 'kept-result', estimatedBytes: 1, revision: 9 }); });
    const kept = await stored(id, 'a');
    expect(kept.source).toMatchObject({ kind: 'snapshot', tileDocumentId: 'kept-result' });
    expect(newestProjectChange(id, createdAt)).toBe(rated);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    const { rating: _rating, ...withoutRating } = kept;
    expect(await stored(id, 'a')).toEqual(withoutRating);
  });

  it('drops the order with a permanently deleted project, and no undo or redo brings it back', async () => {
    const id = await open();
    await press('a', '2');
    await reaches(id, [[2, null], [null, null]]);
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await undoKey();
    await reaches(id, [[2, null], [null, null]]);
    const createdAt = (await loadProjectStrict(id))!.createdAt;
    const [step, undone] = [newestProjectChange(id, createdAt)!, newestTakenBackChange(id, createdAt)!];
    await idle();
    await act(async () => {
      await useLibraryStore.getState().deleteProject(id);
      await useLibraryStore.getState().permanentlyDeleteProject(id);
    });
    expect(newestProjectChange(id, createdAt)).toBeNull();
    expect(newestTakenBackChange(id, createdAt)).toBeNull();
    for (const change of [step, undone]) expect(await useLibraryStore.getState().undoProjectChange(change)).toMatchObject({ status: 'gone', restored: 0 });
    expect(await loadProjectStrict(id)).toBeNull();
  });

  it('holds Edit’s Undo and Redo back whenever something in front of the page holds the keys back', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await waitFor(() => expect(getProjectUndoMenu()).toMatchObject({ projectId: id, busy: false }));
    await press('a', 'F2');
    await waitFor(() => expect(getProjectUndoMenu()).toMatchObject({ projectId: id, busy: true }));
  });

  it('leaves Cmd+Z to a text field, and to the editor while the hub is closed', async () => {
    const user = userEvent.setup();
    const id = await open();
    await press('a', '2');
    await reaches(id, [[2, null], [null, null]]);
    await idle();
    await user.click(screen.getByLabelText(PROJECT_PHOTO_QUERY_COPY.titleLabel));
    expect(fireEvent.keyDown(document.activeElement!, { key: 'z', metaKey: true })).toBe(true);
    const { useEditorStore } = await import('@/state/editorStore');
    act(() => useEditorStore.setState({ hubOpen: false }));
    expect(fireEvent.keyDown(document.body, { key: 'z', metaKey: true })).toBe(true);
    await settle();
    expect(await marks(id)).toEqual([[2, null], [null, null]]);
  });

  it('orders two renames with a rating between them', async () => {
    const user = userEvent.setup();
    const id = await open();
    const rename = async (name: string) => {
      await press('a', 'F2');
      const input = await screen.findByRole('textbox', { name: PROJECT_GRID_COPY.name });
      fireEvent.change(input, { target: { value: name } });
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.save }));
      await waitFor(async () => expect((await stored(id, 'a')).title).toBe(name));
      await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    };
    await rename('One');
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await rename('Two');
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).title).toBe('One'));
    expect((await stored(id, 'a')).rating).toBe(3);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    expect((await stored(id, 'a')).title).toBe('One');
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).title).toBe('Alpha'));
  });

  it('undoes a grouping after Group by Product is turned off, but never over a newer grouping', async () => {
    const user = userEvent.setup();
    const id = await open({ groupByProduct: true });
    const leaveOut = async (title: string) => {
      await user.click(await screen.findByRole('button', { name: PROJECT_GRID_COPY.details(title) }));
      await user.click(await screen.findByRole('menuitem', { name: PRODUCT_FAMILY_COPY.notThisProduct }));
    };
    await act(async () => { await useLibraryStore.getState().setDocumentsProductFamily(id, ['a', 'b'].map(refId => ({
      refId, productFamily: { kind: 'family', id: 'door', label: 'Door' } }))); });
    await leaveOut('Alpha');
    await waitFor(async () => expect((await stored(id, 'a')).productFamily).toEqual({ kind: 'loose' }));
    await screen.findByText(PRODUCT_FAMILY_COPY.ungrouped(1), { exact: false });
    const arrange = async (choice: string) => {
      await user.click(screen.getByRole('button', { name: new RegExp(`^(${PROJECT_GRID_COPY.view}|${PROJECT_GRID_COPY.viewGrouped})$`) }));
      await user.click(await screen.findByRole('button', { name: choice }));
      await user.keyboard('{Escape}');
    };
    await arrange(PROJECT_GRID_COPY.arrangeGrid);
    await waitFor(() => expect(document.querySelector('[data-project-families-grid]')).toBeNull());
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).productFamily).toEqual({ kind: 'family', id: 'door', label: 'Door' }));

    await arrange(PROJECT_GRID_COPY.byProduct);
    await leaveOut('Beta');
    await waitFor(async () => expect((await stored(id, 'b')).productFamily).toEqual({ kind: 'loose' }));
    await screen.findByText(PRODUCT_FAMILY_COPY.ungrouped(1), { exact: false });
    const newer = { kind: 'family' as const, id: 'lock', label: 'Lock' };
    await elsewhere(id, 'b', { productFamily: newer });
    await undoKey();
    expect(await screen.findByText(SELECTION.groupingNothingToUndo)).toBeTruthy();
    expect((await stored(id, 'b')).productFamily).toEqual(newer);
  });

  it('counts the flags Ask’s photo review saved as the newest change', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    await review(id, ['b']);
    await userEvent.setup().click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
    await reaches(id, [[3, null], [null, 'reject']]);
    await undoKey();
    await reaches(id, [[3, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('still takes Ask’s flags back after its review is closed or a second review starts', async () => {
    const user = userEvent.setup();
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    for (const leave of [() => user.click(screen.getByRole('button', { name: 'Keep flags and close' })), () => review(id, ['a'])]) {
      await idle();
      await review(id, ['b']);
      await user.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
      await reaches(id, [[3, null], [null, 'reject']]);
      await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.undo });
      await leave();
      await undoKey();
      await reaches(id, [[3, null], [null, null]]);
      act(() => useProjectTriageStore.setState({ view: null }));
    }
  });

  it('offers Ask’s own Undo only while its flags are the newest change, and Flag these again once they are undone', async () => {
    const user = userEvent.setup();
    const id = await open();
    await review(id, ['b']);
    await user.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
    await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.undo });
    act(() => writeProjectGridView(id, {}));
    await act(async () => { await useLibraryStore.getState().setDocumentRating(id, 'a', 2); });
    await waitFor(() => expect(screen.queryByRole('button', { name: PHOTO_TRIAGE_COPY.undo })).toBeNull());
    await undoKey();
    await reaches(id, [[null, null], [null, 'reject']]);
    await idle();
    await user.click(await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.undo }));
    await reaches(id, [[null, null], [null, null]]);
    await idle();
    await user.click(await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
    await reaches(id, [[null, null], [null, 'reject']]);
  });

  it('undoes nothing on Cmd+Z while Ask is checking or saving flags, says so, and takes them back afterwards', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    await review(id, ['b']);
    const answer = holdNextWrite();
    fireEvent.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await reaches(id, [[3, null], [null, 'reject']]);
    expect(await screen.findByText(SELECTION.undoWhileFlagging)).toBeTruthy();
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, 'reject']]);
    await answer();
    await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.undo });
    expect(screen.queryByText(SELECTION.undoWhileFlagging)).toBeNull();
    expect(await marks(id)).toEqual([[3, null], [null, 'reject']]);
    await undoKey();
    await reaches(id, [[3, null], [null, null]]);
  });

  it('takes back a flag set in Cull before the older change made in the grid', async () => {
    const id = await open();
    await press('a', '4');
    await reaches(id, [[4, null], [null, null]]);
    await idle();
    act(() => useLibraryStore.setState({ cullRequest: { projectId: id } as never }));
    await act(async () => { await useLibraryStore.getState().setDocumentFlag(id, 'b', 'reject'); });
    act(() => useLibraryStore.setState({ cullRequest: null }));
    await undoKey();
    await reaches(id, [[4, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('brings back the original product details after Clear, then Match to a Product List', async () => {
    const user = userEvent.setup();
    const id = await open({ selected: ['a'], selectionMode: true });
    const original = { sku: 'OLD-1', title: 'Old door' };
    await elsewhere(id, 'a', { product: original, title: 'SKU-900' });
    act(() => useLibraryStore.setState({ projects: [] }));
    const current = (await loadProjectStrict(id))!;
    act(() => useLibraryStore.setState({ projects: [current] }));
    await user.click(await screen.findByRole('button', { name: SELECTION.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: SELECTION.clearProductDetails }));
    await waitFor(async () => expect((await stored(id, 'a')).product).toBeUndefined());
    await idle();
await user.click(document.querySelector('[data-project-options-trigger]')!);
    await user.click(await screen.findByRole('menuitem', { name: /Match to a Product List/u }));
    const input = await waitFor(() => {
      const found = document.querySelector<HTMLInputElement>('[data-product-list-file-input="true"]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.change(input, { target: { files: [new File(['Handle,Title,Variant SKU\nnew-door,New door,SKU-900\n'], 'products.csv', { type: 'text/csv' })] } });
    await user.click(await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-product-list-confirm="true"]');
      expect(found?.disabled).toBe(false);
      return found!;
    }));
    await waitFor(async () => expect((await stored(id, 'a')).product?.title).toBe('New door'));
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    const ownUndo = () => document.querySelector('[data-product-list-notice]')?.querySelectorAll('button').length;
    expect(ownUndo()).toBe(2);
    await press('b', '2');
    await reaches(id, [[null, null], [2, null]]);
    await waitFor(() => expect(ownUndo()).toBe(1));
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    await waitFor(() => expect(ownUndo()).toBe(2));

    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).product).toBeUndefined());
    await waitFor(() => expect(document.querySelector('[data-product-list-notice]')).toBeNull());
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).product).toEqual(original));
  });

  it('puts back the grouping the write replaced, not the one the page last showed', async () => {
    const user = userEvent.setup();
    const id = await open({ groupByProduct: true });
    const family = (name: string) => ({ kind: 'family' as const, id: name, label: name });
    await act(async () => { await useLibraryStore.getState().setDocumentsProductFamily(id, ['a', 'b'].map(refId => ({ refId, productFamily: family('door') }))); });
    await elsewhere(id, 'a', { productFamily: family('lock') });
    await user.click(await screen.findByRole('button', { name: PROJECT_GRID_COPY.details('Alpha') }));
    await user.click(await screen.findByRole('menuitem', { name: PRODUCT_FAMILY_COPY.notThisProduct }));
    await screen.findByText(PRODUCT_FAMILY_COPY.ungrouped(1), { exact: false });
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).productFamily).toEqual(family('lock')));
  });

  it('waits for a grouping that is still saving instead of undoing the change before it', async () => {
    const user = userEvent.setup();
    const id = await open({ groupByProduct: true });
    await act(async () => { await useLibraryStore.getState().setDocumentsProductFamily(id, ['a', 'b'].map(refId => ({
      refId, productFamily: { kind: 'family', id: 'door', label: 'Door' } }))); });
    await press('b', '3');
    await reaches(id, [[null, null], [3, null]]);
    await idle();
    const answer = holdNextWrite();
    await user.click(await screen.findByRole('button', { name: PROJECT_GRID_COPY.details('Alpha') }));
    await user.click(await screen.findByRole('menuitem', { name: PRODUCT_FAMILY_COPY.notThisProduct }));
    await waitFor(async () => expect((await stored(id, 'a')).productFamily).toEqual({ kind: 'loose' }));
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await settle();
    expect((await stored(id, 'a')).productFamily).toEqual({ kind: 'loose' });
    expect(await marks(id)).toEqual([[null, null], [3, null]]);
    await answer();
    await waitFor(async () => expect((await stored(id, 'a')).productFamily).toEqual({ kind: 'family', id: 'door', label: 'Door' }));
    expect(await marks(id)).toEqual([[null, null], [3, null]]);
  });

  it('leaves the project alone for Cmd+Z in Ask, in an open dialog, or already handled', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    const host = (attributes: Record<string, string>) => {
      const node = document.createElement('div');
      for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
      node.append(document.createElement('button'));
      document.body.append(node);
      return node;
    };
    const key = (target: Element) => {
      const redo = fireEvent.keyDown(target, { key: 'z', metaKey: true, shiftKey: true });
      return fireEvent.keyDown(target, { key: 'z', metaKey: true }) && redo;
    };
    const ask = host({ 'data-automation-workspace-host': '' });
    expect(key(ask.querySelector('button')!)).toBe(true);
    ask.remove();
    const dialog = host({ role: 'dialog' });
    expect(key(document.body)).toBe(true);
    dialog.remove();
    const handle = (event: Event) => event.preventDefault();
    document.body.addEventListener('keydown', handle);
    key(document.body);
    document.body.removeEventListener('keydown', handle);
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('never applies one project’s changes to a project that replaced it under the same id', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await renameTo(userEvent.setup(), 'a', 'Door');
    expect(await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeTruthy();
    const first = (await loadProjectStrict(id))!;
    const replaced = await saveProject({ ...first, createdAt: first.createdAt + 1, updatedAt: first.updatedAt + 1 });
    act(() => useLibraryStore.setState({ projects: [replaced] }));
    expect(screen.queryByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeNull();
    await undoKey();
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, null]]);
    expect((await stored(id, 'a')).title).toBe('Door');
  });

  it('clears the line and the note about a saved rating once it is undone', async () => {
    const user = userEvent.setup();
    const id = await open();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Alpha') }));
    await user.click(screen.getByRole('button', { name: 'Rate Alpha 4 stars' }));
    await reaches(id, [[4, null], [null, null]]);
    await waitFor(() => expect(document.querySelector('[data-project-tile-cull-status="changed"]')).not.toBeNull());
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    await waitFor(() => expect(document.querySelector('[data-project-tile-cull-status]')).toBeNull());
    await user.keyboard('{Escape}');
    await press('a', '2');
    await screen.findByText(PROJECT_GRID_COPY.metadataSaved);
    await undoKey();
    await waitFor(() => expect(screen.queryByText(PROJECT_GRID_COPY.metadataSaved)).toBeNull());
  });

  it('says how many photos an undo left alone, and never calls a removed photo re-rated', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await elsewhere(id, 'a', { flag: 'reject' });
    await undoKey();
    await reaches(id, [[null, 'reject'], [null, null]]);
    expect(await screen.findByText('Earlier ratings and flags restored. Skipped 1 photo changed again since.')).toBeTruthy();

    // Deselect photo a so pressing 3 on b rates only b.
    fireEvent.click(tile('a'));
    await press('b', '3');
    await reaches(id, [[null, 'reject'], [3, null]]);
    await idle();
    await act(async () => {
      await mutateProject(id, current => ({ ...current, updatedAt: current.updatedAt + 1, documents: current.documents.filter(doc => doc.id !== 'b') }), undefined, false);
    });
    await undoKey();
    expect(await screen.findByText('Nothing to undo: these photos are no longer in this project.')).toBeTruthy();
  });

  it('never writes to a project in Recently deleted, and keeps the change for after it is restored', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    const lifecycle = (deletedAt?: number) => mutateProject(id, ({ deletedAt: _deleted, ...current }) =>
      ({ ...current, updatedAt: current.updatedAt + 1, ...(deletedAt ? { deletedAt } : {}) }), undefined, false);
    await lifecycle(5);
    await undoKey();
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, null]]);
    await lifecycle();
    const restored = (await loadProjectStrict(id))!;
    act(() => { useLibraryStore.setState({ projects: [restored] }); });
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('restores the other names when one photo of a batch rename was renamed elsewhere', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await renameTo(user, 'a', 'Door {n}');
    await waitFor(async () => expect((await stored(id, 'b')).title).toBe('Door 2'));
    await elsewhere(id, 'b', { title: 'Mine' });
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).title).toBe('Alpha'));
    expect((await stored(id, 'b')).title).toBe('Mine');
    expect(await screen.findByText('Earlier names restored. Skipped 1 photo changed again since.')).toBeTruthy();
  });

  it('waits for a write in flight on the same photo, then takes that one back and keeps the person’s own change', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    const answer = holdNextWrite();
    act(() => { void useLibraryStore.getState().setDocumentRating(id, 'a', 5); });
    await reaches(id, [[5, null], [null, null]]);
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await settle();
    expect(screen.queryByText(SELECTION.marksNothingToUndo)).toBeNull();
    await answer();
    await reaches(id, [[3, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('goes on to the change before when the write it waited for fails', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    let fail!: () => void;
    storage.next = () => new Promise((_, reject) => { fail = () => reject(new Error('storage unavailable')); });
    act(() => { useLibraryStore.getState().setDocumentRating(id, 'b', 5).catch(() => undefined); });
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, null]]);
    await act(async () => { fail(); });
    await reaches(id, [[null, null], [null, null]]);
  });

  it('counts every press when Cmd+Z is pressed faster than a write lands', async () => {
    const id = await open();
    await press('a', '2');
    await reaches(id, [[2, null], [null, null]]);
    await press('b', '4');
    await reaches(id, [[2, null], [4, null]]);
    await idle();
    await press('a', '5');
    for (let time = 0; time < 2; time += 1) fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await reaches(id, [[2, null], [null, null]]);
    await settle();
    expect(await marks(id)).toEqual([[2, null], [null, null]]);
  });

  /** Each Undo button of the page with focus on it, and the photo that should get focus once the button goes. */
  const undoButtons = {
    'the batch result': async (user: ReturnType<typeof userEvent.setup>) => {
      const id = await open({ selected: ['b'], selectionMode: true });
      await flagBoth(user);
      await reaches(id, [[null, null], [null, 'pick']]);
      tile('a').focus();
      return { id, photo: 'b', button: await screen.findByRole('button', { name: SELECTION.undoMarks }) };
    },
    'Undo Rename': async (user: ReturnType<typeof userEvent.setup>) => {
      const id = await open({ selected: ['b'] });
      await renameTo(user, 'b', 'Door');
      tile('a').focus();
      return { id, photo: 'b', button: await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo }) };
    },
    'Ask’s Undo': async (user: ReturnType<typeof userEvent.setup>) => {
      const id = await open();
      await review(id, ['b']);
      await user.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
      return { id, photo: 'b', button: await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.undo }) };
    },
  };
  it.each(Object.entries(undoButtons))('moves focus to a photo once %s was used, or is gone because something else was saved', async (_name, arrange) => {
    const user = userEvent.setup();
    const { id, photo, button } = await arrange(user);
    await idle();
    button.focus();
    await act(async () => { await useLibraryStore.getState().setDocumentRating(id, 'a', 2); });
    await waitFor(() => expect(button.isConnected).toBe(false));
    expect(document.activeElement).toBe(tile(photo));
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).rating).toBeUndefined());
    const again = await screen.findByRole('button', { name: button.textContent! });
    await user.click(again);
    await waitFor(() => expect(again.isConnected).toBe(false));
    expect(document.activeElement).toBe(tile(photo));
  });

  it('leaves focus alone when the person moved it before the Undo button went', async () => {
    const user = userEvent.setup();
    const { id, button } = await undoButtons['the batch result'](user);
    await idle();
    button.focus();
    const search = screen.getByLabelText(PROJECT_PHOTO_QUERY_COPY.titleLabel);
    search.focus();
    await act(async () => { await useLibraryStore.getState().setDocumentRating(id, 'a', 2); });
    await waitFor(() => expect(button.isConnected).toBe(false));
    expect(document.activeElement).toBe(search);
  });

  it('says that flagging failed when Flag these is used again after its flags were undone', async () => {
    const user = userEvent.setup();
    const id = await open();
    await review(id, ['b']);
    await user.click(screen.getByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
    await screen.findByText(PHOTO_TRIAGE_COPY.flagsSaved);
    await idle();
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
    await waitFor(() => expect(screen.queryByText(PHOTO_TRIAGE_COPY.flagsSaved)).toBeNull());
    await elsewhere(id, 'b', { flag: 'pick' });
    await user.click(await screen.findByRole('button', { name: PHOTO_TRIAGE_COPY.flag }));
    expect(await screen.findByText(PHOTO_TRIAGE_COPY.flagFailed)).toBeTruthy();
  });

  it('says once that older changes are gone when the limit dropped them, even under a result still on screen', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await screen.findByRole('button', { name: SELECTION.undoMarks });
    const values = Array.from({ length: 100_000 }, (_, index) => ({ id: `p${index}`, before: null, after: 1 }));
    await act(async () => { await recordedWrite('another-project', async () => null, () => ({ projectId: 'another-project', createdAt: 1, field: 'rating', changes: values })); });
    expect(screen.queryByRole('button', { name: SELECTION.undoMarks })).toBeNull();
    await undoKey();
    expect(await screen.findByText(SELECTION.undoLimit)).toBeTruthy();
    expect(await marks(id)).toEqual([[null, 'pick'], [null, 'pick']]);
    await press('a', '2');
    await reaches(id, [[2, 'pick'], [2, 'pick']]);
    await waitFor(() => expect(screen.queryByText(SELECTION.undoLimit)).toBeNull());
    await undoKey();
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await undoKey();
    await settle();
    expect(screen.queryByText(SELECTION.undoLimit)).toBeNull();
  });

  it('undoes nothing from a button whose change stopped being the newest while it waited, and says so', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    const button = await screen.findByRole('button', { name: SELECTION.undoMarks });
    await idle();
    const answer = holdNextWrite();
    act(() => { void useLibraryStore.getState().setDocumentRating(id, 'a', 5); });
    await reaches(id, [[5, 'pick'], [null, 'pick']]);
    fireEvent.click(button);
    await answer();
    expect(await screen.findByText(SELECTION.undoNewerFirst)).toBeTruthy();
    expect(await marks(id)).toEqual([[5, 'pick'], [null, 'pick']]);
    await undoKey();
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('closes the result of a batch that was undone while it was still saving', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    const answer = holdNextWrite();
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await answer();
    await reaches(id, [[null, null], [null, null]]);
    expect(await screen.findByText(SELECTION.marksUndone)).toBeTruthy();
    expect(screen.queryByRole('region', { name: SELECTION.results })).toBeNull();
  });

  it('says nothing when a button’s change was already undone by the key', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await press('a', '2');
    await reaches(id, [[2, null], [2, null]]);
    await idle();
    await flagBoth(user);
    await reaches(id, [[2, 'pick'], [2, 'pick']]);
    const button = await screen.findByRole('button', { name: SELECTION.undoMarks });
    await idle();
    act(() => {
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
      button.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });
    await reaches(id, [[2, null], [2, null]]);
    await settle();
    expect(screen.getByText(SELECTION.marksUndone)).toBeTruthy();
    expect(screen.queryByText(SELECTION.undoNewerFirst)).toBeNull();
    expect(await marks(id)).toEqual([[2, null], [2, null]]);
  });

  it('drops a waiting Cmd+Z, and takes no focus, once the person has left for the editor', async () => {
    const user = userEvent.setup();
    const { useEditorStore } = await import('@/state/editorStore');
    const { id, button } = await undoButtons['the batch result'](user);
    await idle();
    button.focus();
    const answer = holdNextWrite();
    await press('a', '5');
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    act(() => useEditorStore.setState({ hubOpen: false }));
    await answer();
    await settle();
    expect([...document.querySelectorAll('[data-project-photo-target]')]).not.toContain(document.activeElement);
    act(() => useEditorStore.setState({ hubOpen: true }));
    await settle();
    expect(await marks(id)).toEqual([[5, null], [null, 'pick']]);
  });

  it('drops a waiting Cmd+Z when the person left and came back before its turn', async () => {
    const { useEditorStore } = await import('@/state/editorStore');
    const id = await open();
    const answer = holdNextWrite();
    await press('a', '5');
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    act(() => useEditorStore.setState({ hubOpen: false }));
    act(() => useEditorStore.setState({ hubOpen: true }));
    await answer();
    await settle();
    expect(await marks(id)).toEqual([[5, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it.each([false, true])('saves every rating pressed while another is still saving, in order, and still takes back the last one first (product groups %s)', async groupByProduct => {
    const id = await open({ groupByProduct });
    await waitFor(() => expect(tile('b')).toBeTruthy());
    act(() => tile('a').focus());
    const answer = holdNextWrite();
    fireEvent.keyDown(tile('a'), { key: '2' });
    await reaches(id, [[2, null], [null, null]]);
    fireEvent.keyDown(tile('a'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tile('b'));
    for (const key of ['4', 'p', '5']) { fireEvent.keyDown(tile('b'), { key }); await settle(); }
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await answer();
    await reaches(id, [[2, null], [4, 'pick']]);
    await settle();
    expect(await marks(id)).toEqual([[2, null], [4, 'pick']]);
    await undoKey();
    await reaches(id, [[2, null], [4, null]]);
  });

  it('keeps the pressed order when a rating follows Cmd+Z before the first one is saved', async () => {
    const id = await open();
    const answer = holdNextWrite();
    fireEvent.keyDown(tile('a'), { key: '2' });
    await reaches(id, [[2, null], [null, null]]);
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    fireEvent.keyDown(tile('b'), { key: '4' });
    await settle();
    await answer();
    await reaches(id, [[null, null], [4, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('saves a rating pressed while an Undo is still being saved', async () => {
    const id = await open();
    fireEvent.keyDown(tile('a'), { key: '2' });
    await reaches(id, [[2, null], [null, null]]);
    await settle();
    const answer = holdNextWrite();
    fireEvent.keyDown(document.body, { key: 'z', metaKey: true });
    await reaches(id, [[null, null], [null, null]]);
    fireEvent.keyDown(tile('b'), { key: '4' });
    await settle();
    await answer();
    await reaches(id, [[null, null], [4, null]]);
  });

  it('moves focus from the product groups’ Undo to a photo, whether it was used or another write removed it', async () => {
    const user = userEvent.setup();
    const id = await open({ groupByProduct: true, selected: ['b'] });
    await act(async () => { await useLibraryStore.getState().setDocumentsProductFamily(id, ['a', 'b'].map(refId => ({
      refId, productFamily: { kind: 'family', id: 'door', label: 'Door' } }))); });
    await user.click(await screen.findByRole('button', { name: PROJECT_GRID_COPY.details('Alpha') }));
    await user.click(await screen.findByRole('menuitem', { name: PRODUCT_FAMILY_COPY.notThisProduct }));
    const undo = () => document.querySelector<HTMLButtonElement>('[data-product-family-undo]');
    await waitFor(() => expect(undo()).not.toBeNull());
    await idle();
    undo()!.focus();
    await act(async () => { await useLibraryStore.getState().setDocumentRating(id, 'a', 2); });
    await waitFor(() => expect(undo()).toBeNull());
    expect(document.activeElement).toBe(tile('b'));
    await undoKey();
    await waitFor(() => expect(undo()).not.toBeNull());
    await idle();
    await user.click(undo()!);
    await waitFor(() => expect(undo()).toBeNull());
    await waitFor(() => expect(document.activeElement).toBe(tile('a')));
  });

  it('applies the Rejects filter when Cull closes via Show Rejects and removes rejects in batched chunks with Stop', async () => {
    const user = userEvent.setup();
    const id = await open();
    // Flag Beta as reject, then simulate Cull closing via "Show Rejects (1)".
    await press('b', 'x');
    await reaches(id, [[null, null], [null, 'reject']]);
    act(() => {
      useLibraryStore.getState().closeCull({ projectId: id, kind: 'filter-flag', flag: 'reject' });
    });

    // Grid filters to rejects only and surfaces "Remove All Rejected from Project".
    await waitFor(() => {
      expect(document.querySelector('[data-project-photo-target="a"]')).toBeNull();
      expect(document.querySelector('[data-project-photo-target="b"]')).not.toBeNull();
      expect(document.querySelector('[data-doc-batch-remove-rejects="true"]')).not.toBeNull();
    });

    // The canvas sits behind the hub in the app; it is where a dialog's focus goes when nothing better is named.
    const canvas = document.createElement('section');
    canvas.id = 'canvas-workspace'; canvas.tabIndex = -1;
    document.body.append(canvas);

    // Open the Reject Removal dialog and confirm batched removal removes Beta cleanly.
    await user.click(document.querySelector<HTMLButtonElement>('[data-doc-batch-remove-rejects="true"]')!);
    const confirmButton = await screen.findByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.removeRejects });
    await user.click(confirmButton);
    await waitFor(async () => {
      const storedProject = (await loadProjectStrict(id))!;
      expect(storedProject.documents.map((doc) => doc.id)).toEqual(['a']);
    });
    // The Remove button left with its last reject: closing the result lands on a control of this page.
    const result = await screen.findByRole('alertdialog', { name: 'Rejects Removed' });
    await user.click(within(result).getAllByRole('button', { name: 'Close' }).at(-1)!);
    await waitFor(() => expect(screen.queryByRole('alertdialog')).toBeNull());
    await waitFor(() => expect(document.activeElement?.closest('[data-project-detail]')).not.toBeNull());
    canvas.remove();
  });

  it('applies P, 5, 0, and U to a 3-photo selection in one Undo step each while keeping unfocused-selection single edits isolated', async () => {
    sequence += 1;
    const id = `undo-selection-keys-${sequence}`;
    const photo = (ref: string, title: string): LibraryDocumentRef => ({ ...versionedDocument(), id: ref, title, width: 1000, height: 1000 });
    const saved = await saveProject(project(id, [photo('a', 'Alpha'), photo('b', 'Beta'), photo('c', 'Gamma'), photo('d', 'Delta')]));
    useLibraryStore.setState({ projects: [saved], hubProjectId: id });
    render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);

    fireEvent.click(tile('a'));
    fireEvent.click(tile('c'), { shiftKey: true });

    // A focused photo outside the selection still edits only itself.
    await press('d', '3');
    await reaches(id, [[null, null], [null, null], [null, null], [3, null]]);

    // Rating and flagging on any selected photo updates all 3 selected photos and reverts all 3 on one Cmd+Z.
    await press('a', 'p');
    await reaches(id, [[null, 'pick'], [null, 'pick'], [null, 'pick'], [3, null]]);
    await press('b', '5');
    await reaches(id, [[5, 'pick'], [5, 'pick'], [5, 'pick'], [3, null]]);
    await press('c', '0');
    await reaches(id, [[null, 'pick'], [null, 'pick'], [null, 'pick'], [3, null]]);
    await press('a', 'u');
    await reaches(id, [[null, null], [null, null], [null, null], [3, null]]);

    await undoKey(tile('a'));
    await reaches(id, [[null, 'pick'], [null, 'pick'], [null, 'pick'], [3, null]]);
    await undoKey(tile('a'));
    await reaches(id, [[5, 'pick'], [5, 'pick'], [5, 'pick'], [3, null]]);
    await undoKey(tile('a'));
    await reaches(id, [[null, 'pick'], [null, 'pick'], [null, 'pick'], [3, null]]);
    await undoKey(tile('a'));
    await reaches(id, [[null, null], [null, null], [null, null], [3, null]]);
  });

  it('shows the undo notice inside the status band row without adding a sibling block above the grid', async () => {
    const id = await open();
    await press('a', '4');
    await reaches(id, [[4, null], [null, null]]);
    await undoKey();
    const notice = await screen.findByText(SELECTION.marksUndone);
    const band = document.querySelector<HTMLElement>('[data-catalogue-band]')!;
    expect(band).not.toBeNull();
    expect(band.contains(notice)).toBe(true);
    expect(notice.getAttribute('aria-live')).toBe('polite');
    expect(notice.getAttribute('aria-atomic')).toBe('true');
    expect(notice.className).toContain('text-secondary');
    expect(notice.className).toContain('text-right');
    // No duplicate or stray notice rendered outside the status band.
    expect(screen.getAllByText(SELECTION.marksUndone)).toHaveLength(1);
  });
});
