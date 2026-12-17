// @vitest-environment jsdom
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import { ProjectDetail } from './ProjectDetail';

// Dismissing a finished export from the band's Details hands focus to the band, not to the page body.

vi.mock('./SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));
const exportState = vi.hoisted(() => ({ view: null as unknown }));
vi.mock('./useProjectBatchExportWorkflow', async (original) => {
  const { useState } = await import('react');
  return {
    ...(await original<typeof import('./useProjectBatchExportWorkflow')>()),
    // Dismiss clears the view, as the real workflow does, so the export section unmounts with the focused button.
    useProjectBatchExportWorkflow: () => {
      const [view, setView] = useState(exportState.view);
      return { view, run: vi.fn(), stop: vi.fn(), dismiss: () => setView(null) };
    },
  };
});

const project: LibraryProject = {
  id: 'project-band', name: 'Band project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r23', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
function mount() {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}

const stopped: ProjectBatchExportView = {
  projectId: project.id, projectName: 'Band project', scope: 'All photos', phase: 'stopped', total: 300, processed: 12,
  requested: 12, failed: 0, unrequested: 288, current: null,
};

beforeEach(async () => {
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  exportState.view = null;
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

describe('band export Dismiss', () => {
  it('hands focus to the band once the export section unmounts', async () => {
    exportState.view = stopped;
    mount();
    const user = userEvent.setup();
    const details = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-project-detail] [data-catalogue-band-details]');
      expect(found).not.toBeNull();
      return found!;
    });
    await user.click(details);
    const dismiss = await waitFor(() => {
      const panel = document.querySelector<HTMLElement>('[data-catalogue-band-detail="export-run"]');
      expect(panel).not.toBeNull();
      return [...panel!.querySelectorAll<HTMLButtonElement>('button')].find(button => button.textContent === COPY.dismiss)!;
    });
    expect(dismiss).toBeDefined();
    dismiss.focus();
    await user.click(dismiss);
    expect(dismiss.isConnected).toBe(false);
    await act(async () => { await new Promise(resolve => requestAnimationFrame(() => resolve(undefined))); });
    await waitFor(() => expect(document.activeElement).toBe(document.querySelector('[data-project-detail] [data-catalogue-band]')));
    expect(screen.queryByText(COPY.dismiss)).toBeNull();
  });
});
