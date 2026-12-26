// @vitest-environment jsdom
import { afterEach, expect, it, vi } from 'vitest';
import type { SubjectCutoutWorkerRequest } from './subjectCutoutWorkerClient';

class FakeWorker {
  static instances: FakeWorker[] = [];
  onmessage: ((event: MessageEvent) => void) | null = null;
  onerror: ((event?: { message: string }) => void) | null = null;
  postMessage = vi.fn<(request: SubjectCutoutWorkerRequest) => void>();
  terminate = vi.fn();
  constructor() { FakeWorker.instances.push(this); }
}
afterEach(() => {
  vi.useRealTimers();
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  vi.unstubAllGlobals();
  vi.resetModules();
  FakeWorker.instances = [];
});
it('retains one worker from model warm-up into inference, using only a same-origin asset URL', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const signal = new AbortController().signal, warm = runSubjectCutoutWorker(null, signal), worker = FakeWorker.instances[0]!;
  const request = worker.postMessage.mock.calls[0]![0];
  expect(new URL(request.wasmUrl).origin).toBe(location.origin);
  worker.onmessage!({ data: { id: request.id, ok: true, result: null } } as MessageEvent);
  await warm;
  const source = { width: 2, height: 2, documentId: 'photo', rgba: new Uint8Array(16), renderer: () => undefined };
  const inference = runSubjectCutoutWorker(source, signal), next = worker.postMessage.mock.calls[1]![0];
  expect(next.kind === 'cutout' ? Object.keys(next.source).sort() : []).toEqual(['documentId', 'height', 'rgba', 'width']); expect(FakeWorker.instances).toHaveLength(1);
  const result = { alpha: Uint8Array.of(0, 255, 0, 0), method: 'portrait' };
  worker.onmessage!({ data: { id: next.id, ok: true, result } } as MessageEvent);
  await expect(inference).resolves.toBe(result); expect(worker.terminate).not.toHaveBeenCalled();
});
it('terminates an unobserved warm-up immediately on input and creates a fresh worker for a click', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const abort = new AbortController(), warm = runSubjectCutoutWorker(null, abort.signal);
  abort.abort(); await expect(warm).rejects.toMatchObject({ name: 'AbortError' });
  expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalledOnce();
  const nextAbort = new AbortController(), next = runSubjectCutoutWorker(null, nextAbort.signal);
  expect(FakeWorker.instances).toHaveLength(2); nextAbort.abort(); await expect(next).rejects.toMatchObject({ name: 'AbortError' });
});
it('cancels only the idle request when a foreground caller still needs the worker', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const idleAbort = new AbortController(), foregroundAbort = new AbortController();
  const warm = runSubjectCutoutWorker(null, idleAbort.signal), foreground = runSubjectCutoutWorker(null, foregroundAbort.signal);
  const worker = FakeWorker.instances[0]!;
  idleAbort.abort(); await expect(warm).rejects.toMatchObject({ name: 'AbortError' });
  expect(worker.terminate).not.toHaveBeenCalled(); expect(worker.postMessage).toHaveBeenLastCalledWith({ kind: 'cancel', id: 1 });
  foregroundAbort.abort(); await expect(foreground).rejects.toMatchObject({ name: 'AbortError' });
});

it('ignores an obsolete worker error after cancellation replaces that worker', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const abort = new AbortController(), first = runSubjectCutoutWorker(null, abort.signal), old = FakeWorker.instances[0]!;
  abort.abort(); await expect(first).rejects.toMatchObject({ name: 'AbortError' });
  const replacement = runSubjectCutoutWorker(null, new AbortController().signal), live = FakeWorker.instances[1]!;
  old.onerror!(); expect(live.terminate).not.toHaveBeenCalled();
  live.onmessage!({ data: { id: live.postMessage.mock.calls[0]![0].id, ok: true, result: null } } as MessageEvent);
  await expect(replacement).resolves.toBeNull();
});


