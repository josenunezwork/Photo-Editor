// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { createElement } from 'react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { AutomationJobRecord } from '@/lib/automation/project/jobs/types';
import type { LibraryProject } from '@/lib/library/types';
import { useAutomationJobsStore } from '@/state/automationJobsStore';
import type { CanvasActions } from '@/ui/canvas/CanvasActionsContext';
import * as snapshots from '@/lib/library/projectDocuments';
import { sampleTestVersion } from '@/lib/automation/generalImage/methodSampleTestFixtures';
import { PROJECT_METHODS_COPY as COPY } from './projectMethodsCopy';
import { PROJECT_METHOD_REVIEW_COPY as REVIEW_COPY } from './projectMethodReviewCopy';
import { measureResultTask, type ResultMeasureReply, type ResultMeasureTask } from './projectMethodResultDifference';

// Turning Most Different First on after scrolling measures the rows whose previews are already loaded from the candidate
// pixels those reads returned (a copy), not from a second IndexedDB read. Rows nobody scrolled to are read as before.

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const candidates = vi.hoisted(() => ({ pixels: new Map<number, { width: number; height: number; rgba: Uint8Array }>(), digests: new Map<number, string>() }));
const readCandidate = vi.hoisted(() => vi.fn());
/** Every real set measure, on the page or inside the fake worker. */
const measured = vi.hoisted(() => ({ page: 0, worker: 0, inWorker: false }));
const ports = vi.hoisted(() => ({ estimatePublication: vi.fn(), checkRekeepSource: vi.fn(), rekeepCardState: vi.fn(), estimatePublications: vi.fn(async () => new Map()) }));
vi.mock('@/lib/automation/project/jobs/database', () => ({ automationJobsDatabase: {
  listItems: async () => ({ items: items.value, corruptCount: 0 }),
  readMethodCandidate: readCandidate,
  readProjectMethodMarkSetJson: async () => null,
} }));
vi.mock('@/lib/automation/generalImage/catalogueSetSummary', async importOriginal => {
  const actual = await importOriginal<typeof import('@/lib/automation/generalImage/catalogueSetSummary')>();
  return { ...actual, measureCatalogueSetRow: (input: Parameters<typeof actual.measureCatalogueSetRow>[0]) => {
    if (measured.inWorker) measured.worker++; else measured.page++;
    return actual.measureCatalogueSetRow(input);
  } };
});
vi.mock('@/lib/automation/project/jobs/projectMethodKeep', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/project/jobs/projectMethodKeep')>(),
  keepProjectMethodResults: vi.fn(),
  reconcileProjectMethodKeep: vi.fn(),
  reconcileProjectMethodUndo: vi.fn(),
}));
vi.mock('./projectMethodKeepHost', () => ({ projectMethodKeepPorts: () => ports, withBulkProjectMethodKeepPorts: (_: unknown, run: (given: unknown) => unknown) => run(ports), projectMethodRekeepCardState: ports.rekeepCardState }));
vi.mock('@/ui/automation/agentRun/generalImage/generalImageConnection', () => ({ generalImageConnection: {
  get: () => ({ phase: 'absent' }), subscribe: () => () => undefined,
} }));
const { ProjectMethodReview } = await import('./ProjectMethodReview');

/** Runs the real worker handler a task turn later; counts every posted task. `broken` fails it on the first task. */
const workers = { posted: 0, broken: false };
class FakeWorker {
  onmessage: ((event: MessageEvent<ResultMeasureReply>) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage(task: ResultMeasureTask, transfer: Transferable[]) {
    workers.posted++;
    const arrived = structuredClone(task, { transfer });
    setTimeout(() => {
      if (workers.broken) { this.onerror?.({ preventDefault() {} }); return; }
      measured.inWorker = true;
      let reply: ResultMeasureReply;
      try { reply = measureResultTask(arrived); } finally { measured.inWorker = false; }
      this.onmessage?.({ data: structuredClone(reply) } as MessageEvent<ResultMeasureReply>);
    }, 0);
  }
  terminate() {}
}

const COUNT = 40;
const SHOWN = 20;
const IDS = Array.from({ length: COUNT }, (_, i) => `r${String(i).padStart(2, '0')}`);
const EDGE = 160;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const ready = (ordinal: number) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: { payloadDigest: candidates.digests.get(ordinal) } });

