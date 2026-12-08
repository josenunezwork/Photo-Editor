import { describe, expect, it, onTestFinished, vi } from 'vitest';
import * as kernel from '@/lib/automation/generalImage/criticCoverageKernel';
import type { LayerProgramWireScene } from '@/lib/automation/generalImage/layerProgramContract';
import type { CropPair, PartAtlas, PixelRect, ReviewOverview } from '@/lib/automation/generalImage/layerProgramTypes';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { parseGeneralImageModelRequest } from '@/lib/automation/generalImage/protocol';
import * as reviewContract from '@/lib/automation/generalImage/reviewContract';
import type { GeneralImageModelRequest, GeneralImageWorkerPort } from '@/lib/automation/generalImage/types';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { candidateFixtureStatus } from '@/test/generalImageCandidateFixture';
import { generalImageTestTurn } from '@/test/generalImageModelFixture';
import { differenceCropSentence, reviewCropPreview, stripReviewPreview, type ReviewOverviewWithUncovered } from './generalImageProgramTask';
import { createGeneralImageTaskController } from './generalImageTaskController';

// Lets a test attach the amplified difference to the first attached crop, as rankCropsWithOptions({ amplifiedDifference }) does.
const wire = vi.hoisted(() => ({ attachDifference: false, coverCalls: 0 }));
vi.mock('@/lib/automation/generalImage/criticCoverageKernel', async importOriginal => {
  const actual = await importOriginal<typeof kernel>();
  return {
    ...actual,
    coverReviewChangesWithRemainder: (...args: Parameters<typeof actual.coverReviewChangesWithRemainder>) => {
      wire.coverCalls += 1;
      const result = actual.coverReviewChangesWithRemainder(...args);
      if (!wire.attachDifference || result.crops.length === 0) return result;
      const [first, ...rest] = result.crops;
      return { ...result, crops: [{ ...first!, difference: actual.renderAmplifiedDifference(first!.before, first!.after) }, ...rest] };
    },
  };
});
vi.mock('@/lib/automation/generalImage/reviewContract', async importOriginal => {
  const actual = await importOriginal<typeof reviewContract>();
  return { ...actual, reviewDraft: vi.fn(actual.reviewDraft) };
});

function rgbCrop(width: number, height: number, roi: PixelRect, fill: (x: number, y: number) => number): CropPair['before'] {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set([fill(x, y), 90, 40, 255], (y * width + x) * 4);
  return { width, height, data, roi };
}

function cropPair(withDifference: boolean): CropPair {
  const roi = { x: 10, y: 10, width: 48, height: 32 };
  const before = rgbCrop(48, 32, roi, (x, y) => (x * 5 + y * 3) % 256);
  const after = rgbCrop(48, 32, roi, (x, y) => (x > 20 && x < 30 ? 200 : (x * 5 + y * 3) % 256));
  const pair: CropPair = {
    id: 'crop-1', layerId: 'edit', roi, normRect: kernel.pixelRectToNormRect(roi, 256, 256), reason: 'peak-change', score: 1, before, after,
  };
  return withDifference ? { ...pair, difference: kernel.renderAmplifiedDifference(before, after) } as CropPair : pair;
}

describe('critic crop previews with an amplified difference', () => {
  it('renders BEFORE | AFTER | 4x DIFF and names it when the pair carries a difference', async () => {
    const pair = cropPair(true);
    const preview = reviewCropPreview(pair, 1024);
    expect(preview).toMatchObject({ assetId: 'crop-1', width: 144, height: 32 });
    const decoded = await decodePngPixels(Buffer.from(preview.dataUrl.split(',')[1]!, 'base64'));
    const difference = (pair as kernel.ReviewCropPair).difference!;
    // The third panel is the difference crop pixel for pixel.
    for (const [x, y] of [[0, 0], [25, 10], [47, 31]] as const) {
      expect([...decoded!.data.subarray((y * 144 + 96 + x) * 4, (y * 144 + 96 + x) * 4 + 4)])
        .toEqual([...difference.data.subarray((y * 48 + x) * 4, (y * 48 + x) * 4 + 4)]);
    }
    expect(differenceCropSentence([pair, cropPair(false)])).toBe(
      ' crop-1 adds a third panel on the right: the absolute difference amplified 4x, to locate faint changes; judge the unamplified panels.',
    );
  });

  it('keeps a pair without a difference byte-identical to the two-panel preview and adds no text', () => {
    const pair = cropPair(false);
    expect(reviewCropPreview(pair, 1024)).toEqual(stripReviewPreview([pair.before, pair.after], 'crop-1', 1024));
    expect(reviewCropPreview(pair, 40)).toEqual(stripReviewPreview([pair.before, pair.after], 'crop-1', 40));
    expect(differenceCropSentence([pair])).toBe('');
    expect(differenceCropSentence([])).toBe('');
  });
});