it('delivers overlapping same-document refusals to their own request callbacks without a document mailbox', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const local = await import('@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal');
  expect('takeSubjectCutoutRefusalReason' in local).toBe(false);
  const source = { width: 2, height: 2, documentId: 'shared-photo', rgba: new Uint8Array(16) };
  const askReason = vi.fn(), selectReason = vi.fn(), signal = new AbortController().signal;
  const ask = runSubjectCutoutWorker(source, signal, undefined, askReason);
  const select = runSubjectCutoutWorker(source, signal, undefined, selectReason);
  const worker = FakeWorker.instances[0]!;
  const [askRequest, selectRequest] = worker.postMessage.mock.calls.map(call => call[0]);
  worker.onmessage!({ data: { id: selectRequest!.id, ok: true, result: null, refusalReason: null } } as MessageEvent);
  worker.onmessage!({ data: { id: askRequest!.id, ok: true, result: null, refusalReason: 'more-than-one-product' } } as MessageEvent);
  await Promise.all([ask, select]);
  expect(askReason).toHaveBeenCalledExactlyOnceWith('more-than-one-product');
  expect(selectReason).toHaveBeenCalledExactlyOnceWith(null);
});

it('routes opt-in scene evidence to the requesting cutout only', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const source = { width: 2, height: 2, documentId: 'shared-photo', rgba: new Uint8Array(16) };
  const report = vi.fn(), signal = new AbortController().signal;
  const ordinary = runSubjectCutoutWorker(source, signal);
  const catalogue = runSubjectCutoutWorker(source, signal, undefined, undefined, report);
  const worker = FakeWorker.instances[0]!;
  const [ordinaryRequest, catalogueRequest] = worker.postMessage.mock.calls.map(call => call[0]);
  expect(ordinaryRequest).not.toHaveProperty('reportBusyScene');
  expect(catalogueRequest).toHaveProperty('reportBusyScene', true);
  const scene = { variedBackdrop: true, contrastFrameContact: 0.12, studioBorder: false };
  worker.onmessage!({ data: { id: ordinaryRequest!.id, ok: true, result: null, busyScene: scene } } as MessageEvent);
  expect(report).not.toHaveBeenCalled();
  worker.onmessage!({ data: { id: catalogueRequest!.id, ok: true, result: null, busyScene: scene } } as MessageEvent);
  await Promise.all([ordinary, catalogue]);
  expect(report).toHaveBeenCalledExactlyOnceWith(scene);
});

it('asks for the lit-backdrop outline only for the caller that wants it', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const source = { width: 2, height: 2, documentId: 'photo', rgba: new Uint8Array(16) }, signal = new AbortController().signal;
  const runs = [runSubjectCutoutWorker(source, signal), runSubjectCutoutWorker(source, signal, undefined, undefined, undefined, undefined, true)];
  const worker = FakeWorker.instances[0]!, requests = worker.postMessage.mock.calls.map(call => call[0]);
  expect(requests.map(request => (request as { litBackdrop?: true }).litBackdrop)).toEqual([undefined, true]);
  for (const request of requests) worker.onmessage!({ data: { id: request!.id, ok: true, result: null } } as MessageEvent);
  await Promise.all(runs);
});

it('ends every request with the reason when the worker could not start, and starts a new worker for the next one', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const { isModelStartFailure, modelStartError } = await import('@/lib/segmentation/modelStart');
  const source = { width: 2, height: 2, documentId: 'photo', rgba: new Uint8Array(16), renderer: () => undefined };
  const cutout = runSubjectCutoutWorker(source, new AbortController().signal), warm = runSubjectCutoutWorker(null, new AbortController().signal);
  FakeWorker.instances[0]!.onerror!({ message: modelStartError('failed', 'Failed to fetch dynamically imported module').message });
  await expect(cutout).rejects.toSatisfy(isModelStartFailure);
  await expect(warm).rejects.toSatisfy(isModelStartFailure);
  expect(FakeWorker.instances[0]!.terminate).toHaveBeenCalled();
  // Back online: the next request starts a new worker, without a reload.
  const again = runSubjectCutoutWorker(null, new AbortController().signal), live = FakeWorker.instances[1]!;
  live.onmessage!({ data: { id: live.postMessage.mock.calls[0]![0].id, ok: true, result: null } } as MessageEvent);
  await expect(again).resolves.toBeNull();
});

it('keeps a crash after the start a plain failure', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const pending = runSubjectCutoutWorker(null, new AbortController().signal);
  FakeWorker.instances[0]!.onerror!({ message: 'Uncaught RangeError: Array buffer allocation failed' });
  await expect(pending).rejects.toThrow('subject-cutout-unavailable');
});

