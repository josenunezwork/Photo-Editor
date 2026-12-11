import { createHash } from 'node:crypto';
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

type RemovalReview = Readonly<{ review: GeneralImageModelRequest; overview: ReviewOverview; crops: readonly CropPair[] }>;

/**
 * A wide synthetic photo with a long dark cable, reviewed through the task's real review function. `removal` plans a
 * match-ring removal of the cable in `pre` (a removal layer, so the flow asks the ranker for the difference view);
 * otherwise an exposure edit. `reframe` adds a crop of the right nine tenths of the frame.
 */
async function runRemovalReview(removal: boolean, reframe: boolean): Promise<RemovalReview> {
  const width = 1200, height = 400;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const tone = 150 + ((x * 7 + y * 13) % 23);
    data.set([tone, tone + 2, tone - 4, 255], (y * width + x) * 4);
  }
  const cable = new Uint8Array(width * height);
  const cableBox = { x: 300, y: 180, width: 600, height: 24 };
  for (let y = cableBox.y; y < cableBox.y + cableBox.height; y++) for (let x = cableBox.x; x < cableBox.x + cableBox.width; x++) {
    data.set([30, 32, 28, 255], (y * width + x) * 4);
    cable[y * width + x] = 255;
  }
  const size = { width, height };
  const scene: LayerProgramWireScene = {
    native: size, working: size, backdrop: 'plain', subject: null, tilt: null, corners: [], logoReference: false, upscale: false,
    parts: [{ pick: 2, id: 'cable', kind: 'mark', label: 'Cable', box: kernel.pixelRectToNormRect(cableBox, width, height), reliable: true }],
  };
  const atlas: PartAtlas = {
    nativeSize: size, workingSize: size, getMask: () => cable, isReliable: () => true, listPicks: () => [2], listParts: () => ['cable'],
  };
  const goal = removal ? 'Remove the cable.' : 'Darken the photo.';
  const layer = removal
    ? { id: 'edit', kind: 'patch', where: { pick: 2 }, source: { fill: 'match-ring' }, detail: 'none' } as const
    : { id: 'edit', kind: 'adjust', where: { pick: 2 }, node: { type: 'exposure', params: { exposure: -0.3 } } } as const;
  const propose = vi.fn<GeneralImageWorkerPort['propose']>(async req => generalImageTestTurn(req, req.role === 'critic'
    ? { kind: 'layer-program-review', findings: [], summary: 'Clean.' }
    : {
        kind: 'layer-program-plan', queries: [], intent: [{ id: 'i-edit', layerId: 'edit', say: goal }], pre: [layer], post: [],
        reframe: reframe ? { kind: 'crop', box: { left: 1000, top: 0, right: 10_000, bottom: 10_000 }, width: 1080, height: 400, margin: 0, padding: 'auto' } : null,
        summary: goal,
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
  expect(reviewDraft).toHaveBeenCalled();
  const [overview, crops] = reviewDraft.mock.calls[0]!;
  return { review: review!, overview: overview as ReviewOverview, crops: crops as readonly CropPair[] };
}

/**
 * Hashes what the critic sees: each preview's id, size and decoded RGBA pixels, plus the instructions. PNG bytes are
 * left out so an encoder swap with identical pixels (es-fastpreviewpng, e55272dcc3) does not move the pin.
 */
async function reviewDigest({ review }: RemovalReview): Promise<string> {
  const hash = createHash('sha256');
  for (const { assetId, width, height, dataUrl } of review.previews) {
    const decoded = await decodePngPixels(Buffer.from(dataUrl.split(',')[1]!, 'base64'));
    expect(decoded, assetId).not.toBeNull();
    hash.update(JSON.stringify({ assetId, width, height, decoded: [decoded!.width, decoded!.height] })).update(decoded!.data);
  }
  return hash.update(review.layerProgram!.review!.instructions).digest('hex');
}

describe('a removal reviewed on a reframed draft', () => {
  it('[pre removal, crop] keeps the removal crop at its full width instead of a cut difference column', async () => {
    const result = await runRemovalReview(true, true);
    const { review, overview, crops } = result;
    expect(overview.aligned).toBeUndefined();
    const first = crops[0] as kernel.ReviewCropPair | undefined;
    const cropPreviews = review.previews.filter(preview => /-(?:before|after)$/u.test(preview.assetId));
    console.log(`[reframed-removal] crops ${crops.map(crop => `${crop.id} ${crop.before.width}x${crop.before.height}${(crop as kernel.ReviewCropPair).difference ? ' diff' : ''}`).join(' | ')}`
      + ` previews ${review.previews.map(preview => `${preview.assetId} ${preview.width}x${preview.height}`).join(' | ')} digest ${await reviewDigest(result)}`);
    expect(first).toBeDefined();
    // Main cut this crop to the 341 px difference window (id `crop-1-diff`, with `uncutRoi`) and then dropped the
    // difference panel, because a reframed review is not paired. The branch keeps the full-width ranked crop.
    expect(first!.id.endsWith('-diff')).toBe(false);
    expect(first!.difference).toBeUndefined();
    expect(first!.before.width).toBeGreaterThan(341);
    expect(cropPreviews.length).toBeGreaterThan(0);
    expect(review.previews.some(preview => preview.assetId.includes('-diff'))).toBe(false);
    expect(review.layerProgram!.review!.instructions).not.toContain('third panel');
  });

  it('the same removal without a reframe, and a reframe-only program, send the critic what main sends', async () => {
    const unframed = await runRemovalReview(true, false);
    const reframeOnly = await runRemovalReview(false, true);
    console.log(`[reframe-identity] removal ${await reviewDigest(unframed)} reframe-only ${await reviewDigest(reframeOnly)}`);
    // The unreframed removal still gets the difference panel (main's aligned path).
    expect(unframed.review.layerProgram!.review!.instructions).toContain('third panel');
    // Captured with these fixtures; the unframed removal's crops show every changed pixel 1:1, so its overview pair
    // goes at 768 px (`reviewPreviewDiet`; main 5acfda7555 sent 1024 px). Pinned on decoded pixels since
    // es-fastpreviewpng (e55272dcc3) swapped the preview encoder: the old PNG-byte pins were 4bd770e6… and b6c133bf…,
    // and the old encoder still reproduces these pixel digests.
    expect(await reviewDigest(unframed)).toBe('d866b97147dedd2ebf26f2246899dccbcb95956e52a2f1f341b938414f2eb064');
    expect(await reviewDigest(reframeOnly)).toBe('feccd3f64066ceae64e6a853d238b93de0bd399e35f77d494e3ecf752f9ad2fe');
  });
});
