import { expect, it, vi } from 'vitest';
import type { LibraryProject } from '@/lib/library/types';
import { checkCatalogue, createCatalogueWorker } from './catalogueAnalysis';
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
