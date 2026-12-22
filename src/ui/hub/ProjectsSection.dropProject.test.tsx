// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { ReactNode } from 'react';
import type { IngestSummary } from '@/lib/library/bulkIngest';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_LIFECYCLE_COPY } from '@/ui/projects/projectLifecycleCopy';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/ui/projects/ProjectDetail', () => ({
  ProjectDetail: ({ project, importNotice, showPhotos }: { project: LibraryProject; importNotice?: ReactNode; showPhotos?: { ids: readonly string[] } | null }) =>
    <div data-show-photos={showPhotos?.ids.join(' ')} data-testid="detail">{project.name}{importNotice}</div>,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => false),
}));

vi.mock('@/lib/library/bulkIngest', async (importOriginal) => {
  const { ingestSaveFailureSentence, isIngestableFileName } = await importOriginal<typeof import('@/lib/library/bulkIngest')>();
  return {
    ingestFilesToProject: vi.fn(),
    ingestSummaryToast: vi.fn(() => 'Added files.'),
    discardIngestedSnapshots: vi.fn(async () => undefined),
    ingestSaveFailureSentence,
    isIngestableFileName,
  };
});

const { openFileList, openFolderPicker, showToast } = vi.hoisted(() => ({
  openFileList: vi.fn(async () => undefined),
  openFolderPicker: vi.fn(async () => undefined),
  showToast: vi.fn(),
}));
vi.mock('@/ui/canvas/CanvasActionsContext', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/ui/canvas/CanvasActionsContext')>()),
  useCanvasActions: () => ({ openFileList, openFolderPicker, showToast }),
}));

import { discardIngestedSnapshots, ingestFilesToProject } from '@/lib/library/bulkIngest';
import { LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE, MAX_LIBRARY_PROJECT_DOCUMENTS } from '@/lib/library/libraryDb';
import { readProjectGridView } from '@/ui/projects/projectGridViewState';
import { folderScanDepthNotice } from '@/ui/projects/folderScanCopy';
import { requestDropProject, takeDropProjectRequest } from './hubDropProject';
import { DROP_PREVIEW_LIMIT } from './hubDropPreviews';
import { ProjectsSection } from './ProjectsSection';
import { PROJECTS_SECTION_COPY } from './projectsSectionCopy';
import { START_SECTION_COPY } from './startSectionCopy';
import { GHOST } from '@/ui/projects/projectButtonStyles';

const ingest = vi.mocked(ingestFilesToProject);
const discard = vi.mocked(discardIngestedSnapshots);
const receipt = (id: string) => ({ tileDocumentId: id, estimatedBytes: 64, fidelity: 'editable' }) as never;
const originalLibrary = useLibraryStore.getState();
const originalWorkspace = useAgentWorkspaceStore.getState();

function ref(id: string): LibraryDocumentRef {
  return { id, title: id, width: 4000, height: 3000, layerCount: 1, thumbnail: null, source: { kind: 'placeholder' }, addedAt: 1 } as unknown as LibraryDocumentRef;
}

function deferredIngest() {
  let resolve!: (summary: IngestSummary) => void;
  const promise = new Promise<IngestSummary>((settle) => { resolve = settle; });
  return { promise, resolve };
}

function photos(count: number): File[] {
  return Array.from({ length: count }, (_, index) => new File(['jpg'], `photo-${index.toString()}.jpg`, { type: 'image/jpeg' }));
}

function renderProjects(): void {
  render(
    <CanvasActionsProvider>
      <TooltipProvider><ProjectsSection /></TooltipProvider>
    </CanvasActionsProvider>,
  );
}

let created: LibraryProject[] = [];

beforeEach(() => {
  ingest.mockReset();
  discard.mockClear();
  openFileList.mockClear();
  openFolderPicker.mockClear();
  showToast.mockClear();
  while (takeDropProjectRequest()) { /* Clear any request left behind by a failed assertion. */ }
  created = [];
  useEditorStore.getState().setHubOpen(true);
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, liveRunGuard: false, open: false });
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    hubSection: 'projects',
    hubProjectId: null,
    // Named for today, as a dated drop is, so the new project must take the "(2)" suffix on any day.
    projects: [{ id: 'old', name: new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'long', year: 'numeric' }).format(new Date()), createdAt: 1, updatedAt: 1, documents: [] }],
    remoteProjects: [],
    createProject: vi.fn(async (name: string, documents: readonly LibraryDocumentRef[] = []) => {
      const project: LibraryProject = { id: `dropped-${(created.length + 1).toString()}`, name, createdAt: 2, updatedAt: 2, documents: [...documents] };
      created.push(project);
      useLibraryStore.setState((state) => ({ projects: [...state.projects, project] }));
      return project;
    }),
  });
});

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  useLibraryStore.setState(originalLibrary);
  useAgentWorkspaceStore.setState(originalWorkspace);
});

