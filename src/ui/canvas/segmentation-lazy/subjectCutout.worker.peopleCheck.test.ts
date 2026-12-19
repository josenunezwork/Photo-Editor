import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';
import type { FaceConfidenceGridV1 } from '@/lib/automation/agent/creativePartner/regions/faceRegionMask';
import { detectProjectPhotoPeople } from './projectPhotoSubjectAnalyzer';

const runtimeState = vi.hoisted(() => ({
  constructed: 0,
  disposed: 0,
  nextFace: null as FaceConfidenceGridV1 | null,
  nextAlphaFill: 0,
  failNext: null as Error | null,
}));

vi.mock('@/ui/projects/marketplace-batch-lazy/subjectCutoutLocal', () => ({
  computeSubjectCutout: async () => null,
  configureSubjectCutoutRuntime: async () => undefined,
  warmSubjectCutoutRuntime: async () => undefined,
}));
vi.mock('@/lib/library/photoMeasurementWorker', () => ({ measurePhotoMessage: async () => null }));
vi.mock('@/lib/automation/spatial/localSegmentation', async importActual => {
  const actual = await importActual<typeof import('@/lib/automation/spatial/localSegmentation')>();
  return {
    ...actual,
    readLocalSegmentationSelectionCandidateAlpha8: (candidate: { alpha8?: Uint8Array }) =>
      candidate.alpha8 ? new Uint8Array(candidate.alpha8) : null,
  };
});
vi.mock('./localSegmentationRuntime', () => ({
  LocalSegmentationRuntime: class FakeLocalSegmentationRuntime {
    constructor(readonly options: { wasmUrl?: string }) {
      runtimeState.constructed += 1;
    }
    dispose() {
      runtimeState.disposed += 1;
    }
    async segmentSubjectAndFace({ binding }: { rgba: Uint8Array; binding: { width: number; height: number } }) {
      if (runtimeState.failNext) {
        const err = runtimeState.failNext;
        runtimeState.failNext = null;
        throw err;
      }
      const n = binding.width * binding.height;
      return {
        face: runtimeState.nextFace,
        subject: { alpha8: new Uint8Array(n).fill(Math.round(runtimeState.nextAlphaFill * 255)) },
      };
    }
  },
}));

const replies: Array<Record<string, unknown>> = [];
const worker = {
  location: { origin: 'http://localhost' },
  onmessage: null as ((event: MessageEvent) => Promise<void>) | null,
  postMessage: (response: Record<string, unknown>) => { replies.push(response); },
};

beforeAll(async () => {
  vi.stubGlobal('self', worker);
  await import('./subjectCutout.worker');
});
afterAll(() => vi.unstubAllGlobals());
beforeEach(() => {
  replies.length = 0;
  runtimeState.nextFace = null;
  runtimeState.nextAlphaFill = 0;
  runtimeState.failNext = null;
});

const send = (data: object) => worker.onmessage!(new MessageEvent('message', { data }));
const wasmUrl = 'http://localhost/litert-wasm/';
const frame = (w = 32, h = 32) => ({ width: w, height: h, rgba: new Uint8Array(w * h * 4).fill(200) });

describe('subjectCutout.worker people-check parity', () => {
  it('matches detectProjectPhotoPeople on clear, face-detected, and body-detected frames while reusing one runtime', async () => {
    const f = frame(40, 40);
    const face: FaceConfidenceGridV1 = {
      grid: new Float32Array(256 * 256).fill(1, 0, 4000),
      portraitEvidence: true,
      preprocess: {
        kind: 'rgba8-aspect-fit-letterbox-256-v1',
        sourceWidth: f.width,
        sourceHeight: f.height,
        padLeft: 0,
        padTop: 0,
        resizedWidth: 256,
        resizedHeight: 256,
      },
    };

    const cases: Array<{ name: string; face: FaceConfidenceGridV1 | null; alphaFill: number }> = [
      { name: 'clear product', face: null, alphaFill: 0.1 },
      { name: 'face detected', face, alphaFill: 0.1 },
      { name: 'large body detected', face: null, alphaFill: 1.0 },
    ];

    const startConstructed = runtimeState.constructed;
    let id = 1;
    for (const c of cases) {
      runtimeState.nextFace = c.face;
      runtimeState.nextAlphaFill = c.alphaFill;
      const expected = await detectProjectPhotoPeople(f, {
        segment: async () => ({
          face: c.face,
          person: new Uint8Array(f.width * f.height).fill(Math.round(c.alphaFill * 255)),
        }),
      });
      await send({ id, wasmUrl, kind: 'people-check', frame: f });
      expect(replies.shift()).toEqual({ id, ok: true, kind: 'people-check', verdict: expected });
      id += 1;
    }
    expect(runtimeState.constructed - startConstructed).toBe(1);
  });

  it('fails closed on runtime error and refuses cross-origin wasmUrl', async () => {
    runtimeState.failNext = new Error('model-failed');
    await send({ id: 10, wasmUrl, kind: 'people-check', frame: frame() });
    expect(replies.shift()).toEqual({ id: 10, ok: false, error: 'model-failed' });
    expect(runtimeState.disposed).toBeGreaterThanOrEqual(1);

    await send({ id: 11, wasmUrl: 'https://evil.example/litert-wasm/', kind: 'people-check', frame: frame() });
    expect(replies.shift()).toEqual({ id: 11, ok: false, error: 'Local model assets must be on this device.' });
  });
});
