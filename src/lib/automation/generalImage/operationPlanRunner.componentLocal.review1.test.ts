import { describe, expect, it, vi } from 'vitest';
import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { PixelRect } from '@/lib/automation/generalImage/layerProgramTypes';
import { computeRing, tightBounds } from '@/lib/automation/generalImage/matteExpr';
import { applyRetainedMaskedPatch } from '@/lib/automation/generalImage/operationPlanRunner';
import { renderLayerSource } from '@/lib/automation/generalImage/sources/layerSourceComposite';

// Review round 1 (agy-carbon) reproductions, kept as regression tests. Counts native heals so each test shows it
// reached `healComponentLocalNative`.
const calls = vi.hoisted(() => ({ native: 0 }));
vi.mock('./sources/componentLocalFill', async importOriginal => {
  const original = await importOriginal<typeof import('./sources/componentLocalFill')>();
  return {
    ...original,
    componentLocalFill: (...args: Parameters<typeof original.componentLocalFill>) => {
      if ((args[3]?.scale ?? 1) > 1) calls.native++;
      return original.componentLocalFill(...args);
    },
  };
});

const { componentLocalFill } = await import('./sources/componentLocalFill');

interface Image { width: number; height: number; data: Uint8Array }
const MAGENTA = [255, 0, 255] as const;

function downsampleSrgb(image: Image, scale: number): Image {
  const width = image.width / scale, height = image.height / scale;
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      for (let c = 0; c < 4; c++) {
        let sum = 0;
        for (let dy = 0; dy < scale; dy++) {
          for (let dx = 0; dx < scale; dx++) sum += image.data[((y * scale + dy) * image.width + x * scale + dx) * 4 + c]!;
        }
        data[(y * width + x) * 4 + c] = Math.round(sum / (scale * scale));
      }
    }
  }
  return { width, height, data };
}

function cropImage(image: Image, roi: PixelRect): Image {
  const data = new Uint8Array(roi.width * roi.height * 4);
  for (let y = 0; y < roi.height; y++) {
    const start = ((roi.y + y) * image.width + roi.x) * 4;
    data.set(image.data.subarray(start, start + roi.width * 4), y * roi.width * 4);
  }
  return { width: roi.width, height: roi.height, data };
}

function cropMask(mask: Uint8Array, fullWidth: number, roi: PixelRect): Uint8Array {
  const out = new Uint8Array(roi.width * roi.height);
  for (let y = 0; y < roi.height; y++) {
    const start = (roi.y + y) * fullWidth + roi.x;
    out.set(mask.subarray(start, start + roi.width), y * roi.width);
  }
  return out;
}

