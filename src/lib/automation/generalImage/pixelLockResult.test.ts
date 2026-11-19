import { describe, expect, it, vi } from 'vitest';
import { GENERAL_IMAGE_TEST_POLICY, generalImageTestTurn } from '@/test/generalImageModelFixture';
import { createGeneralImageTaskController } from '@/automationRuntime/generalImage/generalImageTaskController';
import { buildGeneralImagePixelLockSummary, compositeWithInwardMaskLock, generalImageResultScopeSentence, parseGeneralImagePixelLockSummary } from './pixelLock';
import { PIXEL_LOCK_COPY } from './pixelLockCopy';
import { encodeGeneralImagePixels } from './pixels';
import { parseGeneralImageServiceResult } from './protocol';
import { GENERAL_IMAGE_PROTOCOL, type GeneralImageAsset, type GeneralImageCanvasPort, type GeneralImageWorkerPort } from './types';

function makeRgba(width: number, height: number, fill: (x: number, y: number) => readonly [number, number, number, number]): Uint8Array {
  const out = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a] = fill(x, y);
      const at = (y * width + x) * 4;
      out[at] = r;
      out[at + 1] = g;
      out[at + 2] = b;
      out[at + 3] = a;
    }
  }
  return out;
}

describe('pixel-lock result summary and changed-area mask payload', () => {
  it('builds and parses a valid pixelLock summary with the changed-area mask and plain sentence', () => {
    const width = 12;
    const height = 10;
    const inside = (x: number, y: number) => x >= 3 && x < 9 && y >= 2 && y < 8;
    const source = makeRgba(width, height, () => [50, 60, 70, 255]);
    const mask = makeRgba(width, height, (x, y) => (inside(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    const candidate = makeRgba(width, height, (x, y) => (inside(x, y) ? [90, 100, 110, 255] : [50, 60, 70, 255]));

    const summary = buildGeneralImagePixelLockSummary(source, candidate, mask, width, height);
    expect(summary).not.toBeNull();
    expect(summary!.width).toBe(width);
    expect(summary!.height).toBe(height);
    expect(summary!.outsideAreaMaxDelta).toBe(0);
    expect(summary!.outsideAreaChangedPixels).toBe(0);
    expect(summary!.editableAreaPixels).toBe(36);
    expect(summary!.insideAreaChangedPixels).toBe(36);
    expect(summary!.summarySentence).toBe(PIXEL_LOCK_COPY.zeroOutsideSentence);
    expect(parseGeneralImagePixelLockSummary(summary)).toEqual(summary);

    // Non-zero outside delta must never parse as a valid locked summary.
    expect(parseGeneralImagePixelLockSummary({ ...summary!, outsideAreaMaxDelta: 1 })).toBeNull();
    expect(parseGeneralImagePixelLockSummary({ ...summary!, outsideAreaChangedPixels: 1 })).toBeNull();

    // Round-trips cleanly on GeneralImageServiceResult.
    const encoded = encodeGeneralImagePixels(width, height, candidate)!;
    const serviceResult = {
      pixels: encoded,
      summary: 'Locked edit.',
      measurements: {},
      chargedMicros: 50_000,
      reservedMicros: 1_500_000,
      costStatus: 'actual' as const,
      usage: { textInputTokens: 10, imageInputTokens: 10, cachedTextInputTokens: 0, cachedImageInputTokens: 0, imageOutputTokens: 10 },
      pixelLock: summary!,
    };
    expect(parseGeneralImageServiceResult(serviceResult)).toEqual(serviceResult);
  });

  it('attaches changed-area mask and "0 px changed outside the area." to the task controller candidate', async () => {
    const width = 16;
    const height = 16;
    const inside = (x: number, y: number) => x >= 4 && x < 12 && y >= 4 && y < 12;
    const sourceBytes = makeRgba(width, height, () => [50, 60, 70, 255]);
    const maskBytes = makeRgba(width, height, (x, y) => (inside(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    const candBytes = makeRgba(width, height, (x, y) => (inside(x, y) ? [110, 120, 130, 255] : [50, 60, 70, 255]));
    const source: GeneralImageAsset = { id: 'source', name: 'lockers.png', role: 'source', ...encodeGeneralImagePixels(width, height, sourceBytes)! };
    const mask: GeneralImageAsset = { id: 'mask', name: 'Mask', role: 'mask', ...encodeGeneralImagePixels(width, height, maskBytes)! };

    const worker: GeneralImageWorkerPort = {
      status: vi.fn().mockResolvedValue({
        version: GENERAL_IMAGE_PROTOCOL,
        workerId: 'worker',
        runtime: 'ready',
        provider: 'openai',
        model: 'test-model',
        providerReady: true,
        modelRouting: GENERAL_IMAGE_TEST_POLICY,
        generativeReview: { version: 'general-image-generative-review-v1', executionRevision: 'direct-expert-generative-review-v1', ready: true },
        imageService: { provider: 'gemini', model: 'gemini-nano-banana-2.1', maxCostMicrosPerCall: 1_500_000 },
      }),
      propose: vi.fn()
        .mockImplementationOnce(async request => generalImageTestTurn(request, {
          kind: 'image-edit',
          prompt: 'LOCAL EDIT: Re-render items inside the locker glass.',
          sourceAssetId: 'source',
          maskAssetId: 'mask',
          explanation: 'Edit masked panes.',
        }))
        .mockImplementationOnce(async request => generalImageTestTurn(request, {
          kind: 'critique',
          verdict: 'accept',
          summary: 'Improved contents inside the panes.',
          issues: [],
        })),
      experiment: vi.fn(),
      imageEdit: vi.fn().mockResolvedValue({
        pixels: encodeGeneralImagePixels(width, height, candBytes)!,
        summary: 'Edited masked panes.',
        measurements: {},
        chargedMicros: 50_000,
        costStatus: 'actual',
      }),
      cancel: vi.fn().mockResolvedValue(undefined),
    };
    const canvas: GeneralImageCanvasPort = { capture: vi.fn(), publish: vi.fn() };
    const controller = createGeneralImageTaskController(worker, canvas, {
      createTaskId: () => 'task-lock-summary',
      createPreview: async (image, assetId, role) => ({ assetId, role, width: image.width, height: image.height, dataUrl: 'data:image/png;base64,AA==' }),
    });

    await controller.start({
      goal: 'Make what you see through the locker glass look real.',
      assets: [source, mask],
      binding: { documentId: 'doc-1', revision: 1, generation: 1 },
      sourceKey: null,
      sharePreviews: true,
      maxImageCostMicros: 2_000_000,
      maxModelCostMicros: 5_000_000,
    });

    const snap = controller.getSnapshot();
    expect(snap.phase).toBe('ready');
    const selected = snap.candidates.find(c => c.id === snap.selectedCandidateId);
    expect(selected?.pixelLock).toBeDefined();
    expect(selected?.pixelLock).toMatchObject({
      width,
      height,
      outsideAreaMaxDelta: 0,
      outsideAreaChangedPixels: 0,
      editableAreaPixels: 64,
      summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
    });
    expect(selected!.pixelLock!.insideAreaChangedPixels).toBeGreaterThan(0);
    expect(selected!.pixelLock!.changedAreaMaskAlpha8Base64.length).toBeGreaterThan(0);
    controller.dispose();
  });

  it('returns plain-language result scope sentences only when verified lock or whole-photo flag holds', () => {
    expect(PIXEL_LOCK_COPY.zeroOutsideSentence).toBe('Only the marked area was changed. 0 pixels changed outside it.');
    expect(PIXEL_LOCK_COPY.wholePhotoChoiceSentence).toBe('The whole photo was open to change — your choice');

    const verifiedLock = {
      changedAreaMaskAlpha8Base64: btoa(String.fromCharCode(255, 0)),
      width: 2,
      height: 1,
      inwardFeatherPx: 2,
      outsideAreaMaxDelta: 0,
      outsideAreaChangedPixels: 0,
      insideAreaChangedPixels: 1,
      editableAreaPixels: 1,
      summarySentence: PIXEL_LOCK_COPY.zeroOutsideSentence,
    };
    expect(generalImageResultScopeSentence({ pixelLock: verifiedLock, editScope: { kind: 'region' } })).toEqual({
      kind: 'locked',
      text: PIXEL_LOCK_COPY.zeroOutsideSentence,
    });
    expect(generalImageResultScopeSentence({
      editScope: { kind: 'whole-photo', taskId: 'task-1', turnId: 0, grantedBy: 'user-click' },
    })).toEqual({
      kind: 'whole-photo',
      text: PIXEL_LOCK_COPY.wholePhotoChoiceSentence,
    });
    // Never emits either sentence when unverified or non-zero outside changes.
    expect(generalImageResultScopeSentence({ editScope: { kind: 'region' } })).toBeNull();
    expect(generalImageResultScopeSentence({})).toBeNull();
    expect(generalImageResultScopeSentence({ pixelLock: { ...verifiedLock, outsideAreaChangedPixels: 1 } })).toBeNull();
    expect(generalImageResultScopeSentence({ pixelLock: { ...verifiedLock, editableAreaPixels: 0 } })).toBeNull();
  });

  it('feathers inward boundaries in linear light with a raised-cosine curve while keeping outside pixels bit-identical', () => {
    const width = 20;
    const height = 20;
    const inside = (x: number, y: number) => x >= 5 && x < 15 && y >= 5 && y < 15;
    const source = makeRgba(width, height, () => [0, 0, 0, 255]);
    const mask = makeRgba(width, height, (x, y) => (inside(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
    // Candidate is pure white everywhere (including outside the mask to prove outside lock).
    const candidate = makeRgba(width, height, () => [255, 255, 255, 255]);

    // Feather width = 3 -> reach = 4, so d=2 inside has linear weight w = 0.5 -> raised-cosine blend = 0.5.
    // Linear-light 50% between 0 and 255 encodes to sRGB ~188 (not gamma-darkened sRGB 128).
    const result = compositeWithInwardMaskLock(source, candidate, mask, width, height, 3);
    expect(result.outsideFeatherMaxDelta).toBe(0);
    expect(result.outsideAreaChangedPixels).toBe(0);
    // Outside pixel (x=4, y=10) stays bit-exact 0.
    expect(result.pixels[(10 * width + 4) * 4]).toBe(0);
    // Distance 1 inside (x=5, y=10): w=0.25 -> raised-cosine = 0.5*(1 - cos(pi/4)) ≈ 0.1464 -> linearToSrgb ≈ 106.
    const d1 = result.pixels[(10 * width + 5) * 4]!;
    // Distance 2 inside (x=6, y=10): w=0.5 -> raised-cosine = 0.5 -> linearToSrgb ≈ 188 (> 180, well above sRGB 128).
    const d2 = result.pixels[(10 * width + 6) * 4]!;
    // Distance 3 inside (x=7, y=10): w=0.75 -> raised-cosine ≈ 0.8536 -> linearToSrgb ≈ 238.
    const d3 = result.pixels[(10 * width + 7) * 4]!;
    // Interior (x=9, y=10): w=1 -> exact 255.
    const interior = result.pixels[(10 * width + 9) * 4]!;

    expect(d1).toBeGreaterThan(95);
    expect(d1).toBeLessThan(118);
    expect(d2).toBeGreaterThanOrEqual(185);
    expect(d2).toBeLessThanOrEqual(190);
    expect(d3).toBeGreaterThan(230);
    expect(d3).toBeLessThan(245);
    expect(interior).toBe(255);

    // Identical source and candidate produce zero inside changes (no LUT rounding drift).
    const same = compositeWithInwardMaskLock(source, source, mask, width, height, 3);
    expect(same.insideAreaChangedPixels).toBe(0);
  });
});