it('passes on a model the worker could not load (a 404, a damaged file, WebAssembly blocked) as the worker said it', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectCutoutWorker } = await import('./subjectCutoutWorkerClient');
  const { isModelStartFailure, modelStartError } = await import('@/lib/segmentation/modelStart');
  const pending = runSubjectCutoutWorker(null, new AbortController().signal), worker = FakeWorker.instances[0]!;
  const error = modelStartError('failed', 'WebAssembly.instantiate(): Refused to compile or instantiate WebAssembly module').message;
  worker.onmessage!({ data: { id: worker.postMessage.mock.calls[0]![0].id, ok: false, error } } as MessageEvent);
  await expect(pending).rejects.toSatisfy(isModelStartFailure);
});

it('delegates people-check with a transferred copy so caller pixels stay intact and fails closed on worker error', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPeopleCheckWorker } = await import('./subjectCutoutWorkerClient');
  const rgba = new Uint8Array(16).fill(123);
  const signal = new AbortController().signal;
  const check = runPeopleCheckWorker({ width: 2, height: 2, rgba }, signal);
  const worker = FakeWorker.instances[0]!;
  const [request, transfer] = worker.postMessage.mock.calls[0]! as unknown as [SubjectCutoutWorkerRequest, Transferable[]];
  expect(request).toMatchObject({ kind: 'people-check', frame: { width: 2, height: 2 } });
  expect(request.kind === 'people-check' ? transfer : []).toEqual([request.kind === 'people-check' ? request.frame.rgba.buffer : null]);
  // Caller's buffer is not the transferred one, so caller pixels are never detached.
  expect(request.kind === 'people-check' ? request.frame.rgba.buffer : null).not.toBe(rgba.buffer);
  expect(rgba.byteLength).toBe(16);
  worker.onmessage!({ data: { id: request.id, ok: true, kind: 'people-check', verdict: 'detected' } } as MessageEvent);
  await expect(check).resolves.toBe('detected');

  const second = runPeopleCheckWorker({ width: 2, height: 2, rgba }, signal);
  const next = worker.postMessage.mock.calls[1]![0];
  worker.onmessage!({ data: { id: next.id, ok: false, error: 'people-check-unavailable' } } as MessageEvent);
  await expect(second).rejects.toThrow('people-check-unavailable');
});

it('stops a people check mid-photo on Cancel: rejects as cancelled and terminates the worker', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runPeopleCheckWorker } = await import('./subjectCutoutWorkerClient');
  const abort = new AbortController();
  const check = runPeopleCheckWorker({ width: 2, height: 2, rgba: new Uint8Array(16) }, abort.signal);
  const worker = FakeWorker.instances[0]!;
  abort.abort();
  await expect(check).rejects.toMatchObject({ name: 'AbortError' });
  expect(worker.terminate).toHaveBeenCalledOnce();
});

it('answers what the last look asks on the way, and ends with what it found', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runSubjectFinishWorker } = await import('./subjectCutoutWorkerClient');
  const photo = (side: number) => ({ width: side, height: side, data: new Uint8Array(side * side * 4) }), fitted = new Uint8Array([9]);
  const ports = { preview: async () => photo(1), full: async () => photo(2), refine: async () => fitted };
  const alpha = new Uint8Array(4), looked = runSubjectFinishWorker({ alpha, unsure: true }, 2, 2, ports, new AbortController().signal);
  await vi.waitFor(() => expect(FakeWorker.instances[0]?.postMessage).toHaveBeenCalledTimes(1));
  const worker = FakeWorker.instances[0]!, { id } = worker.postMessage.mock.calls[0]![0];
  const says = (data: object) => worker.onmessage!({ data: { id, ok: true, ...data } } as MessageEvent);
  says({ kind: 'finish-ask', ask: 1, seed: null, width: 0, height: 0 });
  says({ kind: 'finish-ask', ask: 2, seed: new Uint8Array(1), width: 1, height: 1 });
  await vi.waitFor(() => expect(worker.postMessage).toHaveBeenCalledTimes(3));
  expect(worker.postMessage.mock.calls.slice(1).map(([answer]) => answer)).toEqual(expect.arrayContaining([
    { kind: 'finish-answer', ask: 1, photo: photo(2), alpha: null }, { kind: 'finish-answer', ask: 2, photo: null, alpha: fitted },
  ]));
  const found = { alpha: new Uint8Array([0, 255, 255, 0]), unsure: false };
  says({ kind: 'finish', found });
  await expect(looked).resolves.toEqual(found);
  // The page keeps its own copy, for the case that the worker fails.
  expect(alpha).toHaveLength(4);
});

