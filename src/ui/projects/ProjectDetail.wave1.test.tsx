// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { saveProject } from '@/lib/library/libraryDb';
import { selectProjectReviewPhotos } from '@/lib/library/projectPhotoSelection';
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
import { PROJECT_GRID_COPY } from './projectGridCopy';
import { ProjectDetail } from './ProjectDetail';
import { askProjectStanding } from './askProjectStanding';
import { askProjectRestState } from '@/ui/automation/agentRun/creative/partner/askProjectRestState';

// Wave 1 joined on the project page: the full-size pass in the band and Keep, the Keep sentence, Details' run
// sections, the record never reaching the person, and the photos left out of the look.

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
const projectOf = (photoIds: readonly string[]): LibraryProject => ({ id: 'project-wave1', name: 'Wave one', createdAt: 1, updatedAt: 20,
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
const shownTiles = () => document.querySelectorAll('[data-project-doc-tile]').length;
const line = () => document.querySelector<HTMLElement>('[data-left-alone-line="under-strip"]');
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
  localStorage.clear();
  vi.stubGlobal('indexedDB', new IDBFactory());
  vi.stubGlobal('IDBKeyRange', IDBKeyRange);
  useEditorStore.setState({ hubOpen: true });
  useAutomationJobsStore.setState({ jobs: [] });
});
afterEach(async () => {
  await waitFor(() => expect(catalogueKeepAllProgress('project-wave1')).toBeNull());
  cleanup();
  resetLookScopeForTests();
  useAutomationJobsStore.setState({ jobs: [] });
  useLibraryStore.setState(initialLibrary);
  useEditorStore.setState(initialEditor);
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('ProjectDetail: the full-size pass on the band', () => {
  it('counts drafts and measured ones, and Keep takes exactly the measured ordinals', async () => {
    await mountRun(10, new Set([0, 1, 2, 3, 4, 5]));
    await waitFor(() => expect(band()).toContain('10 drafts · 6 measured at full size'));
    // Keep N waits for the record's looked-at answer (nothing joins while it loads).
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 6'));
    fireEvent.click(bandButton(/^Keep \d+$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect(mocks.keepCalls[0]!.jobId).toBe('job-1');
    expect([...mocks.keepCalls[0]!.onlyOrdinals!].sort()).toEqual([0, 1, 2, 3, 4, 5]);
  });

  it('reads "10 ready" once every draft is measured', async () => {
    await mountRun(10, new Set(Array.from({ length: 10 }, (_, index) => index)));
    await waitFor(() => expect(band()).toContain('10 drafts ready'));
    expect(band()).not.toContain('measured');
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 10'));
  });

  it('offers no Keep while none is measured', async () => {
    await mountRun(10, new Set());
    await waitFor(() => expect(band()).toContain('10 drafts · 0 measured at full size'));
    expect(bandButton(/^Keep \d+$/)).toBeUndefined();
  });

  it('keeps every ready draft of a run the pass does not measure', async () => {
    await mountRun(4, null);
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 4'));
    fireEvent.click(bandButton(/^Keep \d+$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect([...mocks.keepCalls[0]!.onlyOrdinals!].sort()).toEqual([0, 1, 2, 3]);
  });

  it('says which drafts Keep left because they were made with an earlier version of the look', async () => {
    mocks.keepResult = { requested: 10, kept: 6, earlierLook: 4, editorUpdated: 0 };
    await mountRun(10, new Set(Array.from({ length: 10 }, (_, index) => index)));
    await waitFor(() => expect(bandButton(/^Keep \d+$/)).toBeDefined());
    fireEvent.click(bandButton(/^Keep \d+$/)!);
    await waitFor(() => expect(mocks.showToast).toHaveBeenCalledWith(
      'Kept 6. 4 were made with an earlier version of the look. Use the look on them again.', 'info'));
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
  });

  it('shows a draft still being measured as working, with no ready label', async () => {
    await mountRun(10, new Set([0, 1, 2, 3, 4, 5]));
    await waitFor(() => expect(tile('r7')).not.toBeNull());
    const pending = card('r7');
    await waitFor(() => expect(pending.querySelector('[data-project-run-state]')?.textContent).toBe(PROJECT_GRID_COPY.runStates.working));
    expect(pending.querySelector('[data-project-look-state]')).toBeNull();
    expect(card('r2').querySelector('[data-project-run-state]')).toBeNull();
    expect(card('r2').querySelector('[data-project-look-state]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
  });
});

describe('ProjectDetail: one count for the band, Ask, Details and Keep', () => {
  // A saved look used again over five kept photos and one new one: the run has six drafts, the grid shows one ready.
  async function mountReapplied(passed: ReadonlySet<number> | null) {
    const photoIds = ids(6, 'r');
    project = projectOf(photoIds);
    mocks.states = new Map(photoIds.map((id, index) => [id, index === 0 ? 'ready' : 'kept']));
    mocks.passed = passed;
    mocks.waiting = readyWaiting(6);
    useAutomationJobsStore.setState({ jobs: [finishedRun(photoIds)] });
    return mount(project);
  }
  const askNow = () => askProjectRestState({ band: askProjectStanding(project.id)!.band! });

  for (const passed of [new Set([0, 1, 2, 3, 4, 5]), null]) {
    it(`reads 1 ready and Keep 1, and Keep keeps exactly that one (${passed ? 'measured' : 'not measured'})`, async () => {
      await mountReapplied(passed);
      await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 1'));
      expect(band()).toContain('1 draft ready');
      expect(band()).not.toContain('6 drafts ready');
      const ask = askNow();
      expect(ask.steps.find(step => step.kind === 'keep-ready')).toMatchObject({ count: 1 });
      fireEvent.click(bandButton(/^Keep \d+$/)!);
      await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
      expect([...mocks.keepCalls[0]!.onlyOrdinals!]).toEqual([0]);
    });
  }

  it('offers no Keep once every photo of the run reads kept, though the run still lists drafts', async () => {
    await mountReapplied(null);
    await waitFor(() => expect(bandButton(/^Keep \d+$/)).toBeDefined());
    act(() => { mocks.states = new Map(ids(6, 'r').map(id => [id, 'kept'])); mocks.waiting = readyWaiting(5); });
    cleanup();
    await mount(project);
    await waitFor(() => expect(bandEl()).not.toBeNull());
    expect(bandButton(/^Keep \d+$/)).toBeUndefined();
    expect(band()).not.toContain('ready');
    expect(askNow().steps.some(step => step.kind === 'keep-ready')).toBe(false);
  });

  it('keeps no more from Ask than the count its step named, even after another draft passed', async () => {
    const passed = new Set([0, 1, 2, 3, 4, 5]);
    await mountRun(10, passed);
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 6'));
    const step = askNow().steps.find(item => item.kind === 'keep-ready')!;
    expect(step).toMatchObject({ count: 6 });
    // One more draft passes after Ask drew its step; the page re-renders with seven measured.
    passed.add(6);
    cleanup();
    await mount(project);
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 7'));
    act(() => askProjectStanding(project.id)!.actions.onKeepReady?.('job-1', step.kind === 'keep-ready' ? step.count : 0));
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect(mocks.keepCalls[0]!.onlyOrdinals!.size).toBe(6);
  });
});

describe('ProjectDetail: the full-size pass cannot load', () => {
  it('behaves as before the pass: every draft ready, Keep offered for all, a quiet line, nothing working', async () => {
    mocks.realPass = true;
    await mountRun(4, null);
    await waitFor(() => expect(bandButton(/^Keep \d+$/)?.textContent).toBe('Keep 4'));
    expect(band()).toContain('4 drafts ready');
    // The sentence moved off the line onto Keep's tooltip (the band model's `hint`).
    expect(band()).not.toContain('Keep measures each one at full size');
    expect(card('r2').querySelector('[data-project-run-state]')).toBeNull();
    expect(card('r2').querySelector('[data-project-look-state]')?.textContent).toBe(PROJECT_GRID_COPY.lookStates.ready);
    fireEvent.click(bandButton(/^Keep \d+$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    expect([...mocks.keepCalls[0]!.onlyOrdinals!].sort()).toEqual([0, 1, 2, 3]);
  });
});

describe('ProjectDetail: Keep\'s look rule for the run reaches the pass', () => {
  it('holds the pass until the rule is read, then measures a run whose look is unchanged', async () => {
    await mountRun(4, new Set());
    expect(mocks.passOptions[0]).toMatchObject({ paused: true, lookChanged: false });
    await waitFor(() => expect(mocks.passOptions.at(-1)).toMatchObject({ paused: false, lookChanged: false }));
  });

  it('tells the pass a run whose saved look changed since, so it measures none of its drafts', async () => {
    mocks.lookRefusal = 'look-changed';
    await mountRun(4, new Set());
    await waitFor(() => expect(mocks.passOptions.at(-1)).toMatchObject({ lookChanged: true }));
  });
});

describe('ProjectDetail: Details adds up', () => {
  const evidenceFor = (count: number, madeBy = 'device') => Array.from({ length: count }, (_, ordinal) => ({
    resultId: `method:job-1:${ordinal.toString()}`, stage: 'draft', ordinal, madeBy, notChecked: [], verifiers: [] })) as unknown as ResultEvidenceV1[];
  async function openDetails() {
    const user = userEvent.setup();
    const details = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-project-detail] [data-catalogue-band-details]');
      expect(found).not.toBeNull();
      return found!;
    });
    await user.click(details);
    return waitFor(() => {
      const counts = document.querySelector<HTMLElement>('[data-run-details-counts]');
      expect(counts).not.toBeNull();
      return counts!;
    });
  }

  it('counts each state of three made runs as the grid holds them, and says where they were made only with a row for each', async () => {
    // Run 1: every draft ready.
    mocks.evidence = evidenceFor(6);
    await mountRun(6, null);
    expect((await openDetails()).textContent).toBe('6 photos · 6 ready');
    expect(document.querySelector('[data-run-details-made-here]')).not.toBeNull();
    cleanup();

    // Run 2: some need you; one result has no row, so nothing is said about where they were made.
    mocks.evidence = evidenceFor(7);
    await mountRun(8, null);
    act(() => { mocks.states = new Map([...mocks.states, ['r6', 'needs-check'], ['r7', 'held']]); });
    cleanup();
    await mount(project);
    expect((await openDetails()).textContent).toBe('8 photos · 6 ready · 2 need you');
    expect(document.querySelector('[data-run-details-made-here]')).toBeNull();
    cleanup();

    // Run 3: some kept, some left alone (photos outside the run, left out of its look).
    mocks.evidence = evidenceFor(5);
    const runIds = ids(5, 'r');
    const aside = ids(3, 'a');
    project = projectOf([...runIds, ...aside]);
    mocks.states = new Map([['r0', 'ready'], ['r1', 'ready'], ['r2', 'kept'], ['r3', 'kept'], ['r4', 'fixed']]);
    mocks.passed = null;
    mocks.waiting = readyWaiting(2);
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const { record } = await import('@/lib/automation/project/record/index').then(async module => ({ record: module }));
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', aside, 'leave');
    await mount(project);
    const counts = await openDetails();
    await waitFor(() => expect(counts.textContent).toBe('8 photos · 2 ready · 2 kept · 1 decided by you · 3 left as they were'));
    expect(document.querySelector('[data-run-details-made-here]')).not.toBeNull();
  });
});

describe('ProjectDetail: left alone counts only photos still in the project with no result', () => {
  it('drops a removed photo and one a later run gave a result from the band, the line and Details', async () => {
    const runIds = ids(3, 'r');
    // a0 stays left alone; a1 was given a result by a later Looks… run; a2 was removed from the project since.
    project = projectOf([...runIds, 'a0', 'a1']);
    mocks.states = new Map([['r0', 'ready'], ['r1', 'kept'], ['r2', 'kept'], ['a1', 'kept']]);
    mocks.waiting = readyWaiting(1);
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0', 'a1', 'a2'], 'leave');
    await mount(project);
    const compact = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-left-alone-line="compact"]');
      expect(found?.textContent).toContain('left alone');
      return found!;
    });
    expect(compact.textContent).toContain('1 left alone');
    const user = userEvent.setup();
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-detail] [data-catalogue-band-details]')!);
    await waitFor(() => expect(document.querySelector('[data-run-details-counts]')?.textContent).toBe('4 photos · 1 ready · 2 kept · 1 left as they were'));
  });
});

describe('ProjectDetail: the way back for a photo left alone after a run', () => {
  it('Show keeps a line with Use the Look on This Too and Show All, and the way back clears the count', async () => {
    const runIds = ids(3, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map([['r0', 'ready'], ['r1', 'ready'], ['r2', 'ready']]);
    mocks.waiting = readyWaiting(3);
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0'], 'leave');
    await mount(project);
    const show = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-left-alone-line="compact"] [data-left-alone-control="show"]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.click(show);
    await waitFor(() => expect(shownTiles()).toBe(1));
    await waitFor(() => expect(line()?.textContent).toContain('Showing the 1 left alone.'));
    // Neither the line nor its seat has side padding: it starts and ends with the photo column under it.
    expect(line()!.closest('[data-project-left-alone-seat="under-strip"]')?.className).toBe('');
    const back = [...line()!.querySelectorAll('button')].find(button => button.textContent === 'Use the Look on This Too')!;
    expect([...line()!.querySelectorAll('button')].some(button => button.textContent === 'Show All')).toBe(true);
    fireEvent.click(back);
    await waitFor(() => expect(shownTiles()).toBe(4));
    expect(document.querySelector('[data-left-alone-line]')).toBeNull();
  });
});

describe('ProjectDetail: a saved Show Them view survives a return to the page', () => {
  it('keeps the grid narrowed to the left-alone photos after the page mounts again', async () => {
    const runIds = ids(3, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map(runIds.map(id => [id, 'ready']));
    mocks.waiting = readyWaiting(3);
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0'], 'leave');
    await mount(project);
    const show = await waitFor(() => {
      const found = document.querySelector<HTMLButtonElement>('[data-left-alone-line="compact"] [data-left-alone-control="show"]');
      expect(found).not.toBeNull();
      return found!;
    });
    fireEvent.click(show);
    await waitFor(() => expect(shownTiles()).toBe(1));
    // Back from the editor: a fresh page, whose record answer arrives after its first render.
    cleanup();
    resetLookScopeForTests({ reload: true });
    await mount(project);
    await waitFor(() => expect(line()?.textContent).toContain('Showing the 1 left alone.'));
    await new Promise(resolve => setTimeout(resolve, 50));
    expect(shownTiles()).toBe(1);
  });
});

describe('ProjectDetail: after Keep, the band and Details say the same thing in the same words', () => {
  it('reads "5 photos kept, not exported yet · 1 left as they were" beside Details\' "5 kept · 1 left as they were", with Show still there', async () => {
    const runIds = ids(5, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map(runIds.map(id => [id, 'kept']));
    mocks.waiting = null;
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0'], 'leave');
    await mount(project);
    await waitFor(() => expect(band()).toContain('5 photos kept, not exported yet · 1 left as they were'));
    expect(band()).not.toContain('no look');
    expect(document.querySelector('[data-left-alone-line="compact"]')?.textContent).toContain('1 left alone');
    const user = userEvent.setup();
    await user.click(document.querySelector<HTMLButtonElement>('[data-project-detail] [data-catalogue-band-details]')!);
    await waitFor(() => expect(document.querySelector('[data-run-details-counts]')?.textContent).toBe('6 photos · 5 kept · 1 left as they were'));
  });
});

describe('ProjectDetail: the record never reaches the person', () => {
  it('renders a run, keeps, and shows no error with every record call throwing', async () => {
    mocks.recordThrows = true;
    const errors = vi.spyOn(console, 'error');
    await mountRun(6, new Set([0, 1, 2, 3, 4, 5]));
    await waitFor(() => expect(band()).toContain('6 drafts ready'));
    await waitFor(() => expect(mocks.recordCalls).toBeGreaterThan(0));
    mocks.keepResult = { requested: 6, kept: 6, earlierLook: 0, editorUpdated: 0 };
    // A record that throws answers "cannot tell": Keep N comes back once that answer is in, and keeps as before.
    await waitFor(() => expect(bandButton(/^Keep \d+$/)).toBeDefined());
    fireEvent.click(bandButton(/^Keep \d+$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    // A jobs refresh (as after a Keep or an Undo) asks the record again; it throws again and the page stays as it was.
    const calls = mocks.recordCalls;
    act(() => { useAutomationJobsStore.setState({ jobs: [{ ...finishedRun(ids(6, 'r')), updatedAt: 7 }] }); });
    await waitFor(() => expect(mocks.recordCalls).toBeGreaterThan(calls));
    // The photo states here never turn kept, so the band holds the Keep's line until its settle cap, then reads them.
    await waitFor(() => expect(band()).toContain('6 drafts ready'), { timeout: 3000 });
    expect(mocks.showToast).toHaveBeenCalledTimes(1);
    expect(mocks.showToast).toHaveBeenCalledWith('Kept 6 photos. Export when you are ready.', 'info');
    expect(errors.mock.calls.filter(call => String(call[0]).includes('record unavailable'))).toEqual([]);
  });
});

describe('ProjectDetail: photos left out of the look', () => {
  it('leaves 36 of 200 alone: the strip runs on the 164, the line says so, the selection is cleared', async () => {
    const all = ids(200);
    await mount(projectOf(all));
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on All 200'));
    act(() => selectProjectReviewPhotos(project.id, all.slice(0, 36)));
    await waitFor(() => expect(line()?.textContent).toContain('36 selected.'));
    const leave = [...line()!.querySelectorAll('button')].find(button => /^Leave Alone/.test(button.textContent ?? ''))!;
    expect(leave.getAttribute('aria-label')).toBe('Leave Alone (36)');
    fireEvent.click(leave);
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on 164'));
    expect(line()?.textContent).toContain('36 photos are left alone.');
    // The selection is cleared: the line no longer speaks of a selection.
    expect(line()?.textContent).not.toContain('selected');
    fireEvent.click(strip()!);
    expect(mocks.runIds).toEqual(all.slice(36));
  });

  it('shows the strip again right after Leave Alone, with Select Photos still on and nothing selected', async () => {
    const all = ids(6);
    await mount(projectOf(all));
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on All 6'));
    const user = userEvent.setup();
    await user.click([...document.querySelectorAll<HTMLButtonElement>('[data-project-detail] button')].find(button => button.textContent === 'Select Photos')!);
    act(() => selectProjectReviewPhotos(project.id, all.slice(0, 2)));
    await waitFor(() => expect(line()?.textContent).toContain('2 selected.'));
    expect(strip()!.closest('[data-project-look-invisible]')).not.toBeNull();
    fireEvent.click([...line()!.querySelectorAll('button')].find(button => /^Leave Alone/.test(button.textContent ?? ''))!);
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on 4'));
    await waitFor(() => expect(strip()!.closest('[data-project-look-invisible]')).toBeNull());
    expect(document.querySelector('[data-project-look-hidden]')).toBeNull();
  });

  it('keeps the choice made before the first run across a reload, until the look is used', async () => {
    const all = ids(6);
    await mount(projectOf(all));
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on All 6'));
    act(() => selectProjectReviewPhotos(project.id, all.slice(0, 2)));
    await waitFor(() => expect(line()?.textContent).toContain('2 selected.'));
    fireEvent.click([...line()!.querySelectorAll('button')].find(button => /^Leave Alone/.test(button.textContent ?? ''))!);
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on 4'));
    // A reload: the page and its in-memory choices are gone; the tab's session is not.
    cleanup();
    resetLookScopeForTests({ reload: true });
    await mount(project);
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on 4'));
    expect(line()?.textContent).toContain('2 photos are left alone.');
    fireEvent.click(strip()!);
    expect(mocks.runIds).toEqual(all.slice(2));
  });

  it('shows exactly the 36 with Show Them, and Use the Look on These Too brings them back and resets the filter', async () => {
    const all = ids(40);
    await mount(projectOf(all));
    await waitFor(() => expect(strip()).not.toBeNull());
    act(() => selectProjectReviewPhotos(project.id, all.slice(0, 36)));
    await waitFor(() => expect(line()?.textContent).toContain('36 selected.'));
    fireEvent.click([...line()!.querySelectorAll('button')].find(button => /^Leave Alone/.test(button.textContent ?? ''))!);
    await waitFor(() => expect(line()?.textContent).toContain('36 photos are left alone.'));
    fireEvent.click([...line()!.querySelectorAll('button')].find(button => button.textContent === 'Show Them')!);
    await waitFor(() => expect(line()?.textContent).toContain('Showing the 36 left alone.'));
    await waitFor(() => expect(shownTiles()).toBe(36));
    for (const id of all.slice(0, 36)) expect(tile(id)).not.toBeNull();
    fireEvent.click([...line()!.querySelectorAll('button')].find(button => /Use the Look on These Too/.test(button.textContent ?? ''))!);
    await waitFor(() => expect(strip()?.textContent).toBe('Use This Look on All 40'));
    await waitFor(() => expect(shownTiles()).toBe(40));
    expect(line()).toBeNull();
  });

  it('opens Quick Look via Space on a pinned Needs-You tile and steps all the way to N of N across pinned and grid tiles', async () => {
    const all = ids(6);
    mocks.states = new Map([
      [all[0]!, 'held'],
      [all[1]!, 'held'],
      [all[2]!, 'ready'],
      [all[3]!, 'ready'],
      [all[4]!, 'ready'],
      [all[5]!, 'ready'],
    ]);
    await mount(projectOf(all));
    await waitFor(() => expect(document.querySelector('[data-project-photo-target="p0"]')).not.toBeNull());
    const pinnedTarget = document.querySelector<HTMLButtonElement>('[data-project-photo-target="p0"]')!;
    fireEvent.keyDown(pinnedTarget, { key: ' ' });

    await waitFor(() => expect(document.querySelector('[data-quick-look-counter]')).not.toBeNull());
    const counter = () => document.querySelector('[data-quick-look-counter]')!.textContent ?? '';
    expect(counter()).toBe('1 of 6');
    for (let step = 2; step <= 6; step += 1) {
      fireEvent.keyDown(window, { key: 'ArrowRight' });
      await waitFor(() => expect(counter()).toBe(`${step} of 6`));
    }
  });
});
