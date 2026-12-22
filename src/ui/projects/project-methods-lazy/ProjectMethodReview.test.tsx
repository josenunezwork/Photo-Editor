// @vitest-environment jsdom
import { passSwapHold } from '@/test/passSwapHold';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { StrictMode, type ComponentProps } from 'react';
import userEvent from '@testing-library/user-event';
import { IDBObjectStore } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { OPEN_PROJECTS_FOR_STORAGE, STORAGE_FULL_OPERATION, storageFullMessage } from '@/lib/platform/storageFullCopy';
import { readProjectMethodCoverage } from '@/lib/automation/project/jobs/projectMethodCoverage';
import { PROJECT_METHOD_JOB_KIND } from '@/lib/automation/project/jobs/projectMethodTypes';
import { projectMethodWaiting } from '@/ui/projects/projectWaitingModel';
import { PROJECT_CARD_COPY } from '@/ui/projects/projectCardCopy';
import { useLibraryStore } from '@/state/libraryStore';
import { useEditorStore } from '@/state/editorStore';
import { BUTTON, CARD_KEEP, FOCUS_CARD, GHOST_TOGGLE, PRIMARY } from './projectMethodsStyles';
import type { AutomationJobItem, AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { ProjectMethodKeepOutcome } from '@/lib/automation/project/jobs/projectMethodKeep';
import type { GeneralImageMethodVersion } from '@/lib/automation/generalImage/methodTypes';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import { encodeReplacementMarkPng, serializeBrandMarkSet } from '@/lib/automation/generalImage/methodBrandMarks';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import * as snapshots from '@/lib/library/projectDocuments';
import { HAND_BUILT_DEFAULTS, handBuiltMethodVersion } from './projectMethodHandBuilt';
import { PROJECT_METHODS_COPY as COPY, PROJECT_METHOD_MARK_REASONS, PROJECT_METHOD_NEED_CHECK_GROUPS } from './projectMethodsCopy';
import { PROJECT_METHOD_PROOF_SHEET_COPY as PROOF_SHEET_COPY } from './projectMethodProofSheetCopy';
import { PROJECT_METHOD_RUN_CONTROL_COPY as CONTROL_COPY } from './projectMethodRunControlCopy';
import { PROJECT_METHOD_RUNNING_COPY as RUNNING_COPY } from './projectMethodRunningCopy';
import { createProjectMethodGroupDecisions, captureGroupDecision } from './projectMethodGroupDecisions';
import { PROJECT_METHOD_GROUP_DECISION_COPY as GROUP_COPY } from './projectMethodGroupDecisionCopy';
import { PROJECT_METHOD_FIX_COPY as FIX_COPY } from './projectMethodFixCopy';
import { PROJECT_METHOD_REVIEW_KEYS_COPY as KEYS_COPY } from './projectMethodReviewKeysCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { PROJECT_METHOD_TEACH_STEP_COPY as TEACH_COPY } from './projectMethodTeachStepCopy';
import { PROJECT_METHOD_INSPECTOR_COPY as INSPECT_COPY } from './projectMethodInspectorCopy';
import { ProjectMethodComparison, prepareMethodComparison } from './ProjectMethodComparison';
import { CATALOGUE_BAND_COPY } from '@/ui/projects/catalogue-flow/catalogueBandCopy';
import { beginCatalogueKeepAll, catalogueKeepAllProgress, endCatalogueKeepAll, stopCatalogueKeepAll } from '@/ui/projects/catalogue-flow/catalogueKeepAllState';

vi.mock('./ProjectMethodComparison', async importOriginal => {
  const module = await importOriginal<typeof import('./ProjectMethodComparison')>();
  return { ...module, ProjectMethodComparison: vi.fn(module.ProjectMethodComparison), prepareMethodComparison: vi.fn(module.prepareMethodComparison) };
});

const requestJobControl = vi.hoisted(() => vi.fn());
vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const listItems = vi.hoisted(() => vi.fn(async () => ({ items: items.value, corruptCount: 0 })));
const listItemsSince = vi.hoisted(() => vi.fn(async (_id: string, from: number, to: number) => ({ items: items.value.slice(from, to), corruptCount: 0 })));
const keep = vi.hoisted(() => vi.fn(async (_jobId: string, ordinals: readonly number[], ..._options: unknown[]) => ordinals.map(() => 'kept')));
const undo = vi.hoisted(() => vi.fn());
const reconcileUndo = vi.hoisted(() => vi.fn());
const reconcileKeep = vi.hoisted(() => vi.fn());
const candidate = vi.hoisted(() => vi.fn());
const readMarkSetJson = vi.hoisted(() => vi.fn(async (): Promise<string | null> => null));
const ports = vi.hoisted(() => { const single = { publish: vi.fn(), undo: vi.fn(), readSource: vi.fn(), estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems,
  listItemsSince,
  readMethodCandidate: candidate,
  readProjectMethodMarkSetJson: readMarkSetJson,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', () => ({ keepProjectMethodResults: keep, undoProjectMethodResult: undo,
  reconcileProjectMethodKeep: reconcileKeep, reconcileProjectMethodUndo: reconcileUndo }));
vi.mock('./projectMethodKeepHost', () => ({
  projectMethodKeepPorts: () => ports,
  projectMethodRekeepCardState: ports.rekeepCardState,
  withBulkProjectMethodKeepPorts: (_actions: CanvasActions, run: (value: typeof ports) => unknown) => run(ports),
}));
const engine = vi.hoisted(() => ({ phase: 'absent', listeners: new Set<() => void>() }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: engine.phase }),
  subscribe: (listener: () => void) => { engine.listeners.add(listener); return () => engine.listeners.delete(listener); },
} }));
// Keep Passing reads the record's "Keep N" answer at the press; here every passing photo may join.
vi.mock('@/lib/automation/project/keepJoin/keepJoin', () => ({
  keepJoinOrdinals: async (_project: unknown, _jobId: string, ordinals: readonly number[]) => ordinals,
}));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: ['a', 'b', 'c'].map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const item = (ordinal: number, status: string, extra: object = {}) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: ['a', 'b', 'c', 'd', 'e', 'f'][ordinal],
  status, startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, ...extra });

const completedJob = (id: string) => ({ id, status: 'succeeded', lease: null, updatedAt: 1, plan: { projectMethod: { targets: [] } } }) as unknown as AutomationJobRecord;
async function capacityJob(ordinals: readonly number[] = [0, 2], look?: GeneralImageMethodVersion, reviewProject = project) {
  const version = look ?? await sampleTestVersion();
  for (const ordinal of ordinals) items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {} });
  const job = { ...completedJob('job'), plan: { projectMethod: {
    versionJson: JSON.stringify(version), targets: reviewProject.documents.map(ref => ({ documentRefId: ref.id })),
  } } } as unknown as AutomationJobRecord;
  useAutomationJobsStore.setState({ jobs: [job] });
  return job;
}
const setConnection = (phase: string) => act(() => {
  engine.phase = phase;
  for (const listener of engine.listeners) listener();
});

it('passes the chosen portrait dimensions from the saved look to the review capacity preflight', async () => {
  const size = { width: 1600, height: 2000 };
  const version = await handBuiltMethodVersion({ ...HAND_BUILT_DEFAULTS, name: 'Portrait', request: 'Portrait product', size });
  await capacityJob([0], version);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  renderReview();
  expect(await screen.findByText(REVIEW_COPY.resultSizeMeta(size.width, size.height))).toBeTruthy();
  await waitFor(() => expect(ports.estimatePublication).toHaveBeenCalledExactlyOnceWith('p', { documentRefId: 'a' },
    expect.objectContaining(size)));
});

it('identifies mixed result sizes and checks Keep capacity for the smaller draft', async () => {
  await capacityJob([0, 2]);
  const size = { width: 16, height: 16 };
  items.value[0] = item(0, 'succeeded', { methodResult: {
    executionJson: JSON.stringify({ derived: { transform: { canvas: size } } }),
  } });
  renderReview();
  expect(await screen.findByText(COPY.mixedResultSize(32, 32, 1))).toBeTruthy();
  expect(screen.queryByText(REVIEW_COPY.resultSizeMeta(32, 32))).toBeNull();
  expect(screen.getByText(COPY.smallerResultSize(size.width, size.height))).toBeTruthy();
  await waitFor(() => expect(ports.estimatePublication).toHaveBeenCalledWith('p', { documentRefId: 'a' },
    expect.objectContaining(size)));
});

it('filters Review to smaller drafts on demand and restores all results with Show All', async () => {
  await capacityJob([0, 2]);
  const size = { width: 16, height: 16 };
  items.value[0] = item(0, 'succeeded', { methodResult: {
    executionJson: JSON.stringify({ derived: { transform: { canvas: size } } }),
  } });
  renderReview();
  const showSmaller = await screen.findByRole('button', { name: COPY.showSmallerResults(1) });
  expect(screen.getByRole('heading', { name: COPY.readySection(2) })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Photo a' })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Photo c' })).toBeTruthy();
  expect(screen.getByRole('region', { name: COPY.checksSection(1) })).toBeTruthy();

  fireEvent.click(showSmaller);
  expect(screen.getByRole('heading', { name: COPY.readySection(1) })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Photo a' })).toBeTruthy();
  expect(screen.queryByRole('heading', { name: 'Photo c' })).toBeNull();
  expect(screen.queryByRole('region', { name: COPY.checksSection(1) })).toBeNull();

  fireEvent.click(screen.getByRole('button', { name: COPY.undoAllShowAll }));
  expect(screen.getByRole('heading', { name: COPY.readySection(2) })).toBeTruthy();
  expect(screen.getByRole('heading', { name: 'Photo c' })).toBeTruthy();
  expect(screen.getByRole('region', { name: COPY.checksSection(1) })).toBeTruthy();
});

// The footer's occasional actions live in one More menu; Enter opens it the way a keyboard user would.
const reviewMoreItem = async (name: string) => {
  fireEvent.keyDown(screen.getByRole('button', { name: REVIEW_COPY.moreLabel }), { key: 'Enter' });
  return screen.findByRole('menuitem', { name });
};
const renderReview = (props: Partial<ComponentProps<typeof ProjectMethodReview>> = {}) => {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} {...props} />);
  return within(footer);
};

const photoCard = (id: string) => within(screen.getByRole('heading', { name: `Photo ${id}` }).closest('li')!);

function largerProject(...ids: string[]): LibraryProject {
  return { ...project, documents: [...project.documents, ...ids.map(id => ({
    ...project.documents[0]!, id, title: `Photo ${id}`, source: { kind: 'snapshot' as const, tileDocumentId: `t-${id}` },
  }))] };
}

beforeEach(() => {
  requestJobControl.mockReset();
  localStorage.removeItem(holdStorageKey());
  ports.publish.mockClear();
  ports.undo.mockClear();
  listItems.mockClear();
  listItemsSince.mockClear();
  candidate.mockResolvedValue(null);
  readMarkSetJson.mockReset().mockResolvedValue(null);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  keep.mockImplementation(async (_jobId, ordinals) => ordinals.map(() => 'kept'));
  items.value = [item(0, 'succeeded'), item(1, 'skipped', { needsCheck: true, skipReason: 'x', methodFailureJson: JSON.stringify({ failures: ['cropped-at-source-frame'] }) }), item(2, 'succeeded')];
  useAutomationJobsStore.setState({ jobs: [completedJob('job')] });
});
afterEach(() => { cleanup(); document.querySelectorAll('footer').forEach(footer => footer.remove()); engine.phase = 'absent'; vi.restoreAllMocks(); vi.unstubAllGlobals(); keep.mockReset(); undo.mockReset(); reconcileKeep.mockReset(); reconcileUndo.mockReset(); candidate.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

it('groups results in order and Keep All Ready requests only the prepared ordinals', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  const footer = renderReview();
  const ready = await screen.findByRole('region', { name: COPY.readySection(2) });
  const checks = screen.getByRole('region', { name: COPY.checksSection(1) });
  expect(ready.compareDocumentPosition(checks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(ready).getAllByRole('button', { name: COPY.keep })).toHaveLength(2);
  expect(within(checks).getByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['cropped-at-edge'].title, 1))).toBeTruthy();
  expect(within(checks).queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(screen.queryByRole('checkbox')).toBeNull();
  expect(keep).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
  fireEvent.click(await footer.findByRole('button', { name: COPY.keepPassing(2) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]![1]).toEqual([0, 2]);
  expect(fetchSpy).not.toHaveBeenCalled();
});

it.each([
  { bytes: 200, initialCount: 5 },
  { bytes: 120, initialCount: 3 },
])('keeps only unheld rows with $bytes storage bytes', async ({ bytes, initialCount }) => {
  const fivePhotos = largerProject('d', 'e');
  await capacityJob([0, 1, 2, 3, 4], undefined, fivePhotos);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(bytes);
  const footer = renderReview({ project: fivePhotos });
  await footer.findByRole('button', { name: COPY.keepPassing(initialCount) });
  if (initialCount === 3) expect(footer.getByText(COPY.bulkStorageFit(3, 5))).toBeTruthy();

  for (const id of ['b', 'd']) {
    fireEvent.click(photoCard(id).getByRole('button', { name: REVIEW_COPY.hold }));
    expect(photoCard(id).getByRole('button', { name: REVIEW_COPY.held }).getAttribute('aria-pressed')).toBe('true');
  }
  expect(footer.queryByText(COPY.bulkStorageFit(3, 5))).toBeNull();
  expect(footer.queryByText(COPY.bulkStorageFit(3, 4))).toBeNull();
  fireEvent.click(footer.getByRole('button', { name: COPY.keepPassing(3) }));
  await waitFor(() => expect(keep).toHaveBeenCalledExactlyOnceWith('job', [0, 2, 4], expect.anything(), expect.any(Function),
    'ready-only', expect.any(AbortSignal), expect.any(Function)));
});

it('toggles Hold without publishing and allows an explicit card Keep while held', async () => {
  await capacityJob([0]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const footer = renderReview();
  await footer.findByRole('button', { name: COPY.keepPassing(1) });
  const card = photoCard('a');
  fireEvent.click(card.getByRole('button', { name: REVIEW_COPY.hold }));
  expect(footer.queryByRole('button', { name: COPY.keepPassing(1) })).toBeNull();
  fireEvent.click(card.getByRole('button', { name: REVIEW_COPY.held }));
  expect(footer.getByRole('button', { name: COPY.keepPassing(1) })).toBeTruthy();
  fireEvent.click(card.getByRole('button', { name: REVIEW_COPY.hold }));
  expect(keep).not.toHaveBeenCalled();
  expect(undo).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
  expect(ports.undo).not.toHaveBeenCalled();

  keep.mockImplementationOnce(async () => {
    items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    return ['kept'];
  });
  fireEvent.click(card.getByRole('button', { name: COPY.keep }));
  await screen.findByRole('region', { name: COPY.keptSection(1) });
  expect(keep).toHaveBeenCalledExactlyOnceWith('job', [0], expect.anything(), expect.any(Function),
    'card', expect.any(AbortSignal), expect.any(Function));
  expect(photoCard('a').queryByRole('button', { name: REVIEW_COPY.held })).toBeNull();
});

it('forgets a Hold when the row leaves Ready and when Review switches jobs', async () => {
  const job = await capacityJob([0]);
  items.value[2] = item(2, 'skipped', { needsCheck: true });
  const props = { actions: null, footerHost: null, onDone: vi.fn(), project };
  const review = render(<ProjectMethodReview {...props} jobId="job" />);
  await screen.findByRole('region', { name: COPY.readySection(1) });
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));

  const updateRow = (next: ReturnType<typeof item>, updatedAt: number) => {
    items.value[0] = next;
    act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt }] }));
  };
  updateRow(item(0, 'skipped', { needsCheck: true }), 2);
  await screen.findByRole('region', { name: COPY.checksSection(3) });
  updateRow(item(0, 'succeeded', { methodResult: {} }), 3);
  await screen.findByRole('region', { name: COPY.readySection(1) });
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }).getAttribute('aria-pressed')).toBe('false');

  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, id: 'next-job' }] }));
  review.rerender(<ProjectMethodReview {...props} jobId="next-job" />);
  await screen.findByRole('region', { name: COPY.readySection(1) });
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }).getAttribute('aria-pressed')).toBe('false');
});

it('renders the review sections in navigation order and returns focus to the next check card', async () => {
  const sixPhotos = largerProject('d', 'e', 'f');
  await capacityJob([0, 3, 4], undefined, sixPhotos);
  items.value[1] = item(1, 'skipped', { needsCheck: true });
  items.value[2] = item(2, 'skipped', { needsCheck: true });
  items.value[3] = item(3, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  items.value[4] = item(4, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'keep-e' } });
  items.value[5] = item(5, 'succeeded', { methodResult: {} });
  renderReview({ project: sixPhotos, initialSection: 'checks', focusAfterRefId: 'b' });
  const nav = await screen.findByRole('navigation', { name: REVIEW_COPY.navigation });
  const sectionIds = ['method-review-prepared', 'method-review-checks', 'method-review-kept', 'method-review-undone'];
  expect(within(nav).getAllByRole('link').map(link => link.getAttribute('href'))).toEqual(sectionIds.map(id => `#${id}`));
  const headings = screen.getAllByRole('heading').map(heading => heading.id).filter(id => sectionIds.includes(id));
  await waitFor(() => expect(document.activeElement).toBe(screen.getByRole('heading', { name: 'Photo c' }).closest('li')));
  expect(headings).toEqual(sectionIds);
});

it('steps through Ready cards with J/K and leaves editable targets and modifiers alone', async () => {
  renderReview();
  const first = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  const second = screen.getByRole('heading', { name: 'Photo c' }).closest('li')!;
  const scroll = vi.fn();
  second.scrollIntoView = scroll;
  first.focus();
  for (const modifier of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }, { shiftKey: true }]) {
    expect(fireEvent.keyDown(first, { key: 'j', ...modifier })).toBe(true);
    expect(document.activeElement).toBe(first);
  }
  const input = document.createElement('input');
  first.append(input);
  input.focus();
  expect(fireEvent.keyDown(input, { key: 'j' })).toBe(true);
  expect(document.activeElement).toBe(input);
  expect(fireEvent.keyDown(first, { key: 'j' })).toBe(false);
  expect(document.activeElement).toBe(second);
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  fireEvent.keyDown(second, { key: 'j' });
  expect(document.activeElement).toBe(second);
  expect(fireEvent.keyDown(second, { key: 'k' })).toBe(false);
  expect(document.activeElement).toBe(first);
});

