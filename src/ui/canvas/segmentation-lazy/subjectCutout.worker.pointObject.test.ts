import { afterAll, beforeAll, expect, it, vi } from 'vitest';

// The subject model is a stand-in: this file covers only the worker's wiring of a prepare and the picks after it.
const computeSubjectCutout = vi.fn(async (source: { width: number; height: number }) =>
  ({ alpha: new Uint8Array(source.width * source.height).fill(255), method: 'contrast' as const }));
vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal', () => ({
  computeSubjectCutout,
  configureSubjectCutoutRuntime: async () => undefined,
  warmSubjectCutoutRuntime: async () => undefined,
}));
vi.mock('@/lib/library/photoMeasurementWorker', () => ({ measurePhotoMessage: async () => null }));
vi.mock('./projectPhotoSubjectAnalyzer', () => ({ analyzeProjectPhotoSubject: () => null }));

const replies: Array<Record<string, unknown>> = [];
const worker = {
  onmessage: null as ((event: MessageEvent) => Promise<void>) | null,
  postMessage: (response: Record<string, unknown>) => { replies.push(response); },
};

beforeAll(async () => {
  vi.stubGlobal('self', worker);
  await import('./subjectCutout.worker');
});
afterAll(() => vi.unstubAllGlobals());

const send = (data: object) => worker.onmessage!(new MessageEvent('message', { data }));
const width = 64, height = 48;
const sample = () => ({ width, height, data: new Uint8Array(width * height * 4).fill(160) });
const job = { sampleKey: 'photo:1:1024', documentId: 'photo' };
const wasmUrl = 'http://localhost/litert-wasm/';

it('a prepare computes the photo matte once, and the picks after it on the same revision reuse it', async () => {
  await send({ id: 1, wasmUrl, kind: 'point-object-prepare', job: { ...job, sample: sample() } });
  expect(replies.shift()).toEqual({ id: 1, ok: true, kind: 'point-object-prepare', prepared: true });
  expect(computeSubjectCutout).toHaveBeenCalledOnce();

  const pick = { ...job, sample: null, docWidth: width, docHeight: height, preferWholeSubject: false, excludePeople: false };
  for (const [id, docX] of [[2, 20], [3, 40]] as const) {
    await send({ id, wasmUrl, kind: 'point-object', job: { ...pick, docX, docY: 20 } });
    const reply = replies.shift()!;
    expect(reply).toMatchObject({ id, ok: true, kind: 'point-object' });
    expect(reply.pick).not.toBe('sample-missing');
  }
  expect(computeSubjectCutout).toHaveBeenCalledOnce();
});
