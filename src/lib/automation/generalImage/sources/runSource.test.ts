import { describe, expect, it, vi } from 'vitest';
import type { RgbCrop, Source } from '@/lib/automation/generalImage/layerProgramTypes';
import { BRAND_MARK_ASPECT_MISMATCH_COPY } from '@/lib/automation/generalImage/logoPlacementCopy';
import { computeRing } from '@/lib/automation/generalImage/matteExpr';
import { applyOperationsPreviewRgba } from '@/lib/automation/generalImage/methodLocalOperations';
import { renderLocalMaskedTone } from '@/lib/automation/generalImage/operationDeviceSkill';
import { repairGeneralImageCorner } from '@/lib/automation/generalImage/operationRaster';
import { operationTestPhoto } from '@/lib/automation/generalImage/operationTestFixtures';
import { encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import { buildTier0SceneModel } from '@/lib/automation/generalImage/sceneModel';
import {
  runSource,
  runSourceWithContext,
  SourceRegistry,
  SourceUnavailableError,
  type SourcePlugin,
} from './index';

function makeCrop(width: number, height: number, fill: readonly [number, number, number] = [120, 140, 160]): RgbCrop {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = fill[0];
    data[i * 4 + 1] = fill[1];
    data[i * 4 + 2] = fill[2];
    data[i * 4 + 3] = 255;
  }
  return { width, height, roi: { x: 0, y: 0, width, height }, data };
}

function makeMaskBox(width: number, height: number, x0: number, y0: number, x1: number, y1: number): Uint8Array {
  const m = new Uint8Array(width * height);
  for (let y = y0; y < y1; y++) m.fill(255, y * width + x0, y * width + x1);
  return m;
}