it('reports the original bulk selection and reveals the photo that failed its full-size check', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  keep.mockImplementationOnce(async (_jobId, ordinals) => {
    expect(ordinals).toEqual([0, 2]);
    items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    items.value[2] = item(2, 'skipped', { needsCheck: true });
    return ['kept', 'full-size-check-failed'];
  });
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  fireEvent.click(bulk);
  const checks = await screen.findByRole('region', { name: COPY.checksSection(2) });
  const summary = await footer.findByText(COPY.bulkKeepSummary(2, 1, 1, 1));
  expect(summary.getAttribute('role')).toBe('status');
  const card = within(checks).getByRole('heading', { name: 'Photo c' }).closest('li')!;
  const group = card.closest('details')!;
  group.open = false;
  const scrollIntoView = vi.fn();
  Object.defineProperty(card, 'scrollIntoView', { value: scrollIntoView });
  fireEvent.click(await reviewMoreItem(COPY.showBulkKeepResult));
  expect(group.open).toBe(true);
  expect(document.activeElement).toBe(card);
  expect(scrollIntoView).toHaveBeenCalledWith({ block: 'nearest' });
  undo.mockImplementationOnce(async () => {
    items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'kept-a' } });
    return 'undone';
  });
  fireEvent.click(screen.getByRole('button', { name: COPY.undo }));
  await waitFor(() => expect(screen.queryByRole('button', { name: REVIEW_COPY.moreLabel })).toBeNull());
});

it.each(['card', 'keep-all', 'filtered-card'] as const)('explains a full-size rejection for a single %s Keep and focuses the rejected photo', async entry => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const smallerDraft = { executionJson: JSON.stringify({ derived: { transform: { canvas: { width: 16, height: 16 } } } }) };
  items.value[0] = item(0, 'succeeded', { methodResult: smallerDraft, methodKeep: { state: 'kept' } });
  items.value[2] = item(2, 'succeeded', { methodResult: smallerDraft });
  keep.mockImplementationOnce(async () => {
    items.value[2] = item(2, 'skipped', { needsCheck: true, skipReason: COPY.keepOutcome['full-size-check-failed'],
      methodFailureJson: JSON.stringify({ failures: ['detached-ink-islands'] }) });
    return ['full-size-check-failed'];
  });
  const onExportKept = vi.fn();
  const footer = renderReview({ onExportKept });
  if (entry === 'filtered-card') {
    fireEvent.click(await screen.findByRole('button', { name: COPY.showSmallerResults(2) }));
    expect(screen.queryByRole('region', { name: COPY.checksSection(1) })).toBeNull();
  }
  const ready = await screen.findByRole('region', { name: COPY.readySection(1) });
  const button = entry === 'keep-all' ? await footer.findByRole('button', { name: COPY.keepPassing(1) })
    : within(ready).getByRole('button', { name: COPY.keep });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  button.focus();
  fireEvent.click(button);

  await waitFor(() => expect(keep).toHaveBeenCalledExactlyOnceWith('job', [2], expect.anything(), expect.any(Function),
    entry === 'keep-all' ? 'ready-only' : 'card', expect.any(AbortSignal), expect.any(Function)));
  const status = document.querySelector('#method-review-keep-status[role="status"]')!;
  await waitFor(() => expect(status.textContent).toBe(COPY.singleKeepCheckFailed('Photo c', PROJECT_METHOD_MARK_REASONS.detachedInkIslands)));
  expect(document.activeElement).toBe(status);

  const checks = screen.getByRole('region', { name: COPY.checksSection(2) });
  const card = within(checks).getByRole('heading', { name: 'Photo c' }).closest('li')!;
  const group = card.closest('details')!;
  group.open = false;
  fireEvent.click(await reviewMoreItem(COPY.showSingleKeepResult));
  expect(group.open).toBe(true);
  expect(document.activeElement).toBe(card);
  expect(card.textContent).toContain(PROJECT_METHOD_MARK_REASONS.detachedInkIslands);
  expect(screen.queryByRole('region', { name: COPY.readySection(1) })).toBeNull();
  await passSwapHold();
  fireEvent.click(footer.getByRole('button', { name: COPY.exportKept }));
  expect(onExportKept.mock.calls.map(([photoIds]) => photoIds)).toEqual([['a']]);
});

it('counts an already-kept photo and reveals an unsuccessful photo that stays Ready', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  keep.mockImplementationOnce(async () => {
    for (const ordinal of [0, 1]) items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    return ['already-kept', 'kept', 'unavailable'];
  });
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  fireEvent.click(bulk);
  await footer.findByText(COPY.bulkKeepSummary(3, 2, 1, 0));
  const ready = screen.getByRole('region', { name: COPY.readySection(1) });
  const card = ready.querySelector('[data-project-method-result="c"]');
  fireEvent.click(await reviewMoreItem(COPY.showBulkKeepResult));
  expect(document.activeElement).toBe(card);
  keep.mockImplementationOnce(async () => {
    items.value[2] = item(2, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    return ['kept'];
  });
  fireEvent.click(within(ready).getByRole('button', { name: COPY.keep }));
  await footer.findByText(COPY.keptCount(3, 3));
  expect(screen.queryByRole('menuitem', { name: COPY.showBulkKeepResult })).toBeNull();
});

it('shows counts above the results and moves focus to the chosen section', async () => {
  await capacityJob();
  items.value[2] = item(2, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  renderReview();
  const nav = within(await screen.findByRole('navigation', { name: REVIEW_COPY.navigation }));
  const ready = screen.getByRole('region', { name: COPY.readySection(1) });
  const checks = screen.getByRole('region', { name: COPY.checksSection(1) });
  const kept = screen.getByRole('region', { name: COPY.keptSection(1) });
  expect(within(ready).queryByText(COPY.kept)).toBeNull();
  expect(within(kept).getByText(COPY.kept)).toBeTruthy();
  expect(nav.getByRole('link', { name: REVIEW_COPY.ready(1) })).toBeTruthy();
  fireEvent.click(nav.getByRole('link', { name: REVIEW_COPY.checks(1) }));
  expect(document.activeElement).toBe(within(checks).getByRole('heading', { name: COPY.checksSection(1) }));
  fireEvent.click(nav.getByRole('link', { name: REVIEW_COPY.kept(1) }));
  expect(document.activeElement).toBe(within(kept).getByRole('heading', { name: COPY.keptSection(1) }));
});

it('moves a committed card while Keep is running and refreshes the ledger once after Stop', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  let finish!: () => void;
  keep.mockImplementationOnce(async (_jobId, ordinals, _ports, notify, _mode, signal) => {
    const first = ordinals[0]!;
    items.value[first] = item(first, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    await (notify as (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>)(first, 'kept', 1);
    await new Promise<void>(resolve => { finish = resolve; });
    expect((signal as AbortSignal).aborted).toBe(true);
    return ['kept'];
  });
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  listItems.mockClear();
  bulk.focus();
  fireEvent.click(bulk);
  await screen.findByRole('region', { name: COPY.keptSection(1) });
  expect(screen.getByRole('region', { name: COPY.readySection(1) })).toBeTruthy();
  expect(listItems).not.toHaveBeenCalled();
  const stop = footer.getByRole('button', { name: COPY.keepStop });
  expect(document.activeElement).toBe(stop);
  fireEvent.click(stop);
  expect(footer.getByText(COPY.keepStopping)).toBeTruthy();
  await act(async () => finish());
  expect(await footer.findByRole('button', { name: COPY.keepPassing(1) })).toHaveProperty('disabled', false);
  expect(listItems).toHaveBeenCalledTimes(1);
});

it('shows the band\'s running Keep in Review instead of a Keep All Ready that would do nothing', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  act(() => { beginCatalogueKeepAll(project.id, 3); });
  const keeping = await footer.findByRole('button', { name: CATALOGUE_BAND_COPY.keeping(0, 3) });
  expect(keeping).toHaveProperty('disabled', true);
  expect(footer.queryByRole('button', { name: COPY.keepPassing(3) })).toBeNull();
  act(() => { endCatalogueKeepAll(project.id); });
  expect(await footer.findByRole('button', { name: COPY.keepPassing(3) })).toHaveProperty('disabled', false);
});

it('keeps going when Review closes mid-Keep, shows it to the band, and Stop there still stops it', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  let release!: () => void;
  let seen: AbortSignal | undefined;
  keep.mockImplementationOnce(async (_jobId, ordinals, ...options: unknown[]) => {
    seen = options[3] as AbortSignal;
    const onProgress = options[4] as (done: number) => void;
    onProgress(1);
    await new Promise<void>(resolve => { release = resolve; });
    return seen.aborted ? ['kept'] : ordinals.map(() => 'kept');
  });
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  fireEvent.click(bulk);
  await waitFor(() => expect(release).toBeTypeOf('function'));
  // The band reads this: Keep k of N with its own Stop.
  expect(catalogueKeepAllProgress(project.id)).toEqual({ done: 1, total: 3, stopping: false });
  cleanup();
  expect(seen?.aborted).toBe(false);
  expect(catalogueKeepAllProgress(project.id)?.total).toBe(3);
  // A second Keep over the running one is refused, not raced.
  expect(beginCatalogueKeepAll(project.id, 3)).toBeNull();
  stopCatalogueKeepAll(project.id);
  expect(seen?.aborted).toBe(true);
  await act(async () => { release(); });
  await waitFor(() => expect(catalogueKeepAllProgress(project.id)).toBeNull());
});

it('refreshes the Review ledger once when the running job poll finds progress', async () => {
  const job = await capacityJob();
  const running = { ...job, status: 'running' } as AutomationJobRecord;
  useAutomationJobsStore.setState({ jobs: [running] });
  const refresh = vi.spyOn(useAutomationJobsStore.getState(), 'refresh').mockImplementation(async () => {
    useAutomationJobsStore.setState({ jobs: [{ ...running, updatedAt: running.updatedAt + 1 }] });
    return true;
  });
  vi.useFakeTimers();
  try {
    await act(async () => { renderReview(); });
    expect(listItems).toHaveBeenCalledTimes(1);
    await act(async () => { await vi.advanceTimersByTimeAsync(700); });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(listItems).toHaveBeenCalledTimes(2);
  } finally {
    vi.useRealTimers();
  }
});

it('reads only newly settled Apply rows and reloads a prefix when mark learning withdraws it', async () => {
  let job = { ...await capacityJob(), status: 'running', fencingEpoch: 1,
    lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 }, outcome: null,
    batchSummary: { total: 3, completed: 1, processed: 1, skipped: 0, exported: 0, nextOrdinal: 1,
      activeOrdinal: null, activeTimeMs: null, resumeSafety: 'safe', candidateStorageBytes: 100 },
  } satisfies AutomationJobRecord;
  useAutomationJobsStore.setState({ jobs: [job] });
  renderReview();
  expect(await screen.findByText(COPY.preparing(1, 3))).toBeTruthy();
  expect(listItemsSince.mock.calls).toEqual([['job', 0, 1]]);
  job = { ...job, updatedAt: 2, batchSummary: { ...job.batchSummary, nextOrdinal: 2, completed: 2, skipped: 1 } };
  act(() => useAutomationJobsStore.setState({ jobs: [job] }));
  expect(await screen.findByText(COPY.preparing(2, 3))).toBeTruthy();
  expect(listItemsSince.mock.calls.at(-1)).toEqual(['job', 1, 2]);
  expect(listItems).not.toHaveBeenCalled();

  items.value[0] = item(0, 'skipped', { needsCheck: true });
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 3,
    methodMarkLearning: { status: 'failed', photoSetDigest: '0'.repeat(64), error: 'Unavailable' },
  }] }));
  await waitFor(() => expect(listItemsSince.mock.calls.at(-1)).toEqual(['job', 0, 2]));
  await waitFor(() => expect(screen.queryByRole('region', { name: COPY.readySection(1) })).toBeNull());
});

it('shows the look’s result size and excludes a known storage refusal from bulk Keep before a click', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  ports.estimatePublication.mockResolvedValueOnce(150);
  const footer = renderReview({ onOpenInEditor: vi.fn() });
  expect(await screen.findByText(REVIEW_COPY.resultSizeMeta(32, 32))).toBeTruthy();
  const card = within((await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!);
  expect(await card.findByText(storageFullMessage(STORAGE_FULL_OPERATION.keep, 150, 100))).toBeTruthy();
  expect(card.getByRole('button', { name: OPEN_PROJECTS_FOR_STORAGE })).toBeTruthy();
  expect(card.getByRole('button', { name: COPY.openInEditor }).hasAttribute('disabled')).toBe(false);
  expect(card.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(keep).not.toHaveBeenCalled();
  fireEvent.click(await footer.findByRole('button', { name: COPY.keepPassing(1) }));
  await waitFor(() => expect(keep.mock.calls[0]![1]).toEqual([2]));
});

it('budgets bulk Keep cumulatively in row order and leaves individually affordable cards actionable', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  ports.estimatePublication.mockResolvedValueOnce(60).mockResolvedValueOnce(60);
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  expect(footer.getByText(COPY.bulkStorageFit(2, 3))).toBeTruthy();
  expect(screen.getAllByRole('button', { name: COPY.keep })).toHaveLength(3);
  fireEvent.click(bulk);
  await waitFor(() => expect(keep.mock.calls[0]![1]).toEqual([0, 2]));
});

it('checks the ready rows once and shares a storage reading, then checks again on focus', async () => {
  const job = await capacityJob();
  const headroom = vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'running',
    lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 }, outcome: null }] }));
  const footer = renderReview();
  await screen.findByText(COPY.preparing(3, 3));
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(headroom).not.toHaveBeenCalled();
  expect(ports.estimatePublication).not.toHaveBeenCalled();

  act(() => useAutomationJobsStore.setState({ jobs: [job] }));
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  expect(headroom).toHaveBeenCalledTimes(1);
  expect(ports.estimatePublication).toHaveBeenCalledTimes(2);
  await act(async () => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 2 }] }));
  expect(headroom).toHaveBeenCalledTimes(1);
  expect(ports.estimatePublication).toHaveBeenCalledTimes(2);

  headroom.mockResolvedValue(50);
  await act(async () => window.dispatchEvent(new Event('focus')));
  expect(headroom).toHaveBeenCalledTimes(2);
  expect(ports.estimatePublication).toHaveBeenCalledTimes(4);
  expect(footer.getByRole('button', { name: COPY.keepPassing(1) })).toBeTruthy();
});

it.each(['missing header', 'check error', 'unavailable quota'])('keeps an individual action for %s without claiming a verified row or a refusal', async reason => {
  await capacityJob();
  const headroom = vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  if (reason === 'missing header') ports.estimatePublication.mockResolvedValueOnce(null);
  if (reason === 'check error') ports.estimatePublication.mockRejectedValueOnce(new Error('Check failed'));
  if (reason === 'unavailable quota') headroom.mockResolvedValue(null);
  const footer = renderReview();
  const card = within((await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!);
  const button = card.getByRole('button', { name: COPY.keep });
  await waitFor(() => expect(button).toHaveProperty('disabled', false));
  expect(card.queryByText(COPY.keepOutcome['keep-storage'])).toBeNull();
  if (reason === 'unavailable quota') {
    expect(footer.queryByRole('button', { name: COPY.keepPassing(0) })).toBeNull();
    expect(footer.getByRole('button', { name: REVIEW_COPY.closeReview }).className).toBe(PRIMARY);
  } else {
    expect(footer.getByRole('button', { name: COPY.keepPassing(1) })).toBeTruthy();
  }
  fireEvent.click(button);
  await waitFor(() => expect(keep.mock.calls[0]![1]).toEqual([0]));
});

it.each(['preflight', 'Keep'])('retries a storage refusal from %s on the card without refocusing the window', async stage => {
  await capacityJob();
  const headroom = vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(stage === 'preflight' ? 30 : 100);
  const footer = renderReview();
  const card = within((await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!);
  if (stage === 'Keep') {
    await footer.findByRole('button', { name: COPY.keepPassing(2) });
    keep.mockResolvedValueOnce(['keep-storage']);
    fireEvent.click(card.getByRole('button', { name: COPY.keep }));
  }
  const refusal = stage === 'preflight' ? storageFullMessage(STORAGE_FULL_OPERATION.keep, 40, 30) : COPY.keepOutcome['keep-storage'];
  await card.findByText(refusal);
  expect(card.queryByRole('button', { name: COPY.keep })).toBeNull();
  headroom.mockResolvedValue(100);
  fireEvent.click(await card.findByRole('button', { name: COPY.checkAgain }));
  const button = await card.findByRole('button', { name: COPY.keep });
  expect(button).toHaveProperty('disabled', false);
  expect(card.queryByText(refusal)).toBeNull();
  expect(await footer.findByRole('button', { name: COPY.keepPassing(2) })).toBeTruthy();
});

it.each(['changed', 'needs-check'])('omits the empty section when every row is %s', async state => {
  items.value = [item(0, state === 'changed' ? 'succeeded' : 'skipped')];
  renderReview();
  await screen.findByRole('region', { name: state === 'changed' ? COPY.readySection(1) : COPY.checksSection(1) });
  expect(screen.queryByRole('region', { name: COPY.checksSection(0) })).toBeNull();
  expect(screen.queryByRole('region', { name: COPY.readySection(0) })).toBeNull();
});

it.each(['older receipts', 'resumed job'])('shows one retry action for a stale run from %s', async kind => {
  const job = completedJob('job');
  if (kind === 'resumed job') {
    useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'failed', lease: null,
      outcome: { kind: 'failed', completedAt: 2, error: COPY.staleLook } }] });
  }
  items.value = [item(0, 'succeeded'), ...[1, 2].map(ordinal => kind === 'older receipts'
    ? item(ordinal, 'skipped', { needsCheck: true, methodFailureJson: JSON.stringify({ failures: ['local-capability-mismatch'] }) })
    : item(ordinal, 'pending'))];
  const onRetryStaleLook = vi.fn();
  renderReview({ onRetryStaleLook });
  await screen.findByRole('region', { name: COPY.readySection(1) });
  expect(screen.getAllByText(COPY.editorUpdatedLook)).toHaveLength(1);
  expect(screen.queryByText('Photo b')).toBeNull();
  expect(screen.queryByText('Photo c')).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.retryStaleLook }));
  expect(onRetryStaleLook).toHaveBeenCalledOnce();
  if (kind === 'older receipts') {
    act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'paused', lease: null, outcome: null }] }));
    expect(screen.queryByRole('button', { name: COPY.retryStaleLook })).toBeNull();
  }
});