/** A red product on a plain backdrop with a soft grey shadow under it; `bg` moves the backdrop, `left` the product. */
function result(bg = 255, left = 48): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(EDGE * EDGE * 4);
  for (let i = 0; i < EDGE * EDGE; i++) rgba.set([bg, bg, bg, 255], i * 4);
  const x0 = left; const x1 = x0 + 64; const y0 = 40; const y1 = 112;
  for (let y = y1; y < y1 + 8; y++) {
    const shade = Math.round(bg * (0.7 + 0.3 * (y - y1) / 8));
    for (let x = x0 + 2; x < x1 - 2; x++) rgba.set([shade, shade, shade, 255], (y * EDGE + x) * 4);
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([200, 40, 40, 255], (y * EDGE + x) * 4);
  return { width: EDGE, height: EDGE, rgba };
}

const viewport = { observers: [] as { callback: IntersectionObserverCallback }[] };
/** Scrolls the first twenty cards (ordinals 0-19) into view; the other twenty are never on screen. */
const showFirst = () => act(() => {
  const entries = IDS.slice(0, SHOWN).map(id => ({ target: document.querySelector(`[data-project-method-result="${id}"]`), isIntersecting: true }) as unknown as IntersectionObserverEntry);
  for (const observer of viewport.observers) observer.callback(entries, observer as unknown as IntersectionObserver);
});

function renderReview() {
  const footer = document.createElement('footer');
  document.body.append(footer);
  render(createElement(ProjectMethodReview, { actions: {} as CanvasActions, footerHost: footer, jobId: 'job', onDone: vi.fn(), project }));
}
let versionJson = '';
const setJob = (updatedAt: number) => useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt,
  plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });
/** Copies taken of a preview buffer a candidate read returned. */
const copies = { count: 0 };
/** Ordinals whose next read returns the candidate from before a re-run (the store has not caught up yet). */
const lagging = new Set<number>();
const stale = new Map<number, { pixels: { width: number; height: number; rgba: Uint8Array }; digest: string }>();

function reset() {
  Object.assign(measured, { page: 0, worker: 0, inWorker: false });
  Object.assign(workers, { posted: 0, broken: false });
  copies.count = 0;
  viewport.observers = [];
  lagging.clear();
  readCandidate.mockClear();
}

beforeEach(async () => {
  reset();
  stale.clear();
  vi.stubGlobal('IntersectionObserver', class {
    constructor(readonly callback: IntersectionObserverCallback) { viewport.observers.push(this); }
    observe() {}
    unobserve() {}
    disconnect() {}
  });
  vi.stubGlobal('Worker', FakeWorker);
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(10_000);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  // Two outliers: a darker backdrop on a row that will be on screen, a product moved right on one that never is.
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, ordinal === 4 ? result(205) : ordinal === 31 ? result(255, 90) : result()]));
  candidates.digests = new Map(IDS.map((id, ordinal) => [ordinal, `digest-${id}`]));
  readCandidate.mockReset().mockImplementation(async (_job: string, ordinal: number) => {
    const old = lagging.delete(ordinal) ? stale.get(ordinal) : undefined;
    const pixels = old?.pixels ?? candidates.pixels.get(ordinal)!;
    const rgba = pixels.rgba.slice();
    const slice = rgba.slice.bind(rgba);
    rgba.slice = ((...args: Parameters<Uint8Array['slice']>) => { copies.count++; return slice(...args); }) as Uint8Array['slice'];
    return { payloadDigest: old?.digest ?? candidates.digests.get(ordinal), candidate: { preview: { ...pixels, rgba } }, receipt: {} };
  });
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  setJob(1);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const tileNames = () => Array.from(document.querySelectorAll<HTMLElement>('ul > [data-project-method-result]')).map(card => `Photo ${card.dataset.projectMethodResult}`);
const lines = () => Array.from(document.querySelectorAll('[data-project-method-difference]')).map(line => line.textContent);
const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
const turnOnMostDifferent = () => fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });
const readsOf = (ordinal: number) => readCandidate.mock.calls.filter(call => call[1] === ordinal).length;

