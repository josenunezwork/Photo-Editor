// @vitest-environment jsdom
import { requestProjectVersionInspection } from './projectVersionInspectionRequest';
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory } from 'fake-indexeddb';
import { loadProjectStrict, mutateProject, saveProject } from '@/lib/library/libraryDb';
import * as photoNames from '@/lib/library/projectPhotoNames';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { ASK_ENTRY_COPY } from '@/lib/shell/askEntryCopy';
import { automationJobsDatabase } from '@/lib/automation/project/jobs/database';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { undoneProject, type ProjectChange } from '@/lib/library/projectChangeUndo';
import { useLibraryStore } from '@/state/libraryStore';
import { recordedWrite } from '@/state/projectChangeOrder';
import { CanvasActionsProvider, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { writeProjectGridView } from './projectGridViewState';
import { EMPTY_PROJECT_PHOTO_QUERY } from './projectPhotoQueryModel';
import { PROJECT_PHOTO_QUERY_COPY } from './projectPhotoQueryCopy';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import { BATCH_EXPORT_REVIEW_COPY } from './batch-export-review-lazy/batchExportReviewCopy';
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { PRODUCT_FAMILY_COPY } from './families-lazy/productFamilyCopy';
import { PROJECT_DETAIL_COPY, PROJECT_DOCUMENT_SELECTION_COPY } from './projectDetailCopy';
import { ProjectDetail } from './ProjectDetail';
import { PROJECT_METHODS_LAUNCH } from './projectMethodsRequest';
import { PROJECT_SELECTION_INSPECTOR_COPY } from './projectDocumentSelectionInspectorCopy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { installProjectDetailHarness, dropOnDetail, versionedDocument, project, InstallActions, renderDetail, RoutedProjectDetail, ingest, getHandle } from './ProjectDetail.interactions.harness';

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null,
  PlaceholderDownloadButton: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/lib/library/projectDocuments', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/projectDocuments')>()),
  snapshotBytesForRefs: vi.fn(async () => 0),
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => null),
  estimateBrowserStorage: vi.fn(async () => null),
}));

vi.mock('@/lib/platform/fsAccess', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/platform/fsAccess')>()),
  supportsFileSystemAccess: vi.fn(() => false),
  supportsDirectoryPicker: vi.fn(() => false),
  getHandleFromDataTransferItem: vi.fn(),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  isIngestableFileName: (name: string) => name.endsWith('.png'),
  ingestFilesToProject: vi.fn(async () => ({ added: 1, skipped: [], total: 1, stopped: false })),
  ingestSummaryToast: vi.fn(() => 'Added one file.'),
}));


installProjectDetailHarness();

