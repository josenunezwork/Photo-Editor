// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider, type CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { BATCH_EXPORT_REVIEW_COPY } from './batch-export-review-lazy/batchExportReviewCopy';
import { PROJECT_BATCH_EXPORT_COPY as COPY } from './projectBatchExportCopy';
import type { ProjectBatchExportView } from './useProjectBatchExportWorkflow';
import { ProjectDetail } from './ProjectDetail';
import { InstallActions } from './ProjectDetail.interactions.harness';

// The band at the top of the project shows the running line with pace while an export runs, on both routes.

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
vi.mock('./useProjectBatchExportWorkflow', async (original) => ({
  ...(await original<typeof import('./useProjectBatchExportWorkflow')>()),
  useProjectBatchExportWorkflow: () => ({ view: exportState.view, run: vi.fn(), stop: vi.fn(), dismiss: vi.fn() }),
}));
const project: LibraryProject = {
  id: 'project-band', name: 'Band project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r23', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
function mount(actions?: CanvasActions) {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider>{actions ? <InstallActions actions={actions} /> : null}<Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}

const base: ProjectBatchExportView = {
  projectId: project.id, projectName: 'Band project', scope: 'All photos', phase: 'running', total: 300, processed: 12,
  requested: 12, failed: 0, unrequested: 288, current: null,
};
const pace = { perMinute: 40, secondsLeft: 432 };
const band = () => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]')?.textContent ?? '';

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

const show = async (patch: Partial<ProjectBatchExportView>, text: string) => {
  exportState.view = { ...base, ...patch };
  mount();
  await waitFor(() => expect(band()).toContain(text));
  expect(band()).not.toContain('download request');
  expect(band()).not.toContain('photos processed');
};

describe.each([['downloads', undefined], ['delivery', 'folder' as const]])('band label on the %s route', (_name, delivery) => {
  it('shows the count with pace and time left', async () => {
    await show({ delivery, pace }, '12 of 300 photos · about 7 min left');
  });
  it('says it is working out the time without a pace', async () => {
    await show({ delivery, pace: null }, '12 of 300 photos · Working out the time left…');
  });
  it('shows only the count while stopping', async () => {
    await show({ delivery, phase: 'stopping', pace: null }, COPY.stoppingLine(12, 300));
    expect(band()).not.toContain('Working out');
  });
  it('keeps the finished label', async () => {
    await show({ delivery, phase: 'completed', pace: null, processed: 300, requested: 299, failed: 1, unrequested: 0 }, COPY.result(299, 1, 0));
  });
  it('keeps the unconfirmed label', async () => {
    await show({ delivery, phase: 'unconfirmed', pace: null }, delivery === 'folder' ? COPY.unconfirmedFolderDetail : COPY.unconfirmedDetail);
  });
});

it('says why when the band offers an export and every photo is on another device', async () => {
  const elsewhere: LibraryProject = { ...project, documents: project.documents.map(photo => ({
    ...photo, source: { kind: 'placeholder' as const, reason: 'remote-pending' as const },
  })) };
  await saveProject(elsewhere);
  useLibraryStore.setState({ projects: [elsewhere] });
  exportState.view = { ...base, phase: 'completed', pace: null, total: 1, processed: 1, requested: 0, failed: 1, unrequested: 0 };
  mount({} as CanvasActions);
  const button = await waitFor(() => {
    const found = document.querySelector<HTMLButtonElement>('[data-catalogue-band-primary="export"]');
    expect(found?.disabled).toBe(false);
    return found!;
  });
  // One click has nothing to send, so the band opens the dialog instead of offering "Export 0".
  expect(button.hasAttribute('data-catalogue-band-quick-export')).toBe(false);
  await userEvent.setup().click(button);
  expect(await screen.findByText(BATCH_EXPORT_REVIEW_COPY.nothingToExport)).toBeTruthy();
});
