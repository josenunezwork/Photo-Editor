// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
import { beginHubKeep } from '@/lib/shell/agentWorkspaceLayout';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import { useEditorStore } from '@/state/editorStore';
import { useLibraryStore } from '@/state/libraryStore';
import { CanvasActionsProvider } from '@/ui/canvas/CanvasActionsContext';
import { HostedAccessGate } from '@/ui/hosted/HostedAccessGate';
import { TooltipProvider } from '@/ui/primitives';
import { catalogueKeepAllProgress } from './catalogue-flow/catalogueKeepAllState';
import type { CatalogueKeepAllOutcome } from './catalogue-flow/catalogueKeepAllReady';
import { CATALOGUE_LOOK_PROPOSAL_COPY } from './catalogue-flow/catalogueLookProposalCopy';
import { proposalRunIds } from './catalogue-flow/useCatalogueLookProposal';
import { resetLookScopeForTests } from './catalogue-flow/useLookScope';
import type { ProjectWaiting } from './projectWaitingModel';
import { ProjectDetail, REMEMBER_FORGET_WAIT } from './ProjectDetail';
import { PROJECT_BUSY_REFUSAL } from './refusedProjectControlCopy';
import { FORGET_COPY } from './remember/forgetCopy';
import { REMEMBER_COPY } from './remember/rememberCopy';

// Wave 3's Remember this on the project page: the line under the band for a remembered choice, Show narrowing the grid
// to what it made, the tile caption, and Forget. The remembered view and the Forget runtime are cut to their seams.

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  waiting: null as ProjectWaiting | null,
  states: new Map<string, ProjectPhotoResolvedLookState>(),
  /** Ordinals the full-size pass has passed; null when the pass does not measure the run. */
  passed: null as ReadonlySet<number> | null,
  keepCalls: [] as { jobId: string; onlyOrdinals?: ReadonlySet<number> }[],
  keepResult: { requested: 0, kept: 0, earlierLook: 0, editorUpdated: 0 } as CatalogueKeepAllOutcome,
  evidence: null as readonly ResultEvidenceV1[] | null,
  recordThrows: false,
  recordCalls: 0,
  runIds: null as readonly string[] | null,
  usedLook: null as string | null,
  lookRefusal: null as string | null,
  passOptions: [] as { paused?: boolean; lookChanged?: boolean }[],
  realPass: false,
  aside: new Set<string>(),
  setAsideCalls: [] as string[],
  spotView: null as { changedResultIds: readonly string[]; lookedResultIds: ReadonlySet<string> } | null,
  row: [] as readonly string[],
  walks: [] as { stops: readonly { documentRefId: string }[]; startAt: string | null }[],
  watched: null as null | { grantId: string; name: string; output: string; state: 'watching' | 'paused'; waiting: number; asking: number; willSave: ReadonlySet<string> },
  model: 'on-device' as string,
  awayStamp: null as null | { since: number; back: number },
  modelFailures: 0,
  modelReadyProps: [] as (boolean | undefined)[],
  remembered: null as null | { touches: { fixId: string; refId: string }[]; applying?: { total: number; done: number } },
  forgetRuns: [] as boolean[],
  forgetDrafts: [] as string[],
  refreshes: 0,
}));
vi.mock('./useRememberedChoices', async (original) => ({
  ...(await original<typeof import('./useRememberedChoices')>()),
  useRememberedChoices: () => {
    const touches = mocks.remembered?.touches ?? [];
    return {
      offers: [], askAgain: [], applying: mocks.remembered?.applying ?? null, secondThoughts: new Map(), touches,
      active: mocks.remembered ? [{ fixId: 'fix-1', reason: 'source-enlargement-required', override: 'keep-size', usedOn: touches.length }] : [],
      touchedRefIds: new Set(touches.map(touch => touch.refId)),
      turnOn: async () => true,
      touchesOfFix: async () => touches,
      refresh: () => { mocks.refreshes += 1; },
    };
  },
}));
vi.mock('@/ui/projects/remember/forgetRuntime', () => ({
  openForget: (_project: unknown, fixId: string) => ({ plan: { fixId, drafts: mocks.forgetDrafts, kept: [], exportedRefIds: [] }, exportedNames: [] }),
  runForget: async (_project: unknown, _actions: unknown, _plan: unknown, putBack: boolean) => {
    mocks.forgetRuns.push(putBack);
    return { forgotten: true, putBack: 0, notPutBack: [] };
  },
}));
vi.mock('./away/watchRuntime', async (original) => ({
  ...(await original<typeof import('./away/watchRuntime')>()),
  useWatchedFolder: () => mocks.watched,
  recheckWatchedFolder: () => undefined,
}));
vi.mock('./away/unattended', async (original) => ({
  ...(await original<typeof import('./away/unattended')>()),
  readUnattended: async () => false,
  settleUnattendedRuns: async () => 0,
}));
vi.mock('./away/objectModelAsk', async (original) => ({
  ...(await original<typeof import('./away/objectModelAsk')>()),
  useObjectModelAsk: () => ({ state: mocks.model, offline: false, megabytes: 176, progress: null, failures: mocks.modelFailures,
    ready: mocks.model === 'on-device' || mocks.model === 'allowed' || mocks.model === 'downloading', download: () => undefined }),
}));
vi.mock('./away/since', async (original) => ({
  ...(await original<typeof import('./away/since')>()),
  useAwayStamp: () => mocks.awayStamp,
}));
const PLAN = { v: 1, jobId: 'job-1', policyDigest: 'sha256:'.padEnd(71, '0'), sampleSize: 2,
  walk: [{ ordinal: 1, sampleIndex: 0, reason: null, shownReasons: [] }, { ordinal: 2, sampleIndex: 1, reason: null, shownReasons: [] }] };
