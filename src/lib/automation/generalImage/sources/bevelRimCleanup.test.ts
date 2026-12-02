import { describe, expect, it, vi } from 'vitest';
import { computeRing, DEFAULT_MATTE_BAND_PX } from '@/lib/automation/generalImage/matteExpr';
import type { ResolvedMatte, RgbCrop, RunSourceFn } from '@/lib/automation/generalImage/layerProgramTypes';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { detectOpenBevelRim } from './bevelRimCleanup';
import { renderLayerSource } from './layerSourceComposite';

function makeRibbedStickerScene(options: {
  readonly withSticker: boolean;
  readonly bevelPx?: number;
  readonly maskExpandPx?: number;
  readonly touchingBar?: boolean;
}) {
  const width = 140;
  const height = 100;
  const roi = { x: 0, y: 0, width, height };
  const data = new Uint8Array(width * height * 4);
  const alpha = new Uint8Array(width * height);
  const bx0 = 36, bx1 = 104, by0 = 30, by1 = 70;
  const bevel = options.bevelPx ?? 2;
  const expand = options.maskExpandPx ?? 0;

  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const i = y * width + x;
      // Vertical aluminum ribbing (period 4 px).
      const rib = 172 + Math.round(34 * Math.sin((x * Math.PI) / 2));
      let r = rib, g = rib, b = rib;

      const inSticker = x >= bx0 && x < bx1 && y >= by0 && y < by1;
      const inBevel = !inSticker
        && x >= bx0 - bevel && x < bx1 + bevel
        && y >= by0 - bevel && y < by1 + bevel;

      if (options.withSticker) {
        if (inSticker) {
          r = 244; g = 244; b = 244;
        } else if (inBevel) {
          const dist = Math.max(bx0 - x, x - (bx1 - 1), by0 - y, y - (by1 - 1));
          const drop = dist === 1 ? 62 : dist === 2 ? 32 : 16;
          r = Math.max(0, rib - drop);
          g = Math.max(0, rib - drop);
          b = Math.max(0, rib - drop);
        }
      }

      // Optional adversarial external dark strip continuing outward from the right side.
      if (options.touchingBar && y >= 42 && y < 58 && x >= bx1 && x < bx1 + 14) {
        r = 52; g = 52; b = 52;
      }

      data.set([r, g, b, 255], i * 4);
      if (x >= bx0 - expand && x < bx1 + expand && y >= by0 - expand && y < by1 + expand) {
        alpha[i] = 255;
      }
    }
  }

  const crop: RgbCrop = { ...roi, roi, data };
  const band = computeRing(alpha, width, height, DEFAULT_MATTE_BAND_PX);
  const matte: ResolvedMatte = { roi, alpha, band, reliable: true, edge: 'open' };
  return { crop, matte, bx0, bx1, by0, by1 };
}

describe('open-edge bevel rim cleanup', () => {
  it('detects and absorbs a 2-3 px sticker bevel rim inside matte.band', () => {
    const { crop, matte, bx0, bx1, by0, by1 } = makeRibbedStickerScene({ withSticker: true, bevelPx: 2 });
    const expanded = detectOpenBevelRim(crop, matte.alpha, matte.band);
    expect(expanded).not.toBeNull();

    // Every newly admitted pixel must stay strictly inside matte.band.
    for (let i = 0; i < expanded!.length; i++) {
      if (expanded![i] && !matte.alpha[i]) expect(matte.band[i]).toBeGreaterThan(0);
    }
    // Top and bottom 2-px bevel rows are absorbed; clean row at dist 4 stays untouched.
    expect(expanded![(by0 - 1) * crop.width + 70]).toBe(255);
    expect(expanded![(by0 - 2) * crop.width + 70]).toBe(255);
    expect(expanded![(by1 + 1) * crop.width + 70]).toBe(255);
    expect(expanded![(by0 - 4) * crop.width + 70]).toBe(0);
    expect(expanded![(by1 + 4) * crop.width + 70]).toBe(0);
    expect(expanded![50 * crop.width + (bx0 - 1)]).toBe(255);
    expect(expanded![50 * crop.width + (bx1 + 1)]).toBe(255);
  });

  it('returns null on a clean sham and on an already-wide mask', () => {
    const sham = makeRibbedStickerScene({ withSticker: false });
    expect(detectOpenBevelRim(sham.crop, sham.matte.alpha, sham.matte.band)).toBeNull();

    const wide = makeRibbedStickerScene({ withSticker: true, bevelPx: 2, maskExpandPx: 3 });
    expect(detectOpenBevelRim(wide.crop, wide.matte.alpha, wide.matte.band)).toBeNull();
  });

  it('never absorbs a continuing touching external neighbour at preview or native Keep', async () => {
    const { crop, matte, bx1 } = makeRibbedStickerScene({
      withSticker: true, bevelPx: 2, touchingBar: true,
    });
    const expanded = detectOpenBevelRim(crop, matte.alpha, matte.band);
    expect(expanded).not.toBeNull();

    // Continuing dark strip on the right must remain untouched in expanded alpha.
    for (let y = 44; y < 56; y++) {
      expect(expanded![y * crop.width + bx1]).toBe(0);
      expect(expanded![y * crop.width + bx1 + 1]).toBe(0);
    }

    const solver = vi.fn<RunSourceFn>((_source, srcCrop, mask) => {
      const out = srcCrop.data.slice();
      for (let i = 0; i < mask.length; i++) {
        if (mask[i]) out.set([172, 172, 172, 255], i * 4);
      }
      return { ...srcCrop, data: out };
    });

    const result = await renderLayerSource({ inpaint: 'donor' }, crop, matte, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledTimes(1);
    for (let y = 44; y < 56; y++) {
      for (const x of [bx1, bx1 + 1, bx1 + 2]) {
        const p = (y * crop.width + x) * 4;
        expect([...result.raster.data.subarray(p, p + 4)]).toEqual([52, 52, 52, 255]);
      }
    }

    // Native Keep with explicit permission must stay inside permission and protect the bar.
    const permission = new Uint8Array(crop.width * crop.height).fill(255);
    for (let y = 42; y < 58; y++) {
      for (let x = bx1; x < bx1 + 14; x++) permission[y * crop.width + x] = 0;
    }
    const kept = applyRetainedMaskedPatch(crop, {
      sourceSize: crop, roi: matte.roi, patch: result.patch, mask: result.alpha, band: matte.band,
      workingSource: crop, detail: 'none', nativeReplay: result.nativeReplay, featherPx: 0,
    }, permission);
    for (let y = 44; y < 56; y++) {
      const p = (y * crop.width + bx1) * 4;
      expect([...kept.data.subarray(p, p + 4)]).toEqual([52, 52, 52, 255]);
    }
  });

  it('does not expand a bounded removal matte', async () => {
    const { crop, matte } = makeRibbedStickerScene({ withSticker: true, bevelPx: 2 });
    const solver = vi.fn<RunSourceFn>((_source, srcCrop) => srcCrop);
    await renderLayerSource({ inpaint: 'donor' }, crop, { ...matte, edge: 'bounded' }, undefined, solver, crop, 'none');
    expect(solver).toHaveBeenCalledExactlyOnceWith({ inpaint: 'donor' }, crop, matte.alpha, matte.band, undefined);
  });
});
