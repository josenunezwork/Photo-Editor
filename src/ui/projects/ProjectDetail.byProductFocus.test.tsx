// @vitest-environment jsdom
// By Product draws a photo that needs the person twice: in the need-you row and in its product group. Focus returns to
// the copy the action started from, else to the tile beside that copy, and never to <body> or the canvas behind the page.
import { act, cleanup, fireEvent, render, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore, type CullExitAction } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { ProjectDetail } from './ProjectDetail';
import { PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { writeProjectGridView } from './projectGridViewState';
import { nextProjectPhoto } from './projectShownOrder';

const mocks = vi.hoisted(() => ({ states: new Map<string, ProjectPhotoResolvedLookState>() }));
vi.mock('./useProjectPhotoLookStates', async (original) => ({
  ...(await original<typeof import('./useProjectPhotoLookStates')>()),
  useProjectPhotoLookSnapshot: () => ({ states: mocks.states, resolvedStates: mocks.states, fixedPhotoIds: new Set(), status: 'ready' }),
}));
// The row's own markup around the page's own tiles, all on show; what the row says and decides has its own tests.
vi.mock('@/ui/projects/catalogue-flow/CatalogueCheckStrip', () => ({
  CatalogueNeedYou: ({ held, renderTile }: { held: readonly LibraryDocumentRef[]; renderTile: (ref: LibraryDocumentRef) => React.ReactNode }) =>
    <section data-need-you-row="true"><div data-need-you-group="cropped-at-edge">
      {held.map(ref => <div key={ref.id} data-need-you-tile={ref.id}>{renderTile(ref)}</div>)}
    </div></section>,
}));
vi.mock('./ProjectGridThumbnail', () => ({ ProjectGridThumbnail: () => null }));
vi.mock('./families-lazy/projectFamilyScan', () => ({ cachedProductShape: () => null, scanProjectFamilyShapes: vi.fn(async () => new Map()) }));
vi.mock('./SyncControls', () => ({ CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null }));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));

const PROJECT = 'project-focus';
const HELD = ['h0', 'h1', 'h2'];
const photo = (id: string, family: string, addedAt: number): LibraryDocumentRef => ({ id, title: `Photo ${id}`, width: 8, height: 8, layerCount: 1,
  thumbnail: null, addedAt, source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1,
  productFamily: { kind: 'family', id: family, label: family } });
// Door: h0 r0 h1 r1. Locker: h2 r2 r3.
const DOCUMENTS = [['h0', 'door'], ['r0', 'door'], ['h1', 'door'], ['r1', 'door'], ['h2', 'locker'], ['r2', 'locker'], ['r3', 'locker']]
  .map(([id, family], index) => photo(id!, family!, 100 - index));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const initialJobs = useAutomationJobsStore.getState();
