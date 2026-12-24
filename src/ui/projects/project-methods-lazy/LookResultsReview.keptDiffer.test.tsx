// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const candidates = vi.hoisted(() => ({ pixels: new Map<number, { width: number; height: number; rgba: Uint8Array }>(), digests: new Map<number, string>() }));
const readCandidate = vi.hoisted(() => vi.fn());
const viewport = { observers: [] as { callback: IntersectionObserverCallback }[] };
const showAll = () => act(() => {
  const entries = Array.from(document.querySelectorAll('[data-project-method-result]')).map(target => ({ target, isIntersecting: true }) as unknown as IntersectionObserverEntry);
  for (const observer of viewport.observers) observer.callback(entries, observer as unknown as IntersectionObserver);
});
const keep = vi.hoisted(() => vi.fn());
// The per-photo Undo: the card's own Undo and the bulk loop both reach `createProjectMethodUndo` once per photo.
const undo = vi.hoisted(() => vi.fn());
// Counts every saved Hold change: the review's one Hold path (`changeHold`) calls `setHold` exactly once per change.
const holdWrites = vi.hoisted(() => ({ calls: [] as { ordinal: number; documentRefId: string; on: boolean }[] }));
vi.mock('@/ui/projects/projectMethodReviewHolds', async importOriginal => {
  const actual = await importOriginal<typeof import('@/ui/projects/projectMethodReviewHolds')>();
  return { ...actual, setHold: (...args: Parameters<typeof actual.setHold>) => {
    holdWrites.calls.push({ ordinal: args[2], documentRefId: args[3], on: args[4] });
    return actual.setHold(...args);
  } };
});
const ports = vi.hoisted(() => { const single = { estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn() }; return { ...single, estimatePublications: vi.fn(async (projectId: string, entries: readonly { ordinal: number; target: unknown; profile: unknown }[]) => new Map(await Promise.all(entries.map(async entry => [entry.ordinal, await Promise.resolve(single.estimatePublication(projectId, entry.target, entry.profile)).catch(() => null)] as const)))) }; });
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: readCandidate,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: keep,
  undoProjectMethodResult: (id: string, ordinal: number, given: unknown) => undo(id, ordinal, given),
  createProjectMethodUndo: (id: string, given: unknown) => (ordinal: number) => undo(id, ordinal, given),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { LookResultsReview } = await import('./LookResultsReview');

const TOTAL = 40;
const OUTLIERS = [3, 11, 22, 35];
const IDS = Array.from({ length: TOTAL }, (_, ordinal) => `p${String(ordinal).padStart(2, '0')}`);
const EDGE = 160;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
/** A stored job item as main writes it today: a kept result carries its Keep journal; Undo moves it to `undone`. */
const item = (ordinal: number, state: 'kept' | 'undone') => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: { payloadDigest: candidates.digests.get(ordinal) },
  methodKeep: { state, operationId: `keep-${ordinal}` } });
const putBack = (ordinal: number) => { items.value[ordinal] = item(ordinal, 'undone'); return 'undone' as const; };

/** A red product on a plain backdrop; `bg` moves the backdrop. Synthetic pixels only. */
function result(bg = 255): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(EDGE * EDGE * 4);
  for (let i = 0; i < EDGE * EDGE; i++) rgba.set([bg, bg, bg, 255], i * 4);
  for (let y = 40; y < 112; y++) for (let x = 48; x < 112; x++) rgba.set([200, 40, 40, 255], (y * EDGE + x) * 4);
  return { width: EDGE, height: EDGE, rgba };
}

function renderReview() {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(<LookResultsReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}
function reset() {
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  items.value = IDS.map((_, ordinal) => item(ordinal, 'kept'));
  undo.mockClear();
}

let versionJson = '';
beforeEach(async () => {
  holdWrites.calls = [];
  viewport.observers = [];
  vi.stubGlobal('IntersectionObserver', class {
    constructor(readonly callback: IntersectionObserverCallback) { viewport.observers.push(this); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(10_000);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, OUTLIERS.includes(ordinal) ? result(205) : result()]));
  candidates.digests = new Map(IDS.map((id, ordinal) => [ordinal, `digest-${id}`]));
  readCandidate.mockReset().mockImplementation(async (_job: string, ordinal: number) => ({
    payloadDigest: candidates.digests.get(ordinal), candidate: { preview: candidates.pixels.get(ordinal) }, receipt: {},
  }));
  undo.mockReset().mockImplementation(async (_job: string, ordinal: number) => putBack(ordinal));
  items.value = IDS.map((_, ordinal) => item(ordinal, 'kept'));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); undo.mockReset(); useAutomationJobsStore.setState({ jobs: [] }); });

