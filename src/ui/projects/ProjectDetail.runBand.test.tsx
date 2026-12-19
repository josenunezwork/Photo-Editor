// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { publishAutomationJobCoordinator } from '@/automationRuntime/automationJobCoordinatorStore';
import type { AutomationJobCoordinatorContextValue } from '@/automationRuntime/AutomationJobCoordinatorProvider';
import { saveProject } from '@/lib/library/libraryDb';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { CATALOGUE_BAND_COPY } from './catalogue-flow/catalogueBandCopy';
import type { ProjectWaiting } from './projectWaitingModel';
import { ProjectDetail } from './ProjectDetail';

// While a Look run is live the band is the running screen: it counts from the run itself and its Stop stops the run.

const waitingState = vi.hoisted(() => ({
  current: { label: 'Applying the look', destination: { kind: 'review', jobId: 'run', section: 'progress' } } as ProjectWaiting,
}));
const methodsDialogOpened = vi.hoisted(() => ({ lastProps: null as Record<string, unknown> | null }));
vi.mock('./useProjectWaiting', async (original) => ({
  ...(await original<typeof import('./useProjectWaiting')>()),
  useProjectWaiting: () => ({ waiting: waitingState.current, secondaryWaiting: null, dismissNewPhotos: () => undefined }),
}));
vi.mock('./project-methods-lazy/ProjectMethodsDialog', () => ({
  ProjectMethodsDialog: (props: Record<string, unknown>) => {
    methodsDialogOpened.lastProps = props;
    return <div data-testid="mock-methods-dialog" />;
  },
}));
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
  id: 'project-run-band', name: 'Run band project', createdAt: 1, updatedAt: 20,
  documents: [{ id: 'r1', title: 'Photo', width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
    source: { kind: 'snapshot', tileDocumentId: 'head', fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 }],
};
const job = (control: AutomationJobRecord['control']) => ({
  id: 'run', control, batchSummary: { total: 10, completed: 3, processed: 3, skipped: 0, exported: 0, nextOrdinal: 3, activeOrdinal: 3, activeTimeMs: null, resumeSafety: 'safe' },
}) as unknown as AutomationJobRecord;
const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
function mount(record: AutomationJobRecord) {
  return render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider>
    <ProjectDetail project={project} onBack={vi.fn()} onDialogOpenChange={() => undefined} waitingInputs={{ jobs: [record] }} />
  </TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
const bandEl = () => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]');
const stop = () => [...(bandEl()?.querySelectorAll('button') ?? [])].find(item => item.textContent === CATALOGUE_BAND_COPY.stopRun);

beforeEach(async () => {
  waitingState.current = { label: 'Applying the look', destination: { kind: 'review', jobId: 'run', section: 'progress' } };
  methodsDialogOpened.lastProps = null;
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(() => {
  cleanup();
  publishAutomationJobCoordinator(null);
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
});

describe('ProjectDetail running band', () => {
  it('counts from the run and stops it the way Review does', async () => {
    const requestJobControl = vi.fn(async () => ({ status: 'updated' }));
    act(() => publishAutomationJobCoordinator({ requestJobControl } as unknown as AutomationJobCoordinatorContextValue));
    mount(job({ kind: 'none' }));
    await waitFor(() => expect(stop()).toBeTruthy());
    expect(bandEl()!.textContent).toContain(CATALOGUE_BAND_COPY.runCount(3, 10));
    fireEvent.click(stop()!);
    expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('run', 'cancel');
  });

  it('says it is stopping once the cancel is on the run', async () => {
    mount(job({ kind: 'cancel', requestedAt: 1, requestedBy: 'person' }));
    await waitFor(() => expect(bandEl()?.textContent).toContain(CATALOGUE_BAND_COPY.stoppingRun));
  });

  it('counts photos the run has finished, need-you ones included, not only the ready ones', async () => {
    // 24 finished: 20 made a draft, 4 need the person. The line read "20 of 42" before, and took the 4 off its ready again.
    const record = { ...job({ kind: 'none' }), batchSummary: { total: 42, completed: 24, processed: 20, skipped: 4, needsCheck: 4,
      exported: 0, nextOrdinal: 24, activeOrdinal: 24, activeTimeMs: null, resumeSafety: 'safe' } } as unknown as AutomationJobRecord;
    mount(record);
    await waitFor(() => expect(stop()).toBeTruthy());
    expect(bandEl()!.textContent).toContain(CATALOGUE_BAND_COPY.runCount(24, 42));
  });

  it('pauses the live run from the band and renders ProjectMethodRunningDetails inside Details', async () => {
    const requestJobControl = vi.fn(async () => ({ status: 'updated' }));
    act(() => publishAutomationJobCoordinator({ requestJobControl } as unknown as AutomationJobCoordinatorContextValue));
    mount(job({ kind: 'none' }));
    await waitFor(() => expect(document.querySelector('[data-catalogue-band-pause-run]')).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-catalogue-band-pause-run]')!);
    expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('run', 'pause');

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-catalogue-band-details]')!);
    await waitFor(() => expect(document.querySelector('[data-catalogue-band-detail="run"] [data-project-method-running-details]')).not.toBeNull());
  });

  it('opens Full Review directly from Details when only checks remain instead of bouncing focus to NeedYouRow', async () => {
    waitingState.current = { label: '2 need a check', destination: { kind: 'review', jobId: 'run', section: 'checks' } };
    mount(job({ kind: 'none' }));
    await waitFor(() => expect(document.querySelector('[data-catalogue-band-details]')).not.toBeNull());
    // Inject a mock NeedYouRow button in the DOM to prove Details -> Full Review does not bounce focus to it.
    const row = document.createElement('div');
    row.setAttribute('data-need-you-row', 'true');
    const needBtn = document.createElement('button');
    needBtn.setAttribute('data-need-you-action', 'fix-with-ask');
    row.append(needBtn);
    document.querySelector('[data-project-detail]')!.append(row);

    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-catalogue-band-details]')!);
    await waitFor(() => expect(document.querySelector('[data-catalogue-band-full-review]')).not.toBeNull());
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-catalogue-band-full-review]')!);
    await waitFor(() => expect(document.querySelector('[data-testid="mock-methods-dialog"]')).not.toBeNull());
    expect(methodsDialogOpened.lastProps).toMatchObject({ reviewJobId: 'run', reviewSection: 'checks' });
    expect(document.activeElement).not.toBe(needBtn);
  });
});