it('shows the stale-run message when an interrupted run failed to resume under a newer editor version, while preserving kept photos', async () => {
  const job = completedJob('job');
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'failed', lease: null,
    outcome: { kind: 'failed', completedAt: 2, error: COPY.staleRun } }] });
  items.value = [
    item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } }),
    item(1, 'pending'),
    item(2, 'pending'),
  ];
  renderReview();
  await screen.findByRole('region', { name: COPY.keptSection(1) });
  expect(screen.getAllByText(COPY.editorUpdatedRun)).toHaveLength(1);
  expect(screen.queryByText('Photo b')).toBeNull();
  expect(screen.queryByText('Photo c')).toBeNull();
});

it('keeps and undoes only the clicked card, and updates the pinned counts', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  candidate.mockResolvedValue({ candidate: {}, receipt: {} });
  keep.mockImplementation(async (_jobId, ordinals) => ordinals.map(ordinal => {
    items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    return 'kept';
  }));
  undo.mockImplementation(async (_jobId, ordinal) => {
    items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'old-keep' } });
    return 'undone';
  });
  const footer = renderReview();
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  const card = within(screen.getByRole('heading', { name: 'Photo c' }).closest('li')!);
  fireEvent.click(card.getByRole('button', { name: COPY.keep }));
  await screen.findByRole('region', { name: COPY.keptSection(1) });
  expect(keep.mock.calls[0]![1]).toEqual([2]);
  expect(footer.getByText(COPY.keptCount(1, 2))).toBeTruthy();
  const remaining = screen.getByRole('region', { name: COPY.readySection(1) });
  expect(within(remaining).queryByText(COPY.kept)).toBeNull();
  expect(within(screen.getByRole('region', { name: COPY.keptSection(1) })).getByText(COPY.kept)).toBeTruthy();
  expect(await footer.findByRole('button', { name: COPY.keepPassing(1) })).toBeTruthy();
  fireEvent.click(within(screen.getByRole('region', { name: COPY.keptSection(1) })).getByRole('button', { name: COPY.undo }));
  const undone = within(await screen.findByRole('region', { name: REVIEW_COPY.undone(1) }));
  expect(undo).toHaveBeenCalledWith('job', 2, expect.objectContaining({ ...ports, onStorageRefusal: expect.any(Function) }));
  expect(footer.getByText(COPY.keptCount(0, 2))).toBeTruthy();
  const ready = await screen.findByRole('region', { name: COPY.readySection(1) });
  expect(within(ready).queryByText(COPY.undone)).toBeNull();
  expect((await undone.findByRole('button', { name: COPY.keep })).className).toBe(CARD_KEEP);
  fireEvent.click(await footer.findByRole('button', { name: COPY.keepPassing(1) }));
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(2));
  expect(keep.mock.calls[1]!.slice(1)).toEqual([[0], expect.objectContaining({ ...ports, onStorageRefusal: expect.any(Function) }),
    expect.any(Function), 'ready-only', expect.any(AbortSignal), expect.any(Function)]);
  await footer.findByText(COPY.keptCount(1, 2));
  expect(undone.getByText(COPY.undone)).toBeTruthy();
  fireEvent.click(undone.getByRole('button', { name: COPY.keep }));
  expect(keep.mock.calls[2]![1]).toEqual([2]);
  await screen.findByRole('region', { name: COPY.keptSection(2) });
});

it.each(['stale-source', 'storage-refused', 'keep-storage', 'keep-check-unavailable', 'rekeep-fresh', 'redone-undo-first'] as const)(
  'excludes an undone result from both actions for %s', async refusal => {
    const job = await capacityJob();
    items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'old-keep' } });
    vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(refusal === 'keep-check-unavailable' ? null : 100);
    if (refusal !== 'storage-refused') candidate.mockResolvedValue({ candidate: {}, receipt: {} });
    if (refusal === 'stale-source') ports.checkRekeepSource.mockResolvedValue('stale-source');
    if (refusal === 'keep-storage') ports.estimatePublication.mockImplementation(async (_id, target) => target.documentRefId === 'a' ? 110 : 40);
    if (refusal === 'rekeep-fresh' || refusal === 'redone-undo-first') ports.rekeepCardState.mockImplementation((_project, _scope, target) =>
      target.documentRefId === 'a' ? refusal : null);
    const onApplyAgain = vi.fn();
    const footer = renderReview({ onApplyAgain });
    const note = await screen.findByText(refusal === 'keep-storage'
      ? storageFullMessage(STORAGE_FULL_OPERATION.keep, 110, 100) : COPY.keepOutcome[refusal]);
    const card = within(note.closest('li')!);
    expect(card.queryByRole('button', { name: COPY.keep })).toBeNull();
    expect(footer.queryByRole('button', { name: COPY.keepAgain(1) })).toBeNull();
    if (refusal === 'stale-source' || refusal === 'rekeep-fresh') {
      fireEvent.click(card.getByRole('button', { name: COPY.applyAgain }));
      expect(onApplyAgain).toHaveBeenCalledExactlyOnceWith('a', 'old-keep');
      act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'paused', lease: null, outcome: null }] }));
      expect(card.queryByRole('button', { name: COPY.applyAgain })).toBeNull();
    } else if (refusal === 'redone-undo-first') expect(card.queryByRole('button', { name: COPY.applyAgain })).toBeNull();
    if (refusal === 'keep-check-unavailable') {
      expect(footer.queryByRole('button', { name: COPY.keepPassing(0) })).toBeNull();
      expect(footer.getByRole('button', { name: REVIEW_COPY.closeReview }).className).toBe(PRIMARY);
    } else {
      expect(footer.getByRole('button', { name: COPY.keepPassing(1) })).toBeTruthy();
    }
    expect(keep).not.toHaveBeenCalled();
  },
);

it('agrees with the project waiting line and look coverage about the undone and never-kept rows', async () => {
  const base = await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  candidate.mockResolvedValue({ candidate: {}, receipt: {} });
  const job = { ...base, plan: { ...base.plan, kind: PROJECT_METHOD_JOB_KIND, recipeId: 'look',
    target: { kind: 'project', projectId: project.id }, projectMethod: { ...base.plan.projectMethod!, projectCreatedAt: project.createdAt } } } as AutomationJobRecord;
  useAutomationJobsStore.setState({ jobs: [job] });
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'old-keep' } });
  items.value[1] = item(1, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept', operationId: 'kept-b' } });
  const rows = items.value as AutomationJobItem[];
  const coverage = await readProjectMethodCoverage(project, ['look'], {
    list: async () => ({ jobs: [job], corruptCount: 0 }),
    listItems: async () => ({ items: rows, corruptCount: 0 }),
  });
  expect(projectMethodWaiting(job, rows)?.label).toBe(PROJECT_CARD_COPY.ready(1));
  expect(coverage.get('look')).toEqual({ prepared: 1, kept: 1, total: 3, newPhotoIds: [] });
  const footer = renderReview();
  await screen.findByRole('region', { name: COPY.readySection(1) });
  await footer.findByRole('button', { name: COPY.keepPassing(1) });
});

it('keeps bulk available while an undone source check is pending and never repeats that read on focus', async () => {
  const job = await capacityJob();
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'old-keep' } });
  candidate.mockResolvedValue({ candidate: {}, receipt: {} });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  let finish!: (result: null) => void;
  ports.checkRekeepSource.mockReturnValue(new Promise<null>(resolve => { finish = resolve; }));
  const footer = renderReview();
  await waitFor(() => expect(ports.checkRekeepSource).toHaveBeenCalledTimes(1));
  const card = within(screen.getByText(COPY.undone).closest('li')!);
  // While the undone source check settles, Keep stays mounted disabled so the action row never collapses.
  expect(card.getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', true);
  expect(await footer.findByRole('button', { name: COPY.keepPassing(1) })).toHaveProperty('disabled', false);
  await act(async () => finish(null));
  await waitFor(() => expect(card.getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', false));
  const reads = candidate.mock.calls.length;
  const estimates = ports.estimatePublication.mock.calls.filter(([, target]) => target.documentRefId === 'a').length;
  await act(async () => {
    window.dispatchEvent(new Event('focus'));
    useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: job.updatedAt + 1 }] });
  });
  expect(ports.checkRekeepSource).toHaveBeenCalledTimes(1);
  expect(candidate).toHaveBeenCalledTimes(reads);
  expect(ports.estimatePublication.mock.calls.filter(([, target]) => target.documentRefId === 'a')).toHaveLength(estimates);
  expect(footer.getByRole('button', { name: COPY.keepPassing(1) })).toHaveProperty('disabled', false);
});

it('explains an unsaved editor Redo and offers only Keep to save the result', async () => {
  await capacityJob();
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'old-keep' } });
  candidate.mockResolvedValue({ candidate: {}, receipt: {} });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const onApplyAgain = vi.fn();
  renderReview({ onApplyAgain });
  const card = within((await screen.findByText(COPY.undone)).closest('li')!);
  await card.findByRole('button', { name: COPY.keep });
  ports.rekeepCardState.mockReturnValue('redone');
  const oldHistory = useEditorStore.getState().history;
  try {
    act(() => useEditorStore.setState({ history: { ...oldHistory } }));
    expect(await card.findByText(COPY.redoneCanKeep)).toBeTruthy();
    expect(card.queryByRole('button', { name: COPY.applyAgain })).toBeNull();
    fireEvent.click(card.getByRole('button', { name: COPY.keep }));
    expect(keep.mock.calls[0]![1]).toEqual([0]);
    expect(onApplyAgain).not.toHaveBeenCalled();
  } finally { act(() => useEditorStore.setState({ history: oldHistory })); }
});

it('describes a stale never-kept photo without promising a card action', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  keep.mockResolvedValueOnce(['stale-source']);
  const footer = renderReview({ onApplyAgain: vi.fn() });
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  const card = within(screen.getByRole('heading', { name: 'Photo a' }).closest('li')!);
  fireEvent.click(card.getByRole('button', { name: COPY.keep }));
  expect(await card.findByText(COPY.stalePhoto)).toBeTruthy();
  expect(card.queryByText(COPY.keepOutcome['stale-source'])).toBeNull();
  expect(card.queryByRole('button', { name: COPY.applyAgain })).toBeNull();
});

it.each(['first', 'repeat'])('restores a receipt-free %s Keep to its prior card on reopen', async kind => {
  await capacityJob([0]);
  candidate.mockResolvedValue({ candidate: {}, receipt: {} });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'intent', operationId: 'abandoned' } });
  items.value[2] = item(2, 'skipped', { needsCheck: true });
  reconcileKeep.mockResolvedValue(kind === 'first' ? 'prepared' : { undoneOperationId: 'old-keep' });
  const footer = renderReview();
  const card = within((await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!);
  expect(await card.findByRole('button', { name: COPY.keep })).toBeTruthy();
  expect(card.queryByText(COPY.undone) !== null).toBe(kind === 'repeat');
  if (kind === 'first') {
    await footer.findByRole('button', { name: COPY.keepPassing(1) });
  } else {
    expect((await footer.findByRole('button', { name: COPY.keepAgain(1) })).className).toBe(PRIMARY);
    expect(footer.queryByRole('button', { name: COPY.keepPassing(0) })).toBeNull();
  }
  expect(keep).not.toHaveBeenCalled();
});

it('shows Undo when reopening a committed Keep with a lost acknowledgement', async () => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'intent' } });
  reconcileKeep.mockResolvedValue('kept');
  renderReview();
  expect(await screen.findByRole('button', { name: COPY.undo })).toBeTruthy();
  expect(reconcileKeep).toHaveBeenCalledWith('job', 0, expect.anything(), 'review');
  expect(keep).not.toHaveBeenCalled();
});

it('names the section after the kept photos once every result has been kept', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  keep.mockImplementation(async (_jobId, ordinals) => ordinals.map(ordinal => {
    items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    return 'kept';
  }));
  const footer = renderReview();
  fireEvent.click(await footer.findByRole('button', { name: COPY.keepPassing(2) }));
  const kept = await screen.findByRole('region', { name: COPY.keptSection(2) });
  expect(within(kept).getAllByText(COPY.kept)).toHaveLength(2);
  await footer.findByText(COPY.keptCount(2, 2));
  expect(footer.queryByRole('button', { name: COPY.keepPassing(0) })).toBeNull();
  expect(footer.getByRole('button', { name: REVIEW_COPY.closeReview }).className).toBe(PRIMARY);
});

it('gives the screen to the photos: one header row and one footer row with a single primary last', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  const footer = renderReview({ onChangeSettings: vi.fn() });
  const keepAll = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(keepAll.disabled).toBe(false));
  // Header: title, size, section strip and Ready's Storefront Grid share one sticky row.
  const header = document.querySelector<HTMLElement>('[data-project-method-review-header]')!;
  expect(header.className).toContain('sticky');
  const inHeader = within(header);
  expect(inHeader.getByRole('heading', { name: REVIEW_COPY.title })).toBeTruthy();
  expect(inHeader.getByText(REVIEW_COPY.resultSizeMeta(32, 32))).toBeTruthy();
  const ready = inHeader.getByRole('link', { name: REVIEW_COPY.ready(3) });
  expect(ready.getAttribute('aria-current')).toBe('location');
  expect(inHeader.getByRole('button', { name: REVIEW_COPY.storefrontGrid })).toBeTruthy();
  // Ready's own heading and shortcut hint stay for assistive tech, off screen.
  expect(screen.getByRole('heading', { name: COPY.readySection(3) }).className).toContain('sr-only');
  expect(screen.getByRole('region', { name: COPY.readySection(3) }).getAttribute('aria-describedby')).toBe('method-review-ready-keys');
  // Footer: the occasional actions are in More; Keep All Ready is the only primary and comes last.
  const buttons = footer.getAllByRole('button');
  expect(buttons.at(-1)).toBe(keepAll);
  expect(buttons.filter(button => button.className === PRIMARY)).toEqual([keepAll]);
  expect(buttons.at(-2)?.textContent).toBe(COPY.done);
  expect(buttons.at(-2)?.className).toBe(BUTTON);
  expect(footer.queryByRole('button', { name: COPY.changeSettings })).toBeNull();
  expect(footer.queryByRole('button', { name: REVIEW_COPY.showUnseen })).toBeNull();
  // The not-yet-seen rule still describes the primary.
  expect(document.getElementById(keepAll.getAttribute('aria-describedby')!)?.textContent).toBe(REVIEW_COPY.notYetSeen(3));
  expect(await reviewMoreItem(COPY.changeSettings)).toBeTruthy();
  expect(screen.getByRole('menuitem', { name: REVIEW_COPY.showUnseen })).toBeTruthy();
  // Cards: Keep is tinted and turns Primary only on the keyboard-focused card; Hold is a ghost.
  const readyRegion = screen.getByRole('region', { name: COPY.readySection(3) });
  const cardKeeps = within(readyRegion).getAllByRole('button', { name: COPY.keep });
  expect(cardKeeps).toHaveLength(3);
  for (const button of cardKeeps) {
    expect(button.className).toBe(CARD_KEEP);
    expect(button.classList.contains('bg-action')).toBe(false);
    expect(button.closest('li')!.className).toContain(FOCUS_CARD);
  }
  for (const hold of within(readyRegion).getAllByRole('button', { name: REVIEW_COPY.hold })) expect(hold.className).toBe(GHOST_TOGGLE);
  expect(readyRegion.querySelectorAll('.bg-action')).toHaveLength(0);
  // The footer's right group is exactly three controls: More, Done or Close Review, and the primary.
  expect(buttons.filter(button => !button.closest('[data-project-method-keep-progress]'))).toHaveLength(3);
  expect(buttons[0]?.getAttribute('data-project-method-review-more')).toBe('true');
  expect(footer.queryByRole('button', { name: PROOF_SHEET_COPY.launch })).toBeNull();
  // Proof Sheet… is More's first item.
  // More is still open from the Change Settings check above.
  const proofSheet = await screen.findByRole('menuitem', { name: PROOF_SHEET_COPY.launch });
  expect(screen.getAllByRole('menuitem')[0]).toBe(proofSheet);
  expect(proofSheet.getAttribute('data-project-method-proof-sheet')).toBe('true');
  fireEvent.keyDown(proofSheet, { key: 'Escape' });
  // The status line reads at 12 px and full contrast.
  const status = document.getElementById('method-review-keep-status')!;
  expect(status.className).toContain('text-[12px]');
  expect(status.className).toContain('text-primary');
});

it('opens the keyboard sheet from the header button and from ?, and Escape returns focus to the button', async () => {
  await capacityJob([0, 1, 2]);
  renderReview();
  const button = await screen.findByRole('button', { name: KEYS_COPY.sheetLabel });
  expect(button.closest('[data-project-method-review-header]')).toBeTruthy();
  fireEvent.click(button);
  const sheet = await screen.findByRole('dialog', { name: KEYS_COPY.sheetLabel });
  expect(within(sheet).getAllByText('J / K').length).toBe(2);
  expect(within(sheet).getByText('Space')).toBeTruthy();
  fireEvent.keyDown(sheet, { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: KEYS_COPY.sheetLabel })).toBeNull());
  await waitFor(() => expect(document.activeElement).toBe(button));
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  card.focus();
  fireEvent.keyDown(card, { key: '?', shiftKey: true });
  expect(await screen.findByRole('dialog', { name: KEYS_COPY.sheetLabel })).toBeTruthy();
});

it('includes individually kept photos in the settled total after keeping the rest in bulk', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  keep.mockImplementation(async (_jobId, ordinals, _ports, notify) => {
    const onResult = notify as (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>;
    for (const [index, ordinal] of ordinals.entries()) {
      items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
      await onResult(ordinal, 'kept', index + 1);
    }
    return ordinals.map(() => 'kept');
  });
  const footer = renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  fireEvent.click(await within(card).findByRole('button', { name: COPY.keep }));
  await footer.findByText(COPY.keptCount(1, 3));

  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  await waitFor(() => expect(bulk).toHaveProperty('disabled', false));
  fireEvent.click(bulk);
  await waitFor(() => expect(footer.getByRole('button', { name: COPY.done })).toHaveProperty('disabled', false));
  await footer.findByText(COPY.keptCount(3, 3));
  expect(keep.mock.calls.map(([, ordinals]) => ordinals)).toEqual([[0], [1, 2]]);
  expect(await reviewMoreItem(COPY.undoAllKept(3))).toBeTruthy();
});

