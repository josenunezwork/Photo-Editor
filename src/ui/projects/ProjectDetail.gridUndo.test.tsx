// @vitest-environment jsdom
// Cmd+Z on the project page takes back the newest rating, flag, rename or grouping, then the one before, against real storage.
import { IDBFactory } from 'fake-indexeddb';
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { loadProjectStrict, saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { captureTriageFlagChange } from '@/lib/library/projectTriageFlags';
import { useLibraryStore } from '@/state/libraryStore';
import { useProjectTriageStore } from '@/state/projectTriageStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PRODUCT_FAMILY_COPY } from './families-lazy/productFamilyCopy';
import { PROJECT_DOCUMENT_SELECTION_COPY as SELECTION } from './projectDetailCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { writeProjectGridView } from './projectGridViewState';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { installProjectDetailHarness, project, RoutedProjectDetail, versionedDocument } from './ProjectDetail.interactions.harness';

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
afterEach(() => { useProjectTriageStore.setState({ view: null }); vi.unstubAllGlobals(); });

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
const press = async (ref: string, key: string) => { await idle(); fireEvent.keyDown(tile(ref), { key }); };
const reaches = (id: string, expected: unknown) => waitFor(async () => expect(await marks(id)).toEqual(expected));
/** Long enough for a wrongly started undo write to land. */
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 40)); });
const visit = (id: string | null) => act(() => useLibraryStore.getState().selectHubProject(id));
async function flagBoth(user: ReturnType<typeof userEvent.setup>) {
  await user.click(screen.getByRole('button', { name: SELECTION.moreLabel }));
  (await screen.findByRole('menuitem', { name: SELECTION.flagSubmenu })).focus();
  await user.keyboard('{ArrowRight}');
  await user.click(await screen.findByRole('menuitem', { name: SELECTION.pick }));
}
const BOTH = { selected: ['a', 'b'], selectionMode: true };

describe('one undo order in the project grid', () => {
  it('takes back a rating key before the batch flag made earlier, then the flag', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await press('a', '5');
    await reaches(id, [[5, 'pick'], [null, 'pick']]);

    await undoKey(tile('a'));
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await undoKey(tile('a'));
    await reaches(id, [[null, null], [null, null]]);
  });

  it('lets the batch result’s own Undo take back that batch only, after a newer rating', async () => {
    const user = userEvent.setup();
    const id = await open(BOTH);
    await flagBoth(user);
    await reaches(id, [[null, 'pick'], [null, 'pick']]);
    await press('a', '5');
    await reaches(id, [[5, 'pick'], [null, 'pick']]);
    await idle();
    await user.click(await screen.findByRole('button', { name: SELECTION.undoMarks }));
    await reaches(id, [[5, null], [null, null]]);
    await undoKey();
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
    await act(async () => { await useLibraryStore.getState().setDocumentRating(id, 'a', 1); });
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
    const { setDocumentFlag, undoDocumentsMark } = useLibraryStore.getState();
    useLibraryStore.setState({ setDocumentFlag: async () => { throw new Error('storage unavailable'); },
      undoDocumentsMark: async () => { throw new Error('storage unavailable'); } });
    await press('a', 'p');
    await screen.findByText(PROJECT_GRID_COPY.metadataFailed);
    await undoKey();
    await settle();
    expect(await marks(id)).toEqual([[3, null], [null, null]]);
    act(() => useLibraryStore.setState({ setDocumentFlag, undoDocumentsMark }));
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });

  it('remembers the order after leaving the project, including a write that landed after leaving', async () => {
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
    await reaches(id, [[2, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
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
    await screen.findByText(PRODUCT_FAMILY_COPY.savedCorrection);
    visit(null);
    writeProjectGridView(id, { groupByProduct: false });
    visit(id);
    await waitFor(() => expect(document.querySelector('[data-project-families-grid]')).toBeNull());
    await undoKey();
    await waitFor(async () => expect((await stored(id, 'a')).productFamily).toEqual({ kind: 'family', id: 'door', label: 'Door' }));

    visit(null);
    writeProjectGridView(id, { groupByProduct: true });
    visit(id);
    await leaveOut('Beta');
    await waitFor(async () => expect((await stored(id, 'b')).productFamily).toEqual({ kind: 'loose' }));
    await screen.findByText(PRODUCT_FAMILY_COPY.savedCorrection);
    const newer = { kind: 'family' as const, id: 'lock', label: 'Lock' };
    await act(async () => { await useLibraryStore.getState().setDocumentProductFamily(id, 'b', newer); });
    await undoKey();
    expect(await screen.findByText(PRODUCT_FAMILY_COPY.nothingToUndo)).toBeTruthy();
    expect((await stored(id, 'b')).productFamily).toEqual(newer);
  });

  it('counts the flags Ask’s photo review saved as the newest change', async () => {
    const id = await open();
    await press('a', '3');
    await reaches(id, [[3, null], [null, null]]);
    await idle();
    const current = (await loadProjectStrict(id))!;
    act(() => useProjectTriageStore.setState({ view: { projectId: id, createdAt: current.createdAt, token: {}, phase: 'ready', done: 2, total: 2,
      result: { request: { kind: 'blurry' }, photos: [{ id: 'b', reason: 'Soft' }], summary: 'One soft photo', flag: 'reject' } as never,
      offer: captureTriageFlagChange(current, ['b'], 'reject'), undo: null, message: null, busy: false } }));
    const { flagProjectTriage } = await import('./projectTriageActions');
    await act(async () => { await flagProjectTriage(); });
    expect(await marks(id)).toEqual([[3, null], [null, 'reject']]);
    await undoKey();
    await reaches(id, [[3, null], [null, null]]);
    await undoKey();
    await reaches(id, [[null, null], [null, null]]);
  });
});
