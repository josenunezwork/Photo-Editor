import { SUBJECT_BACKGROUND_REFUSAL_COPY } from './creativePartnerSubjectBackgroundCopy';
import { modelStartError } from '@/lib/segmentation/modelStart';
import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { CreativePartnerRegionReviewV1 } from './creativePartnerCanvasTypes';
import { readFloorShadow } from '@/lib/selection/floorShadowMap';
import { createCreativePartnerSubjectBackground } from './creativePartnerSubjectBackground';
import type { SubjectBackgroundSource } from '@/lib/automation/agent/creativePartner/regions/subjectBackgroundPreparation';

beforeEach(() => vi.useFakeTimers());
afterEach(() => vi.useRealTimers());
function fixture() {
  let source: SubjectBackgroundSource | null = { identity: {}, width: 30, height: 20, revision: 0, sourceTier: 'S0' };
  let local = true;
  const alpha = Uint8Array.from({ length: 600 }, (_, i) => i % 30 >= 10 && i % 30 < 20 && i >= 150 && i < 450 ? 255 : 0);
  const stageMask = vi.fn(() => true), accept = vi.fn();
  const review = { controller: { stageLocalMask: stageMask, accept } } as unknown as CreativePartnerRegionReviewV1;
  const createReview = vi.fn((): CreativePartnerRegionReviewV1 | null => review), cancelReview = vi.fn();
  // The subject is drawn into the captured photo so its outline has real edges for the cutout grade to find.
  const capture = vi.fn(() => Uint8Array.from({ length: 2400 }, (_, i) => (i % 4 === 3 ? 255 : alpha[i >> 2] ? 40 : 235))), cutout = vi.fn(async () => alpha);
  const host = createCreativePartnerSubjectBackground({ read: () => source, capture, cutout, isLocal: () => local, createReview, cancelReview });
  return { host, alpha, stageMask, accept, createReview, cancelReview, capture, cutout,
    change: () => { source = { ...source!, revision: source!.revision + 1 }; }, model: () => { local = false; } };
}
describe('local subject proposal host', () => {
  it('shows a replacement from the working matte and reads exact source alpha only for Keep', async () => {
    const source = { identity: {}, width: 60, height: 40, revision: 0, sourceTier: 'S1' as const };
    let live = source;
    const rgba = new Uint8Array(source.width * source.height * 4);
    for (let y = 10; y < 30; y++) {
      for (let x = 20; x < 40; x++) rgba[(y * source.width + x) * 4 + 3] = 255;
    }
    // The camera-resolution edge has detail the working matte cannot represent.
    rgba[(10 * source.width + 20) * 4 + 3] = 127;
    const preview = new Uint8Array(30 * 20 * 4);
    for (let y = 5; y < 15; y++) {
      for (let x = 10; x < 20; x++) preview[(y * 30 + x) * 4 + 3] = 255;
    }
    const capture = vi.fn(() => rgba);
    const host = createCreativePartnerSubjectBackground({
      read: () => live, capture, capturePreview: () => ({ width: 30, height: 20, data: preview }),
      cutout: vi.fn(async () => null), isLocal: () => true,
      createReview: () => null, cancelReview: vi.fn(),
    });
    const signal = new AbortController().signal;
    const pending = host.resolveReplacementBackground(signal);
    await vi.runAllTimersAsync();
    const draft = await pending;
    expect(capture).not.toHaveBeenCalled();
    expect(draft?.alpha8[10 * source.width + 20]).toBe(0);
    const keeping = draft?.forKeep(signal);
    await vi.runAllTimersAsync();
    expect(await keeping).toEqual(Uint8Array.from({ length: source.width * source.height }, (_, i) => 255 - rgba[i * 4 + 3]!));
    expect(capture).toHaveBeenCalledOnce();
    live = { ...source, revision: 1 };
    expect(await draft?.forKeep(signal)).toBeNull();
    host.dispose();
  });

  it('hands on where the floor shadow lies, read once from the working size', async () => {
    const width = 1024, height = 1024, source = { identity: {}, width, height, revision: 0, sourceTier: 'S1' as const }, preview = new Uint8Array(512 * 512 * 4), alpha = new Uint8Array(512 * 512);
    for (let i = 0; i < alpha.length; i += 1) {
      const x = i % 512, y = Math.floor(i / 512), on = x >= 170 && x < 310 && y >= 120 && y < 360, grain = (i * 7919 % 5 - 2) / 2;
      const light = 1 - 0.3 * Math.exp(-(((x - 275) / 115) ** 2 + ((y - 368) / 27) ** 2));
      preview.set([...(on ? [168, 92, 64] : [228 * light, 220 * light, 207 * light]).map(value => Math.round(value + grain)), 255], i * 4);
      alpha[i] = on ? 255 : 0;
    }
    const host = createCreativePartnerSubjectBackground({ read: () => source, capture: () => null, capturePreview: () => ({ width: 512, height: 512, data: preview }),
      cutout: async () => ({ alpha, method: 'plain-background' }), isLocal: () => true, createReview: () => null, cancelReview: vi.fn() });
    const pending = host.resolveReplacementBackground(new AbortController().signal);
    await vi.runAllTimersAsync();
    const draft = await pending;
    expect(draft?.alpha8).toHaveLength(width * height);
    expect(Math.max(...readFloorShadow({ ...draft?.floorShadow })!.strength)).toBeGreaterThan(50);
    host.dispose();
  });

  it('resolves a typed mask without a displayed draft or a review', async () => {
    const f = fixture(), signal = new AbortController().signal;
    const pending = f.host.resolve('background', signal);
    await vi.runAllTimersAsync();
    const mask = await pending;
    expect(mask?.[0]).toBe(255);
    expect(mask?.[10 * 30 + 15]).toBe(0);
    expect(f.host.getFailure()).toBeNull();
    expect(f.createReview).not.toHaveBeenCalled();
    expect(f.accept).not.toHaveBeenCalled();
    expect(await f.host.resolve('subject', signal)).not.toBeNull();
    expect(f.cutout).toHaveBeenCalledOnce();
  });
  it('refuses typed masks on the model route without capture or review', async () => {
    const f = fixture(); f.model();
    const pending = f.host.resolve('subject', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
    expect(f.capture).not.toHaveBeenCalled();
    expect(f.createReview).not.toHaveBeenCalled();
  });
  it('says a layered photo with nothing visible is empty, not that its layers are in the way', async () => {
    const source = { identity: {}, width: 30, height: 20, revision: 0, sourceTier: 'S4' as const };
    const host = createCreativePartnerSubjectBackground({ read: () => source, capture: () => new Uint8Array(2400), cutout: vi.fn(async () => null),
      isLocal: () => true, createReview: () => null, cancelReview: vi.fn() });
    const pending = host.resolve('background', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
    expect(host.getFailure()).toBe(SUBJECT_BACKGROUND_REFUSAL_COPY.translucent);
    expect(host.missingProductCause()).toBe('nothing-visible');
    host.dispose();
  });
  it('says a product that is see-through all over is faded, and does not ask for a mark', async () => {
    const source = { identity: {}, width: 30, height: 20, revision: 0, sourceTier: 'S4' as const };
    for (const [inside, failure] of [[128, SUBJECT_BACKGROUND_REFUSAL_COPY['faded-product']], [255, null]] as const) {
      const rgba = new Uint8Array(2400).map((_, i) => i % 4 === 3 && (i >> 2) % 30 > 9 && (i >> 2) % 30 < 20 ? inside : 0);
      const host = createCreativePartnerSubjectBackground({ read: () => source, capture: () => rgba, cutout: vi.fn(async () => null),
        isLocal: () => true, createReview: () => null, cancelReview: vi.fn() });
      const pending = host.resolveReplacementBackground(new AbortController().signal);
      await vi.runAllTimersAsync();
      expect((await pending) === null).toBe(failure !== null);
      expect(host.getFailure()).toBe(failure);
      host.dispose();
    }
  });
  it('names why the product matte is missing without recording a subject failure', async () => {
    const f = fixture(); f.cutout.mockRejectedValue(modelStartError('offline', 'no network'));
    const pending = f.host.prepareProductMatte(new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
    expect(f.host.missingProductCause()).toBe('needs-connection');
    expect(f.host.getFailure()).toBeNull();
  });
  it('reports a clear subject failure and never creates a review', async () => {
    const f = fixture(); f.cutout.mockResolvedValue(new Uint8Array(600));
    const pending = f.host.resolve('background', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
    expect(f.host.getFailure()).toBe(SUBJECT_BACKGROUND_REFUSAL_COPY['no-subject']);
    expect(f.createReview).not.toHaveBeenCalled();
    f.host.clearFailure(); expect(f.host.getFailure()).toBeNull();
    expect(f.cutout).toHaveBeenCalledOnce();
  });
  it('does not ask an online device for a connection when the model start timed out', async () => {
    const f = fixture(); f.cutout.mockRejectedValueOnce(modelStartError('timed-out', 'The model runtime did not start in time.'));
    const pending = f.host.resolve('background', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
    expect(f.host.getFailure()).not.toBe(MODEL_START_COPY.message);
  });
  it('says the model needs a connection once when it could not start offline, and tries again on the next request', async () => {
    const f = fixture(); f.cutout.mockRejectedValueOnce(modelStartError('offline', 'Failed to fetch dynamically imported module'));
    const pending = f.host.resolve('background', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await pending).toBeNull();
    expect(f.host.getFailure()).toBe(MODEL_START_COPY.message);
    expect(f.createReview).not.toHaveBeenCalled();
    const again = f.host.resolve('background', new AbortController().signal);
    await vi.runAllTimersAsync();
    expect(await again).not.toBeNull();
    expect(f.host.getFailure()).toBeNull();
    expect(f.cutout).toHaveBeenCalledTimes(2);
  });
  it('prepares without a review and proposes the background visibly without accepting it', async () => {
    const f = fixture(), preparation = f.host.prepare();
    expect(f.capture).not.toHaveBeenCalled(); await vi.runAllTimersAsync(); expect(await preparation).toBe('ready');
    expect(f.createReview).not.toHaveBeenCalled();
    const result = await f.host.propose('background');
    expect(result.code).toBe('proposed'); expect(f.stageMask).toHaveBeenCalledOnce(); expect(f.accept).not.toHaveBeenCalled();
    const mask = f.stageMask.mock.calls[0] as unknown as [Uint8Array];
    expect(mask[0][0]).toBe(255); expect(mask[0][10 * 30 + 15]).toBe(0);
    expect(f.cutout).toHaveBeenCalledOnce();
  });
  it('refuses model-origin work before capture and does not reuse a local result for the model', async () => {
    const f = fixture(); f.model();
    expect(await f.host.prepare()).toBe('unsupported');
    expect(await f.host.propose('subject')).toEqual({ code: 'refused', reason: 'unsupported', message: SUBJECT_BACKGROUND_REFUSAL_COPY['unsupported'] });
    expect(f.cutout).not.toHaveBeenCalled(); expect(f.createReview).not.toHaveBeenCalled();
  });
  it('requires an exact displayed frame and does not accept on its behalf', async () => {
    const f = fixture(); f.createReview.mockReturnValue(null);
    const proposed = f.host.propose('subject'); await vi.runAllTimersAsync();
    expect(await proposed).toEqual({ code: 'refused', reason: 'needs-draft', message: SUBJECT_BACKGROUND_REFUSAL_COPY['needs-draft'] }); expect(f.accept).not.toHaveBeenCalled();
  });
  it('cancels a review that refuses its staged mask', async () => {
    const f = fixture(); f.stageMask.mockReturnValue(false);
    const proposed = f.host.propose('subject'); await vi.runAllTimersAsync();
    expect(await proposed).toEqual({ code: 'refused', reason: 'stale-source', message: SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source'] }); expect(f.cancelReview).toHaveBeenCalledOnce();
  });
  it('refuses a source change during inference and disposes outstanding preparation', async () => {
    const f = fixture(); let finish!: (alpha: typeof f.alpha) => void;
    f.cutout.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const proposed = f.host.propose('subject'); await vi.runAllTimersAsync(); f.change(); finish(f.alpha);
    expect(await proposed).toEqual({ code: 'refused', reason: 'stale-source', message: SUBJECT_BACKGROUND_REFUSAL_COPY['stale-source'] }); expect(f.createReview).not.toHaveBeenCalled();
    f.host.dispose(); expect(await f.host.prepare()).toBe('unsupported');
  });
});
