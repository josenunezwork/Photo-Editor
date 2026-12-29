// @vitest-environment jsdom
import { cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { H, testEvidence } from '@/lib/automation/project/record/recordTestFixtures';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { catalogueKeepAllProgress } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';
import type { CatalogueKeepAllOutcome } from '@/ui/projects/catalogue-flow/catalogueKeepAllReady';
import type { ProjectWaiting } from '@/ui/projects/projectWaitingModel';
import { ProjectDetail } from '@/ui/projects/ProjectDetail';
import { PROJECT_DOCUMENT_SELECTION_COPY } from '@/ui/projects/projectDetailCopy';
import { KEEP_JOIN_COPY } from './keepJoinCopy';

// Red until mount note B: the band's Keep N counts and keeps only the results that may join, from one list, and says
// how many wait for a spot check.

const mocks = vi.hoisted(() => ({
  states: new Map<string, ProjectPhotoResolvedLookState>(),
  keepCalls: [] as { jobId: string; onlyOrdinals?: ReadonlySet<number>; lookedAtRule?: boolean }[],
  evidence: [] as readonly ResultEvidenceV1[],
}));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => {
  const actual = await original<typeof import('@/ui/canvas/CanvasActionsContext')>();
  const actions = new Proxy({ showToast: vi.fn() } as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : key === 'then' ? undefined : vi.fn()),
  });
  return { ...actual, useCanvasActions: () => actions };
});
vi.mock('@/ui/projects/catalogue-flow/catalogueKeepAllReady', () => ({
  keepAllReadyOnPage: async (_actions: unknown, _project: unknown, jobId: string, options: { onlyOrdinals?: ReadonlySet<number>; lookedAtRule?: boolean }) => {
    mocks.keepCalls.push({ jobId, ...(options.onlyOrdinals ? { onlyOrdinals: options.onlyOrdinals } : {}), lookedAtRule: options.lookedAtRule === true });
    return { requested: 0, kept: 0, earlierLook: 0, editorUpdated: 0 } satisfies CatalogueKeepAllOutcome;
  },
}));
const waiting: ProjectWaiting = { label: '20 ready to keep', readyCount: 20, destination: { kind: 'review', jobId: 'job-1', section: 'ready' } };
vi.mock('@/ui/projects/useProjectWaiting', async (original) => ({
  ...(await original<typeof import('@/ui/projects/useProjectWaiting')>()),
  useProjectWaiting: () => ({ waiting, secondaryWaiting: null, dismissNewPhotos: () => undefined }),
}));
vi.mock('@/ui/projects/useProjectPhotoLookStates', async (original) => ({
  ...(await original<typeof import('@/ui/projects/useProjectPhotoLookStates')>()),
  useProjectPhotoLookSnapshot: () => ({ states: mocks.states, resolvedStates: mocks.states, fixKinds: new Map(), status: 'ready' }),
}));
// A run the full-size pass does not measure: Keep's list is every ready draft before the keep-join filter.
vi.mock('@/ui/projects/catalogue-flow/useProjectFullSizePass', () => ({
  useProjectFullSizePass: (_p: unknown, _job: unknown, readyOrdinals: readonly number[]) => ({
    measured: 0, total: readyOrdinals.length, passedOrdinals: new Set(), pendingPhotoIds: new Set(), unmeasuredPhotoIds: new Set(),
    keepAllOrdinals: undefined, unavailable: false,
  }),
}));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async (original) => ({
  ...(await original<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>()),
  projectMethodRunLookRefusal: async () => null,
}));
// The page's record writer is out of this test; the record keep-join reads is the fake below.
vi.mock('@/ui/projects/useProjectRecord', async (original) => ({
  ...(await original<typeof import('@/ui/projects/useProjectRecord')>()),
  useProjectRecord: () => ({ evidence: [], unreadable: 0, recordMeasured: async () => undefined }),
}));
vi.mock('@/lib/automation/project/record/projectRecordHandle', () => ({
  projectRecord: () => ({
    readResultEvidenceOfJob: async (jobId: string) => ({ rows: mocks.evidence.filter(row => row.jobId === jobId), unreadable: 0, truncated: false }),
    readEventsOfType: async () => ({ rows: [], unreadable: 0, truncated: false }),
  }),
}));
vi.mock('@/ui/projects/SyncControls', () => ({
  CloudBackupSection: () => null, PlaceholderDownloadButton: () => null, ProjectCardSyncBadge: () => null,
}));
vi.mock('@/lib/library/projectDocuments', async (original) => ({
  ...(await original<typeof import('@/lib/library/projectDocuments')>()), snapshotBytesForRefs: vi.fn(async () => 0),
}));
vi.mock('@/lib/library/storageUsage', async (original) => ({
  ...(await original<typeof import('@/lib/library/storageUsage')>()), estimateBrowserStorage: vi.fn(async () => null),
}));

