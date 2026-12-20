// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { saveProject } from '@/lib/library/libraryDb';
import type { LibraryDocumentRef, LibraryProject } from '@/lib/library/types';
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
import { ProjectDetail } from './ProjectDetail';
import { askProjectStanding } from './askProjectStanding';
import { askProjectRestState } from '@/ui/automation/agentRun/creative/partner/askProjectRestState';

// Wave 2 joined on the project page: the first row, the look-through, Not This One, and the band's second Keep, which
// keeps the count its own label names. The first-row hooks are cut to their seams; each is proven in its own files.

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
  CatalogueLookProposal: ({ project, onAvailability, leftAloneIds, leftAloneCount = 0, onLookUsed }: {
    project: LibraryProject; onAvailability?: (available: boolean) => void; leftAloneIds?: ReadonlySet<string>; leftAloneCount?: number;
    onLookUsed?: (id: string) => void;
  }) => {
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
const projectOf = (photoIds: readonly string[]): LibraryProject => ({ id: 'project-wave2', name: 'Wave two', createdAt: 1, updatedAt: 20,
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
const band = () => bandEl()?.textContent ?? '';
const bandButton = (name: RegExp) => [...(bandEl()?.querySelectorAll('button') ?? [])].find(item => name.test(item.textContent ?? ''));
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-doc-tile="${id}"]`);
/** The whole tile, footer included: the photo target's nearest ancestor that holds a tile footer label. */
function card(id: string): HTMLElement {
  let element: HTMLElement | null = tile(id);
  while (element && !element.querySelector('[data-project-run-state], [data-project-look-state]')) element = element.parentElement;
  return element!;
}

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
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  useEditorStore.setState({ hubOpen: true });
  useAutomationJobsStore.setState({ jobs: [] });
});
afterEach(async () => {
  await waitFor(() => expect(catalogueKeepAllProgress('project-wave2')).toBeNull());
  cleanup();
  // Drain pending microtasks and queued fake-indexeddb callbacks from useProjectRecord before unstubbing indexedDB.
  await act(async () => {
    await Promise.resolve();
    await new Promise<void>(resolve => { setTimeout(resolve, 0); });
    await Promise.resolve();
  });
  resetLookScopeForTests();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProjectDetail: Keep beside Look Through the Rest', () => {
  it('keeps the count its own label names after a changed spot check', async () => {
    // r0 was set aside from the walk (its look says changed); r1-r4 are ready and not looked at yet.
    mocks.aside = new Set(['r0']);
    mocks.spotView = { changedResultIds: ['method:job-1:0'], lookedResultIds: new Set(['method:job-1:0']) };
    const photoIds = ids(5, 'r');
    project = projectOf(photoIds);
    mocks.states = new Map([['r0', 'held'], ...photoIds.slice(1).map(id => [id, 'ready'] as const)]);
    mocks.waiting = readyWaiting(4);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    await mount(project);
    await waitFor(() => expect(bandButton(/^Look Through the Rest$/)).toBeTruthy());
    expect(band()).toContain('1 set aside');
    const keep = bandButton(/^Keep \d+$/);
    expect(keep?.textContent).toBe('Keep 4');
    fireEvent.click(keep!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect([...mocks.keepCalls[0]!.onlyOrdinals!].sort()).toEqual([1, 2, 3, 4]);
  });

  it('opens the look-through on the ready results not looked at yet', async () => {
    mocks.aside = new Set(['r0']);
    mocks.spotView = { changedResultIds: ['method:job-1:0'], lookedResultIds: new Set(['method:job-1:0', 'method:job-1:1']) };
    const photoIds = ids(5, 'r');
    project = projectOf(photoIds);
    mocks.states = new Map([['r0', 'held'], ...photoIds.slice(1).map(id => [id, 'ready'] as const)]);
    mocks.waiting = readyWaiting(4);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    await mount(project);
    await waitFor(() => expect(bandButton(/^Look Through the Rest$/)).toBeTruthy());
    fireEvent.click(bandButton(/^Look Through the Rest$/)!);
    await waitFor(() => expect(document.querySelector('[data-fake-walk]')?.textContent).toBe('r2,r3,r4'));
  });
});

describe('ProjectDetail: the first row and Not This One', () => {
  it('draws the row once, outside the grid, and a row tile opens the look-through on it', async () => {
    mocks.row = ['r1', 'r2'];
    await mountRun(5, null);
    await waitFor(() => expect(document.querySelectorAll('[data-project-doc-tile="r1"]')).toHaveLength(1));
    expect(tile('r1')!.closest('[data-project-doc-grid]')).toBeNull();
    expect(tile('r3')!.closest('[data-project-doc-grid]')).not.toBeNull();
    expect(card('r1').textContent).toContain('Spot check');
  });

  it('a set-aside result reads "Set aside", is not counted as needing the person, and ready tiles offer Not This One', async () => {
    mocks.aside = new Set(['r0']);
    const photoIds = ids(4, 'r');
    project = projectOf(photoIds);
    mocks.states = new Map([['r0', 'held'], ...photoIds.slice(1).map(id => [id, 'ready'] as const)]);
    mocks.waiting = readyWaiting(3);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    await mount(project);
    await waitFor(() => expect(band()).toContain('1 set aside'));
    expect(band()).not.toMatch(/need(s)? you/);
    expect(card('r0').textContent).toContain('Set aside');
    const notThisOne = card('r1').querySelector<HTMLButtonElement>('[data-project-doc-corner] button');
    expect(notThisOne?.textContent).toBe('Not This One');
    expect(card('r0').querySelector('[data-project-doc-corner]')).toBeNull();
    fireEvent.click(notThisOne!);
    expect(mocks.setAsideCalls).toEqual(['r1']);
  });
});

describe('ProjectDetail: need-you cleared with a result set aside (re-look medium 2)', () => {
  it('the band and Ask say the kept count, the one set aside and Export, never "0 need you"', async () => {
    mocks.aside = new Set(['r0']);
    const photoIds = ids(4, 'r');
    project = projectOf(photoIds);
    mocks.states = new Map([['r0', 'held'], ...photoIds.slice(1).map(id => [id, 'kept'] as const)]);
    mocks.waiting = readyWaiting(0);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    await mount(project);
    await waitFor(() => expect(band()).toContain('3 photos kept, not exported yet · 1 set aside'));
    expect(band()).not.toMatch(/0 need you/);
    expect(bandButton(/^Export/)).toBeTruthy();
    const standing = askProjectStanding(project.id);
    const ask = askProjectRestState({ band: standing!.band! });
    // The set-aside photo has no kept look, so Export sends its original; Ask says that split as the band's Export does.
    expect(ask.sentence).toBe('3 photos have this look · 1 set aside. Export 4 is 3 kept and 1 original.');
    expect(ask.steps[0]?.kind).toBe('export');
  });
});

describe('ProjectDetail: Details counts a set-aside result as the band does (re-look medium 7)', () => {
  it('This run says "1 set aside" beside "2 need you", not "3 need you"', async () => {
    mocks.aside = new Set(['r0']);
    const photoIds = ids(6, 'r');
    project = projectOf(photoIds);
    mocks.states = new Map([['r0', 'held'], ['r1', 'needs-check'], ['r2', 'needs-check'], ...photoIds.slice(3).map(id => [id, 'kept'] as const)]);
    mocks.waiting = readyWaiting(0);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    await mount(project);
    await waitFor(() => expect(band()).toContain('2 need you · 1 set aside · 3 photos kept, not exported yet'));
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-project-detail] [data-catalogue-band-details]')!);
    const run = await waitFor(() => { const found = document.querySelector('[data-catalogue-band-detail="this-run"]'); expect(found).not.toBeNull(); return found!; });
    await waitFor(() => expect(run.textContent).toContain('2 need you · 1 set aside · 3 kept'));
    expect(run.textContent).not.toContain('3 need you');
  });
});
