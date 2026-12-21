// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, useCanvasActionsRegistry, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_BATCH_EXPORT_COPY } from './projectBatchExportCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import { ProjectDetail } from './ProjectDetail';

// A photo the running export could not finish reaches the band's track as a failed segment, at its own position.

const mocks = vi.hoisted(() => ({
  view: null as unknown,
  selectionResult: null as unknown,
  retry: vi.fn(),
  stop: vi.fn(),
}));
vi.mock('./useProjectBatchExportWorkflow', async (original) => {
  const actual = await original<typeof import('./useProjectBatchExportWorkflow')>();
  return { ...actual, useProjectBatchExportWorkflow: (...args: Parameters<typeof actual.useProjectBatchExportWorkflow>) =>
    ({ ...actual.useProjectBatchExportWorkflow(...args), view: mocks.view as ProjectBatchExportView | null, stop: mocks.stop }) };
});
vi.mock('./useProjectDocumentSelection', async (original) => {
  const actual = await original<typeof import('./useProjectDocumentSelection')>();
  return {
    ...actual,
    useProjectDocumentSelection: (...args: Parameters<typeof actual.useProjectDocumentSelection>) => {
      const hook = actual.useProjectDocumentSelection(...args);
      return mocks.selectionResult
        ? { ...hook, result: mocks.selectionResult as typeof hook.result, retry: mocks.retry }
        : hook;
    },
  };
});
vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));

const project: LibraryProject = {
  id: 'project-export-band', name: 'Export band project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r1', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const view = (processed: number, failed: number): ProjectBatchExportView => ({
  projectId: project.id, projectName: project.name, scope: 'All photos', phase: 'running', unrequested: 0,
  total: 8, processed, requested: processed - failed, failed, current: null,
});
function Detail() {
  const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
  return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
}
function InstallActions({ actions }: { actions: CanvasActions }) {
  const { setActions } = useCanvasActionsRegistry();
  setActions(actions);
  return null;
}
function tree(actions?: CanvasActions) {
  return <CanvasActionsProvider>{actions ? <InstallActions actions={actions} /> : null}<HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>;
}
const segments = () => [...document.querySelectorAll('[data-project-detail] [data-catalogue-band] [data-segment]')]
  .map(segment => (segment as HTMLElement).dataset.segment);

beforeEach(async () => {
  mocks.view = null;
  mocks.selectionResult = null;
  mocks.retry.mockReset();
  mocks.stop.mockReset();
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProjectDetail band export failures', () => {
  it('draws the photo that failed in warn at its position, and keeps it as the export goes on', async () => {
    mocks.view = view(2, 0);
    const shown = render(tree());
    await waitFor(() => expect(segments()).toEqual(['done', 'done', 'live', 'todo', 'todo', 'todo', 'todo', 'todo']));
    mocks.view = view(3, 1);
    shown.rerender(tree());
    await waitFor(() => expect(segments()).toEqual(['done', 'done', 'failed', 'live', 'todo', 'todo', 'todo', 'todo']));
    mocks.view = view(5, 1);
    shown.rerender(tree());
    await waitFor(() => expect(segments()).toEqual(['done', 'done', 'failed', 'done', 'done', 'live', 'todo', 'todo']));
  });

  it('asks before opening a photo tile while a ZIP export is running', async () => {
    mocks.view = { ...view(2, 0), delivery: 'zip' };
    const openLibrarySnapshotInTab = vi.fn();
    render(tree({ canAddDocumentTab: true, openLibrarySnapshotInTab, showToast: vi.fn() } as unknown as CanvasActions));

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="r1"]')!);

    const dialog = await screen.findByRole('alertdialog');
    expect(dialog.textContent).toContain(PROJECT_BATCH_EXPORT_COPY.departure.zipBody);
    expect(dialog.textContent).toContain('The ZIP is discarded');
    expect(openLibrarySnapshotInTab).not.toHaveBeenCalled();

    fireEvent.click(screen.getByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.departure.keep }));
    expect(mocks.stop).not.toHaveBeenCalled();
    expect(openLibrarySnapshotInTab).not.toHaveBeenCalled();

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="r1"]')!);
    await screen.findByRole('alertdialog');
    fireEvent.click(screen.getByRole('button', { name: PROJECT_BATCH_EXPORT_COPY.departure.stop }));
    expect(mocks.stop).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledTimes(1));
  });

  it('opens a photo tile at once when no export is running', async () => {
    const openLibrarySnapshotInTab = vi.fn();
    render(tree({ canAddDocumentTab: true, openLibrarySnapshotInTab, showToast: vi.fn() } as unknown as CanvasActions));

    fireEvent.doubleClick(document.querySelector<HTMLButtonElement>('[data-project-photo-target="r1"]')!);
    await waitFor(() => expect(openLibrarySnapshotInTab).toHaveBeenCalledTimes(1));
    expect(screen.queryByRole('alertdialog')).toBeNull();
  });

  it('surfaces Export Remaining Photos as the export-problem primary button and shows the real failure cause', async () => {
    const failureLine = '“Photo” was not exported: permission to write to that folder was denied. Choose the folder again or download a ZIP. Your photos are unchanged.';
    mocks.view = {
      projectId: project.id,
      projectName: project.name,
      scope: 'All photos',
      phase: 'completed',
      delivery: 'folder',
      total: 2,
      processed: 2,
      requested: 1,
      failed: 1,
      unrequested: 0,
      current: null,
      firstFailure: failureLine,
    };
    mocks.selectionResult = {
      projectId: project.id,
      operation: { kind: 'export', scope: 'All photos' },
      exportDelivery: 'folder',
      outcomes: [
        { target: { id: 'r1', title: 'Photo', sourceKind: 'snapshot' }, status: 'unconfirmed', reason: 'Permission to write to that folder was denied. Choose the folder again or download a ZIP.' },
      ],
    };
    render(tree({ canAddDocumentTab: true, openLibrarySnapshotInTab: vi.fn(), showToast: vi.fn() } as unknown as CanvasActions));

    const band = document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band="export-problem"]')!;
    expect(band).not.toBeNull();
    expect(band.textContent).toContain(failureLine);
    const primary = band.querySelector<HTMLButtonElement>('[data-catalogue-band-retry-export="true"]')!;
    expect(primary).not.toBeNull();
    expect(primary.textContent).toBe(PROJECT_BATCH_EXPORT_COPY.resume);

    fireEvent.click(primary);
    expect(mocks.retry).toHaveBeenCalledTimes(1);
  });
});