it('puts the whole thing in place of a piece found by contrast only where the last look tells it by its edges', async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { surelyWhole } = await import('./subjectCutoutWorkerClient');
  const rgba = new Uint8Array(16), piece = { alpha: Uint8Array.of(0, 255, 0, 0), method: 'contrast' as const }, alpha = Uint8Array.of(0, 255, 255, 0);
  const looked = async (how: { unsure: boolean; byEdges?: boolean }) => {
    const answer = surelyWhole(piece, { width: 2, height: 2 }, rgba, new AbortController().signal);
    await vi.waitFor(() => expect(FakeWorker.instances.at(-1)?.postMessage).toHaveBeenCalled());
    const worker = FakeWorker.instances.at(-1)!, [{ id }, moved] = worker.postMessage.mock.lastCall as unknown as [SubjectCutoutWorkerRequest, Transferable[]];
    // The photo is still read after this: only a copy may go away.
    expect(moved).not.toContain(rgba.buffer);
    worker.postMessage.mockClear();
    worker.onmessage!({ data: { id, ok: true, kind: 'finish', found: { alpha, ...how } } } as MessageEvent);
    return answer;
  };
  expect(await looked({ unsure: false })).toBe(piece);
  expect(await looked({ unsure: true, byEdges: true })).toBe(piece);
  expect(await looked({ unsure: false, byEdges: true })).toEqual({ alpha, seedAlpha: alpha, method: 'plain-background', byEdges: true });
});

it("takes the photo along for a cut-out's edge, and leaves the document its selection", async () => {
  vi.stubGlobal('Worker', FakeWorker);
  const { runCutoutEdgeWorker } = await import('./subjectCutoutWorkerClient');
  const photo = { width: 2, height: 2, data: new Uint8Array(16) }, size = { w: 2, h: 2 };
  const subject = { id: 'thing', width: 2, height: 2, data: new Float32Array(4), bounds: { x: 0, y: 0, ...size }, feather: 0 };
  const edge = runCutoutEdgeWorker({ photo, kept: { subject, layer: { offset: { x: 0, y: 0 }, rotation: 0, size, sourceSize: size } } });
  const worker = FakeWorker.instances[0]!, [request, moved = []] = worker.postMessage.mock.calls[0]! as unknown as [SubjectCutoutWorkerRequest, Transferable[]?];
  expect(moved).toHaveLength(1);
  expect(moved[0]).toBe(photo.data.buffer);
  const tiles = [{ rect: { x: 0, y: 0, ...size }, pixels: new Uint8Array(16) }];
  worker.onmessage!({ data: { id: request.id, ok: true, kind: 'edge', tiles } } as MessageEvent);
  await expect(edge).resolves.toBe(tiles);
});

it('retires idle cutout and point lanes after 120 s and transparently restarts on the next call', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  const {
    runSubjectCutoutWorker,
    runPointObjectWorker,
    pointObjectSampleResident,
    SUBJECT_CUTOUT_IDLE_MS,
  } = await import('./subjectCutoutWorkerClient');
  const signal = new AbortController().signal;
  const source = { width: 2, height: 2, documentId: 'photo', rgba: new Uint8Array(16) };
  const cutoutResult = { alpha: Uint8Array.of(0, 255, 0, 0), method: 'portrait' };
  const picked = { mask: Float32Array.of(0, 1, 1, 0), fellBack: false };
  const pointJob = {
    sampleKey: 'photo:1:1024', docWidth: 2, docHeight: 2, docX: 1, docY: 1, documentId: 'photo',
    preferWholeSubject: false, excludePeople: false,
  };
  const readPixels = vi.fn(() => ({ width: 2, height: 2, data: new Uint8Array(16).fill(9) }));

  const firstCutout = runSubjectCutoutWorker(source, signal);
  const firstPoint = runPointObjectWorker(pointJob, readPixels, signal);
  expect(FakeWorker.instances).toHaveLength(2);
  const [cutoutWorker, pointWorker] = FakeWorker.instances as [FakeWorker, FakeWorker];
  cutoutWorker.onmessage!({ data: { id: cutoutWorker.postMessage.mock.calls[0]![0].id, ok: true, result: cutoutResult } } as MessageEvent);
  pointWorker.onmessage!({ data: { id: pointWorker.postMessage.mock.calls[0]![0].id, ok: true, kind: 'point-object', pick: picked } } as MessageEvent);
  await expect(firstCutout).resolves.toBe(cutoutResult);
  await expect(firstPoint).resolves.toBe(picked);
  expect(pointObjectSampleResident(pointJob.sampleKey)).toBe(true);

  vi.advanceTimersByTime(SUBJECT_CUTOUT_IDLE_MS - 1);
  expect(cutoutWorker.terminate).not.toHaveBeenCalled();
  expect(pointWorker.terminate).not.toHaveBeenCalled();

  vi.advanceTimersByTime(1);
  expect(cutoutWorker.terminate).toHaveBeenCalledOnce();
  expect(pointWorker.terminate).toHaveBeenCalledOnce();
  expect(pointObjectSampleResident(pointJob.sampleKey)).toBe(false);

  // Next calls transparently start fresh workers and re-read sample pixels.
  const secondCutout = runSubjectCutoutWorker(source, signal);
  const secondPoint = runPointObjectWorker(pointJob, readPixels, signal);
  expect(FakeWorker.instances).toHaveLength(4);
  expect(readPixels).toHaveBeenCalledTimes(2);
  const nextCutout = FakeWorker.instances[2]!;
  const nextPoint = FakeWorker.instances[3]!;
  nextCutout.onmessage!({ data: { id: nextCutout.postMessage.mock.calls[0]![0].id, ok: true, result: cutoutResult } } as MessageEvent);
  nextPoint.onmessage!({ data: { id: nextPoint.postMessage.mock.calls[0]![0].id, ok: true, kind: 'point-object', pick: picked } } as MessageEvent);
  await expect(secondCutout).resolves.toBe(cutoutResult);
  await expect(secondPoint).resolves.toBe(picked);
});