async function openGrid() {
  await screen.findByRole('region', { name: COPY.readySection(COUNT) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tileNames()).toHaveLength(COUNT));
}
/** Scrolls the first twenty into view and waits until their previews loaded. */
async function loadVisible() {
  showFirst();
  await waitFor(() => expect(readCandidate.mock.calls.length).toBeGreaterThanOrEqual(SHOWN));
  await waitFor(() => expect(document.body.textContent).not.toContain(COPY.loadingPreview));
  await settle();
}
/** Waits for "Checked N of M" to reach M, then records what the person sees. */
const ranked = async () => {
  await waitFor(() => expect(status()).not.toMatch(/^Checked /), { timeout: 4000 });
  return { order: tileNames(), lines: lines(), status: status() };
};

/** The toggle on from the start: every visible row measured by the visible pass, the rest read by the idle pass. */
async function onFromStart() {
  renderReview();
  await openGrid();
  turnOnMostDifferent();
  await loadVisible();
  return ranked();
}

it('turned on after scrolling, measures the twenty loaded previews without reading them again and ranks as on-from-start', async () => {
  renderReview();
  await openGrid();
  await loadVisible();
  expect({ reads: readCandidate.mock.calls.length, copies: copies.count, posted: workers.posted }).toEqual({ reads: SHOWN, copies: 0, posted: 0 });
  readCandidate.mockClear();
  turnOnMostDifferent();
  const late = await ranked();
  // Counter (rule 12): the idle pass read only the twenty rows nobody scrolled to; the twenty loaded ones were copied.
  expect({ reads: readCandidate.mock.calls.length, copies: copies.count, posted: workers.posted, worker: measured.worker, page: measured.page })
    .toEqual({ reads: COUNT - SHOWN, copies: SHOWN, posted: COUNT, worker: COUNT, page: 0 });
  expect(readCandidate.mock.calls.map(call => call[1] as number).sort((a, b) => a - b)).toEqual(Array.from({ length: COUNT - SHOWN }, (_, i) => SHOWN + i));
  expect(late.status).toBe(REVIEW_COPY.differenceFound(2, COUNT));
  expect(late.order.slice(0, 2).sort()).toEqual(['Photo r04', 'Photo r31']);
  cleanup();
  reset();
  expect(await onFromStart()).toEqual(late);
});

it('reads a re-run row from IndexedDB instead of measuring the preview loaded before the re-run', async () => {
  // r04 starts like the rest; a re-run makes it the darker outlier.
  candidates.pixels.set(4, result());
  renderReview();
  await openGrid();
  await loadVisible();
  stale.set(4, { pixels: candidates.pixels.get(4)!, digest: candidates.digests.get(4)! });
  candidates.pixels.set(4, result(205));
  candidates.digests.set(4, 'digest-r04-rerun');
  // The visible reload still sees the old record, so only the pre-re-run preview could be measured from memory.
  lagging.add(4);
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  act(() => setJob(2));
  await waitFor(() => expect(readsOf(4)).toBe(2));
  await settle();
  readCandidate.mockClear();
  copies.count = 0;
  turnOnMostDifferent();
  const late = await ranked();
  // The re-run row was read again and measured from its new pixels; the other nineteen loaded rows were copied.
  expect({ r04: readsOf(4), copies: copies.count }).toEqual({ r04: 1, copies: SHOWN - 1 });
  expect(late.status).toBe(REVIEW_COPY.differenceFound(2, COUNT));
  expect(late.order.slice(0, 2).sort()).toEqual(['Photo r04', 'Photo r31']);
  expect(late.lines).toContain(REVIEW_COPY.differenceReason['backdrop:darker']);
});

it('a failed worker falls back to measuring on the page, as on main, and still checks all forty', async () => {
  renderReview();
  await openGrid();
  await loadVisible();
  workers.broken = true;
  turnOnMostDifferent();
  const late = await ranked();
  expect(late.status).toBe(REVIEW_COPY.differenceFound(2, COUNT));
  expect(measured.page).toBe(COUNT);
  expect(late.order.slice(0, 2).sort()).toEqual(['Photo r04', 'Photo r31']);
  cleanup();
  reset();
  expect(await onFromStart()).toEqual(late);
});