it('shows a determinate progress bar and Stop button during multi-photo Keep All Ready and halts cleanly between photos', async () => {
  await capacityJob([0, 1, 2]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  let finishFirst!: () => void;
  keep.mockImplementationOnce(async (
    _jobId: string,
    ordinals: readonly number[],
    ...options: unknown[]
  ) => {
    const onResult = options[1] as ((ordinal: number, outcome: string, done: number) => Promise<void>) | undefined;
    const signal = options[3] as AbortSignal;
    const outcomes: string[] = [];
    for (const ordinal of ordinals) {
      if (signal.aborted) break;
      if (ordinal === 0) await new Promise<void>(resolve => { finishFirst = resolve; });
      items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
      outcomes.push('kept');
      await onResult?.(ordinal, 'kept', outcomes.length);
    }
    return outcomes;
  });

  const footer = renderReview({ onChangeSettings: vi.fn() });
  fireEvent.click(await footer.findByRole('button', { name: COPY.keepPassing(3) }));
  await waitFor(() => expect(finishFirst).toBeTypeOf('function'));
  expect(footer.getByText(COPY.keepProgress(0, 3))).toBeTruthy();
  // More says why its items are greyed out while the Keep runs.
  const rerun = await reviewMoreItem(COPY.changeSettings);
  expect(rerun.getAttribute('aria-disabled')).toBe('true');
  expect(document.getElementById(rerun.getAttribute('aria-describedby')!)?.textContent).toBe(REVIEW_COPY.busyReason.keep);
  fireEvent.keyDown(rerun, { key: 'Escape' });
  const bar = footer.getByRole('progressbar');
  expect(bar.getAttribute('aria-valuenow')).toBe('0');
  expect(bar.getAttribute('aria-valuemax')).toBe('3');
  const stopBtn = footer.getByRole('button', { name: COPY.keepStop });
  fireEvent.click(stopBtn);
  expect(stopBtn).toHaveProperty('disabled', true);
  expect(footer.getByText(COPY.keepStopping)).toBeTruthy();

  await act(async () => { finishFirst(); });
  expect(await footer.findByText(COPY.bulkKeepSummary(3, 1, 0, 0))).toBeTruthy();
  expect(footer.queryByRole('progressbar')).toBeNull();
  expect(footer.queryByRole('button', { name: COPY.keepStop })).toBeNull();
  // Remaining 2 photos stay Ready with no spurious error message and Keep All Ready (2) available.
  expect(await footer.findByRole('button', { name: COPY.keepPassing(2) })).toHaveProperty('disabled', false);
  expect(screen.queryByText(COPY.keepOutcome.unavailable)).toBeNull();
  expect(footer.getByRole('button', { name: COPY.done }).className).toBe(BUTTON);
});

it('offers a single Ask handoff only with a live engine in a provider build', async () => {
  const fetchSpy = vi.fn();
  vi.stubGlobal('fetch', fetchSpy);
  vi.stubGlobal('__AGENTIC_PROVIDERS__', false);
  setConnection('connected');
  const onOpenInAsk = vi.fn();
  renderReview({ onOpenInAsk, onOpenInEditor: vi.fn() });
  const check = await screen.findByRole('region', { name: COPY.checksSection(1) });
  const photoActions = within(within(check).getByRole('listitem'));
  // Need a check cards show Open in Editor and the "…" Fix menu; Ask is an item of that menu.
  const askItem = () => {
    fireEvent.keyDown(photoActions.getByRole('button', { name: FIX_COPY.trigger }), { key: 'Enter' });
    return screen.queryByRole('menuitem', { name: new RegExp(`^${FIX_COPY.ask}`) });
  };
  const closeMenu = () => fireEvent.keyDown(screen.getByRole('menu'), { key: 'Escape' });
  expect(photoActions.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.openInEditor, FIX_COPY.trigger]);
  expect(askItem()).toBeNull();
  closeMenu();

  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  setConnection('found');
  expect(askItem()).toBeNull();
  closeMenu();
  setConnection('connected');
  expect(photoActions.getAllByRole('button').map(button => button.textContent)).toEqual([COPY.openInEditor, FIX_COPY.trigger]);
  expect(screen.queryAllByRole('button', { name: COPY.openInAsk })).toEqual([]);
  fireEvent.click(askItem()!);
  expect(onOpenInAsk).toHaveBeenCalledExactlyOnceWith('b');
  expect(fetchSpy).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
  setConnection('interrupted');
  expect(askItem()).toBeNull();
  closeMenu();
});
it('never renders a stored thumbnail that is not a bounded local image', async () => {
  items.value[0] = item(0, 'skipped', { needsCheck: true });
  const remote = { ...project, documents: project.documents.map((ref, i) => ({ ...ref, thumbnail: i === 1 ? 'https://example.test/thumb.png' : 'data:image/png;base64,iVBORw0KGgo=' })) } as LibraryProject;
  renderReview({ project: remote });
  await screen.findByRole('img', { name: 'Photo a' });
  const sources = [...document.querySelectorAll('img')].map(img => img.getAttribute('src'));
  expect(sources).not.toContain('https://example.test/thumb.png');
  expect(sources).toContain('data:image/png;base64,iVBORw0KGgo=');
});

it('offers Open in Editor on the card and settings and Close Review in the footer', async () => {
  const open = vi.fn();
  const settings = vi.fn();
  const done = vi.fn();
  const footer = renderReview({ onChangeSettings: settings, onDone: done, onOpenInEditor: open });
  fireEvent.click(await screen.findByRole('button', { name: COPY.openInEditor }));
  expect(open).toHaveBeenCalledWith('b', expect.any(HTMLButtonElement));
  const rerun = await reviewMoreItem(COPY.changeSettings);
  expect(document.getElementById(rerun.getAttribute('aria-describedby')!)?.textContent).toBe(COPY.changeSettingsHelp);
  fireEvent.click(rerun);
  expect(settings).toHaveBeenCalledTimes(1);
  expect(screen.queryByRole('button', { name: COPY.apply })).toBeNull();
  fireEvent.click(footer.getByRole('button', { name: REVIEW_COPY.closeReview }));
  expect(done).toHaveBeenCalledTimes(1);
  expect(keep).not.toHaveBeenCalled();
});

it('compares before and after in the same card without keeping a result', async () => {
  const pixels = (value: number) => ({ width: 1, height: 1, rgba: new Uint8Array([value, value, value, 255]) });
  candidate.mockResolvedValue({ candidate: { width: 1, height: 1, preview: pixels(255), source: pixels(8), transform: { scale: 1, translateX: 0, translateY: 0 } }, receipt: {} });
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  renderReview();
  const after = await screen.findByRole('img', { name: `Photo a ${COPY.after}` });
  const card = within(after.closest('li')!);
  const before = card.getByRole('img', { name: `Photo a ${COPY.before}` });
  expect(before).not.toBe(after);
  expect(before.className).toBe(after.className);
  fireEvent.click(card.getByRole('radio', { name: COPY.draftDetail }));
  expect(card.getByRole('img', { name: `Photo a ${COPY.before} ${COPY.actual}` })).toBe(before);
  expect(card.getByRole('img', { name: `Photo a ${COPY.after} ${COPY.actual}` })).toBe(after);
  fireEvent.click(card.getByRole('radio', { name: COPY.whole }));
  expect(card.getByRole('img', { name: `Photo a ${COPY.after}` })).toBe(after);
  expect(keep).not.toHaveBeenCalled();
});

it('switches an entire section to Logo Detail, including cards that load after the click', async () => {
  const pixels = { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4) };
  const record = { receipt: {}, candidate: { width: 8, height: 8, preview: pixels, source: pixels,
    transform: { scale: 1, translateX: 0, translateY: 0 }, logo: { box: { x: 1, y: 1, width: 2, height: 2 } } } };
  let finish!: (value: typeof record) => void;
  candidate.mockImplementation((_id, ordinal) => ordinal === 0 ? Promise.resolve(record)
    : new Promise<typeof record>(resolve => { finish = resolve; }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  renderReview();
  const first = within((await screen.findByRole('img', { name: `Photo a ${COPY.after}` })).closest('li')!);
  // Ready's view toggles sit in the review header row, not inside the section.
  const toggle = screen.getByRole('button', { name: COPY.sectionLogoDetail });
  expect(toggle.closest('[data-project-method-review-header]')).toBeTruthy();
  fireEvent.click(toggle);
  expect(first.getByRole('radio', { name: COPY.logoDetail }).getAttribute('aria-checked')).toBe('true');
  await waitFor(() => expect(finish).toBeDefined());
  await act(async () => finish(record));
  const second = within((await screen.findByRole('img', { name: `Photo c ${COPY.after} ${COPY.logoDetail}` })).closest('li')!);
  fireEvent.click(first.getByRole('radio', { name: COPY.whole }));
  expect(second.getByRole('radio', { name: COPY.logoDetail }).getAttribute('aria-checked')).toBe('true');
  fireEvent.click(toggle);
  expect(second.getByRole('radio', { name: COPY.whole }).getAttribute('aria-checked')).toBe('true');
});

it('shows the thumbnail in Before only while the prepared result loads', async () => {
  let finish!: (record: null) => void;
  candidate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const withThumbnail = { ...project, documents: project.documents.map(ref => ({ ...ref, thumbnail: 'data:image/png;base64,iVBORw0KGgo=' })) };
  renderReview({ project: withThumbnail });
  const title = await screen.findByRole('heading', { name: 'Photo a' });
  const card = within(title.closest('li')!);
  expect(card.getByText(COPY.loadingPreview)).toBeTruthy();
  expect(card.getByRole('img', { name: `Photo a ${COPY.before}` }).getAttribute('src')).toBe(withThumbnail.documents[0]!.thumbnail);
  expect(card.queryByRole('img', { name: `Photo a ${COPY.after}` })).toBeNull();
  finish(null);
  expect(await card.findByText(COPY.previewUnavailable)).toBeTruthy();
});

it('releases a comparison after its card scrolls away and reads the next visible result', async () => {
  let viewport!: IntersectionObserverCallback;
  vi.stubGlobal('IntersectionObserver', class {
    constructor(callback: IntersectionObserverCallback) { viewport = callback; }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  candidate.mockResolvedValue(null);
  renderReview();
  const first = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  const second = (await screen.findByRole('heading', { name: 'Photo c' })).closest('li')!;
  expect(candidate).not.toHaveBeenCalled();
  const visible = (target: Element, isIntersecting: boolean) => ({ target, isIntersecting } as IntersectionObserverEntry);
  act(() => viewport([visible(first, true)], {} as IntersectionObserver));
  expect(await within(first).findByText(COPY.previewUnavailable)).toBeTruthy();
  expect(candidate.mock.calls).toEqual([['job', 0]]);
  act(() => viewport([visible(first, false), visible(second, true)], {} as IntersectionObserver));
  expect(await within(second).findByText(COPY.previewUnavailable)).toBeTruthy();
  expect(within(first).queryByText(COPY.loadingPreview)).toBeNull();
  expect(first.querySelector('[data-project-method-card-placeholder]')).toBeTruthy();
  expect(candidate.mock.calls).toEqual([['job', 0], ['job', 2]]);
});

it('offers Pause and Stop Run and waits for the store to acknowledge just one Pause', async () => {
  const job = await capacityJob([0, 2]);
  const running = { ...job, status: 'running' } as AutomationJobRecord;
  useAutomationJobsStore.setState({ jobs: [running] });
  let acknowledge!: () => void;
  requestJobControl.mockImplementationOnce(() => new Promise(resolve => {
    acknowledge = () => resolve({ status: 'updated', job: running });
  }));
  const footer = renderReview();
  const pause = footer.getByRole('button', { name: CONTROL_COPY.pause });
  expect(footer.getByRole('button', { name: CONTROL_COPY.cancelRun })).toBeTruthy();
  act(() => { pause.click(); pause.click(); });
  expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'pause');
  await act(async () => acknowledge());
  expect(screen.getByText(CONTROL_COPY.pausing, { selector: 'p' })).toBeTruthy();
  expect(screen.queryByText(/^Paused/)).toBeNull();
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'paused', lease: null, outcome: null }] }));
  expect(screen.getByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  expect(screen.getByText(/^Paused/)).toBeTruthy();
});

it('never presents Paused when Cancel supersedes an in-flight Pause', async () => {
  const job = await capacityJob([0, 2]);
  const running = { ...job, status: 'running' } as AutomationJobRecord;
  const paused = { ...job, status: 'paused', lease: null, outcome: null } as const;
  useAutomationJobsStore.setState({ jobs: [running] });
  let acknowledge!: () => void;
  requestJobControl.mockImplementationOnce(() => new Promise(resolve => {
    acknowledge = () => resolve({ status: 'updated', job: paused });
  })).mockResolvedValue({ status: 'updated', job: running });
  const footer = renderReview();
  fireEvent.click(footer.getByRole('button', { name: CONTROL_COPY.pause }));
  const cancel = footer.getByRole('button', { name: CONTROL_COPY.cancelRun });
  act(() => { cancel.click(); cancel.click(); });
  act(() => useAutomationJobsStore.setState({ jobs: [paused] }));
  await act(async () => acknowledge());
  expect(requestJobControl.mock.calls).toEqual([['job', 'pause'], ['job', 'cancel']]);
  expect(screen.getByText(CONTROL_COPY.cancelling, { selector: 'p' })).toBeTruthy();
  expect(screen.queryByText(/^Paused/)).toBeNull();
  expect(screen.queryByRole('button', { name: CONTROL_COPY.resume })).toBeNull();
});

it.each(['missing', 'corrupt', 'fenced', 'invalid-transition'])('shows the %s control refusal inline', async status => {
  const job = await capacityJob();
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'running' } as AutomationJobRecord] });
  requestJobControl.mockResolvedValueOnce({ status });
  const footer = renderReview();
  const pause = footer.getByRole('button', { name: CONTROL_COPY.pause });
  pause.focus();
  fireEvent.click(pause);
  expect((await footer.findByText(CONTROL_COPY.invalidTransition)).getAttribute('role')).toBe('status');
  expect(document.activeElement?.getAttribute('role')).toBe('status');
  expect(screen.queryByText(/^Paused/)).toBeNull();
  expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'pause');
});

it('keeps Review reachable from Projects when the run paused before its first result', async () => {
  const job = await capacityJob([]);
  const paused = { ...job, status: 'paused', lease: null, outcome: null } as const;
  const ledger = [0, 1, 2].map(ordinal => item(ordinal, 'pending', { startedAt: null, endedAt: null }));
  // Paused waits on the person, so Projects shows it as stopped (Resume or Review), and that destination opens Review.
  const waiting = projectMethodWaiting(paused, ledger as AutomationJobItem[], undefined, project);
  expect(waiting).toEqual({
    label: CONTROL_COPY.paused,
    destination: { kind: 'review', jobId: 'job', section: 'stopped' },
    compactLabel: PROJECT_CARD_COPY.pausedCompact,
    resumable: true,
    leftToProcess: 3,
  });
  items.value = ledger;
  useAutomationJobsStore.setState({ jobs: [paused] });
  renderReview({ initialSection: waiting!.destination.kind === 'review' ? waiting!.destination.section : undefined });
  expect(await screen.findByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  expect(screen.getByText(CONTROL_COPY.pausedProgress(0, 3, 3))).toBeTruthy();
});

it('reopens a paused run with waiting photos, no new-run actions, and Keep still available', async () => {
  const job = await capacityJob([0, 2]);
  items.value[1] = item(1, 'pending', { startedAt: null, endedAt: null });
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'paused', lease: null, outcome: null }] });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const props = { onChangeSettings: vi.fn(), onApplyAgain: vi.fn(), onRetryChangedPhoto: vi.fn(),
    onRetryStaleLook: vi.fn(), onApplyUpdatedLook: vi.fn() };
  renderReview(props);
  await screen.findByText(CONTROL_COPY.pausedProgress(2, 3, 1));
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  expect(screen.getByRole('button', { name: CONTROL_COPY.resume })).toBeTruthy();
  cleanup();
  const footer = renderReview(props);
  expect(await screen.findByText(CONTROL_COPY.pausedProgress(2, 3, 1))).toBeTruthy();
  expect(screen.queryByText(COPY.runStopped(2, 3, 1))).toBeNull();
  expect(screen.queryByRole('region', { name: COPY.checksSection(1) })).toBeNull();
  expect(footer.queryByRole('button', { name: COPY.changeSettings })).toBeNull();
  expect(requestJobControl).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
  const keepReady = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(1) });
  await waitFor(() => expect(keepReady.disabled).toBe(false));
  fireEvent.click(keepReady);
  await waitFor(() => expect(keep).toHaveBeenCalledExactlyOnceWith('job', [2], expect.anything(), expect.any(Function),
    'ready-only', expect.any(AbortSignal), expect.any(Function)));
});

it('requests Stop Run in the open Review and leaves its completed results available', async () => {
  const job = await capacityJob([0, 2]);
  items.value[1] = item(1, 'pending', { startedAt: null, endedAt: null });
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'running' } as AutomationJobRecord] });
  requestJobControl.mockImplementationOnce(async () => {
    const cancelled = { ...job, status: 'cancelled', updatedAt: 2 } as AutomationJobRecord;
    useAutomationJobsStore.setState({ jobs: [cancelled] });
    return { status: 'updated', job: cancelled };
  });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const footer = renderReview();
  // A live run shows the running view; its results appear as cards once the run settles.
  expect(await screen.findByText(RUNNING_COPY.ready(2))).toBeTruthy();
  expect(screen.queryByRole('region', { name: COPY.readySection(2) })).toBeNull();
  const stop = footer.getByRole('button', { name: CONTROL_COPY.cancelRun });
  stop.focus();
  fireEvent.click(stop);
  await waitFor(() => expect(requestJobControl).toHaveBeenCalledExactlyOnceWith('job', 'cancel'));
  const stopStatus = await screen.findByText(COPY.runStopped(2, 3, 1));
  expect(stopStatus.getAttribute('role')).toBe('status');
  expect(document.activeElement).toBe(stopStatus);
  expect(screen.queryByRole('region', { name: COPY.checksSection(1) })).toBeNull();
  expect(footer.queryByRole('button', { name: CONTROL_COPY.cancelRun })).toBeNull();
  const ready = await screen.findByRole('region', { name: COPY.readySection(2) });
  expect(within(ready).getAllByRole('button', { name: COPY.keep }).length).toBeGreaterThan(0);
  await waitFor(() => expect(footer.getByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(2) }).disabled).toBe(false));
  expect(keep).not.toHaveBeenCalled();
});

