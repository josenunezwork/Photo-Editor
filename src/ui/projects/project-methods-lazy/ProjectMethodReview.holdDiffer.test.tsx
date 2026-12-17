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
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

const TOTAL = 40;
const OUTLIERS = [3, 11, 22, 35];
const IDS = Array.from({ length: TOTAL }, (_, ordinal) => `p${String(ordinal).padStart(2, '0')}`);
const EDGE = 160;
const HOLD_KEY = 'gimpshop.projectMethodReview.holds.v1:p:1';
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const ready = (ordinal: number) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: { payloadDigest: candidates.digests.get(ordinal) } });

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
  render(<ProjectMethodReview actions={{} as CanvasActions} footerHost={footer} jobId="job" onDone={vi.fn()} project={project} />);
  return within(footer);
}

let versionJson = '';
beforeEach(async () => {
  localStorage.removeItem(HOLD_KEY);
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
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt: 1,
    plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); keep.mockReset(); localStorage.removeItem(HOLD_KEY); useAutomationJobsStore.setState({ jobs: [] }); });

const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
const holdButton = () => document.querySelector<HTMLButtonElement>('[data-project-method-hold-differing]');
const savedHolds = () => {
  const saved = localStorage.getItem(HOLD_KEY);
  return saved ? [...(JSON.parse(saved) as { jobs: { job: { ordinal: number; documentRefId: string }[] } }).jobs.job].sort((a, b) => a.ordinal - b.ordinal) : [];
};
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-method-result="${id}"]`)!;
/** Presses a card's own Hold button (what H does on that card). */
async function pressHold(ordinal: number) {
  showAll();
  fireEvent.click(await within(tile(IDS[ordinal]!)).findByRole('button', { name: REVIEW_COPY.hold }));
}

async function mostDifferentFirst() {
  fireEvent.click(await screen.findByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
}

it('holds exactly the four that differ, the same records as H on each, and Keep All Ready keeps the other 36', async () => {
  // Reference run: H (the Hold button) on each outlier, one at a time.
  renderReview();
  await screen.findByRole('region', { name: COPY.readySection(TOTAL) });
  for (const ordinal of OUTLIERS) await pressHold(ordinal);
  const manual = savedHolds();
  expect(manual.map(record => record.ordinal)).toEqual(OUTLIERS);
  cleanup();
  document.querySelectorAll('footer').forEach(footer => footer.remove());
  localStorage.removeItem(HOLD_KEY);
  holdWrites.calls = [];

  const footer = renderReview();
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(4, TOTAL)));
  const button = holdButton()!;
  expect(button.textContent).toBe(REVIEW_COPY.holdDiffering(4));
  expect(button.tagName).toBe('BUTTON');
  expect(button.tabIndex).toBe(0);
  expect(holdWrites.calls).toEqual([]);
  fireEvent.click(button);
  // changeHold reached once per flagged unheld tile, and never otherwise.
  expect(holdWrites.calls.map(call => call.ordinal).sort((a, b) => a - b)).toEqual(OUTLIERS);
  expect(holdWrites.calls.every(call => call.on)).toBe(true);
  expect(savedHolds()).toEqual(manual);
  expect(keep).not.toHaveBeenCalled();
  // Nothing left to hold: the button goes away and the status still names the four.
  await waitFor(() => expect(holdButton()).toBeNull());
  expect(status()).toBe(REVIEW_COPY.differenceFound(4, TOTAL));

  keep.mockResolvedValueOnce([]);
  const keepAll = await footer.findByRole('button', { name: COPY.keepPassing(TOTAL - 4) });
  await waitFor(() => expect((keepAll as HTMLButtonElement).disabled).toBe(false));
  fireEvent.click(keepAll);
  await waitFor(() => expect(keep).toHaveBeenCalledTimes(1));
  expect(keep.mock.calls[0]?.[1]).toEqual(IDS.flatMap((_, ordinal) => OUTLIERS.includes(ordinal) ? [] : [ordinal]));
});

it('never toggles an already-held flagged tile off', async () => {
  renderReview();
  await screen.findByRole('region', { name: COPY.readySection(TOTAL) });
  await pressHold(11);
  holdWrites.calls = [];
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(4, TOTAL)));
  expect(holdButton()!.textContent).toBe(REVIEW_COPY.holdDiffering(3));
  fireEvent.click(holdButton()!);
  expect(holdWrites.calls.map(call => call.ordinal).sort((a, b) => a - b)).toEqual([3, 22, 35]);
  expect(holdWrites.calls.every(call => call.on)).toBe(true);
  expect(savedHolds().map(record => record.ordinal)).toEqual(OUTLIERS);
});

it('with a pinned reference, holds the tiles flagged against the pin', async () => {
  renderReview();
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(4, TOTAL)));
  showAll();
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-storefront-tile]')).toHaveLength(TOTAL));
  // Pinned on a dark one: the 36 light ones differ from it; the other dark ones and the pin do not.
  fireEvent.click(within(tile(IDS[3]!)).getByRole('button', { name: /Reference$/ }));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(TOTAL - 4, TOTAL)));
  fireEvent.click(holdButton()!);
  const light = IDS.flatMap((_, ordinal) => OUTLIERS.includes(ordinal) ? [] : [ordinal]);
  expect(holdWrites.calls.map(call => call.ordinal).sort((a, b) => a - b)).toEqual(light);
  expect(savedHolds().map(record => record.ordinal)).toEqual(light);
  expect(keep).not.toHaveBeenCalled();
});

it('is absent while the section is still being checked', async () => {
  // One result never arrives, so the section stays at Checked 39 of 40.
  readCandidate.mockImplementation(async (_job: string, ordinal: number) => ordinal === TOTAL - 1 ? new Promise(() => undefined) : ({
    payloadDigest: candidates.digests.get(ordinal), candidate: { preview: candidates.pixels.get(ordinal) }, receipt: {},
  }));
  renderReview();
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceChecked(TOTAL - 1, TOTAL)));
  expect(holdButton()).toBeNull();
  expect(screen.queryByRole('button', { name: /That Differ$/ })).toBeNull();
  expect(holdWrites.calls).toEqual([]);
});

it('shows no button when nothing differs', async () => {
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, result()]));
  renderReview();
  await mostDifferentFirst();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceNone(TOTAL)));
  expect(holdButton()).toBeNull();
  expect(holdWrites.calls).toEqual([]);
});