describe('sources plug-in seam and runSource', () => {
  it.each([
    { op: 'replace-logo', params: { corner: 'bottom-right' } },
    { asset: 'replacement-logo', fit: 'contain' },
  ] as const satisfies readonly Source[])('explains a mismatched replacement logo in the Ask source path (%j)', async source => {
    const pixels = operationTestPhoto(true);
    const artwork = new Uint8Array(42 * 42 * 4);
    for (let y = 1; y <= 40; y++) for (let x = 1; x <= 40; x++) {
      artwork.set([180, 20, 30, 255], (y * 42 + x) * 4);
    }
    const scene = buildTier0SceneModel({
      pixels, nativeSize: pixels, documentRevision: 'logo-aspect', logo: encodeGeneralImagePixels(42, 42, artwork)!,
    })!;
    const mark = scene.getCornerRepair('bottom-right')?.mark;
    if (!mark) throw new Error('Expected a measured slot.');
    const { box } = mark;
    const mask = scene.resolvePartMask('corner-mark:bottom-right')!;
    const crop = { width: box.width, height: box.height, roi: box, data: new Uint8Array(box.width * box.height * 4) };
    const alpha = new Uint8Array(box.width * box.height);
    for (let y = 0; y < box.height; y++) {
      const start = (box.y + y) * pixels.width + box.x;
      crop.data.set(scene.source.data.subarray(start * 4, (start + box.width) * 4), y * box.width * 4);
      alpha.set(mask.subarray(start, start + box.width), y * box.width);
    }
    expect(alpha.some(Boolean)).toBe(true);
    const ring = computeRing(alpha, box.width, box.height, 4);
    await expect(runSourceWithContext(source, crop, alpha, ring, { sceneModel: scene }))
      .rejects.toThrow(BRAND_MARK_ASPECT_MISMATCH_COPY);
  });

  it('refuses a surround fill when every source pixel is masked', async () => {
    const crop = makeCrop(60, 60);
    const alpha = new Uint8Array(3600).fill(255);
    await expect(async () => runSource({ fill: 'match-ring' }, crop, alpha, new Uint8Array(3600)))
      .rejects.toBeInstanceOf(SourceUnavailableError);
  });

  it('uses a legacy remove-mark box only to recover missing local context', async () => {
    const crop = makeCrop(60, 60);
    const alpha = new Uint8Array(3600).fill(255);
    const local = makeMaskBox(60, 60, 24, 24, 36, 36);
    for (let i = 0; i < local.length; i++) {
      if (local[i]) crop.data.set([225, 24, 36, 255], i * 4);
    }
    const result = await runSource({ op: 'remove-mark', params: { left: 4000, top: 4000, right: 6000, bottom: 6000 } },
      crop, alpha, new Uint8Array(3600));
    expect(Buffer.from(result.data)).toEqual(Buffer.from(makeCrop(60, 60).data));
  });

  it('enforces zero outside-matte delta even when a hostile stub Source corrupts every pixel', async () => {
    const crop = makeCrop(64, 64, [90, 110, 135]);
    const alpha = makeMaskBox(64, 64, 20, 18, 44, 42);
    const ring = computeRing(alpha, 64, 64, 4);

    const hostilePlugin: SourcePlugin = {
      id: 'test:hostile',
      canHandle: () => true,
      execute(_source, rgbCrop) {
        const corrupted = new Uint8Array(rgbCrop.data.length);
        for (let i = 0; i < corrupted.length; i += 4) {
          corrupted[i] = 255 - rgbCrop.data[i]!;
          corrupted[i + 1] = (rgbCrop.data[i + 1]! + 123) & 255;
          corrupted[i + 2] = rgbCrop.data[i + 2]! ^ 0xff;
          corrupted[i + 3] = 17;
        }
        return { ...rgbCrop, data: corrupted };
      },
    };
    const registry = new SourceRegistry([hostilePlugin]);
    const result = await registry.run({ fill: [10, 20, 30] }, crop, alpha, ring);

    let maxOutsideDelta = 0;
    let insideChanged = 0;
    for (let i = 0; i < alpha.length; i++) {
      const o = i * 4;
      if (alpha[i] === 0) {
        for (let ch = 0; ch < 4; ch++) {
          maxOutsideDelta = Math.max(maxOutsideDelta, Math.abs(result.data[o + ch]! - crop.data[o + ch]!));
        }
      } else {
        if (result.data[o] !== crop.data[o]) insideChanged++;
        expect(result.data[o + 3]).toBe(255);
      }
    }
    expect(maxOutsideDelta).toBe(0);
    expect(insideChanged).toBe((44 - 20) * (42 - 18));
  });

  it('executes fill Sources (rgb, transparent, match-ring) with exact pixel lock', async () => {
    const crop = makeCrop(60, 60, [242, 240, 238]);
    // Put a red sticker inside 20..40.
    for (let y = 20; y < 40; y++) {
      for (let x = 20; x < 40; x++) {
        const o = (y * 60 + x) * 4;
        crop.data[o] = 210; crop.data[o + 1] = 24; crop.data[o + 2] = 30;
      }
    }
    const alpha = makeMaskBox(60, 60, 20, 20, 40, 40);
    const ring = computeRing(alpha, 60, 60, 5);

    const matched = await runSource({ fill: 'match-ring' }, crop, alpha, ring);
    expect(matched.data[(30 * 60 + 30) * 4]).toBe(242);
    expect(matched.data[(30 * 60 + 30) * 4 + 1]).toBe(240);
    expect(matched.data[(30 * 60 + 30) * 4 + 2]).toBe(238);
    expect(matched.data[(5 * 60 + 5) * 4]).toBe(242);

    const transparent = await runSource({ fill: 'transparent' }, crop, alpha, ring);
    expect(transparent.data[(30 * 60 + 30) * 4 + 3]).toBe(0);
    expect(transparent.data[(5 * 60 + 5) * 4 + 3]).toBe(255);

    const solid = await runSource({ fill: [12, 34, 56] }, crop, alpha, ring);
    expect(solid.data[(30 * 60 + 30) * 4]).toBe(12);
    expect(solid.data[(30 * 60 + 30) * 4 + 1]).toBe(34);
    expect(solid.data[(30 * 60 + 30) * 4 + 2]).toBe(56);
  });

  it('maintains byte parity with existing typed device executors wrapped as { op } Sources', async () => {
    // 1. remove-corner-mark byte parity against repairGeneralImageCorner.
    const cornerPhoto = operationTestPhoto(true);
    const scene = buildTier0SceneModel({
      pixels: cornerPhoto,
      nativeSize: { width: cornerPhoto.width, height: cornerPhoto.height },
      documentRevision: 'parity-corner',
    })!;
    const repair = scene.getCornerRepair('bottom-right')!;
    const directCorner = repairGeneralImageCorner(scene.source, repair)!;
    const cornerMask = scene.resolvePartMask('corner-mark:bottom-right')!;
    const cornerRing = computeRing(cornerMask, scene.source.width, scene.source.height, 4);
    const cropFull: RgbCrop = {
      width: scene.source.width,
      height: scene.source.height,
      roi: { x: 0, y: 0, width: scene.source.width, height: scene.source.height },
      data: scene.source.data,
    };
    const viaSource = await runSourceWithContext(
      { op: 'remove-corner-mark', params: { corner: 'bottom-right' } },
      cropFull,
      cornerMask,
      cornerRing,
      { sceneModel: scene },
    );
    expect(viaSource.data).toEqual(directCorner.data);

    // 2. masked-tone byte parity against renderLocalMaskedTone.
    const productMask = scene.resolvePartMask('product')!;
    const productRing = computeRing(productMask, scene.source.width, scene.source.height, 4);
    const directTone = renderLocalMaskedTone(scene.source, productMask, scene.source, 350);
    const toneViaSource = await runSourceWithContext(
      { op: 'masked-tone', params: { exposureMilliEv: 350 } },
      cropFull,
      productMask,
      productRing,
    );
    expect(toneViaSource.data).toEqual(directTone.data);

    // 3. adjust-tone-colour byte parity against applyOperationsPreviewRgba.
    const fullAlpha = new Uint8Array(scene.source.width * scene.source.height).fill(255);
    const zeroRing = new Uint8Array(scene.source.width * scene.source.height);
    const directAdj = applyOperationsPreviewRgba(scene.source.data, scene.source.width, scene.source.height, [
      { kind: 'exposure', exposureMilliEv: 250 },
      { kind: 'vibrance', saturationPermille: 150, vibrancePermille: 0 },
    ]);
    const adjViaSource = await runSourceWithContext(
      { op: 'adjust-tone-colour', params: { exposureMilliEv: 250, temperaturePermille: 0, tintPermille: 0, saturationPermille: 150 } },
      cropFull,
      fullAlpha,
      zeroRing,
    );
    expect(adjViaSource.data).toEqual(directAdj);
  });

  it('reconstructs periodic stripes via on-device donor inpainting and delegates worker/generative ports', async () => {
    const w = 120;
    const h = 100;
    const truth = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      const stripe = (y % 10) < 4 ? 195 : 85;
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        truth[o] = stripe; truth[o + 1] = stripe; truth[o + 2] = stripe; truth[o + 3] = 255;
      }
    }
    const marked = truth.slice();
    const alpha = makeMaskBox(w, h, 44, 34, 76, 62);
    const ring = computeRing(alpha, w, h, 6);
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] === 0) continue;
      marked[i * 4] = 220; marked[i * 4 + 1] = 20; marked[i * 4 + 2] = 30;
    }
    const crop: RgbCrop = { width: w, height: h, roi: { x: 0, y: 0, width: w, height: h }, data: marked };
    const repaired = await runSource({ inpaint: 'donor' }, crop, alpha, ring);

    let insideMae = 0;
    let insideCount = 0;
    let outsideMax = 0;
    for (let i = 0; i < alpha.length; i++) {
      const o = i * 4;
      if (alpha[i] === 0) {
        outsideMax = Math.max(outsideMax, Math.abs(repaired.data[o]! - marked[o]!));
      } else {
        insideMae += Math.abs(repaired.data[o]! - truth[o]!);
        insideCount++;
      }
    }
    expect(outsideMax).toBe(0);
    expect(insideMae / insideCount).toBeLessThan(2);

    // High-contrast non-repeating diagonal boundary crossing the mark: exemplar fallback continues the edge.
    const diagTruth = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const o = (y * w + x) * 4;
        const leftSide = x < y + 10;
        diagTruth[o] = leftSide ? 220 : 40;
        diagTruth[o + 1] = leftSide ? 190 : 50;
        diagTruth[o + 2] = leftSide ? 140 : 65;
        diagTruth[o + 3] = 255;
      }
    }
    const diagMarked = diagTruth.slice();
    for (let i = 0; i < alpha.length; i++) {
      if (alpha[i] === 0) continue;
      diagMarked[i * 4] = 30; diagMarked[i * 4 + 1] = 200; diagMarked[i * 4 + 2] = 60;
    }
    const diagCrop: RgbCrop = { width: w, height: h, roi: { x: 0, y: 0, width: w, height: h }, data: diagMarked };
    const diagRepaired = await runSource({ inpaint: 'donor' }, diagCrop, alpha, ring);
    let diagInsideErr = 0, diagOutsideMax = 0;
    for (let i = 0; i < alpha.length; i++) {
      const o = i * 4;
      if (alpha[i] === 0) {
        for (let ch = 0; ch < 4; ch++) {
          diagOutsideMax = Math.max(diagOutsideMax, Math.abs(diagRepaired.data[o + ch]! - diagMarked[o + ch]!));
        }
      } else {
        diagInsideErr += Math.abs(diagRepaired.data[o]! - diagTruth[o]!)
          + Math.abs(diagRepaired.data[o + 1]! - diagTruth[o + 1]!)
          + Math.abs(diagRepaired.data[o + 2]! - diagTruth[o + 2]!);
      }
    }
    expect(diagOutsideMax).toBe(0);
    expect(diagInsideErr / (insideCount * 3)).toBeLessThan(6);

    // Generative & LaMa sources fail closed with SourceUnavailableError when no port is wired.
    const gen: Source = { generative: { prompt: 'realistic interior', refs: [] } };
    await expect(runSource(gen, crop, alpha, ring)).rejects.toThrow(SourceUnavailableError);
    await expect(runSource({ inpaint: 'lama' }, crop, alpha, ring)).rejects.toThrow(SourceUnavailableError);

    // When a generative port is supplied, runSource delegates and clamps output to alpha.
    const genSpy = vi.fn(async () => ({ ...crop, data: truth.slice() }));
    const genRes = await runSourceWithContext(gen, crop, alpha, ring, { runGenerative: genSpy });
    expect(genSpy).toHaveBeenCalledTimes(1);
    expect(genRes.data).toEqual(truth);
  });

  it('places transparent asset Source inside matte in linear light', async () => {
    const crop = makeCrop(80, 80, [244, 244, 244]);
    const alpha = makeMaskBox(80, 80, 48, 48, 74, 74);
    const ring = computeRing(alpha, 80, 80, 4);
    const logoData = new Uint8Array(16 * 16 * 4);
    for (let y = 2; y < 14; y++) {
      for (let x = 2; x < 14; x++) {
        const o = (y * 16 + x) * 4;
        logoData[o] = 20; logoData[o + 1] = 60; logoData[o + 2] = 190; logoData[o + 3] = 255;
      }
    }
    const placed = await runSourceWithContext(
      { asset: 'brand-logo', fit: 'corner-inset' },
      crop,
      alpha,
      ring,
      { resolveAsset: () => ({ width: 16, height: 16, data: logoData }) },
    );
    // Center of mask received blue logo ink; exterior stayed untouched.
    const mid = (61 * 80 + 61) * 4;
    expect(placed.data[mid + 2]).toBeGreaterThan(150);
    expect(placed.data[mid]).toBeLessThan(50);
    expect(placed.data[(10 * 80 + 10) * 4]).toBe(244);
  });
});
