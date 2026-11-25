import { describe, expect, it } from 'vitest';
import { deltaE2000Srgb8 } from '@/lib/automation/agent/agentColorDifference';
import { percentileSorted } from '@/lib/marketplace/color';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { compositeDetailTransferPatch, measureOutsideMatteMaxDelta, resampleRgbaCatmullRom } from './detailTransfer';
import { downsampleWholePhotoRgba } from './wholePhotoScale';

function makeTexturedPhoto(width: number, height: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      // Multi-frequency surface shading + fine brushed grain representative of high-MP photos.
      const baseR = 148 + Math.round(24 * Math.sin(x * 0.008) * Math.cos(y * 0.006));
      const baseG = 128 + Math.round(18 * Math.cos(x * 0.005 + y * 0.004));
      const baseB = 104 + Math.round(16 * Math.sin((x + y) * 0.004));
      let h = Math.imul(x ^ 0x9e3779b9, 0x85ebca6b) ^ Math.imul(y, 0xc2b2ae35);
      h = Math.imul(h ^ (h >>> 15), 0x2c1b3c6d);
      const grain = (((h >>> 0) % 21) - 10);
      const brush = ((x + (y >> 1)) % 7 === 0 ? 6 : -2);
      const fine = Math.round(grain * 0.6 + brush);
      data[p] = Math.max(12, Math.min(242, baseR + fine));
      data[p + 1] = Math.max(12, Math.min(242, baseG + fine));
      data[p + 2] = Math.max(12, Math.min(242, baseB + fine));
      data[p + 3] = 255;
    }
  }
  return data;
}

function applyLinearGain(rgba: Uint8Array, gainR: number, gainG: number, gainB: number): Uint8Array {
  const out = new Uint8Array(rgba.length);
  for (let i = 0; i < rgba.length; i += 4) {
    out[i] = encodeLinear(SRGB8_TO_LINEAR[rgba[i]!]! * gainR);
    out[i + 1] = encodeLinear(SRGB8_TO_LINEAR[rgba[i + 1]!]! * gainG);
    out[i + 2] = encodeLinear(SRGB8_TO_LINEAR[rgba[i + 2]!]! * gainB);
    out[i + 3] = rgba[i + 3]!;
  }
  return out;
}