it('reads the current progress from the photos after reopening and focuses it', async () => {
  const job = completedJob('job');
  items.value = [item(0, 'succeeded'), item(1, 'running'), item(2, 'pending')];
  useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'running', batchSummary: { nextOrdinal: 0 },
    plan: { projectMethod: { targets: Array(3).fill(null) } } } as unknown as AutomationJobRecord] });
  renderReview({ initialSection: 'progress' });
  await screen.findByText(COPY.preparing(1, 3));
  await waitFor(() => expect(document.activeElement?.id).toBe('project-method-review-title'));
});

it.each([
  ['ready', 'method-review-prepared'],
  ['checks', 'method-review-checks'],
] as const)('focuses and scrolls to the %s section after the stored rows load', async (initialSection, heading) => {
  renderReview({ initialSection });
  await waitFor(() => expect(document.activeElement?.id).toBe(heading));
});

it('focuses the Kept heading when the requested Ready section has since emptied', async () => {
  await capacityJob([0]);
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  renderReview({ initialSection: 'ready' });
  await waitFor(() => expect(document.activeElement?.id).toBe('method-review-kept'));
});

it('reports a later edit and opens that exact kept photo in the editor', async () => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'kept' } });
  undo.mockResolvedValue('edited');
  const open = vi.fn();
  renderReview({ onOpenInEditor: open });
  const button = await screen.findByRole('button', { name: COPY.undo });
  const card = within(button.closest('li')!);
  fireEvent.click(button);
  await card.findByText(COPY.undoOutcome.edited);
  expect(card.getByRole('button', { name: COPY.undo })).toHaveProperty('disabled', false);
  fireEvent.click(card.getByRole('button', { name: COPY.openInEditor }));
  expect(open).toHaveBeenCalledWith('a', expect.any(HTMLButtonElement));
});

it.each(['editor-busy', 'editor-check'] as const)('shows the %s recovery instruction with a retry on the same card', async outcome => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'kept' } });
  undo.mockResolvedValueOnce(outcome).mockImplementationOnce(async () => {
    items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'undone' } });
    return 'undone';
  });
  const open = vi.fn();
  renderReview({ onOpenInEditor: open });
  const button = await screen.findByRole('button', { name: COPY.undo });
  const card = within(button.closest('li')!);
  fireEvent.click(button);
  await card.findByText(COPY.undoOutcome[outcome]);
  if (outcome === 'editor-check') expect(card.getByRole('button', { name: COPY.openInEditor })).toBeTruthy();
  fireEvent.click(card.getByRole('button', { name: COPY.undo }));
  expect(await screen.findByText(COPY.undone)).toBeTruthy();
  expect(undo).toHaveBeenCalledTimes(2);
});

it('reconciles a stale Undo record when the review opens', async () => {
  items.value[0] = item(0, 'succeeded', { methodKeep: { state: 'undo-intent' } });
  reconcileUndo.mockResolvedValue('kept');
  render(<StrictMode><ProjectMethodReview actions={{} as CanvasActions} footerHost={null} jobId="job" onDone={vi.fn()} project={project} /></StrictMode>);
  expect(await screen.findByRole('button', { name: COPY.undo })).toBeTruthy();
  expect(reconcileUndo).toHaveBeenCalledExactlyOnceWith('job', items.value[0], expect.anything(), 'review');
  expect(undo).not.toHaveBeenCalled();
});

it('shows a busy peer row without blocking other results and refreshes on lock release', async () => {
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  items.value[2] = item(2, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  const footer = renderReview();
  expect(await screen.findAllByRole('button', { name: COPY.undo })).toHaveLength(2);
  reconcileUndo.mockResolvedValue('peer-busy');
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'undo-intent', operationId: 'operation' } });
  await act(async () => {
    useAutomationJobsStore.setState({ jobs: [{ ...completedJob('job'), updatedAt: 2 }] });
  });
  const busyHeading = COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['peer-busy'].title, 1);
  expect(await screen.findByText(busyHeading)).toBeTruthy();
  expect(await screen.findByRole('heading', { name: 'Photo a' })).toBeTruthy();
  expect(screen.getAllByRole('button', { name: COPY.undo })).toHaveLength(1);
  expect(footer.getByText(COPY.keptCount(1, 2))).toBeTruthy();

  reconcileUndo.mockResolvedValue('undone');
  expect(await screen.findByText(COPY.undone)).toBeTruthy();
  expect(screen.queryByText(busyHeading)).toBeNull();
  expect(reconcileKeep).not.toHaveBeenCalled();
});

it.each(['editor-conflict-local', 'editor-conflict-peer'] as const)('gives the editor recovery actions for %s', async outcome => {
  await capacityJob([0]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  keep.mockResolvedValueOnce([outcome]);
  const onOpenInEditor = vi.fn();
  renderReview({ onOpenInEditor });
  const card = within((await screen.findByText('Photo a')).closest('li')!);
  const button = card.getByRole<HTMLButtonElement>('button', { name: COPY.keep });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  expect(await card.findByText(COPY.keepOutcome[outcome])).toBeTruthy();
  expect(card.getByText(COPY.editorConflictNext)).toBeTruthy();
  const open = card.getByRole<HTMLButtonElement>('button', { name: COPY.openInEditor });
  await waitFor(() => expect(open.disabled).toBe(false));
  fireEvent.click(open);
  expect(onOpenInEditor).toHaveBeenCalledWith('a', open);
});

it('retires a local Keep refusal when the peer keeps the photo', async () => {
  const job = await capacityJob([0]);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  keep.mockResolvedValueOnce(['open-in-other-tab']);
  renderReview();
  const card = within((await screen.findByText('Photo a')).closest('li')!);
  const button = card.getByRole<HTMLButtonElement>('button', { name: COPY.keep });
  await waitFor(() => expect(button.disabled).toBe(false));
  fireEvent.click(button);
  await card.findByText(COPY.keepOutcome['open-in-other-tab']);
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  await act(async () => { useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 2 }] }); });
  const keptCard = within((await screen.findByText(COPY.kept)).closest('li')!);
  expect(keptCard.queryByText(COPY.keepOutcome['open-in-other-tab'])).toBeNull();
});

it('shows a finished run with a missing result and the actions for that photo', async () => {
  const targets = project.documents.map(ref => ({ documentRefId: ref.id }));
  useAutomationJobsStore.setState({ jobs: [{ ...completedJob('job'), plan: { projectMethod: { targets } } } as unknown as AutomationJobRecord] });
  items.value = [item(0, 'succeeded', { methodResult: {} }), item(1, 'succeeded', { documentRefId: 'wrong-photo' })];
  const open = vi.fn();
  const settings = vi.fn();
  const ask = vi.fn();
  renderReview({ onOpenInEditor: open, onChangeSettings: settings, onOpenInAsk: ask });
  expect(await screen.findByText(COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['source-unreadable'].title, 2))).toBeTruthy();
  expect(screen.getByRole('heading', { name: COPY.readySection(1) })).toBeTruthy();
  expect(screen.getByRole('heading', { name: COPY.checksSection(2) })).toBeTruthy();
  expect(screen.queryByText(COPY.runStopped(1, 3))).toBeNull();
  const card = within(screen.getByRole('heading', { name: 'Photo c' }).closest('li')!);
  expect(card.queryByRole('checkbox')).toBeNull();
  fireEvent.click(card.getByRole('button', { name: COPY.openInEditor }));
  expect(open).toHaveBeenCalledWith('c', expect.any(HTMLButtonElement));
  expect(card.queryByRole('button', { name: COPY.openInAsk })).toBeNull();
  fireEvent.click(await reviewMoreItem(COPY.changeSettings));
  expect(settings).toHaveBeenCalledTimes(1);
});

it('counts completed photos as running results arrive and reports an interrupted run honestly', async () => {
  const running = { ...completedJob('job'), status: 'running' as const, lease: { ownerId: 'tab', fencingEpoch: 1, expiresAt: 99 }, outcome: null };
  useAutomationJobsStore.setState({ jobs: [running] });
  items.value = [item(0, 'succeeded'), item(1, 'running'), item(2, 'pending')];
  renderReview({ initialSection: 'stopped' });
  await screen.findByText(COPY.preparing(1, 3));
  expect(screen.queryByRole('button', { name: COPY.keepPassing(1) })).toBeNull();
  items.value[1] = item(1, 'skipped', { skipReason: 'No result' });
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...running, updatedAt: 2 }] }));
  await screen.findByText(COPY.preparing(2, 3));
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...running, status: 'interrupted', lease: null, updatedAt: 3 }] }));
  await screen.findByText(COPY.runStopped(2, 3, 1));
  await waitFor(() => expect(document.activeElement?.textContent).toBe(COPY.runStopped(2, 3, 1)));
  const checks = screen.getByRole('region', { name: COPY.checksSection(1) });
  expect(within(checks).getByRole('heading', { name: 'Photo b' })).toBeTruthy();
  expect(within(checks).queryByRole('heading', { name: 'Photo c' })).toBeNull();
  expect(keep).not.toHaveBeenCalled();
});

it.each([
  ['null', 'Original skip reason'],
  ['{"failures":"cropped-at-source-frame"}', 'Original skip reason'],
  ['{"failures":[42,"cropped-at-source-frame"]}', COPY.needCheckGroupHeading(PROJECT_METHOD_NEED_CHECK_GROUPS['cropped-at-edge'].title, 1)],
])('keeps a row reviewable with partial failure data %s', async (methodFailureJson, reason) => {
  items.value[1] = item(1, 'skipped', { needsCheck: true, skipReason: 'Original skip reason', methodFailureJson });
  renderReview({ actions: null, onOpenInAsk: vi.fn() });
  expect(await screen.findByText(reason)).toBeTruthy();
  expect(screen.getByRole('heading', { name: COPY.checksSection(1) })).toBeTruthy();
});

it('passes only kept results to export even when a saved edit needs a retry', async () => {
  const version = await sampleTestVersion();
  const namedVersion: GeneralImageMethodVersion = {
    ...version,
    definition: { ...version.definition, name: 'White Catalogue' },
  };
  await capacityJob([0, 1], namedVersion);
  items.value = [
    item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } }),
    item(1, 'succeeded', { methodResult: {} }),
    item(2, 'succeeded', { methodResult: { sourceHead: { headTileDocumentId: 't-c-before-edit', revisionAtAdd: null, versionCount: 0 } } }),
  ];
  const onExportKept = vi.fn();
  renderReview({ onExportKept, onRetryChangedPhoto: vi.fn() });
  await screen.findByRole('button', { name: COPY.applyAgain });
  await passSwapHold();
  fireEvent.click(await screen.findByRole('button', { name: COPY.exportKept }));
  expect(onExportKept).toHaveBeenCalledWith(['a'], 'White Catalogue', false);
});

it('shows at most two card marks from receipts on review cards and hides extras behind Details', async () => {
  const version = await sampleTestVersion();
  await capacityJob([0, 1, 2], version);
  items.value = [
    item(0, 'succeeded', {
      methodResult: {
        executionJson: JSON.stringify({
          derived: { enlargement: 1.2, marginAdjusted: true, effectiveMargin: 0.3, markAction: 'replaced' },
        }),
      },
    }),
    item(1, 'succeeded', {
      methodResult: {
        executionJson: JSON.stringify({
          derived: { enlargement: 1, marginAdjusted: false, markAction: 'not-checked', markNotCheckedReason: 'too-few-photos' },
        }),
      },
    }),
    item(2, 'skipped', {
      needsCheck: true,
      skipReason: 'No logo',
      methodFailureJson: JSON.stringify({ failures: ['mark-not-found'] }),
    }),
  ];
  renderReview();

  const cardA = (await screen.findByText('Photo a')).closest('li')!;
  expect(cardA.querySelector('[data-project-method-card-notes="true"]')?.textContent)
    .toBe(`${COPY.logoReplaced} · ${COPY.productEnlarged('1.2×')}`);
  const detailsA = cardA.querySelector('[data-project-method-card-details="true"]') as HTMLDetailsElement | null;
  expect(detailsA).not.toBeNull();
  expect(detailsA?.open).toBe(false);
  expect(detailsA?.textContent).toContain(COPY.keptOriginalSize);

  const cardB = screen.getByText('Photo b').closest('li')!;
  expect(cardB.querySelector('[data-project-method-card-notes="true"]')?.textContent).toBe(COPY.logoNotChecked);
  expect(cardB.querySelector('[data-project-method-card-details="true"]')?.textContent).toContain(COPY.logoNotCheckedDetail);

  const cardC = screen.getByText('Photo c').closest('li')!;
  expect(cardC.querySelector('[data-project-method-card-notes="true"]')?.textContent).toBe(COPY.logoNotFound);
});

it('says once at the top when a remove or replace run learned no shared logo, and stays quiet otherwise', async () => {
  const rgba = new Uint8Array(64 * 16 * 4);
  for (let i = 0; i < rgba.length; i += 4) { rgba[i] = 15; rgba[i + 1] = 40; rgba[i + 2] = 120; rgba[i + 3] = 255; }
  const mark = await encodeReplacementMarkPng({ width: 64, height: 16, rgba, corner: 'bottom-right', size: 0.22, inset: 0.02 });
  const replaceLook = await handBuiltMethodVersion({
    ...HAND_BUILT_DEFAULTS,
    name: 'Replace Look',
    request: 'Replace Look',
    logos: { policy: 'replace', mark },
  });
  const removeLook = await handBuiltMethodVersion({
    ...HAND_BUILT_DEFAULTS,
    name: 'Remove Look',
    request: 'Remove Look',
    logos: { policy: 'remove' },
  });
  const keepLook = await handBuiltMethodVersion({
    ...HAND_BUILT_DEFAULTS,
    name: 'Keep Look',
    request: 'Keep Look',
    logos: { policy: 'keep' },
  });
  const emptySetJson = serializeBrandMarkSet({ templates: [], photos: 5, distinctPhotos: 5 });
  const foundSetJson = serializeBrandMarkSet({
    photos: 5,
    distinctPhotos: 5,
    templates: [{
      id: 'mark-1-bottom-right',
      corner: 'bottom-right',
      witnesses: 4,
      members: 5,
      patchRgba: new Uint8Array(96 * 32 * 4),
      patchInk: new Uint8Array(96 * 32),
      scaleAnchors: [{ widthFraction: 0.22, heightFraction: 0.06, insetXFraction: 0.02, insetYFraction: 0.02, count: 5 }],
      sample: { width: 8, height: 4, rgba: new Uint8Array(8 * 4 * 4).fill(255) },
    }],
  });
  const outcomeOk = { status: 'ok' as const, photoSetDigest: 'a'.repeat(64), markSetDigest: 'b'.repeat(64) };

  // 1) Replace look with 0 learned templates -> shows sentence once at the top.
  readMarkSetJson.mockResolvedValueOnce(emptySetJson);
  const job1 = await capacityJob([0, 1], replaceLook);
  useAutomationJobsStore.setState({ jobs: [{ ...job1, methodMarkLearning: outcomeOk }] });
  renderReview();
  const notices = await screen.findAllByText(COPY.reviewNoSharedLogoLearned);
  expect(notices).toHaveLength(1);
  expect(notices[0]?.textContent).toBe('Logos can be removed or replaced only when at least 3 photos share the same logo.');

  // 2) Remove look with NONE_MARK_SET_DIGEST -> shows sentence once at the top without even needing stored JSON.
  cleanup();
  const job2 = await capacityJob([0, 1], removeLook);
  useAutomationJobsStore.setState({
    jobs: [{ ...job2, methodMarkLearning: { status: 'ok', photoSetDigest: 'a'.repeat(64), markSetDigest: '0'.repeat(64) } }],
  });
  renderReview();
  expect(await screen.findAllByText(COPY.reviewNoSharedLogoLearned)).toHaveLength(1);

  // 3) Replace look with a learned template -> stays quiet.
  cleanup();
  readMarkSetJson.mockResolvedValueOnce(foundSetJson);
  const job3 = await capacityJob([0, 1], replaceLook);
  useAutomationJobsStore.setState({ jobs: [{ ...job3, methodMarkLearning: outcomeOk }] });
  renderReview();
  await screen.findByText('Photo a');
  await waitFor(() => expect(readMarkSetJson).toHaveBeenCalled());
  expect(screen.queryByText(COPY.reviewNoSharedLogoLearned)).toBeNull();

  // 4) Keep look with 0 learned templates -> stays quiet.
  cleanup();
  readMarkSetJson.mockResolvedValueOnce(emptySetJson);
  const job4 = await capacityJob([0, 1], keepLook);
  useAutomationJobsStore.setState({ jobs: [{ ...job4, methodMarkLearning: outcomeOk }] });
  renderReview();
  await screen.findByText('Photo a');
  expect(screen.queryByText(COPY.reviewNoSharedLogoLearned)).toBeNull();
});

