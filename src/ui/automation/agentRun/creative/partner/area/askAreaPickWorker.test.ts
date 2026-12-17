// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

const runPointObjectWorker = vi.fn();
const isolatePointedObjectMask = vi.fn(async () => new Float32Array(1200));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({ runPointObjectWorker }));
// The page-side pick itself is covered by pointObjectWorkerJob.test.ts; here only the routing matters.
vi.mock('@/ui/projects/marketplace-batch-lazy/pointObjectCutout', () => ({ isolatePointedObjectMask }));

beforeEach(() => vi.stubGlobal('Worker', class {}));
afterEach(() => { vi.unstubAllGlobals(); runPointObjectWorker.mockReset(); isolatePointedObjectMask.mockClear(); });

const base = { docWidth: 4, docHeight: 2, docX: 1, docY: 1, documentId: 'photo', sampleKey: 'photo:7:1024' };

describe('an Ask pick off the page thread', () => {
  it('sends the pick to the worker, reading pixels only through the lazy reader', async () => {
    const mask = new Float32Array(8).fill(1);
    runPointObjectWorker.mockResolvedValue({ mask, fellBack: false });
    const read = vi.fn(() => ({ width: 2, height: 1, data: new Uint8Array(8) }));
    const { pickObjectAtPoint } = await import('./askAreaSegmentation');
    await expect(pickObjectAtPoint({ ...base, sample: read, signal: new AbortController().signal, excludePeople: true }))
      .resolves.toBe(mask);
    const [job, reader] = runPointObjectWorker.mock.calls[0]!;
    expect(job).toEqual({ ...base, preferWholeSubject: false, excludePeople: true });
    expect(read).not.toHaveBeenCalled();
    expect(reader()).toEqual({ width: 2, height: 1, data: new Uint8Array(8) });
  });

  it('refuses a subject confirmation whose click found nothing, as the page pick does', async () => {
    runPointObjectWorker.mockResolvedValue({ mask: new Float32Array(8), fellBack: true });
    const refused = vi.fn();
    const { pickObjectAtPoint } = await import('./askAreaSegmentation');
    await expect(pickObjectAtPoint({ ...base, sample: () => null, signal: new AbortController().signal, onFallbackRefused: refused }))
      .resolves.toBeNull();
    expect(refused).toHaveBeenCalledOnce();
    expect(runPointObjectWorker.mock.calls[0]![0].preferWholeSubject).toBe(true);
  });

  it('says so when the photo pixels cannot be read', async () => {
    runPointObjectWorker.mockImplementation(async (_job, reader: () => unknown) => (reader(), null));
    const noSample = vi.fn();
    const { pickObjectAtPoint } = await import('./askAreaSegmentation');
    await expect(pickObjectAtPoint({ ...base, sample: () => null, signal: new AbortController().signal, onNoSample: noSample }))
      .resolves.toBeNull();
    expect(noSample).toHaveBeenCalledOnce();
  });

  it('ends quietly when a newer click aborts it', async () => {
    const abort = new AbortController();
    runPointObjectWorker.mockImplementation(async () => {
      abort.abort();
      throw new DOMException('Cancelled', 'AbortError');
    });
    const read = vi.fn(() => ({ width: 4, height: 2, data: new Uint8Array(32) }));
    const { pickObjectAtPoint } = await import('./askAreaSegmentation');
    await expect(pickObjectAtPoint({ ...base, sample: read, signal: abort.signal })).resolves.toBeNull();
    expect(read).not.toHaveBeenCalled();
  });

  it('runs the same pick on the page when the worker fails, reading the pixels again', async () => {
    runPointObjectWorker.mockRejectedValue(new Error('subject-cutout-unavailable'));
    const width = 40, height = 30;
    const read = vi.fn(() => ({ width, height, data: new Uint8Array(width * height * 4).fill(200) }));
    const computeCutout = vi.fn(async () => null);
    const { pickObjectAtPoint } = await import('./askAreaSegmentation');
    const pick = { ...base, docWidth: width, docHeight: height, docX: 20, docY: 15, signal: new AbortController().signal };
    // A cutout supplied by the caller cannot cross to the worker, so that pick stays on the page.
    await pickObjectAtPoint({ ...pick, sample: read, computeCutout });
    expect(runPointObjectWorker).not.toHaveBeenCalled();
    read.mockClear();
    await expect(pickObjectAtPoint({ ...pick, sample: read })).resolves.toBeInstanceOf(Float32Array);
    expect(runPointObjectWorker).toHaveBeenCalledOnce();
    expect(read).toHaveBeenCalledOnce();
    expect(isolatePointedObjectMask).toHaveBeenCalledTimes(2);
  });
});