describe('detailTransfer', () => {
  it('resamples with clamped Catmull-Rom without overshoot or ringing across sharp steps', () => {
    const srcW = 8;
    const srcH = 8;
    const data = new Uint8Array(srcW * srcH * 4);
    for (let y = 0; y < srcH; y += 1) {
      for (let x = 0; x < srcW; x += 1) {
        const v = x < 4 ? 40 : 210;
        const p = (y * srcW + x) * 4;
        data[p] = v;
        data[p + 1] = v;
        data[p + 2] = v;
        data[p + 3] = 255;
      }
    }
    const up = resampleRgbaCatmullRom({ width: srcW, height: srcH, data }, 32, 32);
    for (let i = 0; i < up.data.length; i += 4) {
      expect(up.data[i]).toBeGreaterThanOrEqual(40);
      expect(up.data[i]).toBeLessThanOrEqual(210);
      expect(up.data[i + 3]).toBe(255);
    }
  });

  it('guarantees zero byte delta outside the matte even against a hostile patch and inward feathering', () => {
    const w = 120;
    const h = 90;
    const destData = makeTexturedPhoto(w, h);
    const dest = { width: w, height: h, data: destData };
    const roi = { x: 20, y: 15, width: 64, height: 48 };
    const alpha = new Uint8Array(roi.width * roi.height);
    for (let y = 10; y < 38; y += 1) {
      for (let x = 12; x < 52; x += 1) alpha[y * roi.width + x] = 255;
    }
    // Hostile working-res patch fills every single pixel with bright magenta.
    const hostile = new Uint8Array(32 * 24 * 4);
    for (let i = 0; i < hostile.length; i += 4) {
      hostile[i] = 255;
      hostile[i + 1] = 0;
      hostile[i + 2] = 255;
      hostile[i + 3] = 255;
    }

    for (const detail of ['none', 'preserve-hf', 'match-grain'] as const) {
      const result = compositeDetailTransferPatch({
        destination: dest,
        roi,
        alpha,
        patch: { width: 32, height: 24, data: hostile },
        detail,
        inwardFeatherPx: 2,
      });
      expect(result.outsideMatteMaxDelta).toBe(0);
      expect(measureOutsideMatteMaxDelta(dest, result.raster, roi, alpha)).toBe(0);
      expect(result.changedPixels).toBeGreaterThan(0);
    }
  });

  it('meets the KT2 bar (Delta E2000 p95 <= 2) for preserve-hf detail transfer on a 16 MP photo', () => {
    // 4096 x 4096 = 16.78 MP photo; test on a 16 MP frame with a substantial active ROI edited at 1/4 linear scale.
    const docW = 4096;
    const docH = 4096;
    const roi = { x: 1024, y: 1024, width: 1024, height: 1024 };
    const nativeData = new Uint8Array(docW * docH * 4);
    const roiTexture = makeTexturedPhoto(roi.width, roi.height);
    for (let ry = 0; ry < roi.height; ry += 1) {
      const dstOff = ((roi.y + ry) * docW + roi.x) * 4;
      nativeData.set(roiTexture.subarray(ry * roi.width * 4, (ry + 1) * roi.width * 4), dstOff);
    }
    const destination = { width: docW, height: docH, data: nativeData };

    // Native ground truth: +0.45 EV warm exposure lift inside an interior matte.
    const gainR = 1.38;
    const gainG = 1.32;
    const gainB = 1.24;
    const truthRoi = applyLinearGain(roiTexture, gainR, gainG, gainB);

    // Working-resolution (256 x 256 -> 16:1 pixel area downscale matching 16 MP -> 1 MP working grid).
    const workW = 256;
    const workH = 256;
    const workingSource = downsampleWholePhotoRgba(roiTexture, roi.width, roi.height, workW, workH);
    const workingPatch = applyLinearGain(workingSource, gainR, gainG, gainB);

    const alpha = new Uint8Array(roi.width * roi.height);
    for (let y = 32; y < roi.height - 32; y += 1) {
      for (let x = 32; x < roi.width - 32; x += 1) alpha[y * roi.width + x] = 255;
    }

    const withHf = compositeDetailTransferPatch({
      destination,
      roi,
      alpha,
      patch: { width: workW, height: workH, data: workingPatch },
      workingSource: { width: workW, height: workH, data: workingSource },
      detail: 'preserve-hf',
    });
    const withoutHf = compositeDetailTransferPatch({
      destination,
      roi,
      alpha,
      patch: { width: workW, height: workH, data: workingPatch },
      workingSource: { width: workW, height: workH, data: workingSource },
      detail: 'none',
    });

    expect(measureOutsideMatteMaxDelta(destination, withHf.raster, roi, alpha)).toBe(0);

    const deWithHf: number[] = [];
    const deWithoutHf: number[] = [];
    for (let ry = 40; ry < roi.height - 40; ry += 4) {
      for (let rx = 40; rx < roi.width - 40; rx += 4) {
        const docP = ((roi.y + ry) * docW + (roi.x + rx)) * 4;
        const tP = (ry * roi.width + rx) * 4;
        deWithHf.push(deltaE2000Srgb8(
          truthRoi[tP]!, truthRoi[tP + 1]!, truthRoi[tP + 2]!,
          withHf.raster.data[docP]!, withHf.raster.data[docP + 1]!, withHf.raster.data[docP + 2]!,
        ));
        deWithoutHf.push(deltaE2000Srgb8(
          truthRoi[tP]!, truthRoi[tP + 1]!, truthRoi[tP + 2]!,
          withoutHf.raster.data[docP]!, withoutHf.raster.data[docP + 1]!, withoutHf.raster.data[docP + 2]!,
        ));
      }
    }
    deWithHf.sort((a, b) => a - b);
    deWithoutHf.sort((a, b) => a - b);
    const p95WithHf = percentileSorted(deWithHf, 0.95);
    const p95WithoutHf = percentileSorted(deWithoutHf, 0.95);

    expect(p95WithHf).toBeLessThanOrEqual(2.0);
    expect(p95WithHf).toBeLessThan(p95WithoutHf);
  });

  it('matches surrounding ring sensor grain deterministically in match-grain mode', () => {
    const w = 160;
    const h = 160;
    const data = makeTexturedPhoto(w, h);
    const dest = { width: w, height: h, data };
    const roi = { x: 20, y: 20, width: 120, height: 120 };
    const alpha = new Uint8Array(roi.width * roi.height);
    const band = new Uint8Array(roi.width * roi.height);
    for (let y = 0; y < roi.height; y += 1) {
      for (let x = 0; x < roi.width; x += 1) {
        const inside = x >= 24 && x < 96 && y >= 24 && y < 96;
        const inRing = !inside && x >= 8 && x < 112 && y >= 8 && y < 112;
        if (inside) alpha[y * roi.width + x] = 255;
        if (inRing) band[y * roi.width + x] = 255;
      }
    }
    // Smooth flat inpainted patch with zero grain.
    const smoothPatch = new Uint8Array(roi.width * roi.height * 4);
    for (let i = 0; i < smoothPatch.length; i += 4) {
      smoothPatch[i] = 148;
      smoothPatch[i + 1] = 128;
      smoothPatch[i + 2] = 104;
      smoothPatch[i + 3] = 255;
    }

    const first = compositeDetailTransferPatch({
      destination: dest,
      roi,
      alpha,
      band,
      patch: { width: roi.width, height: roi.height, data: smoothPatch },
      detail: 'match-grain',
      grainSeed: 42,
    });
    const second = compositeDetailTransferPatch({
      destination: dest,
      roi,
      alpha,
      band,
      patch: { width: roi.width, height: roi.height, data: smoothPatch },
      detail: 'match-grain',
      grainSeed: 42,
    });

    expect(first.appliedGrainSigma).toBeGreaterThan(0.005);
    expect(first.raster.data).toEqual(second.raster.data);
    expect(measureOutsideMatteMaxDelta(dest, first.raster, roi, alpha)).toBe(0);
    // Verify interior pixels are no longer completely uniform.
    const uniqueLumas = new Set<number>();
    for (let y = 36; y < 84; y += 2) {
      for (let x = 36; x < 84; x += 2) {
        uniqueLumas.add(first.raster.data[((roi.y + y) * w + roi.x + x) * 4]!);
      }
    }
    expect(uniqueLumas.size).toBeGreaterThan(4);
  });
});