it('never retires a lane while a request is in flight, and retires idle lanes after 15 s hidden or on pagehide', async () => {
  vi.useFakeTimers();
  vi.stubGlobal('Worker', FakeWorker);
  const {
    runSubjectCutoutWorker,
    runPointObjectWorker,
    SUBJECT_CUTOUT_IDLE_MS,
    SUBJECT_CUTOUT_HIDDEN_IDLE_MS,
  } = await import('./subjectCutoutWorkerClient');
  const signal = new AbortController().signal;
  const source = { width: 2, height: 2, documentId: 'photo', rgba: new Uint8Array(16) };
  const pointJob = {
    sampleKey: 'photo:1:1024', docWidth: 2, docHeight: 2, docX: 1, docY: 1, documentId: 'photo',
    preferWholeSubject: false, excludePeople: false,
  };
  const readPixels = () => ({ width: 2, height: 2, data: new Uint8Array(16) });
  const picked = { mask: Float32Array.of(0, 1, 1, 0), fellBack: false };

  // Keep cutout in flight while point completes and becomes idle.
  const inFlightCutout = runSubjectCutoutWorker(source, signal);
  const donePoint = runPointObjectWorker(pointJob, readPixels, signal);
  const [cutoutWorker, pointWorker] = FakeWorker.instances as [FakeWorker, FakeWorker];
  pointWorker.onmessage!({ data: { id: pointWorker.postMessage.mock.calls[0]![0].id, ok: true, kind: 'point-object', pick: picked } } as MessageEvent);
  await expect(donePoint).resolves.toBe(picked);

  // Hiding retires the idle point lane after 15 s without touching the busy cutout lane.
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'hidden' });
  document.dispatchEvent(new Event('visibilitychange'));
  vi.advanceTimersByTime(SUBJECT_CUTOUT_HIDDEN_IDLE_MS);
  expect(pointWorker.terminate).toHaveBeenCalledOnce();
  expect(cutoutWorker.terminate).not.toHaveBeenCalled();

  // Even past 120 s and pagehide, the busy cutout lane stays alive until its request settles.
  vi.advanceTimersByTime(SUBJECT_CUTOUT_IDLE_MS);
  window.dispatchEvent(new Event('pagehide'));
  expect(cutoutWorker.terminate).not.toHaveBeenCalled();

  // Once settled, pagehide terminates the now-idle cutout lane immediately.
  Object.defineProperty(document, 'visibilityState', { configurable: true, value: 'visible' });
  cutoutWorker.onmessage!({ data: { id: cutoutWorker.postMessage.mock.calls[0]![0].id, ok: true, result: null } } as MessageEvent);
  await expect(inFlightCutout).resolves.toBeNull();
  window.dispatchEvent(new Event('pagehide'));
  expect(cutoutWorker.terminate).toHaveBeenCalledOnce();
});