it('offers a single-photo rerun for a saved edit while keeping obsolete drafts out of Keep', async () => {
  const version = await sampleTestVersion();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  // Photo a matches its recorded head; Photo b has a newer tileDocumentId; Photo c was removed from the project.
  const liveProject: LibraryProject = {
    ...project,
    documents: [
      { ...project.documents[0]!, source: { kind: 'snapshot', tileDocumentId: 't-a' }, revisionAtAdd: 1, versions: [] },
      { ...project.documents[1]!, source: { kind: 'snapshot', tileDocumentId: 't-b-edited' }, revisionAtAdd: 2, versions: [] },
    ],
  };
  items.value = [
    item(0, 'succeeded', { methodResult: { sourceHead: { headTileDocumentId: 't-a', revisionAtAdd: 1, versionCount: 0 } } }),
    item(1, 'succeeded', { methodResult: { sourceHead: { headTileDocumentId: 't-b', revisionAtAdd: 1, versionCount: 0 } } }),
    item(2, 'succeeded', { methodResult: { sourceHead: { headTileDocumentId: 't-c', revisionAtAdd: 1, versionCount: 0 } } }),
  ];
  const job = {
    ...completedJob('job'),
    plan: {
      projectMethod: {
        projectCreatedAt: liveProject.createdAt,
        versionJson: JSON.stringify(version),
        targets: [
          { documentRefId: 'a', headTileDocumentId: 't-a', revisionAtAdd: 1, versionCount: 0 },
          { documentRefId: 'b', headTileDocumentId: 't-b', revisionAtAdd: 1, versionCount: 0 },
          { documentRefId: 'c', headTileDocumentId: 't-c', revisionAtAdd: 1, versionCount: 0 },
        ],
      },
    },
  } as unknown as AutomationJobRecord;
  useAutomationJobsStore.setState({ jobs: [job] });
  const onRetryChangedPhoto = vi.fn();
  const footer = renderReview({ project: liveProject, onRetryChangedPhoto });

  // Only Photo a is Ready (1 of 3); Keep All Ready says 1; kept count says 0 of 1.
  expect(await screen.findByRole('region', { name: COPY.readySection(1) })).toBeTruthy();
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(1) });
  expect(keepAll).toBeTruthy();
  expect(footer.getByText(COPY.keptCount(0, 1))).toBeTruthy();

  const staleMessages = await screen.findAllByText(COPY.stalePhoto);
  expect(staleMessages).toHaveLength(2);
  const cardB = within(screen.getByRole('heading', { name: 'Photo b' }).closest('li')!);
  fireEvent.click(await cardB.findByRole('button', { name: COPY.applyAgain }));
  expect(onRetryChangedPhoto).toHaveBeenCalledExactlyOnceWith('b');
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...job, status: 'paused', lease: null, outcome: null }] }));
  expect(cardB.queryByRole('button', { name: COPY.applyAgain })).toBeNull();
  act(() => useAutomationJobsStore.setState({ jobs: [job] }));
  expect(cardB.queryByRole('button', { name: COPY.keep })).toBeNull();
  const cardC = within(screen.getByRole('heading', { name: 'c' }).closest('li')!);
  expect(cardC.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(cardC.queryByRole('button', { name: COPY.applyAgain })).toBeNull();
  fireEvent.click(keepAll);
  await waitFor(() => expect(keep.mock.calls[0]?.[1]).toEqual([0]));

  // Waiting line also counts only the 1 fresh Ready photo.
  const waiting = projectMethodWaiting(job, items.value as AutomationJobItem[], undefined, liveProject);
  expect(waiting?.label).toBe(PROJECT_CARD_COPY.ready(1));

  // Coverage counts only the 1 fresh prepared photo.
  const coverage = await readProjectMethodCoverage(liveProject, ['method-1'], {
    list: async () => ({ jobs: [{ ...job, plan: { ...job.plan, kind: PROJECT_METHOD_JOB_KIND, recipeId: 'method-1', target: { kind: 'project', projectId: liveProject.id } } } as unknown as AutomationJobRecord], corruptCount: 0 }),
    listItems: async () => ({ items: items.value as AutomationJobItem[], corruptCount: 0 }),
  });
  expect(coverage.get('method-1')?.prepared).toBe(1);
});

it('blocks Keep and shows the stale-look message when a finished job was computed under an older capability runtime or proof digest', async () => {
  const { digestGeneralImageMethodDefinition } = await import('@/lib/automation/generalImage/methodProtocol');
  const { buildMethodCapabilityBinding } = await import('@/lib/automation/generalImage/methodRecipeProtocol');
  const { CAPABILITY_RUNTIME_DIGEST } = await import('@/lib/automation/generalImage/capability/capabilityProof');

  const base = await sampleTestVersion();
  if (base.definition.schema !== 'general-image-method-v6') throw new Error('Expected v6');
  const limits = { maxCodeBytes: 4096, maxMemoryBytes: 8 * 1024 * 1024, maxFuel: 2_000_000, maxMilliseconds: 250 } as const;
  const sourceCode = 'function run(photo, std, summary) { const o = std.u8(2); o[0] = 1; o[1] = 0; return o; }';

  // 1. Older capability runtimeDigest on a finished job with staged candidates.
  const staleRuntimeBinding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: 'f'.repeat(64),
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '1'.repeat(64),
  });
  const staleRuntimeDef = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [staleRuntimeBinding] } };
  const staleRuntimeVersion = {
    ...base,
    definition: staleRuntimeDef,
    contentDigest: await digestGeneralImageMethodDefinition(staleRuntimeDef),
  };
  await capacityJob([0, 2], staleRuntimeVersion);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const footer1 = renderReview();
  expect(await screen.findByText(COPY.editorUpdatedLook)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(footer1.queryByRole('button', { name: COPY.keepPassing(2) })).toBeNull();
  expect(keep).not.toHaveBeenCalled();

  cleanup();
  document.querySelector('footer')?.remove();

  // 2. Older capability proofDigest superseded by v2 in savedMethod.
  const v1Binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '1'.repeat(64),
  });
  const v1Def = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [v1Binding] } };
  const v1Version = { ...base, version: 1, definition: v1Def, contentDigest: await digestGeneralImageMethodDefinition(v1Def) };
  const v2Binding = await buildMethodCapabilityBinding({
    capabilityId: 'cap-verdict-check',
    name: 'Check photo',
    sentence: 'Checks photo before applying look.',
    runtime: 'capability-js-v1',
    stdRevision: 'capability-std-v2',
    runtimeDigest: CAPABILITY_RUNTIME_DIGEST,
    stage: 'pre-check',
    inputKind: 'photo-rgba8',
    outputKind: 'verdict',
    limits,
    source: sourceCode,
    proofDigest: '2'.repeat(64),
  });
  const v2Def = { ...base.definition, artifact: { ...base.definition.artifact, capabilities: [v2Binding] } };
  const v2Version = { ...v1Version, version: 2, parentDigest: v1Version.contentDigest, definition: v2Def, contentDigest: await digestGeneralImageMethodDefinition(v2Def) };
  const v1Job = await capacityJob([0, 2], v1Version);
  const onApplyUpdatedLook = vi.fn();
  const onRetryStaleLook = vi.fn();
  const footer2 = renderReview({
    onApplyUpdatedLook,
    onRetryStaleLook,
    savedMethod: {
      methodId: v1Version.methodId,
      name: v2Version.definition.name,
      versions: [
        { version: v1Version, proof: {} as never, stale: false },
        { version: v2Version, proof: {} as never, stale: false },
      ],
    },
  });
  expect(await screen.findByText(COPY.staleLookSteps)).toBeTruthy();
  const applyUpdated = screen.getByRole('button', { name: COPY.applyUpdatedLook });
  fireEvent.click(applyUpdated);
  expect(onApplyUpdatedLook).toHaveBeenCalledTimes(1);
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...v1Job, status: 'paused', lease: null, outcome: null }] }));
  expect(screen.queryByRole('button', { name: COPY.applyUpdatedLook })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.retryStaleLook })).toBeNull();
  expect(screen.queryByRole('button', { name: COPY.keep })).toBeNull();
  expect(footer2.queryByRole('button', { name: COPY.keepPassing(2) })).toBeNull();
  expect(keep).not.toHaveBeenCalled();

  cleanup();
  document.querySelector('footer')?.remove();

  // The old held results remain visible after the last step is removed.
  items.value[1] = item(1, 'skipped', { methodFailureJson: JSON.stringify({
    failures: ['capability-verdict:Check photo'],
    failedCapability: {
      capabilityId: v1Binding.capabilityId, name: v1Binding.name, outputKind: 'verdict',
      code: 'capability-verdict', reasonCode: 2,
    },
  }) });
  const withoutStep = { ...base, version: 2, parentDigest: v1Version.contentDigest };
  renderReview({
    onTurnOffStep: vi.fn(),
    savedMethod: {
      methodId: v1Version.methodId,
      name: withoutStep.definition.name,
      versions: [
        { version: v1Version, proof: {} as never, stale: false },
        { version: withoutStep, proof: {} as never, stale: false },
      ],
    },
  });
  expect(await screen.findByText(COPY.heldByStepHeading(v1Binding.name, 1))).toBeTruthy();
  expect(screen.getByText(COPY.staleLookSteps)).toBeTruthy();
  expect(screen.queryByRole('button', { name: COPY.turnOffStepForLook(v1Binding.name) })).toBeNull();
});

it('summarizes step activity across ready and held rows in Review Results', async () => {
  items.value = [
    item(0, 'succeeded', {
      methodResult: {
        executionJson: JSON.stringify({
          appliedCapabilities: [
            { capabilityId: 'clean-banner', name: 'Clear top heading text', outputKind: 'exclusion-mask', acted: true },
            { capabilityId: 'hold-kits', name: 'Hold kits', outputKind: 'verdict', acted: true },
          ],
        }),
      },
    }),
    item(1, 'succeeded', {
      methodResult: {
        executionJson: JSON.stringify({
          appliedCapabilities: [
            { capabilityId: 'clean-banner', name: 'Clear top heading text', outputKind: 'exclusion-mask', acted: true },
          ],
        }),
      },
    }),
    item(2, 'skipped', {
      methodFailureJson: JSON.stringify({
        failures: ['capability-verdict:Hold kits'],
        failedCapability: {
          capabilityId: 'hold-kits',
          name: 'Hold kits',
          outputKind: 'verdict',
          code: 'capability-verdict',
          reasonCode: 2,
          reasonText: 'Kit with several separate parts.',
        },
      }),
    }),
  ];
  useAutomationJobsStore.setState({ jobs: [completedJob('job')] });

  renderReview();
  const activity = await waitFor(() => {
    const el = document.querySelector('[data-project-method-step-activity="true"]');
    expect(el).not.toBeNull();
    return el!;
  });
  expect(activity.textContent).toBe(
    COPY.reviewStepActivity([
      COPY.reviewStepCleaned('Clear top heading text', 2),
      COPY.reviewStepHeld('Hold kits', 1),
    ]),
  );
  expect(screen.getAllByText(COPY.cardCleanedByStep('Clear top heading text'))).toHaveLength(2);
  expect(screen.getByText(COPY.heldByStepHeading('Hold kits', 1))).toBeTruthy();
  expect(screen.getByText('Kit with several separate parts.')).toBeTruthy();
});

const holdStorageKey = (scope = project) => `gimpshop.projectMethodReview.holds.v1:${scope.id}:${scope.createdAt}`;
const storedHold = (documentRefId = 'a', jobId = 'job') => JSON.stringify({
  v: 1, jobs: { [jobId]: [{ ordinal: 0, documentRefId }] },
});

async function twoReadyPhotos() {
  const job = await capacityJob([0, 1]);
  items.value[2] = item(2, 'skipped', { needsCheck: true, skipReason: 'x' });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(200);
  return job;
}

function expectHeldA() {
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.held }).getAttribute('aria-pressed')).toBe('true');
}

function publishRequestedPhotos() {
  keep.mockImplementationOnce(async (_jobId, ordinals, keepPorts, notify) => {
    const publish = (keepPorts as typeof ports).publish;
    const onResult = notify as (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>;
    for (const [index, ordinal] of ordinals.entries()) {
      publish(ordinal);
      items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
      await onResult(ordinal, 'kept', index + 1);
    }
    return ordinals.map(() => 'kept');
  });
}

async function expectBulkPublishesOnlyB(button: HTMLElement) {
  publishRequestedPhotos();
  fireEvent.click(button);
  await screen.findByRole('region', { name: COPY.keptSection(1) });
  expect(keep).toHaveBeenCalledExactlyOnceWith('job', [1], expect.anything(), expect.any(Function),
    'ready-only', expect.any(AbortSignal), expect.any(Function));
  expect(ports.publish.mock.calls).toEqual([[1]]);
}

it('restores a manual Hold after Review unmounts', async () => {
  await twoReadyPhotos();
  const first = renderReview();
  await first.findByRole('button', { name: COPY.keepPassing(2) });
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  cleanup();

  const reopened = renderReview();
  await screen.findByRole('region', { name: REVIEW_COPY.withHeld(COPY.readySection(1), 1) });
  expectHeldA();
  expect(reopened.getByRole('button', { name: COPY.keepPassing(1) })).toBeTruthy();
  expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
});

it('bulk Keep after remount sends only B', async () => {
  await twoReadyPhotos();
  const first = renderReview();
  await first.findByRole('button', { name: COPY.keepPassing(2) });
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  cleanup();
  const reopened = renderReview();
  await screen.findByRole('region', { name: REVIEW_COPY.withHeld(COPY.readySection(1), 1) });
  await expectBulkPublishesOnlyB(await reopened.findByRole('button', { name: /Keep All Ready/ }));
});

it.each(['remounted', 'refreshed'] as const)('bulk Keep honors a Hold saved after mount in a %s Review', async lifecycle => {
  const job = await twoReadyPhotos();
  if (lifecycle === 'remounted') {
    await renderReview().findByRole('button', { name: COPY.keepPassing(2) });
    cleanup();
  }
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  localStorage.setItem(holdStorageKey(), storedHold());
  if (lifecycle === 'refreshed') {
    const reads = listItems.mock.calls.length;
    await act(async () => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 2 }] }));
    expect(listItems.mock.calls.length).toBeGreaterThan(reads);
    expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
  }
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }).getAttribute('aria-pressed')).toBe('false');
  await expectBulkPublishesOnlyB(bulk);
});

it.each(['delayed', 'empty', 'failed', 'late targets'] as const)('does not erase a restored Hold during a %s row load', async scenario => {
  const job = await twoReadyPhotos();
  localStorage.setItem(holdStorageKey(), storedHold());
  let resolve = null as ((result: { items: unknown[]; corruptCount: number }) => void) | null;
  if (scenario === 'late targets') useAutomationJobsStore.setState({ jobs: [] });
  listItems.mockImplementationOnce(() => new Promise(done => { resolve = done; }));
  const footer = renderReview();

  expect(resolve).toBeTypeOf('function');
  expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
  expect(footer.queryByRole('button', { name: COPY.keepPassing(2) })).toBeNull();
  await act(async () => { resolve?.({ items: scenario === 'delayed' ? items.value : [], corruptCount: 0 }); });
  expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());

  if (scenario === 'failed') {
    listItems.mockRejectedValueOnce(new Error('Ledger unavailable'));
    await act(async () => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 2 }] }));
    expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
  }
  if (scenario !== 'delayed') await act(async () => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 3 }] }));
  await screen.findByRole('region', { name: REVIEW_COPY.withHeld(COPY.readySection(1), 1) });
  expectHeldA();
  expect(footer.queryByRole('button', { name: COPY.keepPassing(2) })).toBeNull();
  await passSwapHold();
  await expectBulkPublishesOnlyB(await footer.findByRole('button', { name: COPY.keepPassing(1) }));
});

it('keeps an unsaved Hold active in memory', async () => {
  await twoReadyPhotos();
  const footer = renderReview();
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  vi.spyOn(localStorage, 'setItem').mockImplementation(() => { throw new Error('Quota exceeded'); });
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  expectHeldA();
  expect(footer.getByText(REVIEW_COPY.holdNotSaved).getAttribute('role')).toBe('status');
  expect(localStorage.getItem(holdStorageKey())).toBeNull();
  await expectBulkPublishesOnlyB(footer.getByRole('button', { name: /Keep All Ready/ }));
});

it.each(['corrupt JSON', 'invalid schema', 'read error', 'getter error', 'late read error'])('protects bulk Keep with %s and permits explicit card Keep', async failure => {
  await twoReadyPhotos();
  if (failure === 'corrupt JSON') localStorage.setItem(holdStorageKey(), '{');
  if (failure === 'invalid schema') localStorage.setItem(holdStorageKey(), '{"v":2,"jobs":{}}');
  if (failure === 'getter error') vi.spyOn(window, 'localStorage', 'get').mockImplementation(() => { throw new Error('Unavailable'); });
  const failRead = () => {
    const get = localStorage.getItem;
    vi.spyOn(localStorage, 'getItem').mockImplementation(function (this: Storage, key: string) {
      if (key === holdStorageKey()) throw new Error('Unreadable');
      return get.call(this, key);
    });
  };
  if (failure === 'read error') failRead();
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  if (failure === 'late read error') failRead();
  else expect(footer.getByText(REVIEW_COPY.holdsUnreadable).getAttribute('role')).toBe('status');
  fireEvent.click(bulk);
  expect(footer.getByText(REVIEW_COPY.holdsUnreadable).getAttribute('role')).toBe('status');
  expect(keep).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
  publishRequestedPhotos();
  fireEvent.click(photoCard('a').getByRole('button', { name: COPY.keep }));
  await screen.findByRole('region', { name: COPY.keptSection(1) });
  expect(ports.publish.mock.calls).toEqual([[0]]);
});

it('restores Holds only for the matching job and project incarnation', async () => {
  const job = await twoReadyPhotos();
  localStorage.setItem(holdStorageKey(), storedHold());
  useAutomationJobsStore.setState({ jobs: [job, { ...job, id: 'other-job' }] });
  await renderReview({ jobId: 'other-job' }).findByRole('button', { name: COPY.keepPassing(2) });
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold })).toBeTruthy();
  cleanup();
  await renderReview({ project: { ...project, createdAt: 2 } }).findByRole('button', { name: COPY.keepPassing(2) });
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold })).toBeTruthy();
  cleanup();
  await renderReview().findByRole('button', { name: COPY.keepPassing(1) });
  expectHeldA();
});

it('ignores a held ordinal whose target document changed', async () => {
  await twoReadyPhotos();
  localStorage.setItem(holdStorageKey(), storedHold('prior-ref'));
  const footer = renderReview();
  const bulk = await footer.findByRole('button', { name: COPY.keepPassing(2) });
  expect(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold })).toBeTruthy();
  publishRequestedPhotos();
  fireEvent.click(bulk);
  await screen.findByRole('region', { name: COPY.keptSection(2) });
  expect(keep.mock.calls[0]?.[1]).toEqual([0, 1]);
});

it.each(['refused', 'settled after unmount'] as const)('clears a saved Hold only after card Keep settles (%s)', async result => {
  await twoReadyPhotos();
  const footer = renderReview();
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
  let settle = null as (() => Promise<void>) | null;
  keep.mockImplementationOnce(async (_jobId, _ordinals, keepPorts, notify) => {
    if (result === 'refused') return ['storage-refused'];
    await new Promise<void>(resolve => {
      settle = async () => {
        (keepPorts as typeof ports).publish(0);
        const onResult = notify as (ordinal: number, outcome: ProjectMethodKeepOutcome, done: number) => Promise<void>;
        await onResult(0, 'kept', 1);
        resolve();
      };
    });
    return ['kept'];
  });
  fireEvent.click(photoCard('a').getByRole('button', { name: COPY.keep }));
  expect(keep).toHaveBeenCalledExactlyOnceWith('job', [0], expect.anything(), expect.any(Function),
    'card', expect.any(AbortSignal), expect.any(Function));
  if (result === 'refused') {
    await waitFor(() => expect(photoCard('a').getByRole('button', { name: COPY.keep })).toHaveProperty('disabled', false));
    expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
    expect(ports.publish).not.toHaveBeenCalled();
  } else {
    expect(footer.getByRole('button', { name: REVIEW_COPY.closeReview })).toHaveProperty('disabled', true);
    cleanup();
    expect(settle).toBeTypeOf('function');
    await act(async () => { await settle?.(); });
    expect(ports.publish.mock.calls).toEqual([[0]]);
    expect(localStorage.getItem(holdStorageKey())).toBe('{"v":1,"jobs":{}}');
  }
});