const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
const undoButton = () => document.querySelector<HTMLButtonElement>('[data-project-method-undo-differing]');
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-method-result="${id}"]`)!;
const stored = () => items.value.map(record => JSON.stringify(record));
const undoneOrdinals = (calls: readonly unknown[][]) => calls.map(call => call[1] as number).sort((a, b) => a - b);

async function mostDifferentFirst() {
  fireEvent.click(await screen.findByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
}
async function differFound(flagged: number) {
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(flagged, TOTAL)));
}

it('undoes exactly the four kept tiles that differ, the same stored records as Undo on each card', async () => {
  // Reference run: the card's own Undo on each outlier, one at a time.
  renderReview();
  await screen.findByRole('region', { name: REVIEW_COPY.keptResults(TOTAL) });
  for (const ordinal of OUTLIERS) {
    showAll();
    const button = await within(tile(IDS[ordinal]!)).findByRole('button', { name: COPY.undo });
    await waitFor(() => expect((button as HTMLButtonElement).disabled).toBe(false));
    fireEvent.click(button);
    await waitFor(() => expect(tile(IDS[ordinal]!).dataset.projectMethodResultState).toBe('undone'));
  }
  const manualRecords = stored();
  const manualCalls = undo.mock.calls.map(([jobId, ordinal]) => [jobId, ordinal]);
  expect(undoneOrdinals(undo.mock.calls)).toEqual(OUTLIERS);
  reset();

  renderReview();
  await mostDifferentFirst();
  await differFound(4);
  const button = undoButton()!;
  expect(button.textContent).toBe(REVIEW_COPY.undoDiffering(4));
  expect(button.tagName).toBe('BUTTON');
  expect(button.tabIndex).toBe(0);
  expect(undo).not.toHaveBeenCalled();
  fireEvent.click(button);
  expect(await screen.findByText(COPY.undoAllSummary(4, 0))).toBeTruthy();
  // The per-photo Undo is reached once per flagged kept tile, and never otherwise.
  expect(undo.mock.calls.map(([jobId, ordinal]) => [jobId, ordinal])).toEqual(manualCalls);
  expect(stored()).toEqual(manualRecords);
  // It writes nothing else: no Keep, no Hold, no confirm dialog titled Undo Every Keep.
  expect(keep).not.toHaveBeenCalled();
  expect(holdWrites.calls).toEqual([]);
  expect(screen.queryByRole('alertdialog')).toBeNull();
  await waitFor(() => expect(undoButton()).toBeNull());
});

it('leaves a flagged photo whose undo fails kept, with its reason', async () => {
  undo.mockImplementation(async (_job: string, ordinal: number) => ordinal === 22 ? 'edited' : putBack(ordinal));
  renderReview();
  await mostDifferentFirst();
  await differFound(4);
  fireEvent.click(undoButton()!);
  expect(await screen.findByText(COPY.undoAllSummary(3, 1))).toBeTruthy();
  expect(undoneOrdinals(undo.mock.calls)).toEqual(OUTLIERS);
  expect(items.value[22]).toEqual(item(22, 'kept'));
  showAll();
  await waitFor(() => expect(tile(IDS[22]!).dataset.projectMethodResultState).toBe('kept'));
  expect(within(tile(IDS[22]!)).getByText(COPY.undoOutcome.edited)).toBeTruthy();
  fireEvent.click(screen.getByRole('button', { name: COPY.undoAllShowThose }));
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-result-state="kept"]')).toHaveLength(1));
});

it('with a pinned reference, undoes the kept tiles flagged against the pin', async () => {
  renderReview();
  await mostDifferentFirst();
  await differFound(4);
  showAll();
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-storefront-tile]')).toHaveLength(TOTAL));
  // Pinned on a dark one: the 36 light ones differ from it; the other dark ones and the pin do not.
  fireEvent.click(within(tile(IDS[3]!)).getByRole('button', { name: /Reference$/ }));
  await differFound(TOTAL - 4);
  expect(undoButton()!.textContent).toBe(REVIEW_COPY.undoDiffering(TOTAL - 4));
  fireEvent.click(undoButton()!);
  expect(await screen.findByText(COPY.undoAllSummary(TOTAL - 4, 0))).toBeTruthy();
  expect(undoneOrdinals(undo.mock.calls)).toEqual(IDS.flatMap((_, ordinal) => OUTLIERS.includes(ordinal) ? [] : [ordinal]));
  for (const ordinal of OUTLIERS) expect(items.value[ordinal]).toEqual(item(ordinal, 'kept'));
});

it('is absent while the Kept section is still being checked', async () => {
  readCandidate.mockImplementation(async (_job: string, ordinal: number) => ordinal === TOTAL - 1 ? new Promise(() => undefined) : ({
    payloadDigest: candidates.digests.get(ordinal), candidate: { preview: candidates.pixels.get(ordinal) }, receipt: {},
  }));
  renderReview();
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceChecked(TOTAL - 1, TOTAL)));
  expect(undoButton()).toBeNull();
  expect(screen.queryByRole('button', { name: /That Differ$/ })).toBeNull();
  expect(undo).not.toHaveBeenCalled();
});

it('shows no button when nothing differs', async () => {
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, result()]));
  renderReview();
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceNone(TOTAL)));
  expect(undoButton()).toBeNull();
  expect(undo).not.toHaveBeenCalled();
});
