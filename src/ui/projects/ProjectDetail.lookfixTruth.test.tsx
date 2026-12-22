// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { useEffect } from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectPhotoResolvedLookState } from '@/lib/automation/project/jobs/projectMethodFixedPhotos';
import type { ResultEvidenceV1 } from '@/lib/automation/project/record/resultEvidence';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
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
import { writeProjectGridView } from './projectGridViewState';
import { askProjectStanding } from './askProjectStanding';
import { askProjectRestState } from '@/ui/automation/agentRun/creative/partner/askProjectRestState';

// The browser look's truth findings, on the mounted page: every surface names the count Keep keeps, and the band
// says nothing the project contradicts. The harness is wave 1's (ProjectDetail.wave1.test.tsx).

const mocks = vi.hoisted(() => ({
  showToast: vi.fn(),
  waiting: null as ProjectWaiting | null,
  secondary: null as ProjectWaiting | null,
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
  /** The photo ids each need-you decision recorded, in order (Use Originals, Leave Out). */
  choices: [] as string[][],
  /** Held rows the run's item list returns; null reads the real (empty) store. */
  heldItems: null as unknown[] | null,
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
  useProjectWaiting: () => ({ waiting: mocks.waiting, secondaryWaiting: mocks.secondary, dismissNewPhotos: () => undefined }),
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
// Passes through: only notes which photos each need-you decision wrote, so By Product can be held to the plain grid's.
vi.mock('@/lib/automation/project/jobs/database', async (original) => {
  const actual = await original<typeof import('@/lib/automation/project/jobs/database')>();
  const real = actual.automationJobsDatabase;
  const bound = (value: unknown) => typeof value === 'function' ? (value as (...args: unknown[]) => unknown).bind(real) : value;
  return { ...actual, automationJobsDatabase: new Proxy(real, { get: (target, key) => key === 'listItems' && mocks.heldItems
    ? async () => ({ items: mocks.heldItems, corruptCount: 0 }) : bound(Reflect.get(target, key, target)) }) };
});
vi.mock('@/ui/projects/remember/recordChoice', async (original) => {
  const actual = await original<typeof import('@/ui/projects/remember/recordChoice')>();
  return { ...actual, recordPersonChoices: (...args: Parameters<typeof actual.recordPersonChoices>) => {
    mocks.choices.push(args[2].map(row => row.refId));
    return actual.recordPersonChoices(...args);
  } };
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

beforeEach(() => {
  mocks.showToast.mockClear();
  mocks.waiting = null;
  mocks.secondary = null;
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
  mocks.choices = [];
  mocks.heldItems = null;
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

/** A finished run over `ready` ready photos and `held` that need the person, the page mounted on it. */
async function mountBoard(ready: number, held: number, passed: ReadonlySet<number> | null, kept = 0) {
  const readyIds = ids(ready, 'r'), heldIds = ids(held, 'h'), keptIds = ids(kept, 'k');
  project = projectOf([...readyIds, ...heldIds, ...keptIds]);
  mocks.states = new Map<string, ProjectPhotoResolvedLookState>([
    ...readyIds.map(id => [id, 'ready'] as const), ...heldIds.map(id => [id, 'needs-check'] as const), ...keptIds.map(id => [id, 'kept'] as const)]);
  mocks.passed = passed;
  mocks.waiting = readyWaiting(ready);
  useAutomationJobsStore.setState({ jobs: [finishedRun([...readyIds, ...heldIds, ...keptIds])] });
  return mount(project);
}
const waitsLine = () => document.querySelector<HTMLElement>('[data-need-you-waits]')?.textContent ?? null;

describe('the need-you row names what Keep keeps', () => {
  it('leaves the keep-the-ready-ones sentence to the band\'s Keep 3 while 3 of 10 drafts are measured', async () => {
    await mountBoard(10, 2, new Set([0, 1, 2]));
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    await waitFor(() => expect(document.querySelector('[data-need-you-row]')).toBeTruthy());
    expect(waitsLine()).toBeNull();
  });
  it('says nothing about keeping while the band offers no Keep', async () => {
    await mountBoard(10, 2, new Set());
    await waitFor(() => expect(document.querySelector('[data-need-you-waits], [data-catalogue-need-you]')).toBeTruthy());
    await waitFor(() => expect(band()).toContain('need you'));
    expect(bandButton(/^Keep \d+$/)).toBeUndefined();
    expect(waitsLine()).toBeNull();
  });
});

describe('the band and Ask name one Export count', () => {
  it('five kept and one left alone: the band\'s Export and Ask\'s Export both say 6', async () => {
    const runIds = ids(5, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map(runIds.map(id => [id, 'kept']));
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0'], 'leave');
    await mount(project);
    await waitFor(() => expect(band()).toContain('5 photos kept, not exported yet · 1 left as they were'));
    await waitFor(() => expect(bandButton(/^Export 6 Photos$/)).toBeTruthy());
    const standing = askProjectStanding(project.id);
    expect(standing).not.toBeNull();
    const ask = askProjectRestState({ band: standing!.band! });
    expect(ask.steps.find(step => step.kind === 'export')).toMatchObject({ count: 6, label: 'Export 6' });
    expect(ask.sentence).toContain('5 photos');
  });
  it('says in words what Export 6 sends beside "5 photos kept": the line, the button\'s name and Ask (re-look medium 5)', async () => {
    const runIds = ids(5, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map(runIds.map(id => [id, 'kept']));
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0'], 'leave');
    await mount(project);
    await waitFor(() => expect(band()).toContain('5 photos kept, not exported yet · 1 left as they were, exported as the original'));
    const exportButton = await waitFor(() => { const found = bandButton(/^Export 6 Photos$/); expect(found).toBeTruthy(); return found!; });
    expect(exportButton.getAttribute('aria-label')).toContain('5 kept and 1 original');
    const ask = askProjectRestState({ band: askProjectStanding(project.id)!.band! });
    expect(ask.sentence).toBe('5 photos have this look. Export 6 is 5 kept and 1 original.');
  });
  it('a left-alone photo fixed by hand is not called an original: the line, the button\'s name and Ask say "without the look"', async () => {
    const runIds = ids(5, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map(runIds.map(id => [id, 'kept']));
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const record = await import('@/lib/automation/project/record/index');
    const { writeLeftAlone } = await import('@/lib/automation/project/record/lookScope');
    const { recordFix } = await import('./projectMethodFixRecords');
    await writeLeftAlone(record.projectRecord(), { projectId: project.id, projectCreatedAt: project.createdAt }, 'look-1', ['a0'], 'leave');
    const fixed = project.documents.find(ref => ref.id === 'a0')!;
    expect(recordFix(project, { jobId: 'job-1', ordinal: 5, kind: 'by-hand',
      recordedHead: { tileDocumentId: 'tile-before', revisionAtAdd: 1, versionCount: 0 } }, fixed)).toBe(true);
    await mount(project);
    await waitFor(() => expect(band()).toContain('5 photos kept, not exported yet · 1 left as they were, exported without the look'));
    const exportButton = await waitFor(() => { const found = bandButton(/^Export 6 Photos$/); expect(found).toBeTruthy(); return found!; });
    expect(exportButton.getAttribute('aria-label')).toContain('5 kept and 1 without the look');
    expect(exportButton.getAttribute('aria-label')).not.toContain('original');
    const ask = askProjectRestState({ band: askProjectStanding(project.id)!.band! });
    expect(ask.sentence).toBe('5 photos have this look. Export 6 is 5 kept and 1 without the look.');
  });
  it('one click says what it leaves behind before it is pressed, in the export dialog\'s words', async () => {
    const runIds = ids(5, 'r');
    project = projectOf(runIds);
    project = { ...project, documents: [...project.documents, { ...photo('away'), source: { kind: 'placeholder', reason: 'remote-pending' } }] };
    mocks.states = new Map(runIds.map(id => [id, 'kept']));
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    await mount(project);
    const exportButton = await waitFor(() => { const found = bandButton(/^Export 5 Photos$/); expect(found).toBeTruthy(); return found!; });
    expect(exportButton.getAttribute('aria-label')).toContain('1 left out: on another device · JPEG, full size, as a ZIP');
    expect(bandEl()!.querySelector('[data-catalogue-band-export-summary]')!.textContent).toContain('1 left out: on another device');
  });
  it('Export Changed never calls a changed photo an original', async () => {
    const runIds = ids(5, 'r');
    project = projectOf([...runIds, 'a0']);
    mocks.states = new Map(runIds.map(id => [id, 'kept']));
    useAutomationJobsStore.setState({ jobs: [finishedRun(runIds)] });
    const { recordProjectExportReceipt } = await import('@/lib/library/projectExportActivity');
    const { captureDeliveryHeads, recordProjectDeliveryHeads } = await import('@/lib/library/projectDeliveryLedger');
    // An earlier export delivered all six at older heads, so every photo has changed since.
    const receiptId = 'receipt-changed';
    expect(recordProjectExportReceipt({ id: receiptId, projectId: project.id, projectCreatedAt: project.createdAt, at: 5, delivery: 'folder',
      total: 6, requested: 6, failed: 0, unrequested: 0, outcome: 'completed' })).toBe(true);
    const older = project.documents.map(ref => ({ ...ref, source: { ...ref.source, tileDocumentId: `older-${ref.id}` } }) as LibraryDocumentRef);
    expect(recordProjectDeliveryHeads({ projectId: project.id, projectCreatedAt: project.createdAt, receiptId, at: 5,
      heads: captureDeliveryHeads(older), delivered: older.map(ref => ref.id) })).toBe(true);
    await mount(project);
    const exportButton = await waitFor(() => {
      const found = bandEl()?.querySelector<HTMLButtonElement>('[data-catalogue-band-primary="export-changed"][data-catalogue-band-quick-export]');
      expect(found).toBeTruthy();
      return found!;
    });
    expect(exportButton.textContent).toBe('Export 6 Changed');
    expect(exportButton.getAttribute('aria-label')).toContain('5 kept and 1 without the look');
    expect(exportButton.getAttribute('aria-label')).not.toContain('original');
    Element.prototype.hasPointerCapture ??= () => false;
    Element.prototype.scrollIntoView ??= () => undefined;
    // The whole-project way in offers the changed photos as a choice too, without choosing them.
    const menu = document.querySelector<HTMLButtonElement>('[data-project-options-trigger]')!;
    fireEvent.keyDown(menu, { key: 'Enter' });
    fireEvent.click(await waitFor(() => {
      const item = [...document.querySelectorAll<HTMLElement>('[role="menuitem"]')].find(entry => entry.textContent?.startsWith('Export Photos'));
      expect(item).toBeTruthy();
      return item!;
    }));
    const scope = await waitFor(() => {
      const found = document.querySelector<HTMLElement>('[data-batch-export-scope] [role="combobox"]');
      expect(found).toBeTruthy();
      return found!;
    }, { timeout: 30_000 });
    expect(scope.textContent).toContain('All photos (6)');
    fireEvent.keyDown(scope, { key: 'ArrowDown' });
    await waitFor(() => expect([...document.querySelectorAll('[role="option"]')].map(option => option.textContent))
      .toContain('Changed or new since last export (6)'));
  });
});

describe('the band claims nothing changed only while nothing was kept', () => {
  it('drops "nothing kept yet" once photos are kept, and says it before', async () => {
    await mountBoard(3, 0, new Set([0, 1, 2]), 2);
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    expect(band()).not.toContain('nothing kept yet');
    cleanup();
    await mountBoard(3, 0, new Set([0, 1, 2]));
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    expect(band()).toContain('nothing kept yet');
  });

  it('shows "3 drafts ready · 3 need you · 3 kept so far" when held photos were fixed and kept (Fixed · V2), never "nothing kept yet"', async () => {
    const readyIds = ids(3, 'r'), heldIds = ids(3, 'h'), fixedIds = ids(3, 'f');
    const allIds = [...readyIds, ...heldIds, ...fixedIds];
    const fixedDoc = (id: string): LibraryDocumentRef => ({
      ...photo(id),
      versions: [{ id: 'v1', tileDocumentId: `old-${id}`, savedAt: 1, estimatedBytes: 80, revisionAtSave: 1 }],
    });
    project = {
      id: 'project-wave1',
      name: 'Wave one',
      createdAt: 1,
      updatedAt: 20,
      documents: [...readyIds.map(photo), ...heldIds.map(photo), ...fixedIds.map(fixedDoc)],
    };
    const { recordFix } = await import('./projectMethodFixRecords');
    for (let i = 0; i < fixedIds.length; i += 1) {
      const id = fixedIds[i]!;
      const doc = project.documents.find(ref => ref.id === id)!;
      expect(recordFix(project, {
        jobId: 'job-1',
        ordinal: 6 + i,
        kind: 'ask',
        recordedHead: { tileDocumentId: `old-${id}`, revisionAtAdd: 1, versionCount: 0 },
      }, doc)).toBe(true);
    }
    mocks.states = new Map<string, ProjectPhotoResolvedLookState>([
      ...readyIds.map(id => [id, 'ready'] as const),
      ...heldIds.map(id => [id, 'needs-check'] as const),
      ...fixedIds.map(id => [id, 'fixed'] as const),
    ]);
    mocks.passed = new Set([0, 1, 2]);
    mocks.waiting = readyWaiting(3);
    useAutomationJobsStore.setState({ jobs: [finishedRun(allIds)] });
    await mount(project);
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    expect(band()).toContain('3 drafts ready · 3 need you · 3 kept so far');
    expect(band()).not.toContain('nothing kept yet');
    expect(document.querySelector('[data-need-you-heading]')?.textContent).toBe('3 need you');
    for (const id of fixedIds) {
      const tile = document.querySelector(`[data-project-doc-tile="${id}"]`)!;
      expect(tile.querySelector('[data-project-look-state="fixed"]')?.textContent).toBe('Fixed');
      expect(tile.querySelector(`[data-project-doc-meta="${id}"]`)).toBeNull();
    }
  });

  it('shows "All 9 settled · 6 kept, 3 left as they were" once all 9 are settled across Look keeps, Fixed · V2, and Use Originals / Leave Out', async () => {
    const keptIds = ids(3, 'k'), fixedIds = ids(3, 'f'), origIds = ids(3, 'o');
    const allIds = [...keptIds, ...fixedIds, ...origIds];
    const fixedDoc = (id: string): LibraryDocumentRef => ({
      ...photo(id),
      versions: [{ id: 'v1', tileDocumentId: `old-${id}`, savedAt: 1, estimatedBytes: 80, revisionAtSave: 1 }],
    });
    project = {
      id: 'project-wave1',
      name: 'Wave one',
      createdAt: 1,
      updatedAt: 20,
      documents: [...keptIds.map(photo), ...fixedIds.map(fixedDoc), ...origIds.map(photo)],
    };
    const { recordFix } = await import('./projectMethodFixRecords');
    for (let i = 0; i < fixedIds.length; i += 1) {
      const id = fixedIds[i]!;
      const doc = project.documents.find(ref => ref.id === id)!;
      expect(recordFix(project, {
        jobId: 'job-1',
        ordinal: 3 + i,
        kind: 'ask',
        recordedHead: { tileDocumentId: `old-${id}`, revisionAtAdd: 1, versionCount: 0 },
      }, doc)).toBe(true);
    }
    const origKinds = ['original', 'original', 'left-out'] as const;
    for (let i = 0; i < origIds.length; i += 1) {
      const id = origIds[i]!;
      const doc = project.documents.find(ref => ref.id === id)!;
      expect(recordFix(project, {
        jobId: 'job-1',
        ordinal: 6 + i,
        kind: origKinds[i]!,
        recordedHead: { tileDocumentId: `tile-${id}`, revisionAtAdd: 1, versionCount: 0 },
      }, doc)).toBe(true);
    }
    mocks.states = new Map<string, ProjectPhotoResolvedLookState>([
      ...keptIds.map(id => [id, 'kept'] as const),
      ...fixedIds.map(id => [id, 'fixed'] as const),
      ...origIds.map(id => [id, 'fixed'] as const),
    ]);
    mocks.waiting = null;
    useAutomationJobsStore.setState({ jobs: [finishedRun(allIds)] });
    await mount(project);
    await waitFor(() => expect(band()).toContain('All 9 settled · 6 kept, 3 left as they were'));
  });
});

describe('Use Originals says what it did and keeps its Undo', () => {
  it('keeps the row\'s sentence and Undo on the page after its last photo is decided', async () => {
    await mountBoard(3, 2, new Set([0, 1, 2]));
    const use = await waitFor(() => {
      const found = [...document.querySelectorAll<HTMLButtonElement>('[data-need-you-row] [data-need-you-action]')].find(item => /^Use the Original/.test(item.textContent ?? ''));
      expect(found).toBeTruthy();
      return found!;
    });
    fireEvent.click(use);
    await waitFor(() => expect(document.querySelector('[data-catalogue-need-you-message]')).not.toBeNull());
    const said = document.querySelector('[data-catalogue-need-you-message]')!.textContent;
    // The two photos now read as decided: the pinned row empties, as on the page after a real Use Originals.
    act(() => {
      mocks.states = new Map([...mocks.states].map(([id, state]) => [id, state === 'needs-check' ? 'fixed' : state]));
      useAutomationJobsStore.setState({ jobs: [{ ...finishedRun([...mocks.states.keys()]), updatedAt: 9 }] });
    });
    await waitFor(() => expect(document.querySelector('[data-need-you-row]')).toBeNull());
    expect(document.querySelector('[data-catalogue-need-you-message]')?.textContent).toBe(said);
  });
});

describe('By Product keeps the need-you rows', () => {
  const needYouButton = (name: RegExp) => [...document.querySelectorAll<HTMLButtonElement>('[data-need-you-row] [data-need-you-action]')]
    .find(item => name.test(item.textContent ?? ''));
  /** 3 ready and 2 held at the frame's edge, with the run's item rows and look version, so the held ones can be decided. */
  async function mountDecidable() {
    const all = [...ids(3, 'r'), ...ids(2, 'h')];
    const head = (id: string) => ({ headTileDocumentId: `tile-${id}`, revisionAtAdd: 1, versionCount: 0 });
    mocks.heldItems = all.slice(3).map((id, index) => ({ jobId: 'job-1', ordinal: 3 + index, attachmentId: `m:${String(3 + index)}`,
      documentRefId: id, startedAt: 1, endedAt: 2, exportCount: 0, status: 'skipped', needsCheck: true, skipReason: 'x',
      methodFailureSourceHead: head(id), methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }));
    project = projectOf(all);
    mocks.states = new Map<string, ProjectPhotoResolvedLookState>(all.map((id, index) => [id, index < 3 ? 'ready' : 'needs-check']));
    mocks.passed = new Set([0, 1, 2]);
    mocks.waiting = readyWaiting(3);
    const run = finishedRun(all);
    const versionJson = JSON.stringify(await sampleTestVersion());
    const method = run.plan.projectMethod!;
    useAutomationJobsStore.setState({ jobs: [{ ...run, plan: { ...run.plan, projectMethod: { ...method, versionJson,
      targets: all.map(id => ({ documentRefId: id, ...head(id) })) } } } as unknown as AutomationJobRecord] });
    return mount(project);
  }
  /** Use Originals, its Undo, Leave Out and the band's Keep on 3 ready and 2 held photos; what each acted on. */
  async function decideOnBoard(byProduct: boolean) {
    if (byProduct) writeProjectGridView('project-wave1', { groupByProduct: true });
    await mountDecidable();
    await waitFor(() => expect(document.querySelector('[data-need-you-group="cropped-at-edge"]')).not.toBeNull());
    const use = needYouButton(/^Use the Originals \(2\)$/)!;
    const heading = document.querySelector('[data-need-you-heading]')?.textContent;
    const plainGrid = document.querySelector('[data-project-doc-grid]') !== null;
    fireEvent.click(use);
    await waitFor(() => expect(document.querySelector('[data-catalogue-need-you-undo]')).not.toBeNull());
    const usedSaid = document.querySelector('[data-catalogue-need-you-message]')!.textContent;
    fireEvent.click(document.querySelector<HTMLButtonElement>('[data-catalogue-need-you-undo]')!);
    await waitFor(() => expect(document.querySelector('[data-catalogue-need-you-undo]')).toBeNull());
    const undoneSaid = document.querySelector('[data-catalogue-need-you-message]')?.textContent ?? null;
    const leave = await waitFor(() => { const found = needYouButton(/^Leave Out \(2\)$/); expect(found).toBeTruthy(); return found!; });
    fireEvent.click(leave);
    await waitFor(() => expect(document.querySelector('[data-catalogue-need-you-undo]')).not.toBeNull());
    const leftSaid = document.querySelector('[data-catalogue-need-you-message]')!.textContent;
    await waitFor(() => expect(mocks.choices).toHaveLength(2));
    // Keep takes nothing until the record's answer for the run is in, which can come after the choices.
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    fireEvent.click(bandButton(/^Keep 3$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    const seen = { heading, plainGrid, usedSaid, undoneSaid, leftSaid, choices: mocks.choices.map(refIds => [...refIds].sort()),
      keep: mocks.keepCalls.map(call => ({ jobId: call.jobId, ordinals: [...call.onlyOrdinals ?? []].sort() })) };
    cleanup();
    mocks.choices = [];
    mocks.keepCalls = [];
    mocks.heldItems = null;
    localStorage.clear();
    return seen;
  }
  it('draws the same block above the product groups, and its buttons and the band\'s Keep act on the same photos', async () => {
    const plain = await decideOnBoard(false);
    expect(plain.plainGrid).toBe(true);
    expect(plain.heading).toBe('2 need you');
    expect(plain.choices).toEqual([['h0', 'h1'], ['h0', 'h1']]);
    expect(plain.keep).toEqual([{ jobId: 'job-1', ordinals: [0, 1, 2] }]);
    const grouped = await decideOnBoard(true);
    expect(grouped.plainGrid).toBe(false);
    expect(grouped).toEqual({ ...plain, plainGrid: false });
  });
  it('puts the need-you rows between the band and the product groups', async () => {
    writeProjectGridView('project-wave1', { groupByProduct: true });
    await mountBoard(3, 2, new Set([0, 1, 2]));
    const families = await waitFor(() => { const found = document.querySelector('[data-project-families-grid]'); expect(found).not.toBeNull(); return found!; });
    const row = document.querySelector('[data-need-you-row]')!;
    expect(row).not.toBeNull();
    expect(bandEl()!.compareDocumentPosition(row) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
    expect(row.compareDocumentPosition(families) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

describe('after Keep with photos that need you left', () => {
  it('names them as the row does, keeps the kept count and keeps Details', async () => {
    const keptIds = ids(10, 'k'), heldIds = ids(2, 'h');
    project = projectOf([...keptIds, ...heldIds]);
    mocks.states = new Map<string, ProjectPhotoResolvedLookState>([...keptIds.map(id => [id, 'kept'] as const), ...heldIds.map(id => [id, 'needs-check'] as const)]);
    mocks.waiting = { label: '2 need a check', destination: { kind: 'review', jobId: 'job-1', section: 'checks' } };
    useAutomationJobsStore.setState({ jobs: [finishedRun([...keptIds, ...heldIds])] });
    await mount(project);
    await waitFor(() => expect(band()).toContain('2 need you · 10 photos kept, not exported yet'));
    expect(band()).not.toContain('need a check');
    expect(document.querySelector('[data-project-detail] [data-catalogue-band-details]')).not.toBeNull();
  });
});

describe('the band keeps the kept count while photos need you (re-look medium 3)', () => {
  const checks = (count: number, jobId = 'job-1'): ProjectWaiting => ({ label: `${count.toString()} need a check`,
    destination: { kind: 'review', jobId, section: 'checks' } });
  it('checks left after a Keep, with the checks follow-up the page also holds: kept count, not the checks twice', async () => {
    const keptIds = ids(10, 'k'), heldIds = ids(2, 'h');
    project = projectOf([...keptIds, ...heldIds]);
    mocks.states = new Map<string, ProjectPhotoResolvedLookState>([...keptIds.map(id => [id, 'kept'] as const), ...heldIds.map(id => [id, 'needs-check'] as const)]);
    mocks.waiting = checks(2);
    mocks.secondary = checks(2, 'job-0');
    useAutomationJobsStore.setState({ jobs: [finishedRun([...keptIds, ...heldIds])] });
    await mount(project);
    await waitFor(() => expect(band()).toContain('2 need you · 10 photos kept, not exported yet'));
    expect(band()).not.toContain('need a check');
  });
  it('a finished run with nothing ready left: the need-you count and the kept count', async () => {
    await mountBoard(0, 7, new Set(), 34);
    mocks.secondary = { label: '7 need a check', destination: { kind: 'review', jobId: 'job-1', section: 'checks' } };
    act(() => { useAutomationJobsStore.setState({ jobs: [{ ...finishedRun([...mocks.states.keys()]), updatedAt: 8 }] }); });
    await waitFor(() => expect(band()).toContain('7 need you · 34 photos kept, not exported yet'));
    expect(band()).not.toContain('need a check');
  });
});

describe('no half-settled line after a Keep (re-look medium 4)', () => {
  it('holds the Keep\'s line in the band and Ask until the kept photos read kept, then says where the project stands', async () => {
    await mountBoard(3, 0, new Set([0, 1, 2]));
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    mocks.keepResult = { requested: 3, kept: 3, earlierLook: 0, editorUpdated: 0 };
    fireEvent.click(bandButton(/^Keep 3$/)!);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    await waitFor(() => expect(catalogueKeepAllProgress(project.id)).toBeNull());
    // The Keep has ended but the photo states still read ready: neither surface offers Keep 3 again or says "3 ready".
    expect(band()).not.toContain('3 ready');
    expect(bandButton(/^Keep 3$/)).toBeUndefined();
    expect(band()).toContain('Keeping');
    expect(askProjectRestState({ band: askProjectStanding(project.id)!.band! }).bandStage.stage).toBe('keeping');
    act(() => {
      mocks.states = new Map([...mocks.states].map(([id]) => [id, 'kept'] as const));
      mocks.waiting = null;
      useAutomationJobsStore.setState({ jobs: [{ ...finishedRun([...mocks.states.keys()]), updatedAt: 9 }] });
    });
    await waitFor(() => expect(band()).toContain('All 3 settled · 3 kept'));
    expect(askProjectRestState({ band: askProjectStanding(project.id)!.band! }).sentence).toBe('3 photos have this look');
  });

  it('keyboard focus through Keep, the settled line and Export: the seat stays focusable while Stop is held', async () => {
    await mountBoard(3, 0, new Set([0, 1, 2]));
    await waitFor(() => expect(bandButton(/^Keep 3$/)).toBeTruthy());
    mocks.keepResult = { requested: 3, kept: 3, earlierLook: 0, editorUpdated: 0 };
    const seat = bandButton(/^Keep 3$/)!;
    seat.focus();
    // Enter on a focused button is a click on it.
    fireEvent.click(seat);
    await waitFor(() => expect(mocks.keepCalls).toHaveLength(1));
    await waitFor(() => expect(catalogueKeepAllProgress(project.id)).toBeNull());
    // The page hands focus to the band when the Keep ends.
    await waitFor(() => expect(document.activeElement).toBe(bandEl()));
    // Settling: the seat says Stop, refused but not natively disabled, so Tab still reaches it and keeps it.
    const settling = bandEl()!.querySelector<HTMLButtonElement>('[data-catalogue-band-primary="stop-keep"]')!;
    expect(settling).toBe(seat);
    expect(settling.disabled).toBe(false);
    expect(settling.getAttribute('aria-disabled')).toBe('true');
    settling.focus();
    expect(document.activeElement).toBe(settling);
    fireEvent.click(settling);
    expect(band()).toContain('Keeping');
    act(() => {
      mocks.states = new Map([...mocks.states].map(([id]) => [id, 'kept'] as const));
      mocks.waiting = null;
      useAutomationJobsStore.setState({ jobs: [{ ...finishedRun([...mocks.states.keys()]), updatedAt: 9 }] });
    });
    await waitFor(() => expect(band()).toContain('All 3 settled · 3 kept'));
    // Export arrives in the same seat, and focus is still on it.
    const exportSeat = bandEl()!.querySelector<HTMLButtonElement>('[data-catalogue-band-primary="export"]')!;
    expect(exportSeat).toBe(seat);
    expect(document.activeElement).toBe(exportSeat);
    expect(exportSeat.disabled).toBe(false);
  });
});