const row = () => document.querySelector<HTMLElement>('[data-need-you-row]')!;
const families = () => document.querySelector<HTMLElement>('[data-project-families-grid]')!;
const target = (host: HTMLElement, id: string) => host.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`);
const page = () => useLibraryStore.getState().projects[0]!;
const setDocuments = (documents: LibraryDocumentRef[]) => useLibraryStore.setState({ projects: [{ ...page(), documents }] });
const frame = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 40); }); });
/** Longer than the page's last-resort landing waits. */
const settle = () => act(async () => { await new Promise(resolve => { setTimeout(resolve, 180); }); });

function Detail() {
  const current = useLibraryStore(state => state.projects[0]!);
  // As in the app, the page sits inside the canvas workspace, where a dialog drops focus when its opener is gone.
  return <section id="canvas-workspace" tabIndex={-1}><ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /></section>;
}
async function mount(byProduct = true) {
  writeProjectGridView(PROJECT, { groupByProduct: byProduct });
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
  await waitFor(() => expect(row()).not.toBeNull());
  await waitFor(() => expect(document.querySelector(byProduct ? '[data-project-families-grid] [data-project-photo-target]' : '[data-project-doc-grid]')).not.toBeNull());
  await frame();
}

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  Element.prototype.scrollIntoView = vi.fn();
  const project: LibraryProject = { id: PROJECT, name: 'Focus', createdAt: 1, updatedAt: 20, documents: DOCUMENTS };
  await saveProject(project);
  mocks.states = new Map(DOCUMENTS.map(ref => [ref.id, HELD.includes(ref.id) ? 'needs-check' : 'kept']));
  useAutomationJobsStore.setState({ jobs: [{
    id: 'job-1', status: 'succeeded', lease: null, createdAt: 5, updatedAt: 6, control: { kind: 'none' },
    plan: { kind: 'project-method-v1', recipeId: 'look-1', target: { kind: 'project', projectId: PROJECT }, attachments: [],
      projectMethod: { reviewDrafts: true, projectCreatedAt: 1, targets: DOCUMENTS.map(ref => ({ documentRefId: ref.id })) } },
    batchSummary: { total: 7, completed: 7, processed: 7, nextOrdinal: 7, activeOrdinal: null },
  } as unknown as AutomationJobRecord] });
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: PROJECT, cullRequest: null, cullExitAction: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  document.body.innerHTML = '';
  useLibraryStore.setState(initialLibrary, true);
  useEditorStore.setState(initialEditor, true);
  useAutomationJobsStore.setState(initialJobs, true);
  vi.unstubAllGlobals();
});

/** Opens Cull from its button and closes it as the overlay does: focus is inside it, and leaves with it. */
async function cull(exit?: CullExitAction, whileOpen?: () => void) {
  const button = document.querySelector<HTMLButtonElement>('[data-cull-open]')!;
  button.focus();
  await act(async () => { fireEvent.click(button); });
  const overlay = document.createElement('div');
  overlay.setAttribute('role', 'dialog');
  overlay.tabIndex = -1;
  document.body.append(overlay);
  await act(async () => { overlay.focus(); });
  if (whileOpen) await act(async () => { whileOpen(); });
  await act(async () => { overlay.remove(); useLibraryStore.getState().closeCull(exit); });
  await frame();
  return button;
}
const reveal = (photoId: string): CullExitAction => ({ projectId: PROJECT, kind: 'reveal', photoId });

describe('focus after Cull', () => {
  it('returns to the photo Cull was on, in its product group', async () => {
    await mount();
    expect(target(row(), 'h1')).not.toBeNull();
    await cull(reveal('h1'));
    expect(document.activeElement).toBe(target(families(), 'h1'));
  });

  it('goes to the next photo of the same group when the photo has left, and to the one before at the group\'s end', async () => {
    await mount();
    await cull(reveal('r0'), () => setDocuments(DOCUMENTS.filter(ref => ref.id !== 'r0')));
    expect(document.activeElement).toBe(target(families(), 'h1'));
    await cull(reveal('r1'), () => setDocuments(DOCUMENTS.filter(ref => ref.id !== 'r1')));
    expect(document.activeElement).toBe(target(families(), 'h1'));
  });

  it('returns to the Cull button when Cull names no photo', async () => {
    await mount();
    const button = await cull();
    expect(document.activeElement).toBe(button);
  });

  it('focuses the revealed photo in the plain grid and in the need-you row above it', async () => {
    await mount(false);
    await cull(reveal('r2'));
    expect(document.activeElement).toBe(target(document.querySelector<HTMLElement>('[data-project-doc-grid]')!, 'r2'));
    await cull(reveal('h1'));
    expect(document.activeElement).toBe(target(row(), 'h1'));
  });
});

describe('focus after Quick Look and Rename', () => {
  it.each([['need-you row', row], ['product group', families]] as const)('Quick Look returns to the copy in the %s', async (_name, host) => {
    await mount();
    const tile = target(host(), 'h1')!;
    act(() => tile.focus());
    fireEvent.keyDown(tile, { key: ' ' });
    await waitFor(() => expect(document.querySelector('[data-project-quick-look]')).not.toBeNull());
    fireEvent.keyDown(document.activeElement!, { key: 'Escape' });
    await waitFor(() => expect(document.querySelector('[data-project-quick-look]')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(target(host(), 'h1'));
  });

  it.each([['need-you row', row], ['product group', families]] as const)('Rename from the right-click menu returns to the copy in the %s', async (_name, host) => {
    const user = userEvent.setup();
    await mount();
    fireEvent.contextMenu(target(host(), 'h1')!);
    const item = await waitFor(() => [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(node => node.textContent?.startsWith(PROJECT_GRID_COPY.renameOne))!);
    await user.click(item);
    const dialog = await waitFor(() => { const found = document.querySelector<HTMLElement>('[role="dialog"]'); expect(found).not.toBeNull(); return found!; });
    await user.click(within(dialog).getByRole('button', { name: PROJECT_GRID_COPY.cancel }));
    await waitFor(() => expect(document.querySelector('[role="dialog"]')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(target(host(), 'h1'));
  });

  it.each([['need-you row', row], ['product group', families]] as const)('Undo of a rename returns to the copy selected in the %s', async (_name, host) => {
    const user = userEvent.setup();
    await mount();
    await user.click(target(host(), 'h1')!);
    await user.keyboard('{F2}');
    const input = await waitFor(() => { const found = document.querySelector<HTMLInputElement>('[role="dialog"] input'); expect(found).not.toBeNull(); return found!; });
    await user.clear(input);
    await user.type(input, 'New name{Enter}');
    const undo = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('[data-project-detail] [role="status"] button')].find(node => node.textContent === PROJECT_GRID_COPY.undo);
      expect(found).toBeTruthy();
      return found!;
    });
    await settle();
    act(() => undo.focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(undo.isConnected).toBe(false));
    await settle();
    expect(document.activeElement).toBe(target(host(), 'h1'));
  });
});

describe('focus after an action takes a tile away', () => {
  async function openRemove(user: ReturnType<typeof userEvent.setup>, id: string) {
    await user.click(within(row()).getByRole('button', { name: PROJECT_GRID_COPY.details(`Photo ${id}`) }));
    await user.click(document.querySelector<HTMLButtonElement>(`[data-project-doc-remove="${id}"]`)!);
    return waitFor(() => { const found = document.querySelector<HTMLElement>('[role="alertdialog"]'); expect(found).not.toBeNull(); return found!; });
  }

  it('Remove from the need-you row hands focus along that row, not into a product group', async () => {
    useLibraryStore.setState({ removeDocumentFromProject: vi.fn(async (_id: string, refId: string) => {
      setDocuments(page().documents.filter(ref => ref.id !== refId));
      return { status: 'changed' as const, project: page() };
    }) } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
    const user = userEvent.setup();
    await mount();
    // The last tile of the row: the next one in the page is a product group's first photo.
    const dialog = await openRemove(user, 'h2');
    await user.click(within(dialog).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.removeOneTitle }));
    await waitFor(() => expect(target(row(), 'h2')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(target(row(), 'h1'));
  });

  it('Cancel on Remove returns to the photo it was asked for', async () => {
    const user = userEvent.setup();
    await mount();
    const dialog = await openRemove(user, 'h1');
    await user.click(within(dialog).getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(document.querySelector('[role="alertdialog"]')).toBeNull());
    await settle();
    expect(document.activeElement?.closest('[data-need-you-tile]')?.getAttribute('data-need-you-tile')).toBe('h1');
  });

  it('a flag that filters the photo out moves to the next photo of the need-you row', async () => {
    writeProjectGridView(PROJECT, { query: { ...(await import('./projectPhotoQueryModel')).EMPTY_PROJECT_PHOTO_QUERY, flag: 'unflagged' } });
    useLibraryStore.setState({ setDocumentFlag: vi.fn(async (_id: string, refId: string, flag: 'pick' | 'reject' | null) => {
      setDocuments(page().documents.map(ref => ref.id === refId ? { ...ref, flag: flag ?? undefined } : ref));
      return { status: 'changed' as const, project: page() };
    }) } as unknown as Partial<ReturnType<typeof useLibraryStore.getState>>);
    const user = userEvent.setup();
    await mount();
    await user.click(within(row()).getByRole('button', { name: PROJECT_GRID_COPY.details('Photo h0') }));
    act(() => document.querySelector<HTMLButtonElement>('[data-project-doc-flag-toggle="h0"]')!.focus());
    await user.keyboard('{Enter}');
    await waitFor(() => expect(target(row(), 'h0')).toBeNull());
    await settle();
    expect(document.activeElement).toBe(target(row(), 'h1'));
  });

  it('a photo that leaves its product group hands focus to the next one there', async () => {
    await mount();
    act(() => target(families(), 'h1')!.focus());
    await act(async () => { setDocuments(DOCUMENTS.filter(ref => ref.id !== 'h1')); });
    expect(document.activeElement).toBe(target(families(), 'r1'));
  });

  it.each([true, false])('a need-you photo that no longer needs the person hands focus along the row (By Product %s)', async byProduct => {
    await mount(byProduct);
    act(() => target(row(), 'h0')!.focus());
    await act(async () => {
      mocks.states = new Map([...mocks.states, ['h0', 'kept']]);
      setDocuments([...DOCUMENTS]);
    });
    expect(target(row(), 'h0')).toBeNull();
    expect(document.activeElement).toBe(target(row(), 'h1'));
  });
});

describe('the order Save & Next Photo follows', () => {
  const walk = () => {
    const ids = ['h0'];
    for (let next = nextProjectPhoto(page(), 'h0'); next; next = nextProjectPhoto(page(), next.id)) ids.push(next.id);
    return ids;
  };
  it('is the grid order, photos that need a look first', async () => {
    await mount(false);
    expect(walk()).toEqual(['h0', 'h1', 'h2', 'r0', 'r1', 'r2', 'r3']);
  });
  it('is the product order in By Product', async () => {
    await mount(true);
    const drawn = [...families().querySelectorAll('[data-project-photo-target]')].map(tile => tile.getAttribute('data-project-photo-target'));
    await waitFor(() => expect(walk()).toEqual(drawn.slice(drawn.indexOf('h0'))));
    expect(walk()).not.toEqual(['h0', 'h1', 'h2', 'r0', 'r1', 'r2', 'r3']);
  });
});
