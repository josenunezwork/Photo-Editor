// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { SubjectCutoutWorkerRequest } from './subjectCutoutWorkerClient';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: (() => void) | null = null;
  postMessage = vi.fn<(request: SubjectCutoutWorkerRequest, transfer?: Transferable[]) => void>();
  terminate = vi.fn();
  constructor() { FakeWorker.instances.push(this); }
  reply(index: number, body: object): void {
    this.onmessage!({ data: { id: this.postMessage.mock.calls[index]![0].id, ...body } } as MessageEvent);
  }
}
afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); FakeWorker.instances = []; });

const job = {
  sampleKey: 'photo:3:1024', docWidth: 4, docHeight: 2, docX: 1, docY: 1, documentId: 'photo',
  preferWholeSubject: false, excludePeople: false,
};
const pixels = () => ({ width: 2, height: 1, data: new Uint8Array(8).fill(9) });
const picked = { mask: Float32Array.of(0, 1, 1, 0, 0, 1, 1, 0), fellBack: false };

it('transfers the read pixels once and sends none for a second pick on the same revision', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPointObjectWorker, pointObjectSampleResident } = await import('./subjectCutoutWorkerClient');
  const read = vi.fn(pixels);
  const first = runPointObjectWorker(job, read, new AbortController().signal);
  const worker = FakeWorker.instances[0]!;
  const [request, transfer] = worker.postMessage.mock.calls[0]!;
  expect(request.kind === 'point-object' ? request.job.sample?.data.length : null).toBe(8);
  // The buffer moves to the worker instead of being copied.
  expect(transfer).toEqual([request.kind === 'point-object' ? request.job.sample!.data.buffer : null]);
  expect(pointObjectSampleResident(job.sampleKey)).toBe(true);
  worker.reply(0, { ok: true, kind: 'point-object', pick: picked });
  await expect(first).resolves.toBe(picked);

  const second = runPointObjectWorker({ ...job, docX: 3 }, read, new AbortController().signal);
  const [again, noTransfer] = worker.postMessage.mock.calls[1]!;
  expect(read).toHaveBeenCalledOnce();
  expect(again.kind === 'point-object' ? again.job.sample : 'wrong kind').toBeNull();
  expect(noTransfer).toBeUndefined();
  worker.reply(1, { ok: true, kind: 'point-object', pick: picked });
  await expect(second).resolves.toBe(picked);
  // A new revision is new pixels.
  expect(pointObjectSampleResident('photo:4:1024')).toBe(false);
});

it('sends the pixels again when the worker no longer holds them', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPointObjectWorker } = await import('./subjectCutoutWorkerClient');
  const read = vi.fn(pixels), signal = new AbortController().signal;
  const warm = runPointObjectWorker(job, read, signal);
  const worker = FakeWorker.instances[0]!;
  worker.reply(0, { ok: true, kind: 'point-object', pick: picked });
  await warm;
  const pick = runPointObjectWorker(job, read, signal);
  worker.reply(1, { ok: true, kind: 'point-object', pick: 'sample-missing' });
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(3));
  const resent = worker.postMessage.mock.calls[2]![0];
  expect(resent.kind === 'point-object' && resent.job.sample !== null).toBe(true);
  expect(read).toHaveBeenCalledTimes(2);
  worker.reply(2, { ok: true, kind: 'point-object', pick: picked });
  await expect(pick).resolves.toBe(picked);
});

it('a newer pick cancels the one in flight: the busy worker is stopped and the next pick starts fresh', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPointObjectWorker, pointObjectSampleResident } = await import('./subjectCutoutWorkerClient');
  const older = new AbortController();
  const first = runPointObjectWorker(job, pixels, older.signal);
  older.abort();
  await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  // Work that cannot poll a signal is stopped by ending the worker, and its pixels go with it.
  expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
  expect(pointObjectSampleResident(job.sampleKey)).toBe(false);
  const read = vi.fn(pixels);
  const newer = runPointObjectWorker(job, read, new AbortController().signal);
  expect(FakeWorker.instances).toHaveLength(2);
  expect(read).toHaveBeenCalledOnce();
  FakeWorker.instances[1]!.reply(0, { ok: true, kind: 'point-object', pick: picked });
  await expect(newer).resolves.toBe(picked);
});

