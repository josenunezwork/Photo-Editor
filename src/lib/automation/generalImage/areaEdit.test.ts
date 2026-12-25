import { describe, expect, it } from 'vitest';
import { decodeGeneralImagePixels, encodeGeneralImagePixels, generalImageByteLength } from './pixels';
import { GENERAL_IMAGE_LIMITS } from './types';
import {
  MAX_MASKED_AREA_REQUEST_PIXELS,
  MAX_MULTI_CANDIDATE_MASKED_AREA_REQUEST_PIXELS,
  chooseAreaProviderSize,
  clampServiceCandidateOutsideMask,
  changeWhollyInsideMark,
  compositeAreaEditPatch,
  downsampleAreaSourceRgba,
  encodeAreaRequestMaskRgba,
  ensureFeatheredAreaMask,
  measureOutsideFeatherMaxDelta,
  planAreaEditCrop,
  sliceAreaMaskRect,
} from './areaEdit';
import { imageVariantsFitBounds } from './imageVariantBounds';
import { planWholePhotoScale } from './wholePhotoScale';

describe('areaEdit', () => {
  it('feathers a binary selection with compact support so pixels beyond the feather stay strictly zero', () => {
    const width = 120;
    const height = 100;
    const binary = new Float32Array(width * height);
    for (let y = 35; y < 65; y += 1) {
      for (let x = 40; x < 80; x += 1) {
        binary[y * width + x] = 1;
      }
    }

    const feathered = ensureFeatheredAreaMask(binary, width, height, { featherRadiusPx: 6 });
    expect(feathered[50 * width + 60]).toBe(1);
    // Boundary pixel has intermediate feather weight in (0, 1).
    const edgeWeight = feathered[50 * width + 40]!;
    expect(edgeWeight).toBeGreaterThan(0.1);
    expect(edgeWeight).toBeLessThan(0.9);
    // Beyond compact support (2 * passRadius = 6 px outside raw [40..79]x[35..64]), weight is exact 0.
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        if (x < 33 || x > 86 || y < 28 || y > 71) {
          expect(feathered[y * width + x]).toBe(0);
        }
      }
    }
  });

  it('plans a padded area crop on a 48 MP (8000x6000) photo at the best provider resolution', () => {
    const docWidth = 8000;
    const docHeight = 6000;
    // Mark a 1200x900 object on a 48 MP frame without allocating 48M floats in a slow nested loop: set rows directly.
    const mask = new Float32Array(docWidth * docHeight);
    const rowOnes = new Float32Array(1200).fill(1);
    for (let y = 2200; y < 3100; y += 1) {
      mask.set(rowOnes, y * docWidth + 3000);
    }

    const gemini1k = planAreaEditCrop(mask, docWidth, docHeight, {
      provider: 'gemini',
      executionRevision: 'gemini-image-jpeg-v4',
    });
    expect(gemini1k).not.toBeNull();
    expect(gemini1k!.cropped).toBe(true);
    // 1200x900 + 300px padding on each side = 1800x1500 crop box.
    expect(gemini1k!.cropRect).toEqual({ x: 2700, y: 1900, width: 1800, height: 1500 });
    // Best 1K Gemini carrier for 1800x1500 (6:5 = 1.2) is 1152x928 (5:4) or 1200x896 (4:3): 1113x928 = 1,032,864 px.
    expect(gemini1k!.requestWidth).toBeLessThanOrEqual(1200);
    expect(gemini1k!.requestHeight).toBeLessThanOrEqual(928);
    expect(gemini1k!.effectiveAreaWidth).toBeGreaterThanOrEqual(740);
    expect(gemini1k!.effectiveAreaHeight).toBeGreaterThanOrEqual(550);

    const gemini2k = planAreaEditCrop(mask, docWidth, docHeight, {
      provider: 'gemini',
      executionRevision: 'gemini-image-jpeg-2k-v3',
    });
    expect(gemini2k).not.toBeNull();
    // 1800x1500 fits natively inside 2528x1696 (2.7 MP <= 4.19 MP) at 100% 1:1 native 48 MP detail!
    expect(gemini2k!.requestWidth).toBe(1800);
    expect(gemini2k!.requestHeight).toBe(1500);
    expect(gemini2k!.pixelRetention).toBe(1);
    expect(gemini2k!.effectiveAreaPixels).toBe(1200 * 900);

    const openai = planAreaEditCrop(mask, docWidth, docHeight, { provider: 'openai' });
    expect(openai).not.toBeNull();
    expect(openai!.requestWidth).toBe(1800);
    expect(openai!.requestHeight).toBe(1500);
    expect(generalImageByteLength(openai!.requestWidth, openai!.requestHeight)).not.toBeNull();
  });

  it('keeps OpenAI and Gemini 2K request dimensions inside the 3x masked task asset budget on 16 MP full-background masks', () => {
    for (const [cropW, cropH] of [
      [4000, 4000],
      [3400, 2600],
      [1900, 3200],
      [4200, 1500],
      [640, 480],
    ] as const) {
      const chosen = chooseAreaProviderSize(cropW, cropH, { provider: 'openai' });
      expect(chosen.width * chosen.height).toBeLessThanOrEqual(MAX_MASKED_AREA_REQUEST_PIXELS);
      expect(chosen.width * chosen.height * 3).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
      let paddedW = Math.max(1024, Math.ceil(chosen.width / 16) * 16);
      let paddedH = Math.max(1024, Math.ceil(chosen.height / 16) * 16);
      if (paddedW / paddedH < 1 / 3) paddedW = Math.ceil(paddedH / 3 / 16) * 16;
      if (paddedW / paddedH > 3) paddedH = Math.ceil(paddedW / 3 / 16) * 16;
      expect(paddedW).toBeLessThanOrEqual(3840);
      expect(paddedH).toBeLessThanOrEqual(2160);
      expect(generalImageByteLength(paddedW, paddedH)).not.toBeNull();

      const gemini2k = chooseAreaProviderSize(cropW, cropH, {
        provider: 'gemini',
        executionRevision: 'gemini-image-jpeg-2k-v3',
      });
      expect(gemini2k.width * gemini2k.height * 3).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);

      const threeOpenAi = chooseAreaProviderSize(cropW, cropH, { provider: 'openai', candidateCount: 3 });
      expect(threeOpenAi.width * threeOpenAi.height).toBeLessThanOrEqual(MAX_MULTI_CANDIDATE_MASKED_AREA_REQUEST_PIXELS);
      expect(imageVariantsFitBounds({
        width: threeOpenAi.width,
        height: threeOpenAi.height,
        hasMask: true,
        variants: 3,
        availableCandidateSlots: 3,
      })).toBe(true);

      const threeGemini2k = chooseAreaProviderSize(cropW, cropH, {
        provider: 'gemini',
        executionRevision: 'gemini-image-jpeg-2k-v3',
        candidateCount: 3,
      });
      expect(imageVariantsFitBounds({
        width: threeGemini2k.width,
        height: threeGemini2k.height,
        hasMask: true,
        variants: 3,
        availableCandidateSlots: 3,
      })).toBe(true);
    }
  });

  it('leaves an attached image its room in the request, for a large mark and for a whole photo', () => {
    const attachedPixels = 1209 * 297, target = { provider: 'python', candidateCount: 1, attachedPixels } as const;
    const mark = chooseAreaProviderSize(2496, 1308, target), photo = planWholePhotoScale(2496, 1664, { providerTarget: target })!;
    expect(3 * mark.width * mark.height + attachedPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
    expect(2 * photo.requestWidth * photo.requestHeight + attachedPixels).toBeLessThanOrEqual(GENERAL_IMAGE_LIMITS.maxTotalPixels);
    expect(mark.width).toBeGreaterThan(2000);
  });

  it('preserves nonzero feather support in downsampled masks and guarantees bit-identity outside the feather on paste-back', () => {
    const docWidth = 320;
    const docHeight = 240;
    const fullOriginal = new Uint8Array(docWidth * docHeight * 4);
    for (let y = 0; y < docHeight; y += 1) {
      for (let x = 0; x < docWidth; x += 1) {
        const idx = (y * docWidth + x) * 4;
        fullOriginal[idx] = (x * 13 + y * 7) & 255;
        fullOriginal[idx + 1] = (x * 5 + y * 19 + 40) & 255;
        fullOriginal[idx + 2] = (x * 23 + y * 3 + 90) & 255;
        fullOriginal[idx + 3] = 255;
      }
    }

    const rawMask = new Float32Array(docWidth * docHeight);
    for (let y = 90; y < 150; y += 1) {
      for (let x = 110; x < 200; x += 1) {
        rawMask[y * docWidth + x] = 1;
      }
    }
    const feathered = ensureFeatheredAreaMask(rawMask, docWidth, docHeight, { featherRadiusPx: 8 });
    const plan = planAreaEditCrop(feathered, docWidth, docHeight, { provider: 'openai' })!;
    expect(plan).not.toBeNull();

    // Simulate a smaller provider return (half crop size) that completely alters EVERY pixel, even outside the mask!
    const candW = Math.floor(plan.cropRect.width / 2);
    const candH = Math.floor(plan.cropRect.height / 2);
    const cropMask = sliceAreaMaskRect(feathered, docWidth, plan.cropRect);
    const cropOriginal = new Uint8Array(plan.cropRect.width * plan.cropRect.height * 4);
    for (let row = 0; row < plan.cropRect.height; row += 1) {
      const src = ((plan.cropRect.y + row) * docWidth + plan.cropRect.x) * 4;
      cropOriginal.set(fullOriginal.subarray(src, src + plan.cropRect.width * 4), row * plan.cropRect.width * 4);
    }

    const downsampledSource = downsampleAreaSourceRgba(cropOriginal, plan.cropRect.width, plan.cropRect.height, candW, candH);
    expect(downsampledSource.length).toBe(candW * candH * 4);
    const requestMask = encodeAreaRequestMaskRgba(cropMask, plan.cropRect.width, plan.cropRect.height, candW, candH);
    expect(requestMask[3]).toBe(0); // Top-left corner of padded box is outside feather -> strictly 0.

    const noisyProviderReturn = new Uint8Array(candW * candH * 4);
    for (let i = 0; i < noisyProviderReturn.length; i += 4) {
      noisyProviderReturn[i] = 240;
      noisyProviderReturn[i + 1] = 30;
      noisyProviderReturn[i + 2] = 180;
      noisyProviderReturn[i + 3] = 255;
    }

    const composite = compositeAreaEditPatch(
      cropOriginal,
      cropMask,
      noisyProviderReturn,
      plan.cropRect.width,
      plan.cropRect.height,
      candW,
      candH,
    );

    expect(composite.outsideFeatherMaxDelta).toBe(0);
    expect(composite.changedPixels).toBeGreaterThan(4000);
    expect(composite.overlayLayerRgba).not.toBeNull();

    // Paste composited crop back into a copy of the full document and verify every pixel with feathered[i] === 0 is bit-identical.
    const fullAfter = new Uint8Array(fullOriginal);
    for (let row = 0; row < plan.cropRect.height; row += 1) {
      const dst = ((plan.cropRect.y + row) * docWidth + plan.cropRect.x) * 4;
      const src = row * plan.cropRect.width * 4;
      for (let col = 0; col < plan.cropRect.width; col += 1) {
        const a = composite.overlayLayerRgba![src + col * 4 + 3]!;
        if (a === 0) continue;
        fullAfter[dst + col * 4] = composite.overlayLayerRgba![src + col * 4]!;
        fullAfter[dst + col * 4 + 1] = composite.overlayLayerRgba![src + col * 4 + 1]!;
        fullAfter[dst + col * 4 + 2] = composite.overlayLayerRgba![src + col * 4 + 2]!;
        fullAfter[dst + col * 4 + 3] = a;
      }
    }

    expect(measureOutsideFeatherMaxDelta(fullOriginal, fullAfter, feathered)).toBe(0);
  });

  it('clamps unmasked image-service output to exact source bytes outside mask support', () => {
    const source = encodeGeneralImagePixels(
      2,
      1,
      new Uint8Array([10, 20, 30, 255, 200, 210, 220, 180]),
    )!;
    const unmasked = encodeGeneralImagePixels(
      2,
      1,
      new Uint8Array([90, 95, 100, 128, 70, 75, 80, 255]),
    )!;
    const mask = encodeGeneralImagePixels(2, 1, new Uint8Array([0, 0, 0, 255, 0, 0, 0, 0]))!;
    const clamped = clampServiceCandidateOutsideMask(source, unmasked, mask);
    expect(Array.from(decodeGeneralImagePixels(clamped)!)).toEqual([
      90, 95, 100, 255, 200, 210, 220, 180,
    ]);
  });

  it('leaves no line of a removed thing that reaches the outline of the mark, and nothing past where the mark fades', () => {
    const width = 80, height = 24;
    const mark = new Float32Array(width * height), photo = new Uint8Array(width * height * 4), clean = new Uint8Array(width * height * 4);
    for (let i = 0; i < mark.length; i += 1) {
      const x = i % width;
      mark[i] = x >= 20 && x < 60 ? 1 : 0;
      // A dark thing that fills the mark to its outline, on a light wall.
      photo.set(x >= 20 && x < 60 ? [30, 30, 30, 255] : [200, 200, 200, 255], i * 4);
      clean.set([200, 200, 200, 255], i * 4);
    }
    const weights = ensureFeatheredAreaMask(mark, width, height, { featherRadiusPx: 8 });
    const reach = weights.map(weight => (weight > 0 ? 1 : 0));
    changeWhollyInsideMark(weights);
    expect(weights.map(weight => (weight > 0 ? 1 : 0))).toEqual(reach);
    const { compositedCropRgba } = compositeAreaEditPatch(photo, weights, clean, width, height, width, height);
    const row = Array.from({ length: width }, (_, x) => compositedCropRgba[(12 * width + x) * 4]!);
    expect(Math.min(...row)).toBeGreaterThanOrEqual(198);
  });
});
