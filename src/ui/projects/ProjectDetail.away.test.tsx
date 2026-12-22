// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { useEffect, type ReactNode } from 'react';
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
import { objectModelNotNow, setObjectModelNotNow } from './away/objectModelNotNow';
import type { ProjectWaiting } from './projectWaitingModel';
import { ProjectDetail } from './ProjectDetail';

// Wave 2's "away" seats on the project page: the person's tick for a watched folder, Keep and Save, the since line and
// the model question. The watch runtime, the model cache and the away stamp are cut to their seams.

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
  rechecks: 0,
  awayStamp: null as null | { since: number; back: number },
  modelFailures: 0,
  modelReadyProps: [] as (boolean | undefined)[],
}));
vi.mock('./away/watchRuntime', async (original) => ({
  ...(await original<typeof import('./away/watchRuntime')>()),
  useWatchedFolder: () => mocks.watched,
  recheckWatchedFolder: () => { mocks.rechecks += 1; },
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
  CatalogueLookProposal: ({ project, onAvailability, leftAloneIds, leftAloneCount = 0, onLookUsed, modelReady, modelQuestion }: {
    project: LibraryProject; onAvailability?: (available: boolean) => void; leftAloneIds?: ReadonlySet<string>; leftAloneCount?: number;
    onLookUsed?: (id: string) => void; modelReady?: boolean; modelQuestion?: ReactNode;
  }) => {
    mocks.modelReadyProps.push(modelReady);
    useEffect(() => { onAvailability?.(true); }, []); // eslint-disable-line react-hooks/exhaustive-deps -- once per mount, as the strip.
    const runIds = proposalRunIds(project.documents.map(ref => ref.id), leftAloneIds);
    return <>{modelQuestion}<button data-fake-strip="true" type="button" onClick={() => { mocks.runIds = runIds; onLookUsed?.('look-1'); mocks.usedLook = 'look-1'; }}>
      {CATALOGUE_LOOK_PROPOSAL_COPY.applyTo(runIds.length, runIds.length + leftAloneCount)}</button></>;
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
const projectOf = (photoIds: readonly string[]): LibraryProject => ({ id: 'project-away', name: 'Away', createdAt: 1, updatedAt: 20,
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
const strip = () => document.querySelector<HTMLElement>('[data-fake-strip]');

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
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  useEditorStore.setState({ hubOpen: true });
  useAutomationJobsStore.setState({ jobs: [] });
});
afterEach(async () => {
  await waitFor(() => expect(catalogueKeepAllProgress('project-away')).toBeNull());
  cleanup();
  resetLookScopeForTests();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const watching = (willSave: readonly string[]) => ({ grantId: 'grant-1', name: 'Shoot', output: 'GIMPshop output', state: 'watching' as const,
  waiting: 0, asking: 0, willSave: new Set(willSave) });

describe('ProjectDetail: a watched folder on the band', () => {
  it('offers the unticked tick while new photos wait, and nothing turns on by itself', async () => {
    mocks.watched = watching([]);
    project = projectOf(ids(3, 'n'));
    mocks.waiting = { label: '3 new photos', destination: { kind: 'new-photos', methodId: 'look-1', photoIds: ids(3, 'n'), signature: 's', arrivals: true } };
    await mount(project);
    const tick = await waitFor(() => {
      const box = [...document.querySelectorAll<HTMLInputElement>('[data-catalogue-band-below] input[type="checkbox"]')][0];
      expect(box).toBeTruthy();
      return box!;
    });
    expect(tick.checked).toBe(false);
    expect(bandEl()?.textContent).toContain('Run the look by itself when photos arrive in “Shoot”.');
  });

  it('offers no tick while the folder is paused, when nothing would run by itself', async () => {
    mocks.watched = { ...watching([]), state: 'paused' };
    project = projectOf(ids(3, 'n'));
    mocks.waiting = { label: '3 new photos', destination: { kind: 'new-photos', methodId: 'look-1', photoIds: ids(3, 'n'), signature: 's', arrivals: true } };
    await mount(project);
    await waitFor(() => expect(band()).toContain('3 new photos'));
    expect(document.querySelector('[data-unattended-tick]')).toBeNull();
  });

  it('names Keep and Save when the folder would save every ready photo, and Keep keeps that many', async () => {
    mocks.watched = watching(ids(4, 'r'));
    await mountRun(4, null);
    await waitFor(() => expect(bandButton(/^Keep and Save \d+$/)?.textContent).toBe('Keep and Save 4'));
    fireEvent.click(bandButton(/^Keep and Save \d+$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect([...mocks.keepCalls[0]!.onlyOrdinals!].sort()).toEqual([0, 1, 2, 3]);
  });

  it('keeps the plain Keep when a ready photo is not one the folder saves', async () => {
    mocks.watched = watching(ids(3, 'r'));
    await mountRun(4, null);
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 4'));
  });
});

describe('ProjectDetail: since the person was away', () => {
  it('says how many new photos came since they left when the band numbers are all new ones', async () => {
    const photoIds = ids(3, 'r');
    project = { ...projectOf(photoIds), documents: photoIds.map(id => ({ ...photo(id), addedAt: 5_000 })) };
    mocks.awayStamp = { since: 1_000, back: 10_000 };
    mocks.states = new Map(photoIds.map(id => [id, 'ready']));
    mocks.waiting = readyWaiting(3);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    await mount(project);
    await waitFor(() => expect(band()).toMatch(/3 new photos since .* · 3 ready/));
  });
});

describe('ProjectDetail: the model question beside the suggested look', () => {
  it('asks before any download and tells the suggestion it may not fetch the model', async () => {
    mocks.model = 'ask';
    await mount(projectOf(ids(6)));
    await waitFor(() => expect(document.body.textContent).toContain('To find the product in each photo, this look needs a one-time 176 MB download. It runs on this device.'));
    expect(mocks.modelReadyProps.at(-1)).toBe(false);
  });

  it('starts the suggestion afresh after a failed download, so tries that failed with it do not stay', async () => {
    mocks.model = 'failed';
    await mount(projectOf(ids(6)));
    await waitFor(() => expect(strip()).toBeTruthy());
    const before = strip();
    mocks.modelFailures = 1;
    act(() => useLibraryStore.setState({ projects: [{ ...project, updatedAt: project.updatedAt + 1 }] }));
    await waitFor(() => expect(strip()).toBeTruthy());
    expect(strip()).not.toBe(before);
  });

  it('keeps the download on the band while watched photos wait for it, then looks at the folder again once it is here', async () => {
    mocks.watched = { ...watching([]), waiting: 2 };
    mocks.waiting = { label: '2 new photos', destination: { kind: 'new-photos', methodId: 'look-1', photoIds: ids(2), signature: 's', arrivals: true } };
    mocks.model = 'downloading';
    project = projectOf(ids(6));
    await mount(project);
    await waitFor(() => expect(document.querySelector('[data-object-model-ask="downloading"]')).toBeTruthy());
    const before = mocks.rechecks;
    mocks.model = 'on-device';
    act(() => useLibraryStore.setState({ projects: [{ ...project, updatedAt: project.updatedAt + 1 }] }));
    await waitFor(() => expect(mocks.rechecks).toBe(before + 1));
    expect(document.querySelector('[data-object-model-ask]')).toBeNull();
  });

  it('forgets a Not Now to the model when the person leaves the page', async () => {
    project = projectOf(ids(6));
    await mount(project);
    act(() => setObjectModelNotNow(project.id, true));
    act(() => useLibraryStore.setState({ projects: [{ ...project, updatedAt: project.updatedAt + 1 }] }));
    expect(objectModelNotNow(project.id)).toBe(true);
    cleanup();
    expect(objectModelNotNow(project.id)).toBe(false);
  });

  it('says nothing once the model is on the device', async () => {
    await mount(projectOf(ids(6)));
    await waitFor(() => expect(strip()).toBeTruthy());
    expect(document.body.textContent).not.toContain('176 MB');
    expect(mocks.modelReadyProps.at(-1)).toBe(true);
  });
});