vi.mock('./first-row/useSetAside', () => ({
  useSetAside: ({ project: holder, photoOf }: { project: LibraryProject; photoOf: (id: string) => LibraryDocumentRef | undefined }) => {
    const refs = [...mocks.aside].flatMap(id => { const ref = photoOf(id); return ref ? [ref] : []; });
    void holder;
    return { refs, ids: mocks.aside, count: mocks.aside.size, putBack: () => undefined,
      setAside: (ref: LibraryDocumentRef) => { mocks.setAsideCalls.push(ref.id); return true; },
      offered: (id: string) => mocks.states.get(id) === 'ready' };
  },
}));
vi.mock('./first-row/useSpotCheckCounts', () => ({
  useSpotCheckCounts: () => ({ view: mocks.spotView ? { spot: { opened: 1, changed: 1 }, others: { opened: 0, changed: 0 }, mayBound: false, foundLater: 0, ...mocks.spotView } : null, unreadable: false }),
}));
vi.mock('./first-row/useFirstRow', () => ({
  useFirstRow: ({ defined, photoOf }: { defined: boolean; photoOf: (id: string) => LibraryDocumentRef | undefined }) => {
    const row = defined ? mocks.row.flatMap(id => { const ref = photoOf(id); return ref ? [ref] : []; }) : [];
    return { mode: row.length ? 'row' : 'none', row, rowIds: new Set(row.map(ref => ref.id)), captions: new Map(row.map(ref => [ref.id, 'Spot check'])),
      ready: 0, others: 0, spotChecks: 2, plan: defined ? PLAN : null };
  },
}));
vi.mock('@/ui/projects/first-row/ResultWalk', () => ({
  ResultWalk: ({ stops, startAt }: { stops: readonly { documentRefId: string }[]; startAt: string | null }) => {
    mocks.walks.push({ stops, startAt });
    return <div data-fake-walk="true">{stops.map(stop => stop.documentRefId).join(',')}</div>;
  },
}));
vi.mock('@/ui/canvas/CanvasActionsContext', async (original) => {
  const actual = await original<typeof import('@/ui/canvas/CanvasActionsContext')>();
  const actions = new Proxy({ showToast: mocks.showToast } as Record<string, unknown>, {
    get: (target, key) => (key in target ? target[key as string] : key === 'then' ? undefined : vi.fn()),
  });
  return { ...actual, useCanvasActions: () => actions };
});
vi.mock('./catalogue-flow/catalogueKeepAllReady', () => ({
  keepAllReadyOnPage: async (_actions: unknown, _project: unknown, jobId: string, options: { onlyOrdinals?: ReadonlySet<number> }) => {
    mocks.keepCalls.push({ jobId, ...(options.onlyOrdinals ? { onlyOrdinals: options.onlyOrdinals } : {}) });
    return mocks.keepResult;
  },
}));
vi.mock('./useProjectWaiting', async (original) => ({
  ...(await original<typeof import('./useProjectWaiting')>()),
  useProjectWaiting: () => ({ waiting: mocks.waiting, secondaryWaiting: null, dismissNewPhotos: () => undefined }),
}));
vi.mock('./useProjectPhotoLookStates', async (original) => ({
  ...(await original<typeof import('./useProjectPhotoLookStates')>()),
  useProjectPhotoLookSnapshot: () => ({ states: mocks.states, resolvedStates: mocks.states, fixedPhotoIds: new Set(), status: 'ready' }),
}));
// The pass itself is proven in its own files; here it is the page's join: its counts, its pending photos, its set.
// `realPass` mounts the real hook instead, over a pass chunk that fails to load (an app update while the page is open).
vi.mock('@/ui/projects/project-methods-lazy/projectMethodFullSizePass', () => { throw new Error('chunk failed to load'); });
vi.mock('./catalogue-flow/useProjectFullSizePass', async (original) => {
  const actual = await original<typeof import('./catalogue-flow/useProjectFullSizePass')>();
  return { useProjectFullSizePass: (...args: Parameters<typeof actual.useProjectFullSizePass>) => mocks.realPass
    ? actual.useProjectFullSizePass(...args) : fakePass(...args) };
});
function fakePass(_project: unknown, job: AutomationJobRecord | null, readyOrdinals: readonly number[], _ports: unknown,
    options: { paused?: boolean; lookChanged?: boolean } = {}) {
    mocks.passOptions.push(options);
    const passed = mocks.passed;
    const targets = job?.plan.projectMethod?.targets ?? [];
    const passedOrdinals = new Set(passed ? readyOrdinals.filter(ordinal => passed.has(ordinal)) : []);
    const pendingPhotoIds = new Set(passed ? readyOrdinals.filter(ordinal => !passed.has(ordinal)).map(ordinal => targets[ordinal]!.documentRefId) : []);
    return { measured: passedOrdinals.size, total: readyOrdinals.length, passedOrdinals, pendingPhotoIds, unmeasuredPhotoIds: new Set(),
      keepAllOrdinals: passed ? passedOrdinals : undefined, unavailable: false };
}
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async (original) => ({
  ...(await original<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>()),
  projectMethodRunLookRefusal: async () => mocks.lookRefusal,
}));
vi.mock('./useProjectRecord', async (original) => {
  const actual = await original<typeof import('./useProjectRecord')>();
  return {
    ...actual,
    useProjectRecord: (project: LibraryProject, jobId: string | null) => {
      const real = actual.useProjectRecord(project, jobId);
      return mocks.evidence ? { ...real, evidence: mocks.evidence } : real;
    },
  };
});
// The record handle a failing device would give: every call throws. Facts are given so the session reaches it.
vi.mock('@/lib/automation/project/record/index', async (original) => {
  const actual = await original<typeof import('@/lib/automation/project/record/index')>();
  return {
    ...actual,
    lookRunFactsFromScope: (...args: Parameters<typeof actual.lookRunFactsFromScope>) =>
      mocks.recordThrows ? ({} as ReturnType<typeof actual.lookRunFactsFromScope>) : actual.lookRunFactsFromScope(...args),
    projectRecord: (...args: Parameters<typeof actual.projectRecord>) => {
      if (mocks.recordThrows) { mocks.recordCalls += 1; throw new Error('record unavailable'); }
      return actual.projectRecord(...args);
    },
  };
});
// The strip, cut to its seam with the page: the run ids it would hand the run, through the strip hook's own filter.
vi.mock('@/ui/projects/catalogue-flow/CatalogueLookProposal', () => ({
  CatalogueLookProposal: ({ project, onAvailability, leftAloneIds, leftAloneCount = 0, onLookUsed, modelReady }: {
    project: LibraryProject; onAvailability?: (available: boolean) => void; leftAloneIds?: ReadonlySet<string>; leftAloneCount?: number;
    onLookUsed?: (id: string) => void; modelReady?: boolean;
  }) => {
    mocks.modelReadyProps.push(modelReady);
    useEffect(() => { onAvailability?.(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per mount, as the strip.
    const runIds = proposalRunIds(project.documents.map(ref => ref.id), leftAloneIds);
    return <button data-fake-strip="true" type="button" onClick={() => { mocks.runIds = runIds; onLookUsed?.('look-1'); mocks.usedLook = 'look-1'; }}>
      {CATALOGUE_LOOK_PROPOSAL_COPY.applyTo(runIds.length, runIds.length + leftAloneCount)}</button>;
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

const photo = (id: string): LibraryDocumentRef => ({ id, title: `Photo ${id}`, width: 8, height: 8, layerCount: 1, thumbnail: null, addedAt: 1,
  source: { kind: 'snapshot', tileDocumentId: `tile-${id}`, fidelity: 'editable' }, storageBytes: 80, revisionAtAdd: 1 });
const ids = (count: number, prefix = 'p') => Array.from({ length: count }, (_, index) => `${prefix}${index.toString()}`);
let project: LibraryProject;
const projectOf = (photoIds: readonly string[]): LibraryProject => ({ id: 'project-remember', name: 'Remember', createdAt: 1, updatedAt: 20,
  documents: photoIds.map(photo) });

/** A finished review-draft run over `photoIds`, as the jobs store holds it. */
function finishedRun(photoIds: readonly string[]): AutomationJobRecord {
  return {
    id: 'job-1', status: 'succeeded', lease: null, createdAt: 5, updatedAt: 6, control: { kind: 'none' },
    plan: { kind: 'project-method-v1', recipeId: 'look-1', target: { kind: 'project', projectId: project.id }, attachments: [],
      projectMethod: { reviewDrafts: true, projectCreatedAt: project.createdAt, targets: photoIds.map(documentRefId => ({ documentRefId })) } },
    batchSummary: { total: photoIds.length, completed: photoIds.length, processed: photoIds.length, nextOrdinal: photoIds.length, activeOrdinal: null },
  } as unknown as AutomationJobRecord;
}
const readyWaiting = (count: number): ProjectWaiting => ({ label: `${count.toString()} ready to keep`, readyCount: count,
  destination: { kind: 'review', jobId: 'job-1', section: 'ready' } });

const initialLibrary = useLibraryStore.getState();
const initialEditor = useEditorStore.getState();
async function mount(next: LibraryProject) {
  project = next;
  await saveProject(project);
  useLibraryStore.setState({ projects: [project], hubSection: 'projects', hubProjectId: project.id, cullRequest: null, projectAutomationProjectId: null });
  function Detail() {
    const current = useLibraryStore(state => state.projects.find(item => item.id === project.id));
    return current ? <ProjectDetail project={current} onBack={vi.fn()} onDialogOpenChange={() => undefined} /> : null;
  }
  return render(<CanvasActionsProvider><HostedAccessGate><TooltipProvider><Detail /></TooltipProvider></HostedAccessGate></CanvasActionsProvider>);
}
const bandEl = () => document.querySelector<HTMLElement>('[data-project-detail] [data-catalogue-band]');

/** A finished run of `count` photos, every draft ready, and the page mounted on it. */
async function mountRun(count: number, passed: ReadonlySet<number> | null) {
  const photoIds = ids(count, 'r');
  project = projectOf(photoIds);
  mocks.states = new Map(photoIds.map(id => [id, 'ready']));
  mocks.passed = passed;
  mocks.waiting = readyWaiting(count);
  useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
  return mount(project);
}

beforeEach(() => {
  mocks.showToast.mockClear();
  mocks.waiting = null;
  mocks.states = new Map();
  mocks.passed = null;
  mocks.keepCalls = [];
  mocks.keepResult = { requested: 0, kept: 0, earlierLook: 0, editorUpdated: 0 };
  mocks.evidence = null;
  mocks.recordThrows = false;
  mocks.recordCalls = 0;
  mocks.runIds = null;
  mocks.usedLook = null;
  mocks.lookRefusal = null;
  mocks.passOptions = [];
  mocks.realPass = false;
  mocks.aside = new Set();
  mocks.setAsideCalls = [];
  mocks.spotView = null;
  mocks.row = [];
  mocks.walks = [];
  mocks.watched = null;
  mocks.model = 'on-device';
  mocks.awayStamp = null;
  mocks.modelReadyProps = [];
  mocks.modelFailures = 0;
  mocks.remembered = null;
  mocks.forgetRuns = [];
  mocks.refreshes = 0;
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  useEditorStore.setState({ hubOpen: true });
  useAutomationJobsStore.setState({ jobs: [] });
});
afterEach(async () => {
  await waitFor(() => expect(catalogueKeepAllProgress('project-remember')).toBeNull());
  cleanup();
  resetLookScopeForTests();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const gridIds = () => [...document.querySelectorAll<HTMLElement>('[data-project-doc-grid] [data-project-doc-tile]')].map(tile => tile.dataset.projectDocTile);
const rememberedLine = () => document.querySelector<HTMLElement>('[data-remembered-band-line]');
const lineButton = (id: string) => rememberedLine()?.querySelector<HTMLButtonElement>(`[data-remembered-control="${id}"]`) ?? null;

describe('ProjectDetail: a remembered choice under the band', () => {
  it('counts what the choice made, shows only those photos with their caption, and Show All brings the rest back', async () => {
    mocks.remembered = { touches: [{ fixId: 'fix-1', refId: 'r1' }, { fixId: 'fix-1', refId: 'r3' }] };
    await mountRun(4, null);
    await waitFor(() => expect(rememberedLine()?.textContent).toContain(REMEMBER_COPY.bandUsed('keep-size', 2)));
    await waitFor(() => expect(document.querySelectorAll('[data-usual-choice]').length).toBe(2));
    fireEvent.click(lineButton('show')!);
    await waitFor(() => expect(gridIds().sort()).toEqual(['r1', 'r3']));
    await waitFor(() => expect(lineButton('show-all')).toBeTruthy());
    fireEvent.click(lineButton('show-all')!);
    await waitFor(() => expect(gridIds()).toHaveLength(4));
  });

  it('draws nothing when no remembered choice made a result', async () => {
    await mountRun(3, null);
    await waitFor(() => expect(bandEl()).toBeTruthy());
    expect(rememberedLine()).toBeNull();
    expect(document.querySelector('[data-usual-choice]')).toBeNull();
  });

  it('forgets a choice with nothing to put back at once, says so, and reads the choices again', async () => {
    mocks.remembered = { touches: [{ fixId: 'fix-1', refId: 'r0' }] };
    await mountRun(2, null);
    await waitFor(() => expect(lineButton('forget')).toBeTruthy());
    fireEvent.click(lineButton('forget')!);
    await waitFor(() => expect(mocks.forgetRuns).toEqual([false]));
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(FORGET_COPY.forgottenNow, 'info'));
    expect(mocks.refreshes).toBeGreaterThan(0);
  });

  it('refuses Forget, and an answer to its open question, while Ask keeps photos behind the page', async () => {
    mocks.remembered = { touches: [{ fixId: 'fix-1', refId: 'r0' }] };
    mocks.forgetDrafts = ['draft'];
    let end: () => void = () => undefined;
    try {
      await mountRun(2, null);
      await waitFor(() => expect(lineButton('forget')).toBeTruthy());
      act(() => { end = beginHubKeep(); });
      fireEvent.click(lineButton('forget')!);
      expect(mocks.showToast).toHaveBeenCalledWith(PROJECT_BUSY_REFUSAL, 'info');
      act(() => end());
      expect(screen.queryByText(FORGET_COPY.forgetOnly)).toBeNull();
      fireEvent.click(lineButton('forget')!);
      await screen.findByText(FORGET_COPY.forgetOnly);
      act(() => { end = beginHubKeep(); });
      mocks.showToast.mockClear();
      fireEvent.click(screen.getByText(FORGET_COPY.forgetOnly));
      fireEvent.click(screen.getByRole('button', { name: /^Forget and Put Back/ }));
      expect(mocks.showToast.mock.calls).toEqual([[PROJECT_BUSY_REFUSAL, 'info'], [PROJECT_BUSY_REFUSAL, 'info']]);
      expect(mocks.forgetRuns).toEqual([]);
    } finally { act(() => end()); mocks.forgetDrafts = []; }
  });

  it('refuses Forget while remembered drafts are still being made, and says why', async () => {
    // The last draft is back but the applier has not settled: Forget shows, and still refuses.
    mocks.remembered = { touches: [{ fixId: 'fix-1', refId: 'r0' }], applying: { total: 1, done: 1 } };
    await mountRun(2, null);
    await waitFor(() => expect(lineButton('forget')).toBeTruthy());
    fireEvent.click(lineButton('forget')!);
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(REMEMBER_FORGET_WAIT, 'info'));
    expect(mocks.forgetRuns).toEqual([]);
  });
});