describe('component-local Keep: review round 1', () => {
  it('Finding 1 (operationPlanRunner.ts:276,623): nativeProtection is ignored in the collar outside a tight matte ROI', async () => {
    const scale = 4, workW = 80, workH = 60, natW = workW * scale, natH = workH * scale;
    const marked: Image = { width: natW, height: natH, data: new Uint8Array(natW * natH * 4) };
    const protect = new Uint8Array(natW * natH);
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        const g = Math.round(Math.sin(y * 0.4) * 12);
        marked.data.set([120 + g, 85 + g, 55 + g, 255], (y * natW + x) * 4);
      }
    }
    const fullWorkMask = new Uint8Array(workW * workH);
    for (const [px, py] of [[35, 30], [45, 30]] as const) {
      for (const [dx, dy] of [[0, 0], [1, 0], [0, 1], [1, 1]] as const) fullWorkMask[(py + dy) * workW + px + dx] = 255;
      for (let dy = 0; dy < 2 * scale; dy++) {
        for (let dx = 0; dx < 2 * scale; dx++) marked.data.set([240, 240, 240, 255], ((py * scale + dy) * natW + px * scale + dx) * 4);
      }
    }
    const roi = tightBounds(fullWorkMask, workW, workH);
    const natX0 = roi.x * scale, natY0 = roi.y * scale, natX1 = (roi.x + roi.width) * scale, natY1 = (roi.y + roi.height) * scale;
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        if (x >= natX0 - 32 && x < natX0 - 8 && y >= natY0 - 8 && y < natY0 + 16) continue;
        if (x >= natX0 && x < natX1 && y >= natY0 && y < natY1
          && fullWorkMask[Math.floor(y / scale) * workW + Math.floor(x / scale)]! > 0) continue;
        if (x % 4 < 2) {
          protect[y * natW + x] = 1;
          marked.data.set([...MAGENTA, 255], (y * natW + x) * 4);
        }
      }
    }
    const previewImg = downsampleSrgb(marked, scale);
    const roiMask = cropMask(fullWorkMask, workW, roi);
    const excludedFrame = Uint8Array.from(fullWorkMask, v => v ? 1 : 0);
    const fill = componentLocalFill(previewImg, roi, roiMask, { excludedFrame })!;
    const band = cropMask(computeRing(fullWorkMask, workW, workH, 4), workW, roi);
    const roiCrop = { ...cropImage(previewImg, roi), roi };
    const composited = await renderLayerSource({ fill: 'match-ring' }, roiCrop,
      { roi, alpha: roiMask, band, reliable: true }, undefined, () => fill.crop, previewImg, 'none');
    const sliceProtect = (r: PixelRect) => {
      const out = new Uint8Array(r.width * r.height);
      for (let i = 0; i < out.length; i++) out[i] = protect[(r.y + Math.floor(i / r.width)) * natW + r.x + i % r.width]!;
      return out;
    };
    expect(composited.nativeReplay?.kind).toBe('component-local');
    const step = {
      sourceSize: { width: workW, height: workH }, roi, patch: composited.patch, mask: composited.alpha, band,
      featherPx: 0, detail: 'none' as const, nativeReplay: composited.nativeReplay,
      nativeWriteLimit: (r: PixelRect) => Uint8Array.from(sliceProtect(r), v => v ? 0 : 255),
      nativeProtection: sliceProtect,
    };
    const before = calls.native;
    const kept = applyRetainedMaskedPatch(marked, step);
    expect(calls.native).toBeGreaterThan(before);
    let magentaCopiedIntoSpecks = 0;
    for (let i = 0; i < natW * natH; i++) {
      const o = i * 4;
      const changed = [0, 1, 2].some(c => kept.data[o + c] !== marked.data[o + c]);
      if (changed && kept.data[o]! > 180 && kept.data[o + 1]! < 70 && kept.data[o + 2]! > 180) magentaCopiedIntoSpecks++;
    }
    expect(magentaCopiedIntoSpecks).toBe(0);

    // Protection that cannot answer for the collar outside the ROI declines the native heal: Keep equals the
    // replay-free Keep, byte for byte, instead of healing from unguarded source.
    const nativeRoi = { x: natX0, y: natY0, width: natX1 - natX0, height: natY1 - natY0 };
    const roiOnly = (r: PixelRect) => r.x >= nativeRoi.x && r.y >= nativeRoi.y && r.x + r.width <= nativeRoi.x + nativeRoi.width
      && r.y + r.height <= nativeRoi.y + nativeRoi.height ? sliceProtect(r) : null;
    const declined = applyRetainedMaskedPatch(marked, { ...step, nativeProtection: roiOnly });
    const replayFree = applyRetainedMaskedPatch(marked, { ...step, nativeProtection: roiOnly, nativeReplay: undefined });
    expect(Buffer.from(declined.data).equals(Buffer.from(replayFree.data))).toBe(true);
  });

  // Speck 1 spills one native column into the next working cell (a fitted outer rim, layerSourceComposite's fitted
  // branch); aligned specks leave no fitted rim (its unfitted branch). Either way a declined native heal keeps exactly
  // the pre-replay Keep, and the clean native columns beside the speck stay byte-exact.
  it.each([
    { spill: true, expectReplay: 'edge' },
    { spill: false, expectReplay: 'component-local' },
  ] as const)('Finding 2: open-edge matte (spill $spill) keeps clean native subpixels and fallback parity', async ({ spill, expectReplay }) => {
    const scale = 4, workW = 64, workH = 32, natW = workW * scale, natH = workH * scale;
    // A faint speck on a flat ground separates too little for the edge fit: nothing is fitted.
    const ink = spill ? [215, 30, 45] as const : [235, 239, 243] as const;
    const nativeMarked: Image = { width: natW, height: natH, data: new Uint8Array(natW * natH * 4) };
    let seed = 4242;
    const noise = () => { seed = (seed * 1103515245 + 12345) >>> 0; return ((seed >>> 16) & 255) / 255 - 0.5; };
    for (let y = 0; y < natH; y++) {
      for (let x = 0; x < natW; x++) {
        const n = Math.round(noise() * (spill ? 10 : 0));
        const bg = [238 + n, 242 + n, 246 + n, 255] as const;
        const inSpeck1 = x >= 8 * scale && (spill ? x <= 16 * scale : x < 16 * scale) && y >= 8 * scale && y < 16 * scale;
        const inSpeck2 = x >= 36 * scale && x < 44 * scale && y >= 8 * scale && y < 16 * scale;
        nativeMarked.data.set(inSpeck1 || inSpeck2 ? [...ink, 255] : bg, (y * natW + x) * 4);
      }
    }
    const previewImg: Image = { width: workW, height: workH, data: new Uint8Array(workW * workH * 4) };
    for (let wy = 0; wy < workH; wy++) {
      for (let wx = 0; wx < workW; wx++) {
        for (let c = 0; c < 3; c++) {
          let sum = 0;
          for (let dy = 0; dy < scale; dy++) {
            for (let dx = 0; dx < scale; dx++) sum += SRGB8_TO_LINEAR[nativeMarked.data[((wy * scale + dy) * natW + wx * scale + dx) * 4 + c]!]!;
          }
          previewImg.data[(wy * workW + wx) * 4 + c] = encodeLinear(sum / (scale * scale));
        }
        previewImg.data[(wy * workW + wx) * 4 + 3] = 255;
      }
    }
    const fullAlpha = new Uint8Array(workW * workH);
    for (let wy = 8; wy < 16; wy++) {
      for (const wx0 of [8, 36]) for (let wx = wx0; wx < wx0 + 8; wx++) fullAlpha[wy * workW + wx] = 255;
    }
    const roi = tightBounds(fullAlpha, workW, workH);
    const alpha = cropMask(fullAlpha, workW, roi);
    const band = cropMask(computeRing(fullAlpha, workW, workH, 4), workW, roi);
    const openMatte = { roi, alpha, band, reliable: true, edge: 'open' as const };
    const roiCrop = { ...cropImage(previewImg, roi), roi };
    const excludedFrame = Uint8Array.from(fullAlpha, v => v ? 1 : 0);

    const fill = componentLocalFill(previewImg, roi, alpha, { excludedFrame })!;
    const { componentLocalReplay: _dropped, ...baseFillCrop } = fill.crop;
    const compNow = await renderLayerSource({ fill: 'match-ring' }, roiCrop, openMatte, undefined, () => fill.crop, previewImg, 'none');
    const compBase = await renderLayerSource({ fill: 'match-ring' }, roiCrop, openMatte, undefined, () => baseFillCrop, previewImg, 'none');

    const keptBase = applyRetainedMaskedPatch(nativeMarked, {
      sourceSize: { width: workW, height: workH }, roi, patch: compBase.patch, mask: compBase.alpha, band,
      workingSource: roiCrop, featherPx: 0, detail: 'none', nativeReplay: compBase.nativeReplay,
    });
    const replay = compNow.nativeReplay;
    // Every source excluded: the native heal finds no clean collar and declines.
    const starved = replay?.kind === 'component-local'
      ? { ...replay, excluded: { ...replay.excluded, mask: replay.excluded.mask.map(() => 1) } } : replay;
    const keptFallback = applyRetainedMaskedPatch(nativeMarked, {
      sourceSize: { width: workW, height: workH }, roi, patch: compNow.patch, mask: compNow.alpha, band,
      workingSource: roiCrop, featherPx: 0, detail: 'none', nativeReplay: starved,
    });
    const before = calls.native;
    const keptActive = applyRetainedMaskedPatch(nativeMarked, {
      sourceSize: { width: workW, height: workH }, roi, patch: compNow.patch, mask: compNow.alpha, band,
      workingSource: roiCrop, featherPx: 0, detail: 'none', nativeReplay: compNow.nativeReplay,
    });

    if (expectReplay === 'component-local') expect(calls.native).toBeGreaterThan(before);
    let fallbackDiffFromBase = 0;
    for (let i = 0; i < natW * natH; i++) {
      if ([0, 1, 2, 3].some(c => keptBase.data[i * 4 + c] !== keptFallback.data[i * 4 + c])) fallbackDiffFromBase++;
    }
    let cleanOuterColsChangedBase = 0, cleanOuterColsChangedActive = 0;
    for (let y = 8 * scale; y < 16 * scale; y++) {
      for (let x = 66; x <= 67; x++) {
        const o = (y * natW + x) * 4;
        if ([0, 1, 2].some(c => keptBase.data[o + c] !== nativeMarked.data[o + c])) cleanOuterColsChangedBase++;
        if ([0, 1, 2].some(c => keptActive.data[o + c] !== nativeMarked.data[o + c])) cleanOuterColsChangedActive++;
      }
    }
    expect(cleanOuterColsChangedBase).toBe(0);
    expect({ fallbackDiffFromBase, cleanOuterColsChangedActive }).toEqual({ fallbackDiffFromBase: 0, cleanOuterColsChangedActive: 0 });
    expect(compNow.nativeReplay?.kind).toBe(expectReplay);
  });
});
