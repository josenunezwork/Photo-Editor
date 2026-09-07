import { describe, expect, it, vi } from 'vitest';
import { creativeAssignmentAttemptFixtureV1 } from '@/lib/automation/agent/creativePartner/assignmentFixtures';
import type { CreativeAssignmentFrameV1 } from '@/lib/automation/agent/creativePartner/assignmentTypes';
import { createAspectFitPreprocess, createLocalSegmentationSelectionCandidate } from '@/lib/automation/spatial/localSegmentation';
import type { LocalSegmentationRuntime } from '@/ui/canvas/segmentation-lazy/localSegmentationRuntime';
import { createLocalRegionMatcherAdapterV1 } from './localRegionMatcherAdapter';

function frame(): CreativeAssignmentFrameV1 {
  const attempt = creativeAssignmentAttemptFixtureV1();
  return { frameId: 'frame', branchId: 'branch', graphDigest: 'b'.repeat(64), quality: 'exact', renderGeneration: 1,
    attempt: { ...attempt, source: { ...attempt.source, width: 16, height: 16 } } };
}
function ring() { return Uint8Array.from({ length: 256 }, (_, index) => index % 16 < 8 ? 255 : 0); }
function fakeRuntime() {
  const logits = new Float32Array(256 * 256 * 6);
  for (let pixel = 0; pixel < 256 * 256; pixel += 1) logits[pixel * 6 + (pixel % 256 < 128 ? 1 : 0)] = 10;
  const runtime: Pick<LocalSegmentationRuntime, 'initialize' | 'segmentSelectionSet' | 'dispose'> = {
    initialize: vi.fn(async () => ({ backend: 'wasm' as const })),
    segmentSelectionSet: vi.fn(async input => {
      const out: Awaited<ReturnType<LocalSegmentationRuntime['segmentSelectionSet']>>[number][] = [];
      for (const kind of input.kinds) {
        try { out.push({ kind, candidate: await createLocalSegmentationSelectionCandidate({ ...input, kind, threshold: 0.55, backend: 'wasm',
          preprocess: createAspectFitPreprocess(input.binding.width, input.binding.height), logits }) }); } catch { /* Empty candidates are absent, as in the real runner. */ }
      }
      return out;
    }), dispose: vi.fn(),
  };
  return runtime;
}
describe('explicit local matcher adapter', () => {
  it('does no capture/inference on construction and ranks actual opaque local candidates only on request', async () => {
    const currentFrame = frame(); const runtime = fakeRuntime();
    const capturePixels = vi.fn(async () => new Uint8Array(16 * 16 * 4).fill(255));
    const matcher = createLocalRegionMatcherAdapterV1({ frame: currentFrame, isFrameCurrent: value => value === currentFrame, capturePixels, createRuntime: async () => runtime });
    expect(capturePixels).not.toHaveBeenCalled(); expect(runtime.segmentSelectionSet).not.toHaveBeenCalled();
    const result = await matcher.match(ring(), new AbortController().signal);
    expect(result.code).toBe('matched');
    if (result.code !== 'matched') throw new Error('Expected matched candidates');
    expect(result.suggested).toBe('subject');
    expect(result.candidates.map(value => value.kind)).not.toContain('sky-estimate');
    expect(result.candidates[0]!.alpha8[15]).toBe(0);
    expect(capturePixels.mock.calls[0]).toEqual([currentFrame, expect.any(AbortSignal), 256 * 64 + 256 * 256 * 9 * 4]);
    matcher.dispose(); expect(runtime.dispose).toHaveBeenCalledTimes(1);
  });
  it('drops a cancelled capture before loading the runtime', async () => {
    let resolve!: (value: Uint8Array) => void; const createRuntime = vi.fn(async () => fakeRuntime());
    const matcher = createLocalRegionMatcherAdapterV1({ frame: frame(), isFrameCurrent: () => true,
      capturePixels: () => new Promise(finish => { resolve = finish; }), createRuntime });
    const controller = new AbortController(); const pending = matcher.match(ring(), controller.signal);
    controller.abort(); resolve(new Uint8Array(16 * 16 * 4));
    expect(await pending).toEqual({ code: 'stale' }); expect(createRuntime).not.toHaveBeenCalled();
  });
  it('reports unavailable capture without a provider fallback and refuses stale frame identity', async () => {
    const createRuntime = vi.fn(async () => fakeRuntime());
    const matcher = createLocalRegionMatcherAdapterV1({ frame: frame(), isFrameCurrent: () => true, capturePixels: async () => null, createRuntime });
    expect(await matcher.match(ring(), new AbortController().signal)).toEqual({ code: 'unavailable' });
    expect(createRuntime).not.toHaveBeenCalled();
    matcher.dispose(); expect(await matcher.match(ring(), new AbortController().signal)).toEqual({ code: 'stale' });
  });
  it('shares pending runtime loading across a cancelled request and its replacement', async () => {
    let resolve!: (value: ReturnType<typeof fakeRuntime>) => void;
    const runtime = fakeRuntime(); const createRuntime = vi.fn(() => new Promise<ReturnType<typeof fakeRuntime>>(finish => { resolve = finish; }));
    const matcher = createLocalRegionMatcherAdapterV1({ frame: frame(), isFrameCurrent: () => true,
      capturePixels: async () => new Uint8Array(16 * 16 * 4).fill(255), createRuntime });
    const firstController = new AbortController(); const first = matcher.match(ring(), firstController.signal);
    await vi.waitFor(() => expect(createRuntime).toHaveBeenCalledTimes(1)); firstController.abort();
    const second = matcher.match(ring(), new AbortController().signal); resolve(runtime);
    expect(await first).toEqual({ code: 'stale' }); expect((await second).code).toBe('matched');
    expect(createRuntime).toHaveBeenCalledTimes(1);
    matcher.dispose(); expect(runtime.dispose).toHaveBeenCalledTimes(1);
  });
});
