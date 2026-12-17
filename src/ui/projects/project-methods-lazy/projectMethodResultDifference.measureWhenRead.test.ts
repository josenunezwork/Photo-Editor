// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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

// Visible rows are measured only while something reads the metrics (Most Different First in a section). With it off,
// loading previews copies and measures nothing; turning it on fills every row and ranks exactly as it does when it was
// on from the start.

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

/** Runs the real worker handler a task turn later; counts every posted task. */
const workers = { posted: 0 };
class FakeWorker {
  onmessage: ((event: MessageEvent<ResultMeasureReply>) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  postMessage(task: ResultMeasureTask, transfer: Transferable[]) {
    workers.posted++;
    const arrived = structuredClone(task, { transfer });
    setTimeout(() => {
      measured.inWorker = true;
      let reply: ResultMeasureReply;
      try { reply = measureResultTask(arrived); } finally { measured.inWorker = false; }
      this.onmessage?.({ data: structuredClone(reply) } as MessageEvent<ResultMeasureReply>);
    }, 0);
  }
  terminate() {}
}

const COUNT = 20;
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
const showAll = () => act(() => {
  const entries = Array.from(document.querySelectorAll('[data-project-method-result]')).map(target => ({ target, isIntersecting: true }) as unknown as IntersectionObserverEntry);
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
/** Copies taken of any preview buffer handed to the page (the visible measure copies before posting). */
const copies = { count: 0 };

function reset() {
  Object.assign(measured, { page: 0, worker: 0, inWorker: false });
  workers.posted = 0;
  copies.count = 0;
  viewport.observers = [];
  readCandidate.mockClear();
}

beforeEach(async () => {
  reset();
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
  // Two outliers: a darker backdrop and a product moved right.
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, ordinal === 4 ? result(205) : ordinal === 11 ? result(255, 90) : result()]));
  candidates.digests = new Map(IDS.map((id, ordinal) => [ordinal, `digest-${id}`]));
  readCandidate.mockReset().mockImplementation(async (_job: string, ordinal: number) => {
    const pixels = candidates.pixels.get(ordinal)!;
    const rgba = pixels.rgba.slice();
    const slice = rgba.slice.bind(rgba);
    rgba.slice = ((...args: Parameters<Uint8Array['slice']>) => { copies.count++; return slice(...args); }) as Uint8Array['slice'];
    return { payloadDigest: candidates.digests.get(ordinal), candidate: { preview: { ...pixels, rgba } }, receipt: {} };
  });
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  setJob(1);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const tileNames = () => Array.from(document.querySelectorAll<HTMLElement>('ul > [data-project-method-result]')).map(card => `Photo ${card.dataset.projectMethodResult}`);
const lines = () => Array.from(document.querySelectorAll('[data-project-method-difference]')).map(line => line.textContent);
const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
const tile = (id: string) => document.querySelector<HTMLElement>(`[data-project-method-result="${id}"]`)!;
const pinButton = (id: string) => within(tile(id)).getByRole('button', { name: /Reference$/ });
const turnOnMostDifferent = () => fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
const settle = () => act(async () => { await new Promise(resolve => setTimeout(resolve, 20)); });

async function openGrid() {
  await screen.findByRole('region', { name: COPY.readySection(COUNT) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tileNames()).toHaveLength(COUNT));
}
/** Scrolls all twenty into view and waits until every preview loaded. */
async function loadVisible() {
  showAll();
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-storefront-tile]')).toHaveLength(COUNT));
  await waitFor(() => expect(readCandidate.mock.calls.length).toBeGreaterThanOrEqual(COUNT));
  await waitFor(() => expect(document.body.textContent).not.toContain(COPY.loadingPreview));
  await settle();
}
const ranked = async () => {
  await waitFor(() => expect(status()).not.toMatch(/^Checked /));
  return { order: tileNames(), lines: lines(), status: status() };
};

/** Main's behaviour with the toggle on from the start (a reader active the whole time is unchanged by this lane). */
async function onFromStart(pin?: string) {
  renderReview();
  await openGrid();
  turnOnMostDifferent();
  await loadVisible();
  if (pin) fireEvent.click(pinButton(pin));
  return ranked();
}

it('with no reader, twenty visible previews send no measure task and copy no buffer; turning it on ranks as on-from-start', async () => {
  renderReview();
  await openGrid();
  await loadVisible();
  // Counter (rule 12): twenty previews were read and shown; none were copied, posted or measured.
  expect({ reads: readCandidate.mock.calls.length, copies: copies.count, posted: workers.posted, worker: measured.worker, page: measured.page })
    .toEqual({ reads: COUNT, copies: 0, posted: 0, worker: 0, page: 0 });
  turnOnMostDifferent();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(2, COUNT)));
  const late = await ranked();
  // The idle pass measured every row, in the worker, off the tile's buffers.
  expect({ worker: measured.worker, page: measured.page }).toEqual({ worker: COUNT, page: 0 });
  expect(late.order.slice(0, 2).sort()).toEqual(['Photo r04', 'Photo r11']);
  cleanup();
  reset();
  const early = await onFromStart();
  expect(measured.worker + measured.page).toBe(COUNT);
  expect(late).toEqual(early);
});

it('a pinned reference alone reads nothing; turning Most Different First on ranks against it as on-from-start', async () => {
  renderReview();
  await openGrid();
  await loadVisible();
  fireEvent.click(pinButton('r07'));
  await waitFor(() => expect(tileNames()[0]).toBe('Photo r07'));
  await settle();
  expect({ copies: copies.count, posted: workers.posted, worker: measured.worker, page: measured.page }).toEqual({ copies: 0, posted: 0, worker: 0, page: 0 });
  turnOnMostDifferent();
  const late = await ranked();
  expect(late.status).toBe(REVIEW_COPY.differenceFound(2, COUNT));
  expect(late.order[0]).toBe('Photo r07');
  // The pinned path ran: the lines are the reference's, not the set's.
  expect(late.lines).toContain(REVIEW_COPY.referenceDifferenceReason['backdrop:darker']);
  expect(measured.worker).toBe(COUNT);
  cleanup();
  reset();
  expect(await onFromStart('r07')).toEqual(late);
});
