import { expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { checkCatalogue, createCatalogueWorker, createCatalogueWorkerPool } from './catalogueAnalysis';
import type { CatalogueRequest, CatalogueResponse } from './catalogueWorkerRequests';

const measurement = { width: 1000, height: 1000, brightness: 0.5, background: 0, clipped: null, busy: false,
  subjectReason: null, framing: null };
const project: LibraryProject = { id: 'catalogue', name: 'Catalogue', createdAt: 1, updatedAt: 1,
  documents: ['a', 'b', 'c'].map(id => ({ id, title: id, thumbnail: null, width: 1000, height: 1000, layerCount: 1,
    addedAt: 1, source: { kind: 'snapshot', tileDocumentId: id } })) };

it('stops at the next photo and resumes using completed measurements, then checks only a changed revision', async () => {
  const worker = { run: vi.fn().mockResolvedValue(measurement), close: vi.fn() };
  const controller = new AbortController();
  await expect(checkCatalogue(project, controller.signal, count => { if (count === 1) controller.abort(); }, worker)).rejects.toThrow();
  expect(worker.run).toHaveBeenCalledTimes(1);
  expect(worker.close).toHaveBeenCalledTimes(1);
  worker.run.mockClear();
  const progress = vi.fn();
  const { signal } = new AbortController();
  expect(await checkCatalogue(project, signal, progress, worker)).toEqual({ checked: 3, different: 0, findings: [] });
  expect(worker.run.mock.calls.map(([request]) => request.tileId)).toEqual(['b', 'c']);
  expect(progress.mock.calls).toEqual([[1, { checked: 1, different: 0, findings: [] }], [2], [3]]);

  worker.run.mockClear();
  const updated = { ...project, documents: project.documents.map(ref => ref.id === 'b' ? { ...ref, revisionAtAdd: 2 } : ref) };
  await checkCatalogue(updated, signal, progress, worker);
  expect(worker.run.mock.calls.map(([request]) => request.tileId)).toEqual(['b']);
});

it('keeps unreadable photos out of the match count and retries them on the next check', async () => {
  const worker = { run: vi.fn().mockResolvedValueOnce(null).mockResolvedValue(measurement), close: vi.fn() };
  const unreadable = { ...project, id: 'unreadable' };
  const { signal } = new AbortController();
  expect((await checkCatalogue(unreadable, signal, vi.fn(), worker)).checked).toBe(2);
  expect((await checkCatalogue(unreadable, signal, vi.fn(), worker)).checked).toBe(3);
  expect(worker.run).toHaveBeenCalledTimes(4);
});

it('reads one preview at a time and transfers its pixels into the photo worker', async () => {
  const postMessage = vi.fn();
  let respond: ((result: CatalogueResponse) => void) | undefined;
  vi.stubGlobal('Worker', class {
    onmessage: ((event: { data: CatalogueResponse }) => void) | null = null;
    terminate = vi.fn();
    postMessage(request: CatalogueRequest, transfer: Transferable[]) {
      postMessage(request, transfer);
      respond = data => this.onmessage?.({ data });
    }
  });
  const worker = createCatalogueWorker();
  try {
    const { signal } = new AbortController();
    const request: CatalogueRequest = { kind: 'preview', pixels: { width: 1, height: 1, data: new Uint8Array(4) } };
    const next = vi.fn(async () => null);
    const first = worker.run(async () => request, signal);
    const second = worker.run(next, signal);
    await vi.waitFor(() => expect(postMessage).toHaveBeenCalledExactlyOnceWith(request, [request.pixels.data.buffer]));
    expect(next).not.toHaveBeenCalled();
    respond?.(null);
    await expect(first).resolves.toBeNull();
    await expect(second).resolves.toBeNull();
    expect(next).toHaveBeenCalledOnce();
  } finally {
    worker.close();
    vi.unstubAllGlobals();
  }
});

function manyPhotos(id: string, count: number): LibraryProject {
  return { ...project, id, documents: Array.from({ length: count }, (_, i) => ({ ...project.documents[0], id: `p${i}`, title: `p${i}`,
    source: { kind: 'snapshot' as const, tileDocumentId: `p${i}` } })) };
}
const varied = (tileId: string) => ({ ...measurement, brightness: Number(tileId.slice(1)) % 7 === 0 ? 0.95 : 0.5, background: Number(tileId.slice(1)) % 5 });

it('measures up to the pool size at once with the same progress and findings as one worker, despite out-of-order completion', async () => {
  const photos = manyPhotos('pool-order', 40);
  const serial = { run: vi.fn(async (r: unknown) => varied((r as { tileId: string }).tileId)), close: vi.fn() };
  const serialProgress = vi.fn();
  const expected = await checkCatalogue(photos, new AbortController().signal, serialProgress, serial);

  const other = manyPhotos('pool-order-b', 40);
  let active = 0;
  let peak = 0;
  const pool = { size: 4, close: vi.fn(), run: vi.fn(async (r: unknown) => {
    const tileId = (r as { tileId: string }).tileId;
    active++; peak = Math.max(peak, active);
    await new Promise(resolve => setTimeout(resolve, 10 - (Number(tileId.slice(1)) % 4) * 3));
    active--;
    return varied(tileId);
  }) };
  const poolProgress = vi.fn();
  const actual = await checkCatalogue(other, new AbortController().signal, poolProgress, pool);
  expect(peak).toBeGreaterThanOrEqual(2);
  expect(peak).toBeLessThanOrEqual(8);
  expect(actual).toEqual(expected);
  expect(poolProgress.mock.calls).toEqual(serialProgress.mock.calls);
  expect(pool.close).toHaveBeenCalledTimes(1);
  expect(serial.run).toHaveBeenCalledTimes(40);
});

it('keeps idle workers fed past a slow photo at the head of the line', async () => {
  let active = 0;
  let peak = 0;
  let release = () => {};
  const gate = new Promise<void>(resolve => { release = resolve; });
  const pool = { size: 4, close: vi.fn(), run: vi.fn(async (r: unknown) => {
    const tileId = (r as { tileId: string }).tileId;
    active++; peak = Math.max(peak, active);
    if (tileId === 'p0') await gate; else await new Promise(resolve => setTimeout(resolve, 1));
    active--;
    return measurement;
  }) };
  const done = checkCatalogue(manyPhotos('pool-stall', 30), new AbortController().signal, vi.fn(), pool);
  await vi.waitFor(() => expect(pool.run.mock.calls.length).toBe(8));
  release();
  expect((await done).checked).toBe(30);
  expect(peak).toBeGreaterThan(4);
  expect(peak).toBeLessThanOrEqual(8);
});

it('never issues the same snapshot request twice in one run and a cached second run issues none', async () => {
  const dup = { ...manyPhotos('pool-dup', 3) };
  dup.documents = [dup.documents[0], { ...dup.documents[0] }, dup.documents[1]];
  const pool = { size: 4, close: vi.fn(), run: vi.fn(async () => measurement) };
  await checkCatalogue(dup, new AbortController().signal, vi.fn(), pool);
  expect(pool.run).toHaveBeenCalledTimes(2);
  pool.run.mockClear();
  await checkCatalogue(dup, new AbortController().signal, vi.fn(), pool);
  expect(pool.run).not.toHaveBeenCalled();
});

it('aborts mid-run: closes every worker and reports no later progress', async () => {
  const controller = new AbortController();
  const pool = { size: 4, close: vi.fn(), run: vi.fn(async () => { await new Promise(resolve => setTimeout(resolve, 2)); return measurement; }) };
  const progress = vi.fn((count: number) => { if (count === 3) controller.abort(); });
  await expect(checkCatalogue(manyPhotos('pool-abort', 20), controller.signal, progress, pool)).rejects.toThrow();
  await new Promise(resolve => setTimeout(resolve, 30));
  expect(progress).toHaveBeenCalledTimes(3);
  expect(pool.close).toHaveBeenCalledTimes(1);
  expect(pool.run.mock.calls.length).toBeLessThanOrEqual(11);
});

it('a timed-out photo is null on its own while the others complete', async () => {
  const pool = { size: 4, close: vi.fn(), run: vi.fn(async (r: unknown) => (r as { tileId: string }).tileId === 'p2' ? null : measurement) };
  const result = await checkCatalogue(manyPhotos('pool-timeout', 8), new AbortController().signal, vi.fn(), pool);
  expect(result.checked).toBe(7);
});

it('the real pool spreads requests over several workers and closes all of them', async () => {
  const instances: { terminate: ReturnType<typeof vi.fn>; posted: number }[] = [];
  vi.stubGlobal('Worker', class {
    onmessage: ((event: { data: CatalogueResponse }) => void) | null = null;
    terminate = vi.fn();
    posted = 0;
    constructor() { instances.push(this); }
    postMessage() { this.posted++; /* never answers */ }
  });
  const pool = createCatalogueWorkerPool(3);
  try {
    const controller = new AbortController();
    const runs = [1, 2, 3].map(() => pool.run({ kind: 'snapshot', tileId: 'x' }, controller.signal));
    await vi.waitFor(() => expect(instances.map(i => i.posted)).toEqual([1, 1, 1]));
    pool.close();
    await Promise.all(runs);
    expect(instances.every(i => i.terminate.mock.calls.length >= 1)).toBe(true);
  } finally { vi.unstubAllGlobals(); }
});