it('keeps the held/need-you count out of the footer while filtering, and labels the close action', async () => {
  const job = await twoReadyPhotos();
  items.value[0] = item(0, 'succeeded', { methodResult: {
    executionJson: JSON.stringify({ derived: { transform: { canvas: { width: 16, height: 16 } } } }),
  } });
  const onDone = vi.fn();
  const footer = renderReview({ onDone });
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  expect(footer.queryByText(REVIEW_COPY.unresolvedStatus(0, 1))).toBeNull();
  fireEvent.click(photoCard('b').getByRole('button', { name: REVIEW_COPY.hold }));
  fireEvent.click(screen.getByRole('button', { name: COPY.showSmallerResults(1) }));
  expect(screen.queryByRole('heading', { name: 'Photo b' })).toBeNull();
  expect(footer.queryByText(REVIEW_COPY.unresolvedStatus(1, 1))).toBeNull();
  expect(footer.getByText(COPY.keptCount(0, 2))).toBeTruthy();

  items.value[2] = item(2, 'succeeded', { methodResult: {} });
  await act(async () => useAutomationJobsStore.setState({ jobs: [{ ...job, updatedAt: 2 }] }));
  expect(footer.queryByText(REVIEW_COPY.unresolvedStatus(1, 0))).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: COPY.undoAllShowAll }));
  fireEvent.click(photoCard('b').getByRole('button', { name: REVIEW_COPY.held }));
  expect(footer.queryByText(REVIEW_COPY.unresolvedStatus(0, 0))).toBeNull();
  expect(footer.queryByRole('button', { name: REVIEW_COPY.closeReview })).toBeNull();
  fireEvent.click(footer.getByRole('button', { name: COPY.done }));
  expect(onDone).toHaveBeenCalledTimes(1);
});

it('toggle, restore and close never publish or fetch', async () => {
  await twoReadyPhotos();
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  const first = renderReview();
  await first.findByRole('button', { name: COPY.keepPassing(2) });
  const writes = vi.spyOn(localStorage, 'setItem');
  for (const label of [REVIEW_COPY.hold, REVIEW_COPY.held, REVIEW_COPY.hold]) {
    fireEvent.click(photoCard('a').getByRole('button', { name: label }));
  }
  expect(writes.mock.calls.filter(([key]) => key === holdStorageKey())).toHaveLength(3);
  cleanup();

  const reads = vi.spyOn(localStorage, 'getItem');
  const onDone = vi.fn();
  const reopened = renderReview({ onDone });
  await reopened.findByRole('button', { name: COPY.keepPassing(1) });
  expectHeldA();
  expect(reads.mock.calls.some(([key], index) => key === holdStorageKey() && reads.mock.results[index]?.value === storedHold())).toBe(true);
  const close = reopened.getByRole('button', { name: REVIEW_COPY.closeReview });
  expect(close).toHaveProperty('disabled', false);
  fireEvent.click(close);
  expect(onDone).toHaveBeenCalledTimes(1);

  for (const action of [keep, undo, ports.publish, ports.undo, fetch]) expect(action).not.toHaveBeenCalled();
});

it.each([
  ['editor', 'onOpenInEditor', COPY.openInEditor],
  ['export', 'onExportKept', COPY.exportKept],
  // Select in the Project lives in its Need a check group's More menu.
  ['selection', 'onSelectInProject', COPY.selectGroupInProject(1)],
  ['Teach return', 'onTeachStep', TEACH_COPY.teachStepAction],
] as const)('restores a Hold when the %s owner remounts Review', async (_owner, prop, label) => {
  vi.stubGlobal('__AGENTIC_PROVIDERS__', true);
  const reviewProject = largerProject('d', 'e', 'f');
  await capacityJob([0, 1, 3, 4, 5], undefined, reviewProject);
  items.value[2] = item(2, 'skipped', { needsCheck: true, skipReason: 'x' });
  items.value[3] = item(3, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(300);
  const exitReview = vi.fn(() => cleanup());
  const first = renderReview({ project: reviewProject, [prop]: exitReview });
  await first.findByRole('button', { name: COPY.keepPassing(4) });
  fireEvent.click(photoCard('a').getByRole('button', { name: REVIEW_COPY.hold }));
  const more = document.querySelector<HTMLButtonElement>('[data-project-method-group-more]');
  if (prop === 'onSelectInProject' && more) fireEvent.keyDown(more, { key: 'Enter' });
  // Export Kept sits in the footer's More menu while Keep All Ready is the primary.
  if (prop === 'onExportKept') fireEvent.click(await reviewMoreItem(label));
  else fireEvent.click(screen.getByRole(prop === 'onSelectInProject' ? 'menuitem' : 'button', { name: label }));
  expect(exitReview).toHaveBeenCalledTimes(1);

  const reopened = renderReview({ project: reviewProject });
  await reopened.findByRole('button', { name: COPY.keepPassing(3) });
  expectHeldA();
  expect(localStorage.getItem(holdStorageKey())).toBe(storedHold());
});

it('restores a Hold under StrictMode without writing it a second time', async () => {
  await twoReadyPhotos();
  localStorage.setItem(holdStorageKey(), storedHold());
  const writes = vi.spyOn(localStorage, 'setItem');
  render(<StrictMode><ProjectMethodReview actions={null} footerHost={null} jobId="job" onDone={vi.fn()} project={project} /></StrictMode>);
  await screen.findByRole('region', { name: REVIEW_COPY.withHeld(COPY.readySection(1), 1) });
  expectHeldA();
  expect(writes).not.toHaveBeenCalled();
});

it('opens only Ready rows, navigates Held Ready, and Escape leaves the parent Review open', async () => {
  const { Dialog } = await import('@/ui/primitives/Dialog');
  const { TooltipProvider } = await import('@/ui/primitives/Tooltip');
  const { PROJECT_METHOD_INSPECTOR_COPY: INSPECT } = await import('./projectMethodInspectorCopy');
  await capacityJob();
  // A stored draft makes the corner Inspect button live.
  const pixels = (value: number) => ({ width: 1, height: 1, rgba: new Uint8Array([value, value, value, 255]) });
  candidate.mockResolvedValue({ candidate: { width: 1, height: 1, preview: pixels(255), source: pixels(8), transform: { scale: 1, translateX: 0, translateY: 0 } }, receipt: {} });
  const parentClose = vi.fn(), done = vi.fn();
  render(<TooltipProvider><Dialog open onOpenChange={parentClose} title="Review Test">
    <ProjectMethodReview actions={{} as CanvasActions} footerHost={null} jobId="job" project={project} onDone={done} />
  </Dialog></TooltipProvider>);
  const first = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  const second = screen.getByRole('heading', { name: 'Photo c' }).closest('li')!;
  fireEvent.click(within(second).getByRole('button', { name: REVIEW_COPY.hold }));
  expect(screen.getAllByRole('button', { name: INSPECT.inspect })).toHaveLength(2);
  fireEvent.click(within(first).getByRole('button', { name: INSPECT.inspect }));
  expect(await screen.findByRole('dialog', { name: INSPECT.title('Photo a') })).toBeTruthy();
  // At an end the control refuses the press but stays focusable, so the dialog's keys keep working after a click on it.
  expect(screen.getByRole('button', { name: INSPECT.previous }).getAttribute('aria-disabled')).toBe('true');
  expect(screen.getByRole('button', { name: INSPECT.previous })).toHaveProperty('disabled', false);
  expect(screen.queryByRole('button', { name: INSPECT.actual })).toBeNull();
  fireEvent.click(screen.getByRole('button', { name: INSPECT.next }));
  expect(screen.getByRole('dialog', { name: INSPECT.title('Photo c') })).toBeTruthy();
  expect(screen.getByRole('button', { name: INSPECT.next }).getAttribute('aria-disabled')).toBe('true');
  fireEvent.keyDown(screen.getByRole('dialog', { name: INSPECT.title('Photo c') }), { key: 'j' });
  fireEvent.keyDown(screen.getByRole('dialog', { name: INSPECT.title('Photo c') }), { key: 'Escape' });
  await waitFor(() => expect(screen.queryByRole('dialog', { name: INSPECT.title('Photo c') })).toBeNull());
  expect(screen.getByRole('dialog', { name: 'Review Test' })).toBeTruthy();
  await waitFor(() => expect(document.activeElement).toBe(second));
  expect(parentClose).not.toHaveBeenCalled();
  expect(done).not.toHaveBeenCalled();
  expect(keep).not.toHaveBeenCalled();
  expect(undo).not.toHaveBeenCalled();
  expect(ports.publish).not.toHaveBeenCalled();
});

it('keeps inspection out of Kept, Undone, and needs-check cards', async () => {
  const { PROJECT_METHOD_INSPECTOR_COPY: INSPECT } = await import('./projectMethodInspectorCopy');
  const fourPhotos = largerProject('d');
  await capacityJob([0, 2, 3], undefined, fourPhotos);
  items.value[2] = item(2, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  items.value[3] = item(3, 'succeeded', { methodResult: {}, methodKeep: { state: 'undone', operationId: 'kept-d' } });
  renderReview({ project: fourPhotos });
  await screen.findByRole('heading', { name: 'Photo d' });
  expect(screen.getAllByRole('button', { name: INSPECT.inspect })).toHaveLength(1);
  for (const id of ['b', 'c', 'd']) expect(photoCard(id).queryByRole('button', { name: INSPECT.inspect })).toBeNull();
});


it('keeps Resolved mounted with no active checks and exports kept and original IDs separately', async () => {
  const libraryBefore = useLibraryStore.getState().projects;
  const version = await sampleTestVersion();
  const heads = project.documents.map(ref => ({
    headTileDocumentId: 't-' + ref.id, revisionAtAdd: null, versionCount: 0,
  }));
  const job = { ...completedJob('job'), plan: { projectMethod: {
    projectCreatedAt: project.createdAt, versionJson: JSON.stringify(version),
    targets: project.documents.map((ref, ordinal) => ({ documentRefId: ref.id, ...heads[ordinal] })),
  } } } as unknown as AutomationJobRecord;
  items.value = [
    item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } }),
    item(1, 'skipped'),
    item(2, 'skipped'),
  ];
  useLibraryStore.setState({ projects: [project] });
  useAutomationJobsStore.setState({ jobs: [job] });
  const store = createProjectMethodGroupDecisions(project);
  const originalDecision = captureGroupDecision('job', 'other-check', 'original', [
    { ordinal: 1, documentRefId: 'b', recordedHead: heads[1]! },
  ]);
  const omitDecision = captureGroupDecision('job', 'other-check', 'omit', [
    { ordinal: 2, documentRefId: 'c', recordedHead: heads[2]! },
  ]);
  try {
    expect(store.setGroupDecision(originalDecision)).toEqual({ ok: true });
    expect(store.setGroupDecision(omitDecision)).toEqual({ ok: true });
    const onExportReviewed = vi.fn();
    renderReview({ onExportReviewed });
    await screen.findByText(GROUP_COPY.resolved(2));
    expect(screen.getByRole('heading', { name: GROUP_COPY.decisionsSection })).toBeTruthy();
    fireEvent.click(screen.getByRole('link', { name: GROUP_COPY.goToResolved }));
    expect(document.activeElement).toBe(screen.getByText(GROUP_COPY.resolved(2)).closest('summary'));
    fireEvent.click(await reviewMoreItem(GROUP_COPY.exportReviewed));
    expect(onExportReviewed).toHaveBeenCalledExactlyOnceWith(['a'], ['b'], version.definition.name, expect.any(Boolean));
    expect(ports.publish).not.toHaveBeenCalled();
  } finally {
    const read = store.load('job');
    if (read.ok) store.undo({ jobId: 'job', entries: [...read.records.values()] });
    useLibraryStore.setState({ projects: libraryBefore });
  }
});


function observeCards() {
  const intersections = new Map<Element, (entry: IntersectionObserverEntry) => void>();
  const sizes = new Map<Element, (entry: ResizeObserverEntry) => void>();
  vi.stubGlobal('IntersectionObserver', class {
    readonly targets = new Set<Element>();
    constructor(private readonly callback: IntersectionObserverCallback) {}
    observe(target: Element) {
      this.targets.add(target);
      intersections.set(target, entry => this.callback([entry], this as unknown as IntersectionObserver));
    }
    unobserve(target: Element) { this.targets.delete(target); intersections.delete(target); }
    disconnect() { for (const target of this.targets) this.unobserve(target); }
  });
  vi.stubGlobal('ResizeObserver', class {
    readonly targets = new Set<Element>();
    constructor(private readonly callback: ResizeObserverCallback) {}
    observe(target: Element) {
      this.targets.add(target);
      sizes.set(target, entry => this.callback([entry], this as unknown as ResizeObserver));
    }
    unobserve(target: Element) { this.targets.delete(target); sizes.delete(target); }
    disconnect() { for (const target of this.targets) sizes.delete(target); this.targets.clear(); }
  });
  return {
    intersections, sizes,
    near: (entering: readonly Element[], leaving: readonly Element[] = []) => act(() => {
      for (const [cards, isIntersecting] of [[leaving, false], [entering, true]] as const) {
        for (const target of cards) {
          const callback = intersections.get(target);
          expect(callback).toBeDefined();
          callback?.({ target, isIntersecting } as IntersectionObserverEntry);
        }
      }
    }),
    height: (target: Element, height: number) => act(() => {
      const callback = sizes.get(target);
      expect(callback).toBeDefined();
      callback?.({ target, contentRect: { height }, borderBoxSize: [{ blockSize: height }] } as unknown as ResizeObserverEntry);
    }),
  };
}

const resultShells = () => [...document.querySelectorAll<HTMLLIElement>('li[data-project-method-result]')];
const mountedBodies = () => document.querySelectorAll('[data-project-method-card-body]').length;
const scalePhotoId = (ordinal: number) => `scale-${ordinal}`;

async function scaleJob(pending = false) {
  const reviewProject: LibraryProject = {
    ...project,
    documents: Array.from({ length: 1000 }, (_unused, ordinal) => ({
      ...project.documents[0]!, id: scalePhotoId(ordinal), title: `Photo ${ordinal}`,
      source: { kind: 'snapshot', tileDocumentId: `t-scale-${ordinal}` },
    })),
  };
  const version = await sampleTestVersion();
  const run = {
    ...completedJob('job'), status: pending ? 'running' : 'succeeded',
    plan: { projectMethod: { versionJson: JSON.stringify(version), targets: reviewProject.documents.map(ref => ({ documentRefId: ref.id })) } },
  } as unknown as AutomationJobRecord;
  items.value = reviewProject.documents.map((ref, ordinal) => item(ordinal, pending ? 'pending' : 'succeeded', {
    documentRefId: ref.id, ...(pending ? {} : { methodResult: {} }),
  }));
  useAutomationJobsStore.setState({ jobs: [run] });
  return { reviewProject, run };
}

it('keeps 1000 prepared shells while rendering at most 60 comparisons per visibility tick', async () => {
  const { reviewProject } = await scaleJob();
  const viewport = observeCards();
  const renders = vi.mocked(ProjectMethodComparison);
  renders.mockClear();
  renderReview({ project: reviewProject, actions: null });
  await screen.findByRole('region', { name: COPY.readySection(1000) });
  const cards = resultShells();
  expect(cards).toHaveLength(1000);
  expect(cards[999]).toHaveProperty('tabIndex', -1);
  expect(candidate).not.toHaveBeenCalled();
  const eagerRenderCount = renders.mock.calls.length;
  const first = cards.slice(0, 24);
  const next = cards.slice(650, 674);
  viewport.near(first);
  await waitFor(() => expect(within(first.at(-1)!).getByText(COPY.previewUnavailable)).toBeTruthy());
  renders.mockClear();
  candidate.mockClear();
  viewport.near(next, first);
  await waitFor(() => expect(within(next.at(-1)!).getByText(COPY.previewUnavailable)).toBeTruthy());
  expect(resultShells()).toEqual(cards);
  expect(candidate.mock.calls.map(([, ordinal]) => ordinal)).toEqual(next.map((_card, index) => 650 + index));
  expect(renders.mock.calls.length).toBeGreaterThan(0);
  expect(renders.mock.calls.length).toBeLessThanOrEqual(60);
  expect(eagerRenderCount).toBe(0);
  expect(mountedBodies()).toBe(24);
  expect(cards[999]).toHaveProperty('title', 'Photo 999');
  expect(within(cards[999]!).getAllByRole('heading', { name: 'Photo 999' })).toHaveLength(1);
}, 20_000);

it('keeps the complete eligible set and full footer counts when most bodies are offscreen', async () => {
  const sixPhotos = largerProject('d', 'e', 'f');
  await capacityJob([0, 1, 2, 3, 4], undefined, sixPhotos);
  items.value[3] = item(3, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  items.value[5] = item(5, 'skipped', { needsCheck: true });
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1000);
  ports.estimatePublication.mockImplementation(async (_projectId, target) => target.documentRefId === 'e' ? 'keep-check-unavailable' : 40);
  const viewport = observeCards();
  const onExportKept = vi.fn();
  const onExportReviewed = vi.fn();
  const footer = renderReview({ project: sixPhotos, onExportKept, onExportReviewed });
  const section = await screen.findByRole('region', { name: COPY.readySection(4) });
  const a = within(section).getByRole('heading', { name: 'Photo a' }).closest('li')!;
  const b = within(section).getByRole('heading', { name: 'Photo b' }).closest('li')!;
  viewport.near([a, b]);
  const initial = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(initial.disabled).toBe(false));
  fireEvent.click(within(b).getByRole('button', { name: REVIEW_COPY.hold }));
  expect(footer.getByText(COPY.keptCount(1, 5))).toBeTruthy();
  expect(footer.queryByText(REVIEW_COPY.unresolvedStatus(1, 1))).toBeNull();
  expect(screen.getByRole('region', { name: COPY.checksSection(1) })).toBeTruthy();
  fireEvent.click(await reviewMoreItem(COPY.exportKept));
  expect(onExportKept.mock.calls[0]?.[0]).toEqual(['d']);
  expect(await reviewMoreItem(GROUP_COPY.exportReviewed)).toBeTruthy();
  fireEvent.click(footer.getByRole('button', { name: COPY.keepPassing(2) }));
  await waitFor(() => expect(keep.mock.calls.map(([, ordinals]) => ordinals)).toEqual([[0, 2]]));
});

