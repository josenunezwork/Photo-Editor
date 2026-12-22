import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { photoShowsPeople } from './subjectCutout';
import { computeSubjectCutout, resetRetainedSubjectCutoutRuntime } from './subjectCutoutLocal';

const check = vi.hoisted(() => ({ run: vi.fn<() => Promise<'detected' | 'clear'>>() }));
vi.mock('@/ui/canvas/segmentation-lazy/subjectCutoutWorkerClient', () => ({ runPeopleCheckWorker: check.run }));
const runtime = vi.hoisted(() => ({ fail: false }));
vi.mock('@/ui/canvas/segmentation-lazy/localSegmentationRuntime', () => ({ LocalSegmentationRuntime: class {
  initialize = async () => { if (runtime.fail) throw new Error('model unavailable'); };
  dispose = () => undefined;
  segmentSelectionSet = async () => [];
  segmentSubjectAndFace = async () => ({ face: null, subject: null });
} }));
vi.mock('@/lib/library/photoMeasurementWorker', () => ({ measurePhotoMessage: async () => null }));
vi.mock('@/ui/canvas/segmentation-lazy/projectPhotoSubjectAnalyzer', () => ({ analyzeProjectPhotoSubject: () => null }));

const photo = { width: 4, height: 4, data: new Uint8Array(64).fill(255) };
const ask = (signal = new AbortController().signal) => photoShowsPeople(photo, signal);

describe('whether a photo shows people', () => {
  beforeEach(() => { vi.stubGlobal('window', {}); vi.stubGlobal('Worker', class {}); });
  afterEach(() => { vi.unstubAllGlobals(); check.run.mockReset(); });

  it('answers as the people check does', async () => {
    check.run.mockResolvedValueOnce('detected');
    await expect(ask()).resolves.toBe(true);
    check.run.mockResolvedValueOnce('clear');
    await expect(ask()).resolves.toBe(false);
  });

  it('does not say nobody when the check cannot run', async () => {
    check.run.mockRejectedValueOnce(new Error('subject-cutout-unavailable'));
    await expect(ask()).resolves.toBeNull();
    vi.stubGlobal('Worker', undefined);
    await expect(ask()).resolves.toBeNull();
  });

  it('stops when the person cancels', async () => {
    const controller = new AbortController(); controller.abort();
    await expect(ask(controller.signal)).rejects.toThrow();
  });
});

describe('whether a cut-out could check for people', () => {
  /** A blue box on a plain white backdrop. */
  const width = 200, height = 200, rgba = new Uint8Array(width * height * 4).fill(255);
  for (let y = 60; y < 140; y += 1) for (let x = 60; x < 140; x += 1) rgba.set([60, 70, 140, 255], (y * width + x) * 4);
  const cut = async (fail: boolean) => {
    resetRetainedSubjectCutoutRuntime();
    runtime.fail = fail;
    const onFaceUnchecked = vi.fn();
    await computeSubjectCutout({ width, height, rgba: rgba.slice(), documentId: 'box' }, new AbortController().signal, undefined, { onFaceUnchecked }).catch(() => null);
    return onFaceUnchecked.mock.calls.length;
  };

  it('says so when the model could not run, and not when it ran and found nobody', async () => {
    expect(await cut(true)).toBe(1);
    expect(await cut(false)).toBe(0);
  });
});
