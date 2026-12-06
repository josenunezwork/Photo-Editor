import { expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { checkCatalogue, createCatalogueWorker, createCataloguePool } from './catalogueAnalysis';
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

const many: LibraryProject = { ...project, id: 'many', documents: Array.from({ length: 12 }, (_, index) => ({
  id: `p${index}`, title: `p${index}`, thumbnail: null, width: 1000, height: 1000, layerCount: 1, addedAt: 1,
  source: { kind: 'snapshot' as const, tileDocumentId: `p${index}` } })) };

it('measures several photos at once but reports them strictly in project order', async () => {
  let active = 0, peak = 0;
  const worker = { size: 4, close: vi.fn(), run: vi.fn(async (request: unknown) => {
    active += 1; peak = Math.max(peak, active);
    const index = Number((request as { tileId: string }).tileId.slice(1));
    // Later photos finish first, so ordering has to be restored by the check.
    await new Promise(resolve => setTimeout(resolve, (12 - index) * 2));
    active -= 1;
    return { ...measurement, width: 1000 + index };
  }) };
  const counts: number[] = [];
  const { checked, different } = await checkCatalogue(many, new AbortController().signal, count => counts.push(count), worker);
  expect(peak).toBeGreaterThan(1);
  expect(peak).toBeLessThanOrEqual(4);
  expect(counts).toEqual(Array.from({ length: 12 }, (_, index) => index + 1));
  expect({ checked, different }).toEqual({ checked: 12, different: 0 });
  expect(worker.close).toHaveBeenCalledTimes(1);
});

it('gives the same findings whether one or four workers measure the set', async () => {
  const run = (size: number) => {
    const worker = { size, close: vi.fn(), run: vi.fn(async (request: unknown) => ({ ...measurement,
      brightness: (request as { tileId: string }).tileId === 'p3' ? 0.1 : 0.5 })) };
    return checkCatalogue({ ...many, id: `same-${size}` }, new AbortController().signal, vi.fn(), worker);
  };
  const serial = await run(1);
  expect(await run(4)).toEqual(serial);
  expect(serial.findings.map(finding => finding.kind)).toContain('dark');
});

it('terminates every pool worker when the check is cancelled', async () => {
  const terminate = vi.fn();
  vi.stubGlobal('Worker', class {
    onmessage: unknown = null; onerror: unknown = null; onmessageerror: unknown = null;
    terminate = terminate;
    postMessage() { /* never answers */ }
  });
  try {
    const controller = new AbortController();
    const pool = createCataloguePool(3);
    expect(pool.size).toBe(3);
    const check = checkCatalogue({ ...many, id: 'abort-pool' }, controller.signal, vi.fn(), pool);
    const settled = check.catch(error => error);
    await vi.waitFor(() => expect(terminate).not.toHaveBeenCalled());
    await new Promise(resolve => setTimeout(resolve, 20));
    controller.abort();
    expect(await settled).toBeInstanceOf(Error);
    expect(terminate).toHaveBeenCalledTimes(3);
  } finally { vi.unstubAllGlobals(); }
});