describe('photo manager grid', () => {
  it('is a grid whose rows own its cells, under headings for the sections below it', () => {
    const shown = project('project-1', [versionedDocument(), { ...versionedDocument(), id: 'ref-2', title: 'Second photo' }]);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);
    const photos = screen.getByRole('grid');
    const cells = within(photos).getAllByRole('gridcell');
    const rows = within(photos).getAllByRole('row');
    const columns = Number(photos.getAttribute('aria-colcount'));
    expect(photos.getAttribute('aria-rowcount')).toBe(String(Math.ceil(2 / columns)));
    expect(rows.map(row => row.getAttribute('aria-rowindex'))).toEqual(rows.map((_, index) => String(index + 1)));
    expect(rows.flatMap(row => row.getAttribute('aria-owns')!.split(' '))).toEqual(cells.map(cell => cell.id));
    expect(new Set(cells.map(cell => cell.id)).size).toBe(2);
    expect(within(cells[1]!).getByRole('button', { name: 'Second photo' }).getAttribute('data-project-photo-target')).toBe('ref-2');
    for (const toggle of ['data-project-brief-toggle', 'data-project-notes-toggle']) {
      expect(document.querySelector(`[${toggle}]`)!.closest('h2')).not.toBeNull();
    }
  });

  it('selects through the whole photo and moves selection with arrows, rates and flags with Cull keys', async () => {
    const second = { ...versionedDocument(), id: 'ref-2', title: 'Second photo' };
    const shown = project('project-1', [versionedDocument(), second]);
    useLibraryStore.setState({ projects: [shown] });
    const rating = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    const flag = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    useLibraryStore.setState({ setDocumentRating: rating, setDocumentFlag: flag });
    renderDetail(shown);
    const first = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(first).not.toBeNull();
    fireEvent.click(first);
    expect(first.getAttribute('aria-pressed')).toBe('true');
    fireEvent.keyDown(first, { key: 'ArrowRight' });
    const next = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-2"]')!;
    expect(document.activeElement).toBe(next);
    fireEvent.keyDown(next, { key: '5' });
    await waitFor(() => expect(rating).toHaveBeenCalledWith('project-1', 'ref-2', 5));
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.keyDown(next, { key: 'p' });
    await waitFor(() => expect(flag).toHaveBeenCalledWith('project-1', 'ref-2', 'pick'));
    await waitFor(() => expect(next.disabled).toBe(false));
    fireEvent.keyDown(next, { key: 'x' });
    await waitFor(() => expect(flag).toHaveBeenCalledWith('project-1', 'ref-2', 'reject'));
  });

  it('flags the whole selection in one batched write and Undo in the grid takes it back in one step', async () => {
    const { markedProject } = await import('@/lib/library/projectReviewMarks');
    const second = { ...versionedDocument(), id: 'ref-2', title: 'Second photo' };
    const shown = project('project-1', [versionedDocument(), second]);
    const flag = vi.fn();
    const setDocumentsMark = vi.fn(async (_id: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
      const marked = markedProject(useLibraryStore.getState().projects[0]!, ids, mark)!;
      useLibraryStore.setState({ projects: [marked.project] });
      await recordedWrite('project-1', async () => null, () => marked.receipt);
      return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
    });
    const undoProjectChange = vi.fn(async (change: ProjectChange) => {
      const { project: restored, outcome } = undoneProject(useLibraryStore.getState().projects[0]!, change);
      useLibraryStore.setState({ projects: [restored!] });
      return outcome;
    });
    useLibraryStore.setState({ projects: [shown], setDocumentFlag: flag, setDocumentsMark, undoProjectChange });
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-2'], selectionMode: true });
    const user = userEvent.setup();
    renderDetail(shown);
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.pick }));
    await waitFor(() => expect(setDocumentsMark).toHaveBeenCalledWith('project-1', ['ref-1', 'ref-2'], { field: 'flag', value: 'pick' }));
    expect(setDocumentsMark).toHaveBeenCalledTimes(1);
    expect(flag).not.toHaveBeenCalled();
    expect(await screen.findByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.undoMarks })).toBeTruthy();

    const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    await waitFor(() => expect(tile.disabled).toBe(false));
    fireEvent.keyDown(tile, { key: 'z', metaKey: true });
    await waitFor(() => expect(undoProjectChange).toHaveBeenCalledTimes(1));
    expect(useLibraryStore.getState().projects[0]!.documents.every(ref => ref.flag === undefined)).toBe(true);
    expect(await screen.findByText(PROJECT_DOCUMENT_SELECTION_COPY.marksUndone)).toBeTruthy();
    expect(screen.queryByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.undoMarks })).toBeNull();
  });

  it('rates through the nonmodal photo details without treating it as a blocking dialog', async () => {
    const shown = project();
    const rating = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    useLibraryStore.setState({ setDocumentRating: rating });
    renderDetail(shown);
    const user = userEvent.setup();
    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await user.click(screen.getByRole('button', { name: 'Rate Portrait 4 stars' }));
    await waitFor(() => expect(rating).toHaveBeenCalledWith('project-1', 'ref-1', 4));
  });

  it('includes selected photos hidden by a filter in an F2 bulk rename', async () => {
    const shown = project('project-1', [versionedDocument(), { ...versionedDocument(), id: 'ref-2', title: 'Second photo' }]);
    useLibraryStore.setState({ projects: [shown] });
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-2'], query: { ...EMPTY_PROJECT_PHOTO_QUERY, title: 'Port' } });
    renderDetail(shown);
    fireEvent.keyDown(document.querySelector('[data-project-photo-target]')!, { key: 'F2' });
    expect((await screen.findByRole('textbox', { name: PROJECT_GRID_COPY.pattern }) as HTMLInputElement).value).toBe('Photo {n}');
    expect(screen.getAllByRole('listitem')).toHaveLength(2);
  });

  describe('batch rename Undo across project visits', () => {
    const firstTitles = ['Locker', 'Blue locker', 'Mailbox'];
    const renamedTitles = ['Survey frame 1', 'Survey frame 2', 'Survey frame 3'];
    const makeProject = (id: string) => project(id, firstTitles.map((title, index) => ({
      id: `ref-${index + 1}`, title, width: 1000, height: 1000, layerCount: 1, thumbnail: null, addedAt: 1,
      source: { kind: 'placeholder', reason: 'remote-handle' },
    })));
    const titles = async (id: string) => (await loadProjectStrict(id))?.documents.map(ref => ref.title);
    const visit = (id: string | null) => act(() => useLibraryStore.getState().selectHubProject(id));
    const undoButton = () => screen.queryByRole('button', { name: PROJECT_GRID_COPY.undo });
    const openProject = async (shown: LibraryProject, ...otherProjects: LibraryProject[]) => {
      const projects = await Promise.all([shown, ...otherProjects].map(item => saveProject(item)));
      useLibraryStore.setState({ projects, hubProjectId: shown.id });
      render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><RoutedProjectDetail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
    };
    const renameBatch = async (user: ReturnType<typeof userEvent.setup>) => {
      const selection = PROJECT_DOCUMENT_SELECTION_COPY;
      await user.click(screen.getByRole('button', { name: selection.selectPhotos }));
      await user.click(screen.getByRole('button', { name: selection.selectAll }));
      await user.click(screen.getByRole('button', { name: selection.moreLabel }));
      await user.click(await screen.findByRole('menuitem', { name: PROJECT_GRID_COPY.renameMenu }));
      const input = screen.getByRole('textbox', { name: PROJECT_GRID_COPY.pattern });
      fireEvent.change(input, { target: { value: 'Survey frame {n}' } });
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.save }));
    };

    beforeEach(() => vi.stubGlobal('indexedDB', new IDBFactory()));
    afterEach(() => vi.unstubAllGlobals());

    it('restores the whole batch in one keyboard action and keeps a rating saved meanwhile', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-undo');
      await openProject(shown);
      await renameBatch(user);
      expect(await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeTruthy();
      expect(await titles(shown.id)).toEqual(renamedTitles);
      const rated = await mutateProject(shown.id, current => ({
        ...current, documents: current.documents.map(ref => ref.id === 'ref-1' ? { ...ref, rating: 5 } : ref),
      }));
      expect(rated.status).toBe('changed');
      const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
      await user.click(tile);
      await user.keyboard('{Meta>}z{/Meta}');
      await waitFor(() => expect(undoButton()).toBeNull());
      expect(await titles(shown.id)).toEqual(firstTitles);
      expect((await loadProjectStrict(shown.id))?.documents[0]?.rating).toBe(5);
    });

    it('ends Undo when the person leaves the project, and keeps the new names saved', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-return');
      const other = makeProject('rename-other');
      await openProject(shown, other);
      await renameBatch(user);
      expect(await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeTruthy();

      await user.click(document.querySelector<HTMLButtonElement>('[data-project-detail-back]')!);
      expect(document.querySelector('[data-project-detail]')).toBeNull();
      visit(other.id);
      expect(undoButton()).toBeNull();
      visit(null);
      visit(shown.id);
      expect(undoButton()).toBeNull();
      await user.click(document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!);
      await user.keyboard('{Meta>}z{/Meta}');
      expect(await titles(shown.id)).toEqual(renamedTitles);
      expect(await titles(other.id)).toEqual(firstTitles);
    });

    it('restores the other names when a photo title changed since the rename', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-conflict');
      await openProject(shown);
      await renameBatch(user);
      expect(await screen.findByRole('button', { name: PROJECT_GRID_COPY.undo })).toBeTruthy();
      const updated = await mutateProject(shown.id, current => ({
        ...current, documents: current.documents.map(ref => ref.id === 'ref-2' ? { ...ref, title: 'Another name' } : ref),
      }));
      expect(updated.status).toBe('changed');
      await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.undo }));
      expect(await screen.findByText('Earlier names restored. Skipped 1 photo changed again since.')).toBeTruthy();
      expect(await titles(shown.id)).toEqual([firstTitles[0], 'Another name', firstTitles[2]]);
      expect(undoButton()).toBeNull();
    });

    it('keeps Undo for a rename that finishes after leaving the detail view', async () => {
      const user = userEvent.setup();
      const shown = makeProject('rename-pending');
      await openProject(shown);
      let finishRename!: () => void;
      const pending = new Promise<void>(resolve => { finishRename = resolve; });
      const apply = photoNames.renameProjectPhotos;
      const delayed = vi.spyOn(photoNames, 'renameProjectPhotos').mockImplementationOnce(async (request, undo) => {
        await pending;
        return apply(request, undo);
      });
      try {
        await renameBatch(user);
        expect(delayed).toHaveBeenCalledTimes(1);
        visit(null);
        visit(shown.id);
        await act(async () => { finishRename(); await delayed.mock.results[0]?.value; });
        expect(await titles(shown.id)).toEqual(renamedTitles);
        await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.undo }));
        await waitFor(() => expect(undoButton()).toBeNull());
        expect(await titles(shown.id)).toEqual(firstTitles);
      } finally {
        delayed.mockRestore();
      }
    });
  });

  it('opens with a photo double click or Enter, while a single click only selects', async () => {
    const open = vi.fn(async () => ({ opened: false, reason: 'Test declined opening' }));
    const actions = { canAddDocumentTab: true, openLibrarySnapshotInTab: open, showToast: vi.fn() } as unknown as CanvasActions;
    renderDetail(project(), actions);
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(target).not.toBeNull();
    fireEvent.click(target);
    expect(open).not.toHaveBeenCalled();
    fireEvent.doubleClick(target);
    await waitFor(() => expect(open).toHaveBeenCalledWith('head', 'Portrait', { preserveHubOnOpen: true }));
    await waitFor(() => expect(target.disabled).toBe(false));
    fireEvent.keyDown(target, { key: 'Enter' });
    await waitFor(() => expect(open).toHaveBeenCalledTimes(2));
  });

  it('lets the second half of a double-click on a hub card neither select nor open the photo it lands on', async () => {
    const open = vi.fn(async () => ({ opened: false, reason: 'Test declined opening' }));
    renderDetail(project(), { canAddDocumentTab: true, openLibrarySnapshotInTab: open, showToast: vi.fn() } as unknown as CanvasActions);
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    fireEvent.click(target, { detail: 2 });
    fireEvent.doubleClick(target, { detail: 2 });
    expect(target.getAttribute('aria-pressed')).toBe('false');
    expect(open).not.toHaveBeenCalled();
    await new Promise(resolve => setTimeout(resolve, 0));
    // A double-click that starts on the photo still opens it.
    fireEvent.click(target, { detail: 1 });
    fireEvent.click(target, { detail: 2 });
    fireEvent.doubleClick(target, { detail: 2 });
    await waitFor(() => expect(open).toHaveBeenCalledTimes(1));
  });

  it('opens rename with F2 or the name, and toggles a fitted quick look with Space', async () => {
    renderDetail(project());
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(target).not.toBeNull();
    fireEvent.keyDown(target, { key: 'F2' });
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.renameOne })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.doubleClick(document.querySelector('[data-project-doc-title]')!);
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.renameOne })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    fireEvent.keyDown(target, { key: ' ' });
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeTruthy();
    expect(screen.getByRole('button', { name: PROJECT_GRID_COPY.quickLookClose })).toBe(document.activeElement);
    await userEvent.keyboard('[Space]');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('opens Photo Info from a photo’s details', async () => {
    renderDetail(project());
    await userEvent.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details('Portrait') }));
    await userEvent.click(await screen.findByRole('button', { name: 'Photo Info' }));
    expect(await screen.findByRole('dialog', { name: 'Photo Info' })).toBeTruthy();
  });

  it('keeps filters, sort and selection across an editor visit and remount', async () => {
    const shown = project();
    const view = renderDetail(shown);
    const target = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    expect(target).not.toBeNull();
    fireEvent.click(target);
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'Port' } });
    view.unmount();
    renderDetail(shown);
    expect((document.querySelector('[data-project-photo-title]') as HTMLInputElement).value).toBe('Port');
    expect(document.querySelector('[data-project-photo-target]')?.getAttribute('aria-pressed')).toBe('true');
  });

  it('selects contiguous ranges with Shift-click and Shift-Arrow, and toggles individual photos with Cmd/Ctrl-click', () => {
    const docs = Array.from({ length: 6 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Photo ${(index + 1).toString()}`,
      addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;

    fireEvent.click(tile('ref-1'));
    expect(pressedIds()).toEqual(['ref-1']);

    fireEvent.click(tile('ref-5'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-4', 'ref-5']);

    fireEvent.click(tile('ref-3'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3']);

    fireEvent.click(tile('ref-2'), { metaKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3']);

    fireEvent.click(tile('ref-5'), { ctrlKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5']);

    fireEvent.click(tile('ref-6'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5', 'ref-6']);

    fireEvent.click(tile('ref-2'));
    expect(pressedIds()).toEqual(['ref-2']);
    fireEvent.keyDown(tile('ref-2'), { key: 'ArrowRight', shiftKey: true });
    expect(pressedIds()).toEqual(['ref-2', 'ref-3']);
  });

  it('while Select is on, bare Arrow/Home/End move focus without dropping ticks and Space ticks the focused photo', async () => {
    const docs = Array.from({ length: 6 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Photo ${(index + 1).toString()}`,
      addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    writeProjectGridView('project-1', { selected: ['ref-1', 'ref-3', 'ref-5'], selectionMode: true });
    renderDetail(shown);

    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );
    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5']);

    tile('ref-1').focus();
    fireEvent.keyDown(tile('ref-1'), { key: 'ArrowRight' });
    expect(document.activeElement).toBe(tile('ref-2'));
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5']);

    fireEvent.keyDown(tile('ref-2'), { key: 'End' });
    expect(document.activeElement).toBe(tile('ref-6'));
    fireEvent.keyDown(tile('ref-6'), { key: 'Home' });
    expect(document.activeElement).toBe(tile('ref-1'));
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5']);

    fireEvent.keyDown(tile('ref-1'), { key: 'ArrowRight' });
    fireEvent.keyDown(tile('ref-2'), { key: ' ' });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-5']);
    expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull();
    fireEvent.keyDown(tile('ref-2'), { key: ' ' });
    expect(pressedIds()).toEqual(['ref-1', 'ref-3', 'ref-5']);
    expect(document.activeElement).toBe(tile('ref-2'));

    fireEvent.keyDown(tile('ref-2'), { key: 'ArrowRight', shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-5']);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
  });

  it('keeps browsing photos with Arrow keys while Quick Look is open and restores focus to the current photo on Space or Escape', async () => {
    const docs = [1, 2, 3].map(n => ({
      ...versionedDocument(),
      id: `ref-${n.toString()}`,
      title: `Catalogue Photo ${n.toString()}`,
      addedAt: 100 - n,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    tile('ref-1').focus();
    fireEvent.keyDown(tile('ref-1'), { key: ' ' });

    const dialog = await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook });
    expect(dialog.textContent).toContain('Catalogue Photo 1');
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(
      PROJECT_GRID_COPY.quickLookPosition(1, 3),
    );

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(dialog.textContent).toContain('Catalogue Photo 2');
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(
      PROJECT_GRID_COPY.quickLookPosition(2, 3),
    );
    expect(tile('ref-1').getAttribute('aria-pressed')).toBe('false');
    expect(tile('ref-2').getAttribute('aria-pressed')).toBe('false');

    fireEvent.keyDown(window, { key: 'ArrowRight' });
    expect(dialog.textContent).toContain('Catalogue Photo 3');
    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(dialog.textContent).toContain('Catalogue Photo 2');

    fireEvent.keyDown(window, { key: ' ' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
    expect(document.activeElement).toBe(tile('ref-2'));
    expect(tile('ref-2').tabIndex).toBe(0);
    expect(tile('ref-2').getAttribute('aria-pressed')).toBe('false');

    fireEvent.keyDown(tile('ref-2'), { key: ' ' });
    expect(await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.quickLookNext }));
    expect(document.querySelector('[data-quick-look-counter]')?.textContent).toBe(
      PROJECT_GRID_COPY.quickLookPosition(3, 3),
    );
    fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
    expect(document.activeElement).toBe(tile('ref-3'));
    expect(tile('ref-3').tabIndex).toBe(0);
    expect(tile('ref-3').getAttribute('aria-pressed')).toBe('false');
  });

  it('preserves a 10-photo range selection when opening, browsing, and closing Quick Look', async () => {
    const docs = Array.from({ length: 20 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Product ${(index + 1).toString()}`,
      addedAt: 200 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );
    const expectedRange = Array.from({ length: 10 }, (_, index) => `ref-${(index + 11).toString()}`);

    fireEvent.click(tile('ref-11'));
    fireEvent.click(tile('ref-20'), { shiftKey: true });
    expect(pressedIds()).toEqual(expectedRange);

    tile('ref-20').focus();
    fireEvent.keyDown(tile('ref-20'), { key: ' ' });
    const dialog = await screen.findByRole('dialog', { name: PROJECT_GRID_COPY.quickLook });
    expect(dialog.textContent).toContain('Product 20');
    expect(pressedIds()).toEqual(expectedRange);

    fireEvent.keyDown(window, { key: 'ArrowLeft' });
    expect(dialog.textContent).toContain('Product 19');
    expect(pressedIds()).toEqual(expectedRange);

    fireEvent.keyDown(document.activeElement ?? window, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: PROJECT_GRID_COPY.quickLook })).toBeNull());
    expect(pressedIds()).toEqual(expectedRange);
    expect(document.activeElement).toBe(tile('ref-19'));
    expect(tile('ref-19').tabIndex).toBe(0);
  });

  it('offers photo selection mode for a photo-only project and keeps document wording for mixed projects', () => {
    const photo = { ...versionedDocument(), capture: { orientation: 1 } };
    const shown = project('project-1', [photo]);
    const view = renderDetail(shown);
    const search = screen.getByRole('textbox', { name: PROJECT_PHOTO_QUERY_COPY.titleLabel });
    expect(search.getAttribute('placeholder')).toBe(PROJECT_PHOTO_QUERY_COPY.photoTitlePlaceholder);
    const checkbox = PROJECT_DOCUMENT_SELECTION_COPY.checkbox(photo.title);
    expect(screen.queryByRole('checkbox', { name: checkbox })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos }));
    expect(screen.getByRole('checkbox', { name: checkbox })).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.finish }));
    expect(screen.queryByRole('checkbox', { name: checkbox })).toBeNull();

    view.unmount();
    renderDetail(project('project-2', [photo, { ...versionedDocument(), id: 'ref-2', title: 'Artwork.psd', layerCount: 2 }]));
    expect(screen.getByRole('textbox', { name: PROJECT_PHOTO_QUERY_COPY.titleLabel }).getAttribute('placeholder'))
      .toBe(PROJECT_PHOTO_QUERY_COPY.titlePlaceholder);
    expect(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeTruthy();
  });

  it('shows the selection bar on the first modifier click and keeps its controls keyboard accessible', async () => {
    const docs = Array.from({ length: 5 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Photo ${(index + 1).toString()}`,
      addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );

    expect(screen.queryByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeNull();
    fireEvent.click(tile('ref-3'), { ctrlKey: true });
    const bar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    expect(within(bar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(1, 0))).toBeTruthy();
    fireEvent.click(tile('ref-3'), { metaKey: true });
    expect(screen.queryByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeNull();

    fireEvent.click(tile('ref-1'), { metaKey: true });
    fireEvent.click(tile('ref-2'), { shiftKey: true });
    expect(pressedIds()).toEqual(['ref-1', 'ref-2']);
    expect(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos }).getAttribute('aria-pressed')).toBe('false');

    const rangeBar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    const grid = document.querySelector('[data-project-doc-grid]')!;
    expect(grid.compareDocumentPosition(rangeBar) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    // Reveal Hidden and Make These Consistent live in the bar's More menu.
    const user = userEvent.setup();
    const more = within(rangeBar).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel });
    await user.click(more);
    const consistency = await screen.findByRole('menuitem', { name: PROJECT_METHODS_LAUNCH });
    const reason = screen.getByText(PROJECT_DOCUMENT_SELECTION_COPY.consistencySelectionMinimum);
    expect(consistency.getAttribute('aria-disabled')).toBe('true');
    expect(consistency.getAttribute('aria-describedby')).toBe(reason.id);
    expect(consistency.contains(reason)).toBe(true);
    fireEvent.click(consistency);
    expect(screen.queryByRole('dialog', { name: PROJECT_METHODS_LAUNCH })).toBeNull();
    expect(within(rangeBar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(2, 0))).toBeTruthy();
    expect(screen.queryByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.reveal })).toBeNull();

    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());
    const selectAll = within(rangeBar).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectAll });
    expect(selectAll.getAttribute('aria-disabled')).toBeNull();
    fireEvent.click(selectAll);
    expect(selectAll.getAttribute('title')).toBe(PROJECT_DOCUMENT_SELECTION_COPY.allShownSelected);
    expect(pressedIds()).toEqual(['ref-1', 'ref-2', 'ref-3', 'ref-4', 'ref-5']);
    await user.click(more);
    expect((await screen.findByRole('menuitem', { name: PROJECT_METHODS_LAUNCH })).getAttribute('aria-disabled')).toBeNull();
    expect(screen.queryByText(PROJECT_DOCUMENT_SELECTION_COPY.consistencySelectionMinimum)).toBeNull();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'No matching photo' } });
    expect(within(rangeBar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(5, 5))).toBeTruthy();
    const refused = within(rangeBar).getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectShown });
    expect(refused.getAttribute('aria-disabled')).toBe('true');
    expect(refused.getAttribute('title')).toBe(PROJECT_DOCUMENT_SELECTION_COPY.noneShown);
    await user.click(more);
    expect(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.reveal })).toBeTruthy();
    fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).toBeNull());

    within(rangeBar).getByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.title }).focus();
    await user.keyboard('{Enter}');
    const inspector = await screen.findByRole('region', { name: PROJECT_SELECTION_INSPECTOR_COPY.title });
    expect(document.activeElement).toBe(inspector);
    await user.tab();
    // One page: no page buttons, so Tab goes straight to the first photo's Exclude.
    expect(within(inspector).queryByRole('button', { name: PROJECT_SELECTION_INSPECTOR_COPY.previous })).toBeNull();
    expect(document.activeElement).toBe(within(inspector).getAllByRole('button')[0]);
  });

  it.each([1, 3])('seats Ask beside the project grid with exactly %i selected photos', (count) => {
    const docs = Array.from({ length: 4 }, (_, index) => ({
      ...versionedDocument(), id: `ref-${index + 1}`, title: `Photo ${index + 1}`, addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    useEditorStore.setState({ document: null });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    fireEvent.click(tile('ref-1'));
    if (count > 1) fireEvent.click(tile(`ref-${count}`), { shiftKey: true });
    const bar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    fireEvent.click(within(bar).getByRole('button', { name: ASK_ENTRY_COPY.label }));

    expect(useEditorStore.getState()).toMatchObject({ hubOpen: true, document: null });
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: true, surface: 'ask', hubAskProjectId: shown.id, projectScopeId: shown.id });
    expect(projectPhotoSelection(shown.id)).toEqual(docs.slice(0, count).map(doc => doc.id));
  });

  it('respects active size filters and search in Group by product and keeps Select and Cull scoped to visible photos', async () => {
    const { markedProject } = await import('@/lib/library/projectReviewMarks');
    const docs: LibraryDocumentRef[] = [
      { ...versionedDocument(), id: 'd-small-1', title: '01-custom-door-engraving-silver.jpg', width: 640, height: 640, thumbnail: null, addedAt: 106 },
      { ...versionedDocument(), id: 'l-small-1', title: '01-61362GY-A_f1.jpg', width: 320, height: 320, thumbnail: null, addedAt: 105 },
      { ...versionedDocument(), id: 'd-small-2', title: '28-custom-door-engraving-green.jpg', width: 640, height: 640, thumbnail: null, addedAt: 104 },
      { ...versionedDocument(), id: 'd-large-3', title: '31-custom-door-engraving-black.jpg', width: 1400, height: 1400, thumbnail: null, addedAt: 103 },
      { ...versionedDocument(), id: 'l-large-2', title: '02-62362TN-A_f.jpg', width: 1200, height: 1200, thumbnail: null, addedAt: 102 },
      { ...versionedDocument(), id: 'room-large', title: '67-band-room-installation.jpg', width: 1800, height: 1200, thumbnail: null, addedAt: 101 },
    ];
    const shown = project('project-1', docs);
    const setDocumentsMark = vi.fn(async (_id: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
      const marked = markedProject(useLibraryStore.getState().projects[0]!, ids, mark)!;
      useLibraryStore.setState({ projects: [marked.project] });
      await recordedWrite('project-1', async () => null, () => marked.receipt);
      return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
    });
    useLibraryStore.setState({ projects: [shown], cullRequest: null, setDocumentsMark });
    writeProjectGridView(shown.id, { groupByProduct: true, expanded: true });

    const user = userEvent.setup();
    renderDetail(shown);

    const familiesRegion = await screen.findByRole('region', { name: PRODUCT_FAMILY_COPY.regionLabel });
    expect(within(familiesRegion).getByText(PRODUCT_FAMILY_COPY.summary(2, 5, 1))).toBeTruthy();

    // Filter to "Smaller than 1000 px": large variants disappear, Door Engraving shrinks from 3 to 2 (so Make These Consistent hides),
    // and the 1 remaining locker photo moves to Not grouped instead of staying a 1-photo family.
    fireEvent.click(screen.getByRole('button', { name: `${PROJECT_PHOTO_QUERY_COPY.under1000} 3` }));

    await waitFor(() => {
      expect(within(familiesRegion).getByText(PRODUCT_FAMILY_COPY.summary(1, 2, 1))).toBeTruthy();
    });
    expect(document.querySelector('[data-project-doc-tile="d-large-3"]')).toBeNull();
    expect(document.querySelector('[data-project-doc-tile="l-large-2"]')).toBeNull();
    expect(document.querySelector('[data-project-doc-tile="room-large"]')).toBeNull();
    expect(within(familiesRegion).queryByRole('region', { name: 'Models 61362 – 62362' })).toBeNull();

    const doorRow = within(familiesRegion).getByRole('region', { name: 'Door Engraving' });
    const notGroupedRow = within(familiesRegion).getByRole('region', { name: 'Not grouped' });
    expect(within(doorRow).queryByRole('button', { name: PRODUCT_FAMILY_COPY.makeFamilyConsistentLabel('Door Engraving') })).toBeNull();
    expect(notGroupedRow.textContent).toContain('01-61362GY-A_f1.jpg');

    // Cull opens on the 3 visible photos in displayed grouped order (Door Engraving pair, then Not grouped).
    await user.click(document.querySelector<HTMLButtonElement>('[data-cull-open="true"]')!);
    expect(useLibraryStore.getState().cullRequest).toMatchObject({
      projectId: shown.id,
      documentIds: ['d-small-1', 'd-small-2', 'l-small-1'],
    });
    useLibraryStore.setState({ cullRequest: null });

    // Select mode + Select Shown + selection Flag action operate only on what is visible, in grouped order.
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectPhotos }));
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.selectShown }));
    const selectionBar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    expect(within(selectionBar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(3, 0))).toBeTruthy();
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.pick }));
    await waitFor(() => {
      expect(setDocumentsMark).toHaveBeenCalledWith(shown.id, ['d-small-1', 'd-small-2', 'l-small-1'], { field: 'flag', value: 'pick' });
    });

    // Narrow further with search: only matching visible photos stay shown.
    fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'door-engraving' } });
    await waitFor(() => {
      expect(within(familiesRegion).getByText(PRODUCT_FAMILY_COPY.summary(1, 2, 0))).toBeTruthy();
    });
    expect(document.querySelector('[data-project-doc-tile="l-small-1"]')).toBeNull();
  });

  it('makes a family override the grid’s most recent undoable action ahead of an earlier rating or flag', async () => {
    const { markedProject } = await import('@/lib/library/projectReviewMarks');
    const docs: LibraryDocumentRef[] = [
      { ...versionedDocument(), id: 'd-1', title: '01-custom-door-engraving-silver.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 102 },
      { ...versionedDocument(), id: 'd-2', title: '31-custom-door-engraving-black.jpg', width: 1000, height: 1000, thumbnail: null, addedAt: 101 },
    ];
    const shown = project('project-1', docs);
    const setDocumentsMark = vi.fn(async (_id: string, ids: readonly string[], mark: Parameters<typeof markedProject>[2]) => {
      const marked = markedProject(useLibraryStore.getState().projects[0]!, ids, mark)!;
      useLibraryStore.setState({ projects: [marked.project] });
      await recordedWrite('project-1', async () => null, () => marked.receipt);
      return { result: { status: 'changed' as const, project: marked.project }, receipt: marked.receipt };
    });
    const undoProjectChange = vi.fn(async (change: ProjectChange) => {
      const { project: restored, outcome } = undoneProject(useLibraryStore.getState().projects[0]!, change);
      useLibraryStore.setState({ projects: [restored!] });
      return outcome;
    });
    const setDocumentProductFamily = vi.fn(async (_id: string, refId: string, override: LibraryDocumentRef['productFamily'] | null) => {
      const current = useLibraryStore.getState().projects[0]!;
      const updated = {
        ...current,
        updatedAt: current.updatedAt + 1,
        documents: current.documents.map(doc => {
          if (doc.id !== refId) return doc;
          const copy: LibraryDocumentRef = { ...doc };
          if (override === null || override === undefined) delete copy.productFamily;
          else copy.productFamily = override;
          return copy;
        }),
      };
      useLibraryStore.setState({ projects: [updated] });
      const receipt: ProjectChange = { projectId: current.id, createdAt: current.createdAt, field: 'productFamily', changes: [{ id: refId,
        before: current.documents.find(doc => doc.id === refId)!.productFamily ?? null, after: override ?? null }] };
      await recordedWrite('project-1', async () => null, () => receipt);
      return { status: 'changed' as const, project: updated, receipt };
    });
    useLibraryStore.setState({ projects: [shown], setDocumentsMark, undoProjectChange, setDocumentProductFamily });
    writeProjectGridView(shown.id, { groupByProduct: true, selected: ['d-1'], selectionMode: true });

    const user = userEvent.setup();
    function LiveDetail() {
      const current = useLibraryStore(state => state.projects[0]!);
      return (
        <CanvasActionsProvider>
          <HostedAccessGate>
            <TooltipProvider>
              <ProjectDetail onBack={() => undefined} onDialogOpenChange={() => undefined} project={current} />
            </TooltipProvider>
          </HostedAccessGate>
        </CanvasActionsProvider>
      );
    }
    render(<LiveDetail />);

    await screen.findByRole('region', { name: PRODUCT_FAMILY_COPY.regionLabel });
    await user.click(screen.getByRole('button', { name: PROJECT_DOCUMENT_SELECTION_COPY.moreLabel }));
    await user.click(await screen.findByRole('menuitem', { name: PROJECT_DOCUMENT_SELECTION_COPY.pick }));
    await waitFor(() => expect(setDocumentsMark).toHaveBeenCalledTimes(1));
    expect(useLibraryStore.getState().projects[0]!.documents[0]!.flag).toBe('pick');

    await user.click(screen.getByRole('button', { name: PROJECT_GRID_COPY.details(docs[1]!.title) }));
    await user.click(await screen.findByRole('menuitem', { name: PRODUCT_FAMILY_COPY.notThisProduct }));
    await waitFor(() => expect(setDocumentProductFamily).toHaveBeenCalledWith(shown.id, 'd-2', { kind: 'loose' }));
    expect(useLibraryStore.getState().projects[0]!.documents[1]!.productFamily).toEqual({ kind: 'loose' });

    // First Cmd+Z undoes the family override, leaving the earlier pick flag intact.
    const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="d-1"]')!;
    fireEvent.keyDown(tile, { key: 'z', metaKey: true });
    await waitFor(() => expect(undoProjectChange).toHaveBeenCalledTimes(1));
    expect(useLibraryStore.getState().projects[0]!.documents[0]!.flag).toBe('pick');
    expect(useLibraryStore.getState().projects[0]!.documents[1]!.productFamily).toBeUndefined();

    // Second Cmd+Z now undoes the earlier pick flag.
    await screen.findByText(PROJECT_DOCUMENT_SELECTION_COPY.groupingUndone);
    const regroupedTile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="d-1"]')!;
    fireEvent.keyDown(regroupedTile, { key: 'z', metaKey: true });
    await waitFor(() => expect(undoProjectChange).toHaveBeenCalledTimes(2));
    expect(useLibraryStore.getState().projects[0]!.documents[0]!.flag).toBeUndefined();
  });
});