async function runReview(edge: { width: number; height: number }, wholePhoto: boolean): Promise<{ review: GeneralImageModelRequest; overview: ReviewOverviewWithUncovered }> {
  const { width, height } = edge;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) data.set([240, 240, 240, 255], i);
  const badge = new Uint8Array(width * height);
  for (let y = 46; y < 60; y++) for (let x = 46; x < 60; x++) { data.set([220, 30, 30, 255], (y * width + x) * 4); badge[y * width + x] = 255; }
  const size = { width, height };
  const scene: LayerProgramWireScene = {
    native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [wholePhoto
      ? { pick: 2, id: 'photo', kind: 'product', label: 'Photo', box: { left: 0, top: 0, right: 10000, bottom: 10000 }, reliable: true }
      : { pick: 2, id: 'badge', kind: 'mark', label: 'Badge', box: kernel.pixelRectToNormRect({ x: 46, y: 46, width: 14, height: 14 }, width, height), reliable: true }],
  };
  const atlas: PartAtlas = {
    nativeSize: size, workingSize: size, getMask: () => wholePhoto ? badge.map(value => 255 - value) : badge,
    isReliable: () => true, listPicks: () => [2], listParts: () => [wholePhoto ? 'photo' : 'badge'],
  };
  const goal = wholePhoto ? 'Darken the background while preserving the badge.' : 'Remove the badge.';
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, req.role === 'critic'
    ? { kind: 'layer-program-review', findings: [], summary: 'Clean.' }
    : {
        kind: 'layer-program-plan', queries: [], intent: [{ id: 'i-edit', layerId: 'edit', say: goal }],
        pre: [wholePhoto
          ? { id: 'edit', kind: 'adjust', where: { pick: 2 }, node: { type: 'exposure', params: { exposure: -0.3 } } }
          : { id: 'edit', kind: 'patch', where: { pick: 2 }, source: { fill: [240, 240, 240] }, detail: 'none' }],
        post: [], reframe: null, summary: goal,
      }));
  const controller = createGeneralImageTaskController({
    status: async () => ({ ...candidateFixtureStatus, layerProgram: true }), propose,
    experiment: vi.fn(), imageEdit: vi.fn(), cancel: vi.fn(async () => {}),
  }, { capture: vi.fn(), publish: vi.fn() }, { layerProgramHooks: { buildSceneAndAtlas: () => ({ scene, atlas }) } });
  onTestFinished(() => controller.dispose());
  const reviewDraft = vi.mocked(reviewContract.reviewDraft);
  reviewDraft.mockClear();
  await controller.start({
    goal, assets: [{ id: 'source', name: 'Product', role: 'source', ...encodeGeneralImagePixels(width, height, data)! }],
    binding: { documentId: 'doc', revision: 1, generation: 1 }, sourceKey: null,
    sharePreviews: true, maxImageCostMicros: 0, maxModelCostMicros: 400_000,
  });
  const review = propose.mock.calls.map(([request]) => request).find(request => request.role === 'critic');
  expect(review, controller.getSnapshot().summary).toBeDefined();
  expect(parseGeneralImageModelRequest(review)).not.toBeNull();
  expect(reviewDraft).toHaveBeenCalled();
  return { review: review!, overview: reviewDraft.mock.calls[0]![0] as ReviewOverviewWithUncovered };
}

describe('the review call site', () => {
  it('passes a small edit through unchanged: no uncovered field, two-panel crops, the fixed crop line', async () => {
    wire.attachDifference = false;
    wire.coverCalls = 0;
    const { review, overview } = await runReview({ width: 64, height: 64 }, false);
    expect(wire.coverCalls).toBeGreaterThan(0);
    expect('uncovered' in overview).toBe(false);
    const instructions = review.layerProgram!.review!.instructions;
    expect(instructions).toContain('Each named crop shows the original on the left and the draft on the right. Locate findings');
    expect(instructions).not.toContain('third panel');
    const pair = review.previews.find(preview => /^crop-\d+$/.test(preview.assetId));
    expect(pair).toMatchObject({ width: 128, height: 64 });
  });

  it('attaches BEFORE | AFTER | 4x DIFF and says so when the first crop carries a difference', async () => {
    wire.attachDifference = true;
    try {
      const { review } = await runReview({ width: 64, height: 64 }, false);
      const crops = review.previews.slice(2).filter(preview => /^(crop|coverage)-\d+$/.test(preview.assetId));
      expect(crops.length).toBeGreaterThan(0);
      expect(crops[0]!.width).toBe(3 * crops[0]!.height);
      expect(review.layerProgram!.review!.instructions).toContain(`${crops[0]!.assetId} adds a third panel on the right: the absolute difference amplified 4x`);
    } finally {
      wire.attachDifference = false;
    }
  });

  it('puts the changes no crop shows at 1:1 on the review overview for a crowded wide edit', async () => {
    const { overview } = await runReview({ width: 4096, height: 256 }, true);
    const uncovered = (overview as ReviewOverview & { uncovered?: readonly kernel.UncoveredChange[] }).uncovered;
    console.info(`review overview uncovered: ${JSON.stringify(uncovered)}`);
    expect(uncovered?.length).toBeGreaterThan(0);
    for (const change of uncovered!) expect(change.changedPixels).toBeGreaterThan(0);
  });
});