const photo = (id: string): LibraryDocumentRef => ({ id, title: `Photo ${id}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 });
const photoIds = Array.from({ length: 20 }, (_, index) => `r${index.toString()}`);
const project: LibraryProject = { id: 'project-keep-join', name: 'Keep join', createdAt: 1, updatedAt: 20, documents: photoIds.map(photo) };
const PROJECT_KEY = { projectId: project.id, projectCreatedAt: project.createdAt };
const finishedRun = {
  id: 'job-1', status: 'succeeded', lease: null, createdAt: 5, updatedAt: 6, control: { kind: 'none' },
  plan: { kind: 'project-method-v1', recipeId: 'look-1', target: { kind: 'project', projectId: project.id }, attachments: [],
    projectMethod: { reviewDrafts: true, projectCreatedAt: project.createdAt, targets: photoIds.map(documentRefId => ({ documentRefId })) } },
  batchSummary: { total: 20, completed: 20, processed: 20, nextOrdinal: 20, activeOrdinal: null },
} as unknown as AutomationJobRecord;
/**
 * Eight results, spread through the run, acted on by an engine-written part nobody has spot-checked yet; the other 12
 * were made on the computer. Spread, so a Keep that took the first 12 ready drafts instead would take the wrong ones.
 */
const TAUGHT = new Set([1, 3, 5, 7, 9, 11, 13, 15]);
const evidence = photoIds.map((refId, ordinal) => testEvidence({
  ...PROJECT_KEY, refId, resultId: `method:job-1:${ordinal.toString()}`, jobId: 'job-1', ordinal,
  ...(TAUGHT.has(ordinal) ? { resultClass: 'computed-with-taught-step', actedSteps: [{ stepId: 'step-1', stepDigest: H('7') }] } : {}),
}));

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
const bandEl = () => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]');
const bandButton = (name: RegExp) => [...(bandEl()?.querySelectorAll('button') ?? [])].find(item => name.test(item.textContent ?? ''));

beforeEach(async () => {
  mocks.keepCalls = [];
  mocks.states = new Map(photoIds.map(id => [id, 'ready']));
  mocks.evidence = evidence;
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  await saveProject(project);
  useEditorStore.setState({ hubOpen: true });
  useAutomationJobsStore.setState({ jobs: [finishedRun] });
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
});
afterEach(async () => {
  await waitFor(() => expect(catalogueKeepAllProgress(project.id)).toBeNull());
  cleanup();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

function mount() {
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  return render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}

describe('ProjectDetail band Keep N after the keep-join mount', () => {
  it('names and keeps only the 12 results that may join, and says 8 wait for a spot check', async () => {
    mount();
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 12'));
    expect(bandEl()?.textContent).toContain(KEEP_JOIN_COPY.spotCheck(8));
    fireEvent.click(bandButton(/^Keep \d+$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect([...mocks.keepCalls[0]!.onlyOrdinals!].sort((a, b) => a - b)).toEqual([0, 2, 4, 6, 8, 10, 12, 14, 16, 17, 18, 19]);
    // The band's Keep reads the record again at the press, as every other bulk keep does.
    expect(mocks.keepCalls[0]!.lookedAtRule).toBe(true);
  });

  it('Undo on the page after a look’s Keep says where its Undo is, and says nothing when no photo is kept', async () => {
    const line = PROJECT_DOCUMENT_SELECTION_COPY.undoKeepInReview;
    const undo = () => fireEvent.keyDown(document.querySelector('[data-project-photo-target]')!, { key: 'z', ctrlKey: true });
    const page = mount();
    await waitFor(() => expect(bandButton(/^Keep \d+$/)).toBeTruthy());
    undo();
    await new Promise(resolve => setTimeout(resolve));
    expect(document.body.textContent).not.toContain(line);
    page.unmount();
    mocks.states = new Map(photoIds.map(id => [id, 'kept']));
    mount();
    await waitFor(() => expect(document.querySelector('[data-project-photo-target]')).not.toBeNull());
    undo();
    await waitFor(() => expect(document.body.textContent).toContain(line));
  });
});
