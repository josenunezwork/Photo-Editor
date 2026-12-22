// @vitest-environment jsdom
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import type { SubjectCutoutWorkerRequest, SubjectCutoutWorkerResponse } from '@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient';
import { computeSubjectCutout, resetRetainedSubjectCutoutRuntime } from './subjectCutoutLocal';

const runtime = vi.hoisted(() => ({ face: null as FaceConfidenceGridV1 | null, alpha: null as Uint8Array | null, fail: false }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  initialize = vi.fn(async () => { if (runtime.fail) throw new Error('model unavailable'); });
  dispose = vi.fn();
  segmentSelectionSet = vi.fn(async () => []);
  segmentSubjectAndFace = async () => ({ face: runtime.face, subject: runtime.alpha ? {} : null });
} }));
vi.mock('@/lib/automation/spatial/localSegmentation', async importOriginal => ({
  ...await importOriginal<typeof import('@/lib/automation/spatial/localSegmentation')>(),
  // A fresh copy per read, as the real reader decodes one, so the test can compare against an untouched original.
  readLocalSegmentationSelectionCandidateAlpha8: () => runtime.alpha?.slice() ?? null,
}));
vi.mock('@/lib/library/photoMeasurementWorker', () => ({ measurePhotoMessage: async () => null }));
vi.mock('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer', () => ({ analyzeProjectPhotoSubject: () => null }));

const W = 200, H = 200;
const box = (x0: number, y0: number, x1: number, y1: number) => {
  const m = new Uint8Array(W * H);
  for (let y = y0; y < y1; y += 1) for (let x = x0; x < x1; x += 1) m[y * W + x] = 255;
  return m;
};
/** Two warm gold objects on a plain white backdrop. */
const photo = (hint?: { point: { x: number; y: number } }) => {
  const rgba = new Uint8Array(W * H * 4).fill(255);
  for (let y = 25; y < 95; y += 1) for (let x = 40; x < 80; x += 1) rgba.set([196, 150, 64, 255], (y * W + x) * 4);
  for (let y = 110; y < 180; y += 1) for (let x = 120; x < 170; x += 1) rgba.set([60, 70, 140, 255], (y * W + x) * 4);
  return { width: W, height: H, rgba, documentId: 'two-objects', ...(hint ? { hint } : {}) };
};

beforeEach(() => { resetRetainedSubjectCutoutRuntime(); runtime.face = null; runtime.alpha = null; runtime.fail = false; });

describe('computeSubjectCutout reports the selfie model matte only when asked', () => {
  it('reports an untouched copy of the model matte, even when a click hint reshapes the cut', async () => {
    runtime.alpha = box(40, 25, 80, 95);
    const original = runtime.alpha.slice();
    const mattes: (Uint8Array | null)[] = [];
    const outcome = await computeSubjectCutout(photo({ point: { x: 0.72, y: 0.72 } }), new AbortController().signal, undefined, {
      onPersonMatte: matte => { mattes.push(matte); },
    });
    expect(mattes).toHaveLength(1);
    expect(mattes[0]).toEqual(original);
    expect(mattes[0]).not.toBe(outcome?.alpha);
    if (outcome) outcome.alpha.fill(7);
    expect(mattes[0]).toEqual(original);
  });

  it('reports null when the model was unavailable or found no subject', async () => {
    runtime.fail = true;
    const unavailable: (Uint8Array | null)[] = [], onFaceUnchecked = vi.fn();
    await computeSubjectCutout(photo(), new AbortController().signal, undefined, { onPersonMatte: m => { unavailable.push(m); }, onFaceUnchecked }).catch(() => null);
    expect(unavailable).toEqual([null]);
    expect(onFaceUnchecked).toHaveBeenCalledOnce();
    runtime.fail = false;
    const empty: (Uint8Array | null)[] = [];
    await computeSubjectCutout(photo(), new AbortController().signal, undefined, { onPersonMatte: m => { empty.push(m); }, onFaceUnchecked }).catch(() => null);
    expect(empty).toEqual([null]);
    // A model that ran and found nobody did check.
    expect(onFaceUnchecked).toHaveBeenCalledOnce();
  });
});

describe('the cutout worker round trip', () => {
  class FakeWorker {
    static instances: FakeWorker[] = [];
    onmessage: ((event: MessageEvent) => void) | null = null;
    onerror: (() => void) | null = null;
    readonly requests: SubjectCutoutWorkerRequest[] = [];
    readonly transfers: Transferable[][] = [];
    terminate = vi.fn();
    constructor() { FakeWorker.instances.push(this); }
    postMessage(request: SubjectCutoutWorkerRequest) {
      this.requests.push(request);
      void workerSelf.onmessage!(new MessageEvent('message', { data: request }));
    }
  }
  const workerSelf = {
    onmessage: null as ((event: MessageEvent) => Promise<void>) | null,
    postMessage(response: SubjectCutoutWorkerResponse, options?: { transfer?: Transferable[] }) {
      const page = FakeWorker.instances.at(-1)!;
      page.transfers.push(options?.transfer ?? []);
      page.onmessage!(new MessageEvent('message', { data: response }));
    },
  };
  beforeAll(async () => {
    vi.stubGlobal('Worker', FakeWorker);
    vi.stubGlobal('self', workerSelf);
    await import('@/ui/canvas/segmentation-lazy/subjectCutout.worker');
  });
  afterAll(() => vi.unstubAllGlobals());

  it('sends the matte, by transfer, only to a caller that asked for it', async () => {
    const { runSubjectCutoutWorker } = await import('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient');
    runtime.alpha = box(40, 25, 80, 95);
    const signal = new AbortController().signal;

    const plain = await runSubjectCutoutWorker(photo(), signal, () => undefined);
    const worker = FakeWorker.instances[0]!;
    expect(plain).not.toBeNull();
    expect('reportPersonMatte' in worker.requests[0]!).toBe(false);
    expect(worker.transfers[0]).toEqual([]);

    const mattes: (Uint8Array | null)[] = [];
    const asked = await runSubjectCutoutWorker(photo(), signal, () => undefined, undefined, undefined, m => { mattes.push(m); });
    expect(asked).not.toBeNull();
    expect(worker.requests[1]).toMatchObject({ kind: 'cutout', reportPersonMatte: true });
    expect(mattes).toEqual([runtime.alpha]);
    expect(worker.transfers[1]).toEqual([mattes[0]!.buffer]);

    runtime.fail = true;
    const missing: (Uint8Array | null)[] = [];
    await runSubjectCutoutWorker(photo(), signal, undefined, undefined, undefined, m => { missing.push(m); }).catch(() => null);
    const third = FakeWorker.instances.at(-1)!;
    expect(third.transfers.at(-1)).toEqual([]);
    expect(missing).toEqual([null]);
  });

  it('forwards the matte through the page wrapper for a retained-runtime caller', async () => {
    runtime.alpha = box(40, 25, 80, 95);
    const { computeSubjectCutout: wrapped } = await import('./subjectCutout');
    const mattes: (Uint8Array | null)[] = [];
    await wrapped(photo(), new AbortController().signal, undefined, { retainRuntime: true, onPersonMatte: m => { mattes.push(m); } });
    expect(mattes).toEqual([runtime.alpha]);
  });
});