it('opens the requested photo versions after a project Ask navigation, including Strict Mode mount replay', async () => {
  const shown = project();
  useLibraryStore.setState({ projects: [shown] });
  useEditorStore.setState({ hubOpen: false, document: null });
  expect(requestProjectVersionInspection(shown.id, shown.documents[0]!.id)).toBe(true);
  renderDetail(shown, undefined, true);
  await waitFor(() => expect(document.querySelector('[data-doc-versions-popover="ref-1"]')).not.toBeNull());
  await act(async () => { await new Promise(resolve => window.requestAnimationFrame(resolve)); });
  expect(document.querySelector('[data-doc-versions-popover="ref-1"]')).not.toBeNull();
});

it('says an import once: a result with skipped files by its summary on the page, a clean one by toast', async () => {
  const shown = project('project-1', []);
  useLibraryStore.setState({ projects: [shown] });
  const showToast = vi.fn();
  const publish = vi.fn(() => true);
  const capture = vi.fn(() => ({
    visit: {},
    projectId: shown.id,
    projectCreatedAt: shown.createdAt,
    projectName: { text: shown.name, truncated: false },
    route: 'detail-drop' as const,
    consumed: false,
  }));
  ingest.mockResolvedValueOnce({ added: 1, skipped: [{ name: 'b.png', reason: 'bad' }], total: 2, stopped: false });
  getHandle.mockResolvedValue(null);
  render(
    <CanvasActionsProvider>
      <InstallActions actions={{ showToast } as unknown as CanvasActions} />
      <HostedAccessGate>
        <TooltipProvider>
          <ProjectDetail
            importResults={{ capture, publish }}
            onBack={() => undefined}
            onDialogOpenChange={() => undefined}
            project={shown}
          />
        </TooltipProvider>
      </HostedAccessGate>
    </CanvasActionsProvider>,
  );

  dropOnDetail('project-1');
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(1));
  expect(showToast).not.toHaveBeenCalled();

  // A clean receipt waits inside the band's closed Details, so without the toast nothing on the page would say it.
  ingest.mockResolvedValueOnce({ added: 2, skipped: [], total: 2, stopped: false });
  await waitFor(() => expect(document.querySelector('[data-ingest-stop]')).toBeNull());
  dropOnDetail('project-1');
  await waitFor(() => expect(publish).toHaveBeenCalledTimes(2));
  expect(showToast).toHaveBeenCalledTimes(1);
});

