// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import type { IngestSummary } from '@/lib/library/bulkIngest';
import { projectPhotoSelection } from '@/lib/library/projectPhotoSelection';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAgentWorkspaceStore } from '@/lib/shell/agentWorkspaceLayout';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { TooltipProvider } from '@/ui/primitives';

vi.mock('@/ui/projects/SyncControls', () => ({
  BrowserRefreshButton: () => null,
  RemoteProjectActions: () => null,
  ProjectCardSyncBadge: () => null,
}));

vi.mock('@/ui/projects/ProjectDetail', () => ({
  ProjectDetail: ({ project }: { project: LibraryProject }) => <div data-testid="detail">{project.name}</div>,
}));

vi.mock('@/lib/library/storageUsage', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@/lib/library/storageUsage')>()),
  browserStoragePersisted: vi.fn(async () => false),
}));

vi.mock('@/lib/library/bulkIngest', () => ({
  ingestFilesToProject: vi.fn(),
  ingestSummaryToast: vi.fn(() => 'Added files.'),
}));

import { ingestFilesToProject } from '@/lib/library/bulkIngest';
import { readProjectGridView } from '@/ui/projects/projectGridViewState';
import { requestDropProject, takeDropProjectRequest } from './hubDropProject';
import { ProjectsSection } from './ProjectsSection';
import { START_SECTION_COPY } from './startSectionCopy';

const ingest = vi.mocked(ingestFilesToProject);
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
  takeDropProjectRequest();
  created = [];
  useEditorStore.getState().setHubOpen(true);
  useAgentWorkspaceStore.setState({ projectScopeId: null, hubAskProjectId: null, editorAskBeforeHub: null, liveRunGuard: false, open: false });
  useLibraryStore.setState({
    hydrated: true,
    hydrationStatus: 'ready',
    hydrationFailure: null,
    hubSection: 'projects',
    hubProjectId: null,
    projects: [{ id: 'old', name: 'November 17, 2026', createdAt: 1, updatedAt: 1, documents: [] }],
    remoteProjects: [],
    createProject: vi.fn(async (name: string) => {
      const project: LibraryProject = { id: `dropped-${(created.length + 1).toString()}`, name, createdAt: 2, updatedAt: 2, documents: [] };
      created.push(project);
      useLibraryStore.setState((state) => ({ projects: [...state.projects, project] }));
      return project;
    }),
  });
});

afterEach(() => {
  cleanup();
  useLibraryStore.setState(originalLibrary);
  useAgentWorkspaceStore.setState(originalWorkspace);
});

describe('several photos dropped on the hub', () => {
  it('creates one project, imports into it, stays on its grid with the photos selected and opens set Ask beside it', async () => {
    localStorage.clear();
    useAgentWorkspaceStore.getState().setShowAskOnPhotoOpen(false);
    const pending = deferredIngest();
    ingest.mockImplementation(async (sources, projectId) => {
      const result = await pending.promise;
      useLibraryStore.setState((state) => ({ projects: state.projects.map((project) => project.id === projectId
        ? { ...project, documents: sources.map((_, index) => ref(`doc-${index.toString()}`)) } : project) }));
      return result;
    });
    const openInTabs = vi.fn();
    const files = photos(5);
    const handle = { kind: 'file', name: 'photo-0.jpg' } as FileSystemFileHandle;
    requestDropProject({ files, handles: [handle, null, null, null, null], folderName: null, openInTabs });
    renderProjects();

    await waitFor(() => expect(created).toHaveLength(1));
    const [project] = created;
    expect(project!.name).toMatch(/\(2\)$/u);
    await waitFor(() => expect(useLibraryStore.getState().hubProjectId).toBe(project!.id));
    await waitFor(() => expect(document.querySelector('[data-hub-drop-project="adding"] [role="status"]')?.textContent).toBe(START_SECTION_COPY.dropProjectAdding(5, project!.name)));
    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    expect(ingest.mock.calls[0]![0]).toHaveLength(5);
    expect(ingest.mock.calls[0]![0][0]).toEqual({ file: files[0], handle });
    expect(useEditorStore.getState().hubOpen).toBe(true);

    await act(async () => pending.resolve({ added: 5, skipped: [], total: 5, stopped: false }));

    await waitFor(() => expect(useAgentWorkspaceStore.getState()).toMatchObject({
      open: true,
      surface: 'ask',
      projectScopeId: project!.id,
    }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe(project!.id);
    expect(projectPhotoSelection(project!.id)).toEqual(['doc-0', 'doc-1', 'doc-2', 'doc-3', 'doc-4']);
    expect(readProjectGridView(project!.id)).toMatchObject({
      selected: ['doc-0', 'doc-1', 'doc-2', 'doc-3', 'doc-4'],
      selectionMode: true,
    });
    expect(document.querySelector('[data-hub-drop-project="landed"] [role="status"]')?.textContent)
      .toBe(START_SECTION_COPY.dropProjectAdded(5, project!.name));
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

  it('opens the same files in tabs from the notice and leaves the hub where the person put it', async () => {
    const pending = deferredIngest();
    ingest.mockReturnValue(pending.promise);
    const openInTabs = vi.fn();
    requestDropProject({ files: photos(2), handles: [null, null], folderName: 'Shoot', openInTabs });
    renderProjects();

    await waitFor(() => expect(created).toHaveLength(1));
    expect(created[0]!.name).toBe('Shoot');
    const link = await screen.findByRole('button', { name: START_SECTION_COPY.openInTabs });
    fireEvent.click(link);
    expect(openInTabs).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole('button', { name: START_SECTION_COPY.openInTabs })).toBeNull();

    await act(async () => pending.resolve({ added: 0, skipped: [], total: 2, stopped: true }));
    expect(useEditorStore.getState().hubOpen).toBe(true);
  });

  it('does not open Ask when the person moved to another project during the import', async () => {
    const pending = deferredIngest();
    ingest.mockReturnValue(pending.promise);
    requestDropProject({ files: photos(3), handles: [null, null, null], folderName: null, openInTabs: vi.fn() });
    renderProjects();

    await waitFor(() => expect(ingest).toHaveBeenCalledTimes(1));
    act(() => useLibraryStore.getState().selectHubProject('old'));
    await act(async () => pending.resolve({ added: 3, skipped: [], total: 3, stopped: false }));

    expect(useEditorStore.getState().hubOpen).toBe(true);
    expect(useLibraryStore.getState().hubProjectId).toBe('old');
    expect(useAgentWorkspaceStore.getState()).toMatchObject({ open: false, projectScopeId: null });
  });
});
