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
import {
  measureResultTask, ProjectMethodResultMetrics, rankResults, startResultMeasureWorker,
  type ResultMeasureReply, type ResultMeasureTask, type ResultPixels,
} from './projectMethodResultDifference';

// Rows whose previews load near the viewport are measured off the page too, with a copy of the preview pixels: the
// tile keeps its own buffer.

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

/** Runs the real worker handler after a task turn, cloning and transferring like a real worker; keeps each posted buffer. */
const workers = { created: 0, failOnPost: false, posted: [] as ArrayBufferLike[] };
class FakeWorker {
  onmessage: ((event: MessageEvent<ResultMeasureReply>) => void) | null = null;
  onerror: ((event: { preventDefault(): void }) => void) | null = null;
  onmessageerror: (() => void) | null = null;
  constructor() { workers.created++; }
  postMessage(task: ResultMeasureTask, transfer: Transferable[]) {
    workers.posted.push(task.rgba.buffer);
    const arrived = structuredClone(task, { transfer });
    setTimeout(() => {
      if (workers.failOnPost) { this.onerror?.({ preventDefault() {} }); return; }
      measured.inWorker = true;
      let reply: ResultMeasureReply;
      try { reply = measureResultTask(arrived); } finally { measured.inWorker = false; }
      this.onmessage?.({ data: structuredClone(reply) } as MessageEvent<ResultMeasureReply>);
    }, 0);
  }
  terminate() {}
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

const viewport = { observers: [] as { callback: IntersectionObserverCallback }[] };
/** Scrolls every card into view. */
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
/** Every preview handed to the page, so the test can check no posted buffer is one of them. */
let previews: { width: number; height: number; rgba: Uint8Array }[] = [];

beforeEach(async () => {
  Object.assign(measured, { page: 0, worker: 0, inWorker: false });
  Object.assign(workers, { created: 0, failOnPost: false, posted: [] });
  previews = [];
  viewport.observers = [];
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
  candidates.pixels = new Map(IDS.map((_, ordinal) => [ordinal, ordinal === 4 ? result(205) : result()]));
  candidates.digests = new Map(IDS.map((id, ordinal) => [ordinal, `digest-${id}`]));
  readCandidate.mockReset().mockImplementation(async (_job: string, ordinal: number) => {
    const pixels = candidates.pixels.get(ordinal)!;
    const preview = { ...pixels, rgba: pixels.rgba.slice() };
    previews.push(preview);
    return { payloadDigest: candidates.digests.get(ordinal), candidate: { preview }, receipt: {} };
  });
  items.value = IDS.map((_, ordinal) => ready(ordinal));
  setJob(1);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); document.querySelectorAll('footer').forEach(footer => footer.remove()); vi.restoreAllMocks(); useAutomationJobsStore.setState({ jobs: [] }); });

const tileNames = () => Array.from(document.querySelectorAll<HTMLElement>('[data-project-method-result]')).map(card => `Photo ${card.dataset.projectMethodResult}`);
const status = () => document.querySelector('[data-project-method-difference-status]')?.textContent;
const turnOnMostDifferent = () => fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.mostDifferentFirst }));
/** Scrolls all six into view and waits until every visible preview loaded. */
async function loadVisible() {
  await screen.findByRole('region', { name: COPY.readySection(6) });
  fireEvent.click(screen.getByRole('button', { name: REVIEW_COPY.storefrontGrid }));
  await waitFor(() => expect(tileNames()).toHaveLength(6));
  // Visible rows are measured only while Most Different First reads them.
  turnOnMostDifferent();
  showAll();
  await waitFor(() => expect(document.querySelectorAll('[data-project-method-storefront-tile]')).toHaveLength(6));
  await waitFor(() => expect(readCandidate).toHaveBeenCalledTimes(6));
}
const RANKED = ['Photo e', 'Photo a', 'Photo b', 'Photo c', 'Photo d', 'Photo f'];