it('shows per-photo look state pills, compact dimensions, full filename text, auto-square, and the direct By Product toggle', async () => {
  const docs: LibraryDocumentRef[] = [
    {
      ...versionedDocument(),
      id: 'p-kept',
      title: '63-S-54368TN-standard-metal-locker_f2',
      width: 1000,
      height: 1000,
      source: { kind: 'snapshot', tileDocumentId: 'head-kept', fidelity: 'editable' },
    },
    {
      ...versionedDocument(),
      id: 'p-ready',
      title: '63-S-54368TN-standard-metal-locker_f3',
      width: 1000,
      height: 1000,
      versions: [],
      source: { kind: 'snapshot', tileDocumentId: 'head-ready', fidelity: 'editable' },
    },
    {
      ...versionedDocument(),
      id: 'p-check',
      title: '67-band-room-installation',
      width: 525,
      height: 639,
      versions: [],
      source: { kind: 'snapshot', tileDocumentId: 'head-check', fidelity: 'editable' },
    },
  ];
  const shown = project('project-1', docs);
  const job = {
    id: 'look-job-1',
    status: 'succeeded',
    updatedAt: 200,
    plan: {
      kind: PROJECT_METHOD_JOB_KIND,
      recipeId: 'look-1',
      recipeVersion: 1,
      target: { kind: 'project', projectId: shown.id },
      projectMethod: {
        projectCreatedAt: shown.createdAt,
        targets: docs.map(doc => ({ documentRefId: doc.id })),
      },
    },
  } as unknown as AutomationJobRecord;
  const items = [
    { ordinal: 0, documentRefId: 'p-kept', status: 'succeeded', startedAt: 150, methodKeep: { state: 'kept', publication: { headTileDocumentId: 'head-kept' } } },
    { ordinal: 1, documentRefId: 'p-ready', status: 'succeeded', startedAt: 150, methodResult: { resultId: 'res-ready' } },
    { ordinal: 2, documentRefId: 'p-check', status: 'skipped', startedAt: 150, error: { code: 'needs-check', message: 'Needs review' } },
  ] as unknown as AutomationJobItem[];
  const listItemsSpy = vi.spyOn(automationJobsDatabase, 'listItems').mockResolvedValue({ items, corruptCount: 0 });
  useAutomationJobsStore.setState({ jobs: [job] });
  useLibraryStore.setState({ projects: [shown] });

  try {
    const view = renderDetail(shown);
    await waitFor(() => {
      expect(document.querySelector('[data-project-doc-tile="p-kept"] [data-project-look-state="kept"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.kept);
      expect(document.querySelector('[data-project-doc-tile="p-ready"] [data-project-look-state="ready"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
      expect(document.querySelector('[data-project-doc-tile="p-check"] [data-project-look-state="needs-check"]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates['needs-check']);
    });

    // A tile that shows a state drops the size line: one fact per caption row.
    expect(document.querySelector('[data-project-doc-meta="p-kept"]')).toBeNull();
    expect(document.querySelector('[data-project-doc-meta="p-check"]')).toBeNull();
    expect(document.querySelector('[data-project-doc-footer="p-kept"] .flex-nowrap')).not.toBeNull();
    const keptTitle = document.querySelector<HTMLButtonElement>('[data-project-doc-title="p-kept"]')!;
    // The name is shortened once, by width (a truncating head and a fixed tail), never cut in the text itself.
    expect(keptTitle.textContent).toBe(docs[0]!.title);
    expect(keptTitle.textContent).toContain('_f2');

    // Auto-square defaults to true when >= 60% of project photos are square (2 of 3 = 66.7%).
    const firstTileFrame = document.querySelector<HTMLElement>('[data-project-doc-tile="p-kept"] > div')!;
    expect(firstTileFrame.style.aspectRatio).toBe('1 / 1');

    // By Product is the Arrange row of the View popover, not a toolbar button.
    expect(screen.queryByRole('button', { name: PROJECT_GRID_COPY.byProduct })).toBeNull();
    await userEvent.setup().click(screen.getByRole('button', { name: PROJECT_GRID_COPY.view }));
    const byProduct = screen.getByRole('button', { name: PROJECT_GRID_COPY.byProduct });
    expect(byProduct.getAttribute('data-project-group-toggle')).toBe('true');
    expect(byProduct.getAttribute('aria-pressed')).toBe('false');

    // Explicit user preference overrides auto-square.
    view.unmount();
    writeProjectGridView(shown.id, { square: false });
    renderDetail(shown);
    const overriddenFrame = document.querySelector<HTMLElement>('[data-project-doc-tile="p-kept"] > div')!;
    expect(overriddenFrame.style.aspectRatio).toBe('');
  } finally {
    listItemsSpy.mockRestore();
    useAutomationJobsStore.setState({ jobs: [] });
  }
});

it('opens the unified export dialog from Export Photos and Export Shown with project scope options', async () => {
  const user = userEvent.setup();
  const docs: LibraryDocumentRef[] = [
    { ...versionedDocument(), id: 'e1', title: 'locker-1', width: 1000, height: 1000 },
    { ...versionedDocument(), id: 'e2', title: 'locker-2', width: 1000, height: 1000, versions: [] },
  ];
  const shown = project('export-proj', docs);
  const actions = { showToast: vi.fn() } as unknown as CanvasActions;
  useLibraryStore.setState({ projects: [shown] });
  useAutomationJobsStore.setState({ hydrationState: 'ready' });
  renderDetail(shown, actions);

  await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.exportPhotos }));
  const projectDialog = await screen.findByRole('dialog', { name: 'Export Photos' });
  expect(within(projectDialog).getByRole('combobox', { name: 'Photos to include' }).textContent).toContain('All photos (2)');
  await user.click(within(projectDialog).getByRole('button', { name: 'Cancel' }));
  await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Export Photos' })).toBeNull());

  // Filtering and clicking Export Shown routes through the same batch export review dialog.
  fireEvent.change(document.querySelector('[data-project-photo-title]')!, { target: { value: 'locker-1' } });
  const shownButton = document.querySelector<HTMLButtonElement>('[data-doc-batch-export]')!;
  expect(shownButton.textContent).toBe('Export Shown…');
  // On the floating bar at the foot, not on a row that would push the photos down.
  expect(shownButton.closest('[data-project-selection-floating]')).not.toBeNull();
  expect(shownButton.className).toContain('min-h-7');
  expect(shownButton.className).not.toContain('min-h-8');
  await user.click(shownButton);
  const shownDialog = await screen.findByRole('dialog', { name: 'Export Photos' });
  expect(within(shownDialog).getByRole('button', { name: 'Export 1 Photo' })).toBeTruthy();
});

it('defaults the header export to the visible picks', async () => {
  const user = userEvent.setup();
  const docs = [
    { ...versionedDocument(), id: 'picked', flag: 'pick' as const },
    { ...versionedDocument(), id: 'unpicked' },
  ];
  const shown = project('export-picks', docs);
  useLibraryStore.setState({ projects: [shown] });
  useAutomationJobsStore.setState({ hydrationState: 'ready' });
  renderDetail(shown, { showToast: vi.fn() } as unknown as CanvasActions);

  await user.click(screen.getByRole('button', { name: PROJECT_PHOTO_QUERY_COPY.filters }));
  await user.click(screen.getByRole('button', { name: `${PROJECT_PHOTO_QUERY_COPY.picks} 1` }));
  await user.click(screen.getByRole('button', { name: PROJECT_DETAIL_COPY.exportPhotos }));
  const dialog = within(await screen.findByRole('dialog', { name: BATCH_EXPORT_REVIEW_COPY.projectTitle }));
  const scope = dialog.getByRole('combobox', { name: BATCH_EXPORT_REVIEW_COPY.scopeLabel });
  expect(scope.textContent).toContain(BATCH_EXPORT_REVIEW_COPY.scopeOption(PROJECT_BATCH_EXPORT_COPY.shownPicks, 1));
  expect(dialog.getByRole('button', { name: BATCH_EXPORT_REVIEW_COPY.confirm(1) })).toBeTruthy();
  expect(dialog.queryByRole('button', { name: BATCH_EXPORT_REVIEW_COPY.confirm(2) })).toBeNull();
});

describe('keyboard selection marks, clear keys, Home/End, and Cmd+A', () => {
  it('clears a single photo rating with 0 and flag with U via direct grid metadata writes', async () => {
    const shown = project('project-1', [{ ...versionedDocument(), id: 'ref-1', title: 'Alpha', rating: 4, flag: 'pick' }]);
    const cleared = project('project-1', [{ ...versionedDocument(), id: 'ref-1', title: 'Alpha' }]);
    const rate = vi.fn(async () => ({ status: 'changed' as const, project: cleared }));
    const flag = vi.fn(async () => ({ status: 'changed' as const, project: cleared }));
    useLibraryStore.setState({ projects: [shown], setDocumentRating: rate, setDocumentFlag: flag });
    renderDetail(shown);

    const tile = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    fireEvent.click(tile);
    fireEvent.keyDown(tile, { key: '0' });
    await waitFor(() => expect(rate).toHaveBeenCalledWith('project-1', 'ref-1', null));
    await waitFor(() => expect(tile.disabled).toBe(false));
    fireEvent.keyDown(tile, { key: 'u' });
    await waitFor(() => expect(flag).toHaveBeenCalledWith('project-1', 'ref-1', null));
  });

  it('jumps with Home/End and extends selection with Shift+End in the flat grid', () => {
    const docs = Array.from({ length: 5 }, (_, index) => ({
      ...versionedDocument(),
      id: `ref-${(index + 1).toString()}`,
      title: `Photo ${(index + 1).toString()}`,
      addedAt: 100 - index,
    }));
    const shown = project('project-1', docs);
    useLibraryStore.setState({ projects: [shown] });
    renderDetail(shown);

    const tile = (id: string) => document.querySelector<HTMLButtonElement>(`[data-project-photo-target="${id}"]`)!;
    const pressedIds = () =>
      Array.from(document.querySelectorAll<HTMLButtonElement>('[data-project-photo-target][aria-pressed="true"]')).map(
        button => button.dataset.projectPhotoTarget,
      );

    fireEvent.click(tile('ref-2'));
    expect(pressedIds()).toEqual(['ref-2']);
    fireEvent.keyDown(tile('ref-2'), { key: 'End', shiftKey: true });
    expect(document.activeElement).toBe(tile('ref-5'));
    expect(pressedIds()).toEqual(['ref-2', 'ref-3', 'ref-4', 'ref-5']);

    fireEvent.keyDown(tile('ref-5'), { key: 'Home' });
    expect(document.activeElement).toBe(tile('ref-1'));
    expect(pressedIds()).toEqual(['ref-1']);

    fireEvent.keyDown(tile('ref-1'), { key: 'End' });
    expect(document.activeElement).toBe(tile('ref-5'));
    expect(pressedIds()).toEqual(['ref-5']);
  });

  it('selects only shown photos on Cmd+A when no input or modal has focus, and leaves native Cmd+A inside the filter input', () => {
    const docs = [
      { ...versionedDocument(), id: 'ref-1', title: 'Red chair', addedAt: 103 },
      { ...versionedDocument(), id: 'ref-2', title: 'Red table', addedAt: 102 },
      { ...versionedDocument(), id: 'ref-3', title: 'Blue lamp', addedAt: 101 },
    ];
    const shown = project('project-1', docs);
    const rate = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    const flag = vi.fn(async () => ({ status: 'changed' as const, project: shown }));
    const batch = vi.fn(async () => ({ result: { status: 'changed' as const, project: shown }, receipt: null }));
    useLibraryStore.setState({ projects: [shown], setDocumentRating: rate, setDocumentFlag: flag, setDocumentsMark: batch });
    renderDetail(shown);

    const search = screen.getByRole('textbox', { name: PROJECT_PHOTO_QUERY_COPY.titleLabel });
    fireEvent.change(search, { target: { value: 'Red' } });
    expect(document.querySelectorAll('[data-project-photo-target]')).toHaveLength(2);

    // Inside the filter input, Cmd+A and single review keys are not swallowed or routed to grid marking.
    search.focus();
    const insideInput = fireEvent.keyDown(search, { key: 'a', metaKey: true });
    expect(insideInput).toBe(true);
    expect(screen.queryByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select })).toBeNull();
    for (const key of ['p', 'x', 'u', '5', '0', 'Home', 'End']) {
      expect(fireEvent.keyDown(search, { key })).toBe(true);
    }
    expect(rate).not.toHaveBeenCalled();
    expect(flag).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();

    // Outside inputs, Cmd+A prevents browser chrome text selection and selects only the 2 shown photos.
    const first = document.querySelector<HTMLButtonElement>('[data-project-photo-target="ref-1"]')!;
    first.focus();
    const onGrid = fireEvent.keyDown(first, { key: 'a', metaKey: true });
    expect(onGrid).toBe(false);
    const bar = screen.getByRole('region', { name: PROJECT_DOCUMENT_SELECTION_COPY.select });
    expect(within(bar).getByText(PROJECT_DOCUMENT_SELECTION_COPY.selected(2, 0))).toBeTruthy();
    expect(document.querySelector('[data-project-photo-target="ref-1"]')?.getAttribute('aria-pressed')).toBe('true');
    expect(document.querySelector('[data-project-photo-target="ref-2"]')?.getAttribute('aria-pressed')).toBe('true');

    // Even with a multi-photo selection active, typing review keys inside a text field never marks photos.
    search.focus();
    for (const key of ['p', 'x', 'u', '5', '0']) {
      expect(fireEvent.keyDown(search, { key })).toBe(true);
    }
    expect(rate).not.toHaveBeenCalled();
    expect(flag).not.toHaveBeenCalled();
    expect(batch).not.toHaveBeenCalled();
  });
});

