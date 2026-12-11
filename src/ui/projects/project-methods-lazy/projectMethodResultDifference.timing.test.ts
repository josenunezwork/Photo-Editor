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
import {
  measureResult, measureResultTask, rankResults, startResultMeasureWorker,
  type ResultMeasureReply, type ResultMeasureTask, type ResultPixels,
} from './projectMethodResultDifference';

// Most Different First measures each row off the page when a worker can run: a 2048-3000 px result takes 15-30 ms
// (p50) to scale and measure, and the bench (scripts/bench/resultDifference/measure.ts) saw single rows past 50 ms.

vi.mock('@/automationRuntime/automationJobCoordinatorStore', () => ({
  useAutomationJobCoordinator: () => ({ requestJobControl: vi.fn() }),
}));
const items = vi.hoisted(() => ({ value: [] as unknown[] }));
const candidates = vi.hoisted(() => ({ pixels: new Map<number, { width: number; height: number; rgba: Uint8Array }>(), digests: new Map<number, string>() }));
const readCandidate = vi.hoisted(() => vi.fn());
/** Where each real set measure ran: on the page, or inside the fake worker's message handler. */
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

/** Runs the real worker handler (`measureResultTask`) after a task turn, cloning and transferring like a real worker. */
const workers = { created: 0, terminated: 0, failOnPost: false, posted: 0 };
class FakeWorker {
  onmessage: ((event: MessageEvent<ResultMeasureReply>) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() { workers.created++; }
  postMessage(task: ResultMeasureTask, transfer: Transferable[]) {
    workers.posted++;
    const arrived = structuredClone(task, { transfer });
    setTimeout(() => {
      if (workers.failOnPost) { this.onerror?.({ preventDefault() {} }); return; }
      measured.inWorker = true;
      let reply: ResultMeasureReply;
      try { reply = measureResultTask(arrived); } finally { measured.inWorker = false; }
      this.onmessage?.({ data: structuredClone(reply) } as MessageEvent<ResultMeasureReply>);
    }, 0);
  }
  terminate() { workers.terminated++; }
}

const IDS = ['a', 'b', 'c', 'd', 'e', 'f'];
const EDGE = 160;
const project = { id: 'p', name: 'P', createdAt: 1, updatedAt: 1, documents: IDS.map(id => ({ id, title: `Photo ${id}`, width: 10, height: 10,
  layerCount: 1, thumbnail: null, addedAt: 1, source: { kind: 'snapshot', tileDocumentId: `t-${id}` } })) } as LibraryProject;
const ready = (ordinal: number) => ({ jobId: 'job', ordinal, attachmentId: `m:${ordinal}`, documentRefId: IDS[ordinal],
  status: 'succeeded', startedAt: 1, endedAt: 2, exportCount: 0, skipReason: null, methodResult: { payloadDigest: candidates.digests.get(ordinal) } });

/** A red product on a plain backdrop with a soft grey shadow under it; `bg` moves the backdrop, `left` the product. */
function result(bg = 255, left = 48, edge = EDGE): { width: number; height: number; rgba: Uint8Array } {
  const rgba = new Uint8Array(edge * edge * 4);
  const s = edge / EDGE;
  for (let i = 0; i < edge * edge; i++) rgba.set([bg, bg, bg, 255], i * 4);
  const x0 = Math.round(left * s); const x1 = x0 + Math.round(64 * s); const y0 = Math.round(40 * s); const y1 = Math.round(112 * s);
  for (let y = y1; y < y1 + Math.round(8 * s); y++) {
    const shade = Math.round(bg * (0.7 + 0.3 * (y - y1) / (8 * s)));
    for (let x = x0 + 2; x < x1 - 2; x++) rgba.set([shade, shade, shade, 255], (y * edge + x) * 4);
  }
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) rgba.set([200, 40, 40, 255], (y * edge + x) * 4);
  return { width: edge, height: edge, rgba };
}

function renderReview() {
  const footer = document.createElement('footer');
  document.body.append(footer);
  const view = render(createElement(ProjectMethodReview, { actions: {} as CanvasActions, footerHost: footer, jobId: 'job', onDone: vi.fn(), project }));
  return { footer: within(footer), unmount: view.unmount };
}

let versionJson = '';
const setJob = (updatedAt: number) => useAutomationJobsStore.setState({ jobs: [{ id: 'job', status: 'succeeded', lease: null, updatedAt,
  plan: { projectMethod: { versionJson, targets: IDS.map(documentRefId => ({ documentRefId })) } } } as unknown as AutomationJobRecord] });