it('sends one task per visible row with a copied buffer, never measures on the page, and ranks as main', async () => {
  renderReview();
  await loadVisible();
  await waitFor(() => expect(measured.worker).toBe(6));
  // Counter (rule 12): six visible rows went through the worker, none were measured on the page.
  expect({ created: workers.created, posted: workers.posted.length, worker: measured.worker, page: measured.page }).toEqual({ created: 1, posted: 6, worker: 6, page: 0 });
  // Identity: no posted buffer is a preview's, and every preview still holds its pixels.
  for (const buffer of workers.posted) expect(previews.some(preview => preview.rgba.buffer === buffer)).toBe(false);
  for (const preview of previews) expect(preview.rgba.byteLength).toBe(EDGE * EDGE * 4);
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(RANKED);
  // The idle pass found nothing left to read or measure.
  expect({ reads: readCandidate.mock.calls.length, posted: workers.posted.length, page: measured.page }).toEqual({ reads: 6, posted: 6, page: 0 });
});

it('measures visible rows on the page when no worker can start, and ranks as main', async () => {
  vi.stubGlobal('Worker', class { constructor() { throw new Error('no module workers'); } });
  renderReview();
  await loadVisible();
  await waitFor(() => expect(measured.page).toBe(6));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(RANKED);
  expect({ worker: measured.worker, page: measured.page, reads: readCandidate.mock.calls.length }).toEqual({ worker: 0, page: 6, reads: 6 });
});

it('falls back to the page when the worker fails, without reading the row again', async () => {
  workers.failOnPost = true;
  renderReview();
  await loadVisible();
  await waitFor(() => expect(measured.page).toBe(6));
  await waitFor(() => expect(status()).toBe(REVIEW_COPY.differenceFound(1, 6)));
  expect(tileNames()).toEqual(RANKED);
  expect({ created: workers.created, worker: measured.worker, page: measured.page, reads: readCandidate.mock.calls.length }).toEqual({ created: 1, worker: 0, page: 6, reads: 6 });
});

it('records the same metrics from worker replies as the in-thread measure on 20 rows', async () => {
  const rows: ResultPixels[] = Array.from({ length: 20 }, (_, i) => i === 7 ? result(200, 48, 640) : i === 13 ? result(255, 90, 900) : result(255, 48 + (i % 3), 480 + 40 * (i % 5)));
  const keys = rows.map((_, i) => ({ ordinal: i, documentRefId: `r${i}`, candidateDigest: `d${i}` }));
  const onPage = new ProjectMethodResultMetrics();
  keys.forEach((key, i) => onPage.fill(key, rows[i]!));
  const pageMeasures = measured.page;
  const client = startResultMeasureWorker(() => new FakeWorker() as unknown as Worker)!;
  const offPage = new ProjectMethodResultMetrics();
  const stored = await Promise.all(keys.map((key, i) => offPage.fillVisible(key, rows[i]!, client)));
  expect(stored).toEqual(rows.map(() => true));
  // Counter (rule 12): twenty rows measured through the worker, none on the page.
  expect({ client: client.measured, worker: measured.worker, page: measured.page - pageMeasures }).toEqual({ client: 20, worker: 20, page: 0 });
  for (const buffer of workers.posted) expect(rows.some(row => row.rgba.buffer === buffer)).toBe(false);
  expect(keys.map(key => offPage.get(key))).toEqual(keys.map(key => onPage.get(key)));
  expect(keys.every(key => onPage.get(key))).toBe(true);
  const rank = (metrics: ProjectMethodResultMetrics) => { const r = rankResults(keys.map(key => ({ key: key.ordinal, metrics: metrics.get(key) }))); return { order: r.order, flagged: r.flagged, results: [...r.results] }; };
  expect(rank(offPage)).toEqual(rank(onPage));
  expect(rank(onPage).flagged).toBeGreaterThan(0);
  client.dispose();
});

it('a row in flight is not needed again, and a second visible load does not send it twice', async () => {
  const client = startResultMeasureWorker(() => new FakeWorker() as unknown as Worker)!;
  const metrics = new ProjectMethodResultMetrics();
  const key = { ordinal: 0, documentRefId: 'a', candidateDigest: 'd' };
  const first = metrics.fillVisible(key, result(), client);
  expect(metrics.needs(key)).toBe(false);
  expect(metrics.get(key)).toBeUndefined();
  expect(metrics.fillVisible(key, result(), client)).toBe(false);
  expect(await first).toBe(true);
  expect(workers.posted).toHaveLength(1);
  expect(metrics.get(key)).toBeTruthy();
  client.dispose();
});