describe('importing a folder from Projects', () => {
  it('creates one named project with nested linked photos and offers a separate way to open tabs', async () => {
    const files = photos(201);
    const handles = files.map(file => ({ kind: 'file', name: file.name, getFile: async () => file }));
    const readSkipped = vi.fn();
    let nested: { kind: string; name: string; values: () => AsyncIterable<unknown> } = {
      kind: 'directory', name: 'seven', values: readSkipped,
    };
    for (let depth = 6; depth >= 2; depth -= 1) {
      const child = nested;
      const entries = depth === 3 ? [handles[200]!, child] : [child];
      nested = {
        kind: 'directory', name: depth.toString(),
        async *values() { yield* entries; },
      };
    }
    const picker = vi.fn(async () => ({
      name: 'Spring catalogue',
      async *values() {
        yield* handles.slice(0, 200);
        yield nested;
        yield { kind: 'file', name: 'inventory.csv', getFile: vi.fn() };
      },
    }));
    vi.stubGlobal('showDirectoryPicker', picker);
    const staged = files.map(file => ref(file.name));
    ingest.mockImplementation(async (_sources, id, deps) => {
      await deps.addDocumentsToProject!(id, staged);
      return { added: staged.length, skipped: [], total: staged.length, stopped: false };
    });
    renderProjects();

    fireEvent.click(screen.getByRole('button', { name: /^Import Folder/i }));

    expect(picker).toHaveBeenCalledWith({ mode: 'read' });
    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]).toMatchObject({ name: 'Spring catalogue', documents: staged });
    expect(ingest.mock.calls[0]?.[0]).toEqual(files.map((file, index) => ({ file, handle: handles[index] })));
    expect(readSkipped).not.toHaveBeenCalled();
    expect(showToast.mock.calls.filter(([message]) => message === folderScanDepthNotice(1, 6)))
      .toEqual([[folderScanDepthNotice(1, 6), 'info']]);
    expect(openFolderPicker).not.toHaveBeenCalled();
    expect(openFileList).not.toHaveBeenCalled();
    await screen.findByText('Spring catalogue', { selector: '[data-testid="detail"]' });

    fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.openInTabs }));
    expect(openFileList).toHaveBeenCalledWith(files, {}, handles);
  });

  it('leaves an empty library unchanged after a cancelled picker or an unsupported folder', async () => {
    useLibraryStore.setState({ projects: [] });
    const readUnsupported = vi.fn();
    const picker = vi.fn()
      .mockRejectedValueOnce(Object.assign(new Error('Cancelled'), { name: 'AbortError' }))
      .mockResolvedValueOnce({
        name: 'Packing slips',
        async *values() { yield { kind: 'file', name: 'inventory.csv', getFile: readUnsupported }; },
      });
    vi.stubGlobal('showDirectoryPicker', picker);
    renderProjects();

    const importButton = screen.getByRole('button', { name: PROJECTS_SECTION_COPY.importFolderPrimary });
    await act(async () => { fireEvent.click(importButton); });
    expect(picker).toHaveBeenCalledTimes(1);
    expect(showToast).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);

    await act(async () => { fireEvent.click(importButton); });
    expect(picker).toHaveBeenCalledTimes(2);
    expect(showToast).toHaveBeenCalledWith(PROJECTS_SECTION_COPY.importFolderEmpty, 'info');
    expect(readUnsupported).not.toHaveBeenCalled();
    expect(ingest).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
  });

  it('reports the new project without leaving Archived when the owner navigates there during import', async () => {
    const [file] = photos(1);
    vi.stubGlobal('showDirectoryPicker', async () => ({
      name: 'Single photo catalogue',
      async *values() { yield { kind: 'file', name: file!.name, getFile: async () => file }; },
    }));
    const pending = deferredIngest();
    ingest.mockImplementation(async (_sources, id, deps) => {
      await deps.addDocumentsToProject!(id, [ref('saved-photo')]);
      return pending.promise;
    });
    // The scope switch only shows once something is archived.
    useLibraryStore.setState((state) => ({ projects: [...state.projects, { id: 'shelved', name: 'Shelved', createdAt: 1, updatedAt: 1, archivedAt: 1, documents: [] }] }));
    renderProjects();

    fireEvent.click(screen.getByRole('button', { name: PROJECTS_SECTION_COPY.importFolder }));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    fireEvent.click(screen.getByRole('button', { name: PROJECT_LIFECYCLE_COPY.archived }));
    await act(async () => pending.resolve({ added: 1, skipped: [], total: 1, stopped: false }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    expect(screen.getByRole('region', { name: PROJECT_LIFECYCLE_COPY.archived })).toBeTruthy();
    expect(showToast).toHaveBeenCalledWith(
      START_SECTION_COPY.dropProjectAdded(1, created[0]!.name), 'success', expect.any(Object),
    );
  });
});