beforeEach(async () => {
  Object.assign(measured, { page: 0, worker: 0, inWorker: false });
  Object.assign(workers, { created: 0, terminated: 0, failOnPost: false, posted: 0 });
  vi.stubGlobal('IntersectionObserver', class { observe() {} unobserve() {} disconnect() {} });
  vi.stubGlobal('Worker', FakeWorker);
  versionJson = JSON.stringify(await sampleTestVersion());
  vi.spyOn(snapshots, 'projectSnapshotStorageHeadroom').mockResolvedValue(10_000);
  ports.estimatePublication.mockReset().mockResolvedValue(40);
  ports.checkRekeepSource.mockReset().mockResolvedValue(null);
  ports.rekeepCardState.mockReset().mockReturnValue(null);
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, ordinal === 4 ? result(205) : result()]));
  candidates.digests = new Map(IDS.map((id, ordinal) => [ordinal, `digest-${id}`]));
  // Each read is a fresh record, as storage decodes one per read: the worker may take its buffer.
  readCandidate.mockReset().mockImplementation(async (_job: string, ordinal: number) => {
    const pixels = candidates.pixels.get(ordinal)!;
    return { payloadDigest: candidates.digests.get(ordinal), candidate: { preview: { ...pixels, rgba: pixels.rgba.slice() } }, receipt: {} };
  });
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  setJob(1);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const tileNames = () => Array.from(document.querySelectorAll<HTMLElement>('[data-project-method-result]')).map(card => `Photo ${card.dataset.projectMethodResult}`);
const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
async function turnOn() {
  await screen.findByRole('region', { name: COPY.readySection(6) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tileNames()).toHaveLength(6));
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
}

it('measures every row in the worker, never on the page, ranks the same, and closes the worker on unmount', async () => {
  const { unmount } = renderReview();
  await turnOn();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f']);
  expect({ created: workers.created, posted: workers.posted, worker: measured.worker, page: measured.page }).toEqual({ created: 1, posted: 6, worker: 6, page: 0 });
  act(() => unmount());
  expect(workers.terminated).toBe(1);
});

it('measures on the page and still ranks when no worker can start', async () => {
  vi.stubGlobal('Worker', class { constructor() { throw new Error('no module workers'); } });
  renderReview();
  await turnOn();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f']);
  expect({ worker: measured.worker, page: measured.page }).toEqual({ worker: 0, page: 6 });
});

it('falls back to the page when the worker fails after it started, and still ranks every row', async () => {
  workers.failOnPost = true;
  renderReview();
  await turnOn();
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f']);
  // One row went to the failed worker and was read again; the worker was never made a second time.
  expect({ created: workers.created, posted: workers.posted, worker: measured.worker, page: measured.page }).toEqual({ created: 1, posted: 1, worker: 0, page: 6 });
  expect(readCandidate).toHaveBeenCalledTimes(7);
});

it('gives the same metrics and ranking through the worker as on the page for 20 rows', async () => {
  const rows: ResultPixels[] = Array.from({ length: 20 }, (_, i) => i === 7 ? result(200, 48, 640) : i === 13 ? result(255, 90, 900) : result(255, 48 + (i % 3), 480 + 40 * (i % 5)));
  const onPage = rows.map((pixels, i) => measureResult(`r${i}`, pixels));
  const client = startResultMeasureWorker(() => new FakeWorker() as unknown as Worker)!;
  const offPage = await Promise.all(rows.map((pixels, i) => client.measure(`r${i}`, { ...pixels, rgba: pixels.rgba.slice() })));
  expect(client.measured).toBe(20);
  expect(measured.worker).toBe(20);
  expect(offPage).toEqual(onPage);
  expect(onPage.every(metrics => metrics !== null)).toBe(true);
  const rank = (metrics: typeof onPage) => { const r = rankResults(metrics.map((m, key) => ({ key, metrics: m }))); return { order: r.order, flagged: r.flagged, results: [...r.results] }; };
  expect(rank(offPage)).toEqual(rank(onPage));
  expect(rank(onPage).flagged).toBeGreaterThan(0);
  client.dispose();
  await expect(client.measure('late', rows[0]!)).rejects.toThrow();
});

it('transfers only a copy when the pixels are a view into a larger buffer', async () => {
  const pixels = result();
  const shared = new Uint8Array(pixels.rgba.length + 64);
  shared.set(pixels.rgba, 64);
  const view = shared.subarray(64);
  const client = startResultMeasureWorker(() => new FakeWorker() as unknown as Worker)!;
  expect(await client.measure('v', { ...pixels, rgba: view })).toEqual(measureResult('v', pixels));
  expect(shared.byteLength).toBe(pixels.rgba.length + 64);
  client.dispose();
});

it('the worker handler answers a short buffer as not comparable', () => {
  expect(measureResultTask({ id: 3, rowId: 'x', width: 4, height: 4, rgba: new Uint8Array(8) })).toEqual({ id: 3, metrics: null });
});
