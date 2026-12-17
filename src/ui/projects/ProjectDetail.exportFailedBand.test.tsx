// @vitest-environment jsdom
import { cleanup, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import { ProjectDetail } from './ProjectDetail';

// A photo the running export could not finish reaches the band's track as a failed segment, at its own position.

const mocks = vi.hoisted(() => ({ view: null as unknown }));
vi.mock('./useProjectBatchExportWorkflow', async (original) => {
  const actual = await original<typeof import('./useProjectBatchExportWorkflow')>();
  return { ...actual, useProjectBatchExportWorkflow: (...args: Parameters<typeof actual.useProjectBatchExportWorkflow>) =>
    ({ ...actual.useProjectBatchExportWorkflow(...args), view: mocks.view as ProjectBatchExportView | null }) };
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
function tree() {
  return <CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>;
}
const segments = () => [...document.querySelectorAll('[data-project-detail] [data-catalogue-band] [data-segment]')]
  .map(segment => (segment as HTMLElement).dataset.segment);

beforeEach(async () => {
  mocks.view = null;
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
});