it('J and K cross the near-set boundary and Tab reaches Keep', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const viewport = observeCards();
  const footer = renderReview();
  const first = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  const second = screen.getByRole('heading', { name: 'Photo c' }).closest('li')!;
  viewport.near([first]);
  await footer.findByRole('button', { name: COPY.keepPassing(2) });
  expect(within(second).queryByRole('button', { name: COPY.keep })).toBeNull();
  act(() => first.focus());
  const user = userEvent.setup();
  await user.keyboard('j');
  expect(document.activeElement).toBe(second);
  const keepButton = within(second).getByRole('button', { name: COPY.keep });
  await user.tab();
  expect(document.activeElement).toBe(within(second).getByRole('button', { name: INSPECT_COPY.inspect }));
  await user.tab();
  expect(document.activeElement).toBe(keepButton);
  await user.keyboard('k');
  expect(document.activeElement).toBe(first);
  expect(within(second).queryByRole('button', { name: COPY.keep })).toBeNull();
});

it('Show result reveals and focuses a far not-kept card', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  const viewport = observeCards();
  keep.mockResolvedValueOnce(['kept', 'storage-refused']);
  const footer = renderReview();
  const bulk = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(2) });
  await waitFor(() => expect(bulk.disabled).toBe(false));
  const first = screen.getByRole('heading', { name: 'Photo a' }).closest('li')!;
  const far = screen.getByRole('heading', { name: 'Photo c' }).closest('li')!;
  viewport.near([first]);
  await within(first).findByText(COPY.previewUnavailable);
  const scroll = vi.fn();
  far.scrollIntoView = scroll;
  const callsBefore = candidate.mock.calls.length;
  fireEvent.click(bulk);
  const showResult = await reviewMoreItem(COPY.showBulkKeepResult);
  expect(within(far).getByText(COPY.keepOutcome['storage-refused'])).toBeTruthy();
  expect(candidate.mock.calls).toHaveLength(callsBefore);
  fireEvent.click(showResult);
  expect(document.activeElement).toBe(far);
  expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
  expect(await within(far).findByText(COPY.previewUnavailable)).toBeTruthy();
  expect(candidate.mock.calls.at(-1)).toEqual(['job', 2]);
});

it('ignores hidden and invalid body heights without reading another candidate', async () => {
  const viewport = observeCards();
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  await within(card).findByText(COPY.previewUnavailable);
  const body = card.querySelector<HTMLElement>('[data-project-method-card-body]')!;
  viewport.height(body, 287);
  card.hidden = true;
  viewport.height(body, 0);
  viewport.height(body, Number.NaN);
  card.hidden = false;
  expect(candidate.mock.calls).toEqual([['job', 0]]);
  viewport.near([], [card]);
  expect(card.querySelector<HTMLElement>('[data-project-method-card-placeholder]')?.style.height).toBe('287px');
  viewport.near([card]);
  await within(card).findByText(COPY.previewUnavailable);
  expect(candidate.mock.calls).toEqual([['job', 0], ['job', 0]]);
});

it('a 1000-photo run in progress mounts the running view, no result shells, and reads no candidate', async () => {
  const { reviewProject, run } = await scaleJob(true);
  observeCards();
  renderReview({ project: reviewProject, actions: null });
  expect((await screen.findByRole('progressbar', { name: RUNNING_COPY.progressLabel })).getAttribute('aria-valuemax')).toBe('1000');
  expect(resultShells()).toHaveLength(0);
  items.value[0] = item(0, 'succeeded', { documentRefId: scalePhotoId(0), methodResult: {} });
  items.value[110] = item(110, 'running', { documentRefId: scalePhotoId(110) });
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...run, updatedAt: 2 }] }));
  expect(await screen.findByText(RUNNING_COPY.ready(1))).toBeTruthy();
  expect(resultShells()).toHaveLength(0);
  expect(candidate).not.toHaveBeenCalled();
});

it('unmounting during a candidate read leaves no callback or state update behind', async () => {
  const viewport = observeCards();
  const warning = vi.spyOn(console, 'error');
  const prepare = vi.mocked(prepareMethodComparison);
  prepare.mockClear();
  const pixels = { width: 2, height: 2, rgba: new Uint8Array(16) };
  const record = { receipt: {}, candidate: { ...pixels, preview: pixels, source: pixels,
    transform: { scale: 1, translateX: 0, translateY: 0 } } };
  let finish!: (value: typeof record) => void;
  candidate.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  await waitFor(() => expect(candidate).toHaveBeenCalledExactlyOnceWith('job', 0));
  cleanup();
  await act(async () => finish(record));
  expect(viewport.intersections.size).toBe(0);
  expect(viewport.sizes.size).toBe(0);
  expect(prepare).not.toHaveBeenCalled();
  expect(candidate).toHaveBeenCalledTimes(1);
  expect(warning).not.toHaveBeenCalled();
});

it('a visible body renders a real prepared comparison and preserves its section view', async () => {
  const viewport = observeCards();
  const prepare = vi.mocked(prepareMethodComparison);
  prepare.mockClear();
  const pixels = { width: 8, height: 8, rgba: new Uint8Array(8 * 8 * 4).fill(63) };
  const record = { receipt: {}, candidate: { width: 8, height: 8, preview: pixels, source: pixels,
    transform: { scale: 1, translateX: 0, translateY: 0 }, logo: { box: { x: 1, y: 1, width: 2, height: 2 } } } };
  candidate.mockResolvedValue(record);
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  await within(card).findByRole('img', { name: `Photo a ${COPY.before}` });
  expect(prepare.mock.results[0]?.value?.whole.after.rgba[0]).toBe(63);
  fireEvent.click(screen.getByRole('button', { name: COPY.sectionLogoDetail }));
  fireEvent.click(within(card).getByRole('radio', { name: COPY.whole }));
  viewport.near([], [card]);
  expect(within(card).queryByRole('img')).toBeNull();
  viewport.near([card]);
  expect(await within(card).findByRole('img', { name: `Photo a ${COPY.after} ${COPY.logoDetail}` })).toBeTruthy();
  expect(within(card).getAllByRole('heading', { name: 'Photo a' })).toHaveLength(1);
});

it('visibility and measurement ticks perform no Keep Undo or persistence writes', async () => {
  await capacityJob();
  const viewport = observeCards();
  renderReview();
  const [first, second] = await waitFor(() => {
    const cards = resultShells();
    expect(cards).toHaveLength(3);
    return cards.filter(card => card.dataset.projectMethodResultState === 'changed');
  });
  const writes = [vi.spyOn(IDBObjectStore.prototype, 'put'), vi.spyOn(IDBObjectStore.prototype, 'add'),
    vi.spyOn(IDBObjectStore.prototype, 'delete'), vi.spyOn(IDBObjectStore.prototype, 'clear'),
    vi.spyOn(Storage.prototype, 'setItem'), vi.spyOn(Storage.prototype, 'removeItem')];
  for (let index = 0; index < 10; index++) {
    const current = [first!, second!][index % 2]!;
    const previous = [second!, first!][index % 2]!;
    viewport.near([current], [previous]);
    await within(current).findByText(COPY.previewUnavailable);
    const body = current.querySelector('[data-project-method-card-body]')!;
    viewport.height(body, 275);
    viewport.height(body, 0);
  }
  expect(candidate).toHaveBeenCalledTimes(10);
  for (const method of [...writes, keep, undo, ports.publish, ports.undo]) expect(method).not.toHaveBeenCalled();
});

it('Escape restores focus and the body to the inspector opener card after it leaves view', async () => {
  // A stored draft makes the corner Inspect button live.
  const pixels = (value: number) => ({ width: 1, height: 1, rgba: new Uint8Array([value, value, value, 255]) });
  candidate.mockResolvedValue({ candidate: { width: 1, height: 1, preview: pixels(255), source: pixels(8), transform: { scale: 1, translateX: 0, translateY: 0 } }, receipt: {} });
  const viewport = observeCards();
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  const user = userEvent.setup();
  await user.click(within(card).getByRole('button', { name: INSPECT_COPY.inspect }));
  await screen.findByRole('dialog', { name: INSPECT_COPY.title('Photo a') });
  viewport.near([], [card]);
  await user.keyboard('{Escape}');
  await waitFor(() => expect(document.activeElement).toBe(card));
  expect(within(card).getByRole('button', { name: INSPECT_COPY.inspect })).toBeTruthy();
});

it('pins only the selected cards during Keep and keeps a distant refusal without reading its comparison', async () => {
  const fourPhotos = largerProject('d');
  await capacityJob([0, 1, 2, 3], undefined, fourPhotos);
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(1000);
  ports.estimatePublication.mockImplementation(async (_projectId, target) => target.documentRefId === 'd' ? 'keep-check-unavailable' : 40);
  const viewport = observeCards();
  let finish!: (outcomes: ProjectMethodKeepOutcome[]) => void;
  keep.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
  const footer = renderReview({ project: fourPhotos });
  const bulk = await footer.findByRole<HTMLButtonElement>('button', { name: COPY.keepPassing(3) });
  await waitFor(() => expect(bulk.disabled).toBe(false));
  const [a, b, c, d] = resultShells();
  expect(within(d!).getByText(COPY.keepOutcome['keep-check-unavailable'])).toBeTruthy();
  expect(mountedBodies()).toBe(1);
  viewport.near([a!, b!]);
  await within(b!).findByText(COPY.previewUnavailable);
  fireEvent.click(within(b!).getByRole('button', { name: REVIEW_COPY.hold }));
  viewport.near([], [a!, b!]);
  expect(mountedBodies()).toBe(1);
  expect(candidate.mock.calls).toEqual([['job', 0], ['job', 1]]);
  fireEvent.click(footer.getByRole('button', { name: COPY.keepPassing(2) }));
  await waitFor(() => expect(keep.mock.calls[0]?.[1]).toEqual([0, 2]));
  for (const selected of [a!, c!]) expect(selected.querySelector('[data-project-method-card-body]')).toBeTruthy();
  expect(b!.querySelector('[data-project-method-card-body]')).toBeNull();
  expect(mountedBodies()).toBe(3);
  await act(async () => finish(['kept', 'kept']));
  expect(mountedBodies()).toBe(1);
  expect(candidate.mock.calls).toEqual([['job', 0], ['job', 1]]);
});


it('reuses decoded candidates across window exits and keeps measured remount space', async () => {
  items.value = [item(0, 'succeeded', { methodResult: { payloadDigest: 'first' } })];
  const viewport = observeCards();
  const prepare = vi.mocked(prepareMethodComparison);
  prepare.mockClear();
  const pixels = { width: 8, height: 8, rgba: new Uint8Array(256).fill(63) };
  let digest = 'first';
  candidate.mockImplementation(async () => ({ payloadDigest: digest, receipt: {}, candidate: { width: 8, height: 8, preview: pixels, source: pixels,
    transform: { scale: 1, translateX: 0, translateY: 0 } } }));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  await within(card).findByRole('img', { name: `Photo a ${COPY.before}` });
  const body = card.querySelector<HTMLElement>('[data-project-method-card-body]')!;
  viewport.height(body, 312);
  for (let index = 0; index < 5; index++) {
    viewport.near([], [card]);
    expect(card.querySelector<HTMLElement>('[data-project-method-card-placeholder]')?.style.height).toBe('312px');
    viewport.near([card]);
    await within(card).findByRole('img', { name: `Photo a ${COPY.before}` });
    expect(card.querySelector<HTMLElement>('[data-project-method-card-body]')?.style.minHeight).toBe('');
  }
  expect(candidate).toHaveBeenCalledExactlyOnceWith('job', 0);
  expect(prepare).toHaveBeenCalledTimes(1);

  digest = 'replacement';
  items.value = [item(0, 'succeeded', { methodResult: { payloadDigest: 'replacement' } })];
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...completedJob('job'), updatedAt: 2 }] }));
  await waitFor(() => expect(prepare).toHaveBeenCalledTimes(2));
  expect(candidate).toHaveBeenCalledTimes(2);
});


function decodedReviewCandidate(payloadDigest: string, value = 63) {
  const pixels = { width: 8, height: 8, rgba: new Uint8Array(256).fill(value) };
  return { payloadDigest, receipt: {}, candidate: { width: 8, height: 8, preview: pixels, source: pixels,
    transform: { scale: 1, translateX: 0, translateY: 0 } } };
}

it('waits for wheel quiet only for cold comparisons and resumes from the current window', async () => {
  items.value = [0, 1, 2].map(ordinal => item(ordinal, 'succeeded', { methodResult: { payloadDigest: `d${ordinal}` } }));
  candidate.mockImplementation(async (_job, ordinal) => decodedReviewCandidate(`d${ordinal}`));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  const viewport = observeCards();
  renderReview();
  const first = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  const second = screen.getByRole('heading', { name: 'Photo b' }).closest('li')!;
  const third = screen.getByRole('heading', { name: 'Photo c' }).closest('li')!;
  viewport.near([first]);
  await within(first).findByRole('img', { name: `Photo a ${COPY.before}` });
  vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout'] });
  try {
    fireEvent.wheel(first, { deltaY: 500 });
    viewport.near([second], [first]);
    expect(second.querySelector<HTMLElement>('[data-project-method-card-body]')?.style.minHeight).toBe('240px');
    await act(async () => { await vi.advanceTimersByTimeAsync(119); });
    expect(candidate).toHaveBeenCalledTimes(1);
    viewport.near([first], [second]);
    expect(within(first).getByRole('img', { name: `Photo a ${COPY.before}` })).toBeTruthy();
    expect(candidate).toHaveBeenCalledTimes(1);
    viewport.near([third], [first]);
    await act(async () => { await vi.advanceTimersByTimeAsync(1); });
    expect(candidate.mock.calls).toEqual([['job', 0], ['job', 2]]);
    expect(within(third).getByRole('img', { name: `Photo c ${COPY.before}` })).toBeTruthy();
    fireEvent.wheel(third, { deltaY: 500 });
    viewport.near([second], [third]);
    await act(async () => second.focus());
    expect(candidate.mock.calls).toEqual([['job', 0], ['job', 2], ['job', 1]]);
    // Focus cancelled the quiet wait, so its timer cannot admit another read later.
    await act(async () => { await vi.advanceTimersByTimeAsync(500); });
    expect(candidate.mock.calls).toEqual([['job', 0], ['job', 2], ['job', 1]]);
  } finally { vi.useRealTimers(); }
});

it('rejects an old in-flight comparison after a replacement ledger is applied in the same batch', async () => {
  const viewport = observeCards();
  const prepare = vi.mocked(prepareMethodComparison);
  prepare.mockClear();
  items.value = [item(0, 'succeeded', { methodResult: { payloadDigest: 'old' } })];
  let finishOld!: (record: ReturnType<typeof decodedReviewCandidate>) => void;
  candidate.mockImplementationOnce(() => new Promise(resolve => { finishOld = resolve; }));
  candidate.mockResolvedValue(decodedReviewCandidate('new', 222));
  vi.spyOn(HTMLCanvasElement.prototype, 'getContext').mockReturnValue(null);
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  await waitFor(() => expect(candidate).toHaveBeenCalledTimes(1));
  let finishLedger!: (result: Awaited<ReturnType<typeof listItems>>) => void;
  listItems.mockImplementationOnce(() => new Promise(resolve => { finishLedger = resolve; }));
  act(() => useAutomationJobsStore.setState({ jobs: [{ ...completedJob('job'), updatedAt: 2 }] }));
  await waitFor(() => expect(finishLedger).toBeDefined());
  await act(async () => {
    finishLedger({ items: [item(0, 'succeeded', { methodResult: { payloadDigest: 'new' } })], corruptCount: 0 });
    // Let the replacement rows apply before the old read settles.
    await new Promise(resolve => setTimeout(resolve, 0));
    finishOld(decodedReviewCandidate('old', 11));
  });
  await within(card).findByRole('img', { name: `Photo a ${COPY.before}` });
  expect(candidate).toHaveBeenCalledTimes(2);
  expect(prepare).toHaveBeenCalledTimes(1);
  expect(prepare.mock.results[0]?.value.whole.before.rgba[0]).toBe(222);
});

it('does not decode or cache a record whose payload differs from the ledger', async () => {
  const viewport = observeCards();
  const prepare = vi.mocked(prepareMethodComparison);
  prepare.mockClear();
  items.value = [item(0, 'succeeded', { methodResult: { payloadDigest: 'expected' } })];
  candidate.mockResolvedValue(decodedReviewCandidate('different'));
  renderReview();
  const card = (await screen.findByRole('heading', { name: 'Photo a' })).closest('li')!;
  viewport.near([card]);
  await within(card).findByText(COPY.previewUnavailable);
  expect(candidate).toHaveBeenCalledTimes(1);
  expect(prepare).not.toHaveBeenCalled();
});

it('holds Export Kept Photos… that arrives in Keep All Ready\'s seat under the pointer that pressed Keep (re-look medium 9)', async () => {
  await capacityJob();
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(100);
  items.value[0] = item(0, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
  keep.mockImplementationOnce(async (_jobId, ordinals) => {
    for (const ordinal of ordinals) items.value[ordinal] = item(ordinal, 'succeeded', { methodResult: {}, methodKeep: { state: 'kept' } });
    return ordinals.map(() => 'kept');
  });
  const onExportKept = vi.fn();
  const footer = renderReview({ onExportKept });
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(1) });
  await waitFor(() => expect(keepAll).toHaveProperty('disabled', false));
  const seats = keepAll.parentElement!;
  fireEvent.pointerEnter(seats);
  fireEvent.click(keepAll);
  const exportKept = await footer.findByRole('button', { name: COPY.exportKept });
  expect(exportKept.getAttribute('aria-disabled')).toBe('true');
  fireEvent.click(exportKept);
  expect(onExportKept).not.toHaveBeenCalled();
  fireEvent.pointerLeave(seats);
  await waitFor(() => expect(exportKept.getAttribute('aria-disabled')).toBeNull());
  fireEvent.click(exportKept);
  expect(onExportKept).toHaveBeenCalledTimes(1);
});