it('a pick runs in its own worker, never queued behind a subject cutout', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPointObjectWorker, runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const source = { width: 2, height: 1, documentId: 'photo', rgba: new Uint8Array(8) };
  const cutout = runSubjectCutoutWorker(source, new AbortController().signal);
  const pick = runPointObjectWorker(job, pixels, new AbortController().signal);
  expect(FakeWorker.instances).toHaveLength(2);
  const [cutoutWorker, pickWorker] = FakeWorker.instances as [FakeWorker, FakeWorker];
  expect(cutoutWorker.postMessage.mock.calls.map(([request]) => request.kind)).toEqual(['cutout']);
  expect(pickWorker.postMessage.mock.calls.map(([request]) => request.kind)).toEqual(['point-object']);
  pickWorker.reply(0, { ok: true, kind: 'point-object', pick: picked });
  await expect(pick).resolves.toBe(picked);
  cutoutWorker.reply(0, { ok: true, result: null });
  await expect(cutout).resolves.toBeNull();
});

it('cancelling a pick beside a prepare only asks the worker to cancel it, so the matte keeps going', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { preparePointObjectWorker, runPointObjectWorker } = await import('./subjectCutoutWorkerClient');
  expect(preparePointObjectWorker(job, pixels)).toBe(true);
  const abort = new AbortController();
  const pick = runPointObjectWorker(job, pixels, abort.signal);
  const worker = FakeWorker.instances[0]!;
  abort.abort();
  await expect(pick).rejects.toMatchObject({ name: 'AbortError' });
  expect(worker.terminate).not.toHaveBeenCalled();
  expect(worker.postMessage).toHaveBeenLastCalledWith({ kind: 'cancel', id: 2 });
});

it('a prepare sends the pixels once; the first click on that revision sends none', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { preparePointObjectWorker, runPointObjectWorker } = await import('./subjectCutoutWorkerClient');
  const read = vi.fn(pixels);
  expect(preparePointObjectWorker(job, read)).toBe(true);
  expect(preparePointObjectWorker(job, read)).toBe(true);
  const worker = FakeWorker.instances[0]!;
  const [prepare, transfer] = worker.postMessage.mock.calls[0]!;
  expect(prepare.kind === 'point-object-prepare' ? prepare.job.sample?.data.length : null).toBe(8);
  expect(transfer).toEqual([prepare.kind === 'point-object-prepare' ? prepare.job.sample!.data.buffer : null]);
  const pick = runPointObjectWorker(job, read, new AbortController().signal);
  const [request] = worker.postMessage.mock.calls[1]!;
  expect(request.kind === 'point-object' ? request.job.sample : 'wrong kind').toBeNull();
  expect(read).toHaveBeenCalledOnce();
  worker.reply(1, { ok: true, kind: 'point-object', pick: picked });
  await expect(pick).resolves.toBe(picked);
  expect(preparePointObjectWorker({ ...job, sampleKey: 'photo:4:1024' }, () => null)).toBe(false);
});

it('resolves null without posting when no pixels can be read, and rejects when the worker fails', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPointObjectWorker } = await import('./subjectCutoutWorkerClient');
  await expect(runPointObjectWorker(job, () => null, new AbortController().signal)).resolves.toBeNull();
  const failing = runPointObjectWorker(job, pixels, new AbortController().signal);
  const worker = FakeWorker.instances[0]!;
  expect(worker.postMessage).toHaveBeenCalledOnce();
  worker.onerror!();
  await expect(failing).rejects.toThrow('subject-cutout-unavailable');
});