describe('several photos dropped on the hub', () => {
  it('creates one project, imports into it, and lands on its full-width grid without auto-selecting or opening Ask', async () => {
    localStorage.clear();
    useAgentWorkspaceStore.getState().setShowAskOnPhotoOpen(false);
    const pending = deferredIngest();
    ingest.mockImplementation(async (sources, projectId, deps) => {
      const result = await pending.promise;
      await deps.addDocumentsToProject!(projectId, sources.map((_, index) => ref(`doc-${index.toString()}`)));
      return result;
    });
    const openInTabs = vi.fn();
    const files = photos(5);
    const handle = { kind: 'file', name: 'photo-0.jpg' } as FileSystemFileHandle;
    requestDropProject({ files, handles: [handle, null, null, null, null], folderName: null, openInTabs });
    renderProjects();

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    const status = await waitFor(() => {
      const text = document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent;
      expect(text).toMatch(/\(2\)”…$/u);
      return text;
    });
    expect(created).toHaveLength(0);
    expect(ingest.mock.calls[0]![0]).toHaveLength(5);
    expect(ingest.mock.calls[0]![0][0]).toEqual({ file: files[0], handle });
    expect(useEditorStore.getState().hubOpen).toBe(true);

    await act(async () => pending.resolve({ added: 5, skipped: [], total: 5, stopped: false }));

    await waitFor(() => expect(created).toHaveLength(1));
    const [project] = created;
    expect(status).toBe(START_SECTION_COPY.dropProjectAdding(0, 5, project!.name));
    await waitFor(() => expect(document.querySelector('[data-hub-drop-project="landed"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdded(5, project!.name)));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe(project!.id);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: false,
      projectScopeId: null,
    });
    expect(projectPhotoSelection(project!.id)).toEqual([]);
    expect(readProjectGridView(project!.id)).toMatchObject({
      selected: [],
      selectionMode: false,
    });
    expect(document.querySelector('[data-project-import-results]')).toBeNull();
    expect(takeDropProjectRequest()).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.openInTabs }));
    expect(openInTabs).toHaveBeenCalledTimes(1);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: false,
      projectScopeId: null,
      showAskOnPhotoOpen: false,
    });
    expect(screen.queryByRole('button', { name: START_SECTION_COPY.openInTabs })).toBeNull();
  });

  function stubObjectUrls(prefix: string) {
    const live = new Set<string>();
    let next = 0;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => { const url = `blob:${prefix}-${(next += 1).toString()}`; live.add(url); return url; }),
      revokeObjectURL: vi.fn((url: string) => { live.delete(url); }),
    }));
    return live;
  }
  const tiles = () => [...document.querySelectorAll<HTMLElement>('[data-hub-drop-tile]')];
  const tileSources = () => tiles().map((tile) => tile.querySelector('img')?.getAttribute('src') ?? 'grey');

  it('draws every dropped photo at once in the order the project opens in, brightens each as it is read, and fills the rail with the real count', async () => {
    const live = stubObjectUrls('drop');
    const pending = deferredIngest();
    let progress!: (done: number) => void;
    ingest.mockImplementation(async (sources, projectId, deps, options) => {
      progress = (done) => options?.onProgress?.(done, sources.length, true);
      const result = await pending.promise;
      const refs = sources.map((_, index) => ({ ...ref(`doc-${index.toString()}`), thumbnail: `data:image/png;base64,${index.toString()}` }));
      await deps.addDocumentsToProject!(projectId, refs);
      options?.onWritten?.(refs.map((written, index) => ({ ref: written, fileName: sources[index]!.file.name })));
      return result;
    });
    const files = [...photos(3), new File(['raw'], 'scan.heic')];
    requestDropProject({ files, handles: [null, null, null, null], folderName: 'Studio', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(tiles()).toHaveLength(4));
    const rail = () => document.querySelector<HTMLElement>('[data-hub-drop-rail]')!;
    // Newest added first, as the project grid sorts, so no tile moves when the project opens.
    expect(tileSources()).toEqual(['grey', 'blob:drop-3', 'blob:drop-2', 'blob:drop-1']);
    expect(tiles().map((tile) => tile.textContent)).toEqual(['scan', 'photo-2', 'photo-1', 'photo-0']);
    expect(tiles().map((tile) => tile.querySelector('img')?.style.opacity ?? 'grey')).toEqual(['grey', '0.4', '0.4', '0.4']);
    expect([rail().dataset.done, rail().dataset.total]).toEqual(['0', '4']);
    expect(document.querySelector('[data-hub-drop-hint]')).toBeNull();

    act(() => progress(2));
    expect(tiles().map((tile) => tile.dataset.hubDropTile)).toEqual(['waiting', 'waiting', 'read', 'read']);
    expect(tiles().map((tile) => tile.querySelector('img')?.style.opacity ?? 'grey')).toEqual(['grey', '0.4', '1', '1']);
    expect([rail().dataset.done, rail().dataset.total]).toEqual(['2', '4']);
    expect((rail().firstElementChild as HTMLElement).style.transform).toBe('translateX(-50%)');
    expect(screen.getByText(START_SECTION_COPY.dropProjectCount(2, 4))).toBeTruthy();
    expect(document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdding(2, 4, 'Studio'));
    expect(live.size).toBe(3);

    act(() => progress(4));
    await act(async () => pending.resolve({ added: 4, skipped: [], total: 4, stopped: false }));
    await waitFor(() => expect(useLibraryStore.getState().hubProjectId).toBe(created[0]!.id));
    expect(live.size).toBe(0);
    expect(document.querySelector('[src^="blob:"]')).toBeNull();
  });

  it('swaps a written photo to its stored thumbnail and frees its URL before the landing ends, and keeps a skipped photo dimmed', async () => {
    const live = stubObjectUrls('swap');
    const pending = deferredIngest();
    let step!: () => void;
    ingest.mockImplementation(async (sources, projectId, deps, options) => {
      step = () => {
        options?.onProgress?.(1, sources.length, true);
        options?.onProgress?.(2, sources.length, false);
        const written = { ...ref('doc-0'), thumbnail: 'data:image/png;base64,stored' };
        void deps.addDocumentsToProject!(projectId, [written]);
        options?.onWritten?.([{ ref: written, fileName: sources[0]!.file.name }]);
      };
      return pending.promise;
    });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: 'Studio', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(tiles()).toHaveLength(3));
    expect(live.size).toBe(3);
    act(() => step());
    expect(tileSources()).toEqual(['blob:swap-3', 'blob:swap-2', 'data:image/png;base64,stored']);
    expect(live.size).toBe(2);
    expect(tiles().map((tile) => tile.dataset.hubDropTile)).toEqual(['waiting', 'skipped', 'read']);
    expect(tiles()[1]!.querySelector('img')!.style.opacity).toBe('0.4');
    expect(tiles()[1]!.textContent).toContain(START_SECTION_COPY.dropProjectTileSkipped);

    await act(async () => pending.resolve({ added: 1, skipped: [{ name: 'photo-1.jpg', reason: 'unreadable' }], total: 3, stopped: false }));
    await waitFor(() => expect(live.size).toBe(0));
  });

  it('draws only the first screens of a large drop, in drop order, and counts the rest', async () => {
    const live = stubObjectUrls('big');
    const pending = deferredIngest();
    ingest.mockReturnValue(pending.promise);
    const files = photos(DROP_PREVIEW_LIMIT + 12);
    requestDropProject({ files, handles: files.map(() => null), folderName: 'Catalogue', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(tiles()).toHaveLength(DROP_PREVIEW_LIMIT));
    expect(live.size).toBe(DROP_PREVIEW_LIMIT);
    expect(tileSources()[0]).toBe('blob:big-1');
    expect(tiles().every((tile) => tile.querySelector('img')?.getAttribute('loading') === 'lazy')).toBe(true);
    expect(document.querySelector('[data-hub-drop-more]')?.textContent).toBe(START_SECTION_COPY.dropProjectMore(12));

    await act(async () => pending.resolve({ added: 0, skipped: [], total: files.length, stopped: true }));
    await waitFor(() => expect(live.size).toBe(0));
  });

  it('revokes every dropped photo URL when the landing fails', async () => {
    const live = new Set<string>();
    let next = 0;
    vi.stubGlobal('URL', Object.assign(class extends URL {}, {
      createObjectURL: vi.fn(() => { const url = `blob:fail-${(next += 1).toString()}`; live.add(url); return url; }),
      revokeObjectURL: vi.fn((url: string) => { live.delete(url); }),
    }));
    const pending = deferredIngest();
    ingest.mockImplementation(async () => { await pending.promise; throw new Error('read failed'); });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(live.size).toBe(3));
    await act(async () => pending.resolve({ added: 0, skipped: [], total: 3, stopped: false }));
    await waitFor(() => expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.dropProjectFailed, 'error', expect.anything()));
    expect(live.size).toBe(0);
    expect(document.querySelector('[data-hub-drop-tile]')).toBeNull();
  });

  it('opens the same files in tabs from the notice and leaves the hub where the person put it', async () => {
    const pending = deferredIngest();
    ingest.mockReturnValue(pending.promise);
    const openInTabs = vi.fn();
    requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Shoot', openInTabs });
    renderProjects();

    await waitFor(() => expect(document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdding(0, 2, 'Shoot')));
    const link = await screen.findByRole('button', { name: START_SECTION_COPY.openInTabs });
    fireEvent.click(link);
    expect(openInTabs).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: START_SECTION_COPY.openInTabs })).toBeNull();

    await act(async () => pending.resolve({ added: 0, skipped: [], total: 2, stopped: true }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(created).toHaveLength(0);
  });

  it('reads every photo before the project exists, then publishes the project with them in one write', async () => {
    const pending = deferredIngest();
    const staged = [ref('doc-a'), ref('doc-b'), ref('doc-c')];
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      await deps.addDocumentsToProject!(projectId, staged);
      return pending.promise;
    });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: 'Studio', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdding(0, 3, 'Studio')));
    expect(created).toHaveLength(0);
    expect(useLibraryStore.getState().projects.map((project) => project.id)).toEqual(['old']);

    await act(async () => pending.resolve({ added: 3, skipped: [], total: 3, stopped: false }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(useLibraryStore.getState().createProject).toHaveBeenCalledWith('Studio', staged, expect.objectContaining({ name: 'Studio' }));
    expect(created[0]!.documents.map((document) => document.id)).toEqual(['doc-a', 'doc-b', 'doc-c']);
    await waitFor(() => expect(useLibraryStore.getState().hubProjectId).toBe(created[0]!.id));
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, projectScopeId: null });
    expect(projectPhotoSelection(created[0]!.id)).toEqual([]);
    expect(showToast.mock.calls.map(call => call.slice(0, 2))).toEqual([[START_SECTION_COPY.dropProjectAdded(3, 'Studio'), 'success']]);
    expect(screen.getByTestId('detail').dataset.showPhotos).toBe('doc-a doc-b doc-c');
  });

  it('shows read progress and stops at the next file boundary, keeping the photos it read', async () => {
    const pending = deferredIngest();
    ingest.mockImplementation(async (_sources, projectId, deps, options) => {
      await deps.addDocumentsToProject!(projectId, [ref('first')]);
      options?.onProgress?.(1, 3, true);
      return pending.promise;
    });
    const openInTabs = vi.fn();
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: 'Studio', openInTabs });
    renderProjects();

    await waitFor(() => expect(document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdding(1, 3, 'Studio')));
    // Stopping keeps the photos already added, so Stop is the ghost button, not an accent link.
    expect(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStop }).className).toBe(GHOST);
    fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStop }));
    expect(screen.getByText(START_SECTION_COPY.dropProjectStopping, { selector: '[role="status"]' })).toBeTruthy();
    expect(ingest.mock.calls[0]![3]?.signal?.aborted).toBe(true);
    expect(openInTabs).not.toHaveBeenCalled();
    expect(created).toHaveLength(0);
    await act(async () => pending.resolve({ added: 1, skipped: [], total: 3, stopped: true }));

    await waitFor(() => expect(created[0]?.documents.map((document) => document.id)).toEqual(['first']));
    expect(discard).not.toHaveBeenCalled();
    await waitFor(() => expect(useLibraryStore.getState().hubProjectId).toBe(created[0]!.id));
    expect(useAgentWorkspaceStore.getState().projectScopeId).toBeNull();
  });

  it('explains the omitted photos and reports an empty Stop without making a project', async () => {
    const pending = deferredIngest();
    ingest.mockReturnValue(pending.promise);
    requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Studio', omitted: 2, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(screen.getByText(START_SECTION_COPY.dropProjectLimit(MAX_LIBRARY_PROJECT_DOCUMENTS, 2))).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStop }));
    await act(async () => pending.resolve({ added: 0, skipped: [], total: 2, stopped: true }));

    expect(created).toHaveLength(0);
    expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.dropProjectStoppedEmpty, 'info', expect.anything());
    expect(document.querySelector('[data-hub-drop-project]')).toBeNull();
  });

  it('shows only the import strip, never the empty Library card, while the first project is being read', async () => {
    useLibraryStore.setState({ projects: [] });
    const first = deferredIngest();
    const second = deferredIngest();
    ingest.mockReturnValueOnce(first.promise).mockReturnValueOnce(second.promise);
    requestDropProject({ files: photos(5), handles: [null, null, null, null, null], folderName: 'QA300', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdding(0, 5, 'QA300')));
    expect(document.querySelector('[data-projects-empty]')).toBeNull();
    expect(screen.queryByText(PROJECTS_SECTION_COPY.emptyTitle)).toBeNull();
    expect(document.querySelector('[data-project-create-first]')).toBeNull();

    // A second import during the first one waits its turn behind the same strip.
    act(() => requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Later', openInTabs: vi.fn() }));
    expect(screen.getByText(START_SECTION_COPY.dropProjectQueued(1))).toBeTruthy();
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStopAll }).className).toBe(GHOST);
    expect(document.querySelector('[data-projects-empty]')).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStopAll }));
    expect(document.querySelector('[data-hub-drop-project="stopping"]')).toBeTruthy();
    expect(document.querySelector('[data-projects-empty]')).toBeNull();
    await act(async () => first.resolve({ added: 0, skipped: [], total: 5, stopped: true }));

    await waitFor(() => expect(document.querySelector('[data-hub-drop-project]')).toBeNull());
    expect(created).toHaveLength(0);
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(document.querySelector('[data-projects-empty]')).toBeTruthy();
    expect(document.querySelector('[data-project-create-first]')).toBeTruthy();
  });

  it('drains all drops that arrived while the Library was still loading', async () => {
    useLibraryStore.setState({ hydrated: false, hydrateLibrary: vi.fn(async () => {}) });
    ingest.mockImplementation(async (sources, projectId, deps) => {
      await deps.addDocumentsToProject!(projectId, sources.map((_, index) => ref(`doc-${index.toString()}`)));
      return { added: sources.length, skipped: [], total: sources.length, stopped: false };
    });
    renderProjects();

    requestDropProject({ files: photos(2), handles: [null, null], folderName: 'First', openInTabs: vi.fn() });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: 'Second', openInTabs: vi.fn() });
    expect(ingest).not.toHaveBeenCalled();
    act(() => useLibraryStore.setState({ hydrated: true }));

    await waitFor(() => expect(created.map((project) => project.name)).toEqual(['First', 'Second']));
    await waitFor(() => expect(useLibraryStore.getState().hubProjectId).toBe(created[1]!.id));
    expect(useAgentWorkspaceStore.getState().projectScopeId).toBeNull();
  });

  it('leaves no project behind when none of the dropped photos could be read', async () => {
    ingest.mockResolvedValue({ added: 0, skipped: [{ name: 'a.jpg', reason: 'unreadable' }, { name: 'b.jpg', reason: 'unreadable' }], total: 2, stopped: false });
    requestDropProject({ files: photos(2), handles: [null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    await waitFor(() => expect(document.querySelector('[data-hub-drop-project]')).toBeNull());
    expect(created).toHaveLength(0);
    expect(useLibraryStore.getState().projects.map((project) => project.id)).toEqual(['old']);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, projectScopeId: null });
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const message = showToast.mock.calls.at(-1)![0] as string;
    expect(message).not.toContain('Added 0');
    expect(message).toBe('None of these 2 files could be read (unreadable). Your files are unchanged. Try photos in JPEG, PNG, WebP, HEIC or TIFF.');
  });

  it('keeps the storage reason when storage stopped the drop before any photo was read', async () => {
    ingest.mockResolvedValue({ added: 0, skipped: [], total: 2, stopped: true, storageFull: 'Storage is full on this device.' });
    requestDropProject({ files: photos(2), handles: [null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const message = showToast.mock.calls.at(-1)![0] as string;
    expect(message).toBe(`${START_SECTION_COPY.dropProjectFailedLead} Storage is full on this device.`);
    expect(created).toHaveLength(0);
  });

  it('publishes no project when the person chooses tabs while the photos are still being read', async () => {
    const pending = deferredIngest();
    let signal: AbortSignal | undefined;
    ingest.mockImplementation(async (_sources, projectId, deps, options) => {
      signal = options?.signal;
      await deps.addDocumentsToProject!(projectId, [ref('doc-a')]);
      return pending.promise;
    });
    const openInTabs = vi.fn();
    requestDropProject({ files: photos(4), handles: [null, null, null, null], folderName: null, openInTabs });
    renderProjects();

    fireEvent.click(await screen.findByRole('button', { name: START_SECTION_COPY.openInTabs }));
    expect(openInTabs).toHaveBeenCalledTimes(1);
    expect(signal?.aborted).toBe(true);
    await act(async () => pending.resolve({ added: 1, skipped: [], total: 4, stopped: true }));

    expect(created).toHaveLength(0);
    expect(useLibraryStore.getState().projects.map((project) => project.id)).toEqual(['old']);
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, projectScopeId: null });
  });

  it('says plainly when only part of the drop made it into the new project', async () => {
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      await deps.addDocumentsToProject!(projectId, [ref('doc-a'), ref('doc-b')]);
      return { added: 2, skipped: [{ name: 'photo-2.jpg', reason: 'unreadable' }], total: 3, stopped: false };
    });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: 'Partial', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]!.documents).toHaveLength(2);
    await waitFor(() => expect(document.querySelector('[data-project-import-results]')).not.toBeNull());
    expect(document.querySelector('[data-hub-drop-project="landed"]')).toBeNull();
    expect(screen.getByTestId('detail').querySelector('[data-project-import-result] [data-hub-drop-open-tabs]')).not.toBeNull();
    // The summary on the opened page names the file and why; a toast would say it twice.
    expect(document.querySelector('[data-project-import-why]')?.textContent).toBe('photo-2.jpg: unreadable');
    expect(showToast).not.toHaveBeenCalled();
  });

  it('discards the pixels already saved for photos read before the person chose tabs', async () => {
    const pending = deferredIngest();
    ingest.mockImplementation(async (_sources, projectId, deps, options) => {
      const refs = [ref('doc-a'), ref('doc-b')];
      await deps.addDocumentsToProject!(projectId, refs);
      options?.onWritten?.([{ ref: refs[0]!, receipt: receipt('tile-a') }, { ref: refs[1]! }]);
      return pending.promise;
    });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    fireEvent.click(await screen.findByRole('button', { name: START_SECTION_COPY.openInTabs }));
    await act(async () => pending.resolve({ added: 2, skipped: [], total: 3, stopped: true }));

    await waitFor(() => expect(discard).toHaveBeenCalledWith([receipt('tile-a')]));
    expect(created).toHaveLength(0);
  });

  it('discards the read photos and names the real cause when the project cannot be saved', async () => {
    ingest.mockImplementation(async (_sources, projectId, deps, options) => {
      const refs = [ref('doc-a'), ref('doc-b')];
      await deps.addDocumentsToProject!(projectId, refs);
      options?.onWritten?.([{ ref: refs[0]!, receipt: receipt('tile-a') }, { ref: refs[1]!, receipt: receipt('tile-b') }]);
      return { added: 2, skipped: [], total: 2, stopped: false };
    });
    useLibraryStore.setState({ createProject: vi.fn(async () => { throw new DOMException('Quota exceeded.', 'QuotaExceededError'); }) });
    requestDropProject({ files: photos(2), handles: [null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(discard).toHaveBeenCalledWith([receipt('tile-a'), receipt('tile-b')]));
    await waitFor(() => expect(showToast).toHaveBeenCalled());
    const message = showToast.mock.calls.at(-1)![0] as string;
    expect(message.startsWith(`${START_SECTION_COPY.dropProjectFailedLead} `)).toBe(true);
    expect(message).toContain('Storage is full');
    expect(message).not.toContain('Import Folder as Project');
    expect(document.querySelector('[data-hub-drop-project]')).toBeNull();
  });

  it('refuses photos past the per-project limit while reading, so the first ones are still saved', async () => {
    let refused: unknown = null;
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      const full = Array.from({ length: MAX_LIBRARY_PROJECT_DOCUMENTS }, (_, index) => ref(`doc-${index.toString()}`));
      await deps.addDocumentsToProject!(projectId, full);
      await deps.addDocumentsToProject!(projectId, [ref('one-too-many')]).catch((error: unknown) => { refused = error; });
      return { added: MAX_LIBRARY_PROJECT_DOCUMENTS, skipped: [{ name: 'extra.jpg', reason: 'Stopped. ' + LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE }], total: MAX_LIBRARY_PROJECT_DOCUMENTS + 1, stopped: true };
    });
    requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Huge', openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(created).toHaveLength(1));
    expect((refused as Error | null)?.message).toBe(LIBRARY_PROJECT_DOCUMENT_LIMIT_MESSAGE);
    expect(created[0]!.documents).toHaveLength(MAX_LIBRARY_PROJECT_DOCUMENTS);
  });

  it('stops only the active drop and then lands the queued drop', async () => {
    const first = deferredIngest();
    const second = deferredIngest();
    ingest
      .mockImplementationOnce(async (_sources, projectId, deps) => {
        await deps.addDocumentsToProject!(projectId, [ref('one-a'), ref('one-b')]);
        return first.promise;
      })
      .mockImplementationOnce(async (_sources, projectId, deps) => {
        await deps.addDocumentsToProject!(projectId, [ref('two-a'), ref('two-b')]);
        return second.promise;
      });
    renderProjects();

    act(() => requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Shoot', openInTabs: vi.fn() }));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    act(() => requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Shoot', openInTabs: vi.fn() }));
    expect(ingest).toHaveBeenCalledTimes(1);
    expect(screen.getByText(START_SECTION_COPY.dropProjectAdding(0, 2, 'Shoot'))).toBeTruthy();

    fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStop }));
    expect(ingest.mock.calls[0]![3]?.signal?.aborted).toBe(true);
    await act(async () => first.resolve({ added: 2, skipped: [], total: 2, stopped: true }));
    await waitFor(() => expect(created).toHaveLength(1));
    expect(useLibraryStore.getState().hubProjectId).toBeNull();
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(2));

    await act(async () => second.resolve({ added: 2, skipped: [], total: 2, stopped: false }));
    await waitFor(() => expect(created).toHaveLength(2));
    expect(created.map((project) => project.name)).toEqual(['Shoot', 'Shoot (2)']);
    const newest = created[1]!;
    await waitFor(() => expect(useLibraryStore.getState().hubProjectId).toBe(newest.id));
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, projectScopeId: null });
  });

  it('announces the saved name when a queued drop takes over the banner', async () => {
    const first = deferredIngest();
    const second = deferredIngest();
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      const reading = ingest.mock.calls.length === 1 ? first : second;
      await deps.addDocumentsToProject!(projectId, [ref('a'), ref('b')]);
      return reading.promise;
    });
    const createProject = vi.mocked(useLibraryStore.getState().createProject);
    const writeProject = createProject.getMockImplementation()!;
    createProject.mockImplementationOnce((_name, documents) => writeProject('Shoot (2)', documents));
    renderProjects();

    act(() => requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Shoot', openInTabs: vi.fn() }));
    await screen.findByText(START_SECTION_COPY.dropProjectAdding(0, 2, 'Shoot'));
    act(() => requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Next', openInTabs: vi.fn() }));

    await act(async () => first.resolve({ added: 2, skipped: [], total: 2, stopped: false }));
    await screen.findByText(START_SECTION_COPY.dropProjectAdding(0, 2, 'Next'));
    await act(async () => second.resolve({ added: 2, skipped: [], total: 2, stopped: false }));

    expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.dropProjectAdded(2, 'Shoot (2)'), 'success', expect.anything());
  });

  it('shows the number of waiting drops and Stop all clears them while keeping the active drop’s read photos', async () => {
    const active = deferredIngest();
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      await deps.addDocumentsToProject!(projectId, [ref('first')]);
      return active.promise;
    });
    renderProjects();
    act(() => requestDropProject({ files: photos(2), handles: [null, null], folderName: 'First', openInTabs: vi.fn() }));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    act(() => {
      requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Second', openInTabs: vi.fn() });
      requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Third', openInTabs: vi.fn() });
    });

    try {
      expect(screen.getByText(START_SECTION_COPY.dropProjectQueued(2))).toBeTruthy();
      fireEvent.click(screen.getByRole('button', { name: START_SECTION_COPY.dropProjectStopAll }));
      expect(ingest.mock.calls[0]![3]?.signal?.aborted).toBe(true);
      expect(screen.queryByText(START_SECTION_COPY.dropProjectQueued(2))).toBeNull();
    } finally {
      await act(async () => active.resolve({ added: 1, skipped: [], total: 2, stopped: true }));
    }

    expect(ingest).toHaveBeenCalledTimes(1);
    expect(created.map((project) => [project.name, project.documents.map((document) => document.id)]))
      .toEqual([['First', ['first']]]);
    expect(discard).not.toHaveBeenCalled();
  });

  it('does not open Ask when the person moved to another project during the import', async () => {
    const pending = deferredIngest();
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      await deps.addDocumentsToProject!(projectId, [ref('doc-a'), ref('doc-b'), ref('doc-c')]);
      return pending.promise;
    });
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    act(() => useLibraryStore.getState().selectHubProject('old'));
    await act(async () => pending.resolve({ added: 3, skipped: [], total: 3, stopped: false }));

    await waitFor(() => expect(created).toHaveLength(1));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe('old');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, projectScopeId: null });
    expect(showToast).toHaveBeenCalledWith(START_SECTION_COPY.dropProjectAdded(3, created[0]!.name), 'success', expect.anything());
  });

  it('guards beforeunload while a dropped project is staging and clears once landed', async () => {
    const fireBeforeUnload = () => {
      const event = new Event('beforeunload', { cancelable: true });
      window.dispatchEvent(event);
      return event;
    };
    const pending = deferredIngest();
    ingest.mockImplementation(async (_sources, projectId, deps) => {
      await deps.addDocumentsToProject!(projectId, [ref('doc-a'), ref('doc-b')]);
      return pending.promise;
    });
    renderProjects();
    expect(fireBeforeUnload().defaultPrevented).toBe(false);

    act(() => {
      requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Drop Guard', openInTabs: vi.fn() });
    });
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(fireBeforeUnload().defaultPrevented).toBe(true);

    await act(async () => pending.resolve({ added: 2, skipped: [], total: 2, stopped: false }));
    await waitFor(() => expect(created).toHaveLength(1));
    await waitFor(() => expect(fireBeforeUnload().defaultPrevented).toBe(false));
  });
});
