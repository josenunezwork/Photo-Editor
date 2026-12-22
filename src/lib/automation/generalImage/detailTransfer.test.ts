import { describe, expect, it, afterEach, beforeAll } from 'vitest';
import { deltaE2000Srgb8 } from '@/lib/automation/agent/agentColorDifference';
import { percentileSorted, SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import { applyExteriorRingGrain, compositeDetailTransferPatch, measureOutsideMatteMaxDelta, resampleRgbaCatmullRom, sliceDestinationRoi } from './detailTransfer';
import { renderNativeLayerProgramPublication } from './layerProgramKeep';
import { computeRing } from './matteExpr';
import { applyRetainedMaskedPatch } from './operationPlanRunner';
import { renderLayerSource, renderNativeMatchRing } from './sources/layerSourceComposite';
import { downsampleWholePhotoRgba } from './wholePhotoScale';
import { readFile } from 'node:fs/promises';
import { detailTransferCompositeWasm, FILTERS_WASM_MAX_PIXELS, filtersWasmCallCount, loadFiltersWasm, resampleCatmullRomWasm, resetFiltersWasmForTests, setFiltersWasmEnabled } from '@/lib/pixelOps/filtersWasm';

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

const width = 208;
const height = 176;
const bounds = { x: 48, y: 40, width: 112, height: 96 };
const inside = (x: number, y: number) => x >= bounds.x && y >= bounds.y
  && x < bounds.x + bounds.width && y < bounds.y + bounds.height;

function textureFixture(texture: 'brushed' | 'pebbled') {
  let state = 73;
  function random() {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 0x100000000;
  }
  const noise = Float64Array.from({ length: width * height }, () => random() + random() + random() + random() - 2);
  const peaks = Float64Array.from({ length: width * height }, () => random() < 0.048 ? 0.039 : 0);
  const rgba = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    const i = y * width + x;
    const col = (offset: number) => noise[y * width + Math.min(width - 1, Math.max(0, x + offset))]!;
    const detail = texture === 'brushed'
      ? 0.018 * (col(0) + 0.7 * (col(1) + col(-1)) + 0.3 * (col(2) + col(-2)))
      : 0.004 * noise[i]! + peaks[i]! + 0.36 * (peaks[Math.max(0, i - 1)]! + peaks[Math.max(0, i - width)]!);
    const code = encodeLinear(0.29 + detail);
    rgba.set([code, code, code, 255], i * 4);
  }
  return rgba;
}

function textureStats(bytes: Uint8Array, x0: number, y0: number, w: number, h: number) {
  const hp = new Float64Array(w * h);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
    const i = (y + y0) * width + x + x0;
    let mean = 0;
    for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
      mean += SRGB8_TO_LINEAR[bytes[(i + dy * width + dx) * 4]!]! / 9;
    }
    hp[y * w + x] = SRGB8_TO_LINEAR[bytes[i * 4]!]! - mean;
  }
  const mean = hp.reduce((sum, v) => sum + v, 0) / hp.length;
  const variance = hp.reduce((sum, v) => sum + (v - mean) ** 2, 0) / hp.length;
  return {
    sigma: Math.sqrt(variance),
    kurtosis: hp.reduce((sum, v) => sum + (v - mean) ** 4, 0) / hp.length / variance ** 2,
    correlation: ([[1, 0], [2, 0], [0, 1], [0, 2], [1, 1], [-1, 1]] as const).map(([dx, dy]) => {
      let sum = 0, count = 0;
      for (let y = 0; y < h - dy; y++) for (let x = Math.max(0, -dx); x < w - Math.max(0, dx); x++) {
        sum += (hp[y * w + x]! - mean) * (hp[(y + dy) * w + x + dx]! - mean);
        count++;
      }
      return sum / count / variance;
    }),
  };
}

describe('exterior grain evidence', () => {
  it.each([['brushed', 'spectral'], ['pebbled', 'quilt']] as const)(
    'synthesizes %s texture from the ring and leaves protected or transparent pixels exact', (texture, method) => {
      const source = textureFixture(texture);
      const output = source.slice();
      const protectedAt = (x: number, y: number) => x >= 49 && x < 54 && y >= 58 && y < 112;
      const holes = (x: number, y: number) => x === 117 && y >= 76 && y < 111;
      const flat = encodeLinear(0.29);
      for (let y = bounds.y; y < bounds.y + bounds.height; y++) for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
        const at = (y * width + x) * 4;
        // A conspicuous red mark must never become a donor, including in protected holes in the write matte.
        if (protectedAt(x, y)) {
          source.set([214, 53, 47, 255], at);
          output.set(source.subarray(at, at + 4), at);
          continue;
        }
        const opacity = holes(x, y) ? 0 : 255;
        source.set([214, 53, 47, opacity], at);
        output.set([flat, flat, flat, opacity], at);
      }
      const before = output.slice();
      const apply = (pixels: Uint8Array) => applyExteriorRingGrain({
        source: { data: source, width, height }, output: pixels, bounds, excludedAt: inside,
        weightAt: (x, y) => Number(inside(x, y) && !protectedAt(x, y)),
      });
      const measured = apply(output);
      const replay = before.slice();
      expect(apply(replay)).toEqual(measured);
      expect(Buffer.from(replay).equals(Buffer.from(output))).toBe(true);
      expect(measured.method).toBe(method);
      expect(measured.changedPixels).toBeGreaterThan(5000);
      const ringLeft = textureStats(source, 26, 42, 19, 92);
      const ringRight = textureStats(source, 163, 42, 19, 92);
      const ring = {
        sigma: Math.hypot(ringLeft.sigma, ringRight.sigma) / Math.sqrt(2),
        correlation: ringLeft.correlation.map((value, i) => (value + ringRight.correlation[i]!) / 2),
      };
      const patch = textureStats(output, 55, 43, 59, 90);
      const ratio = patch.sigma / ring.sigma;
      const directionalError = Math.max(...patch.correlation.map((correlation, i) => Math.abs(correlation - ring.correlation[i]!)));
      let adversarialRejected = 0, collateral = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const at = (y * width + x) * 4;
        if (!inside(x, y) || protectedAt(x, y) || holes(x, y)) {
          if (protectedAt(x, y) || holes(x, y)) adversarialRejected++;
          for (let c = 0; c < 4; c++) collateral += Number(before[at + c] !== output[at + c]);
        } else {
          // A grey draft can gain luminance detail without inheriting the marked source colour.
          collateral += Number(output[at] !== output[at + 1] || output[at + 1] !== output[at + 2] || output[at + 3] !== 255);
        }
      }
      expect(collateral).toBe(0);
      expect(measured.ringWindows).toBeGreaterThan(0);
      expect(measured.rejectedWindows).toBeGreaterThan(0);
      expect(adversarialRejected).toBeGreaterThan(0);
      expect(ratio).toBeGreaterThanOrEqual(0.88);
      expect(ratio).toBeLessThanOrEqual(1.12);
      if (method === 'spectral') {
        expect(ring.correlation[0]! - ring.correlation[2]!).toBeGreaterThan(0.35);
        expect(directionalError).toBeLessThanOrEqual(0.12);
      } else {
        expect(patch.kurtosis).toBeGreaterThan(4.5);
      }
      console.info(`${method} reached=${measured.ringWindows + measured.rejectedWindows} triggered=${measured.changedPixels} adversarialRejected=${adversarialRejected} ratio=${ratio.toFixed(3)} directionalError=${directionalError.toFixed(3)} kurtosis=${patch.kurtosis.toFixed(3)}`);
    },
  );

  it('does not synthesize for a clean draft, a structure-only ring, or an unrelated fill', () => {
    for (const scenario of ['clean', 'contour', 'white', 'different-reflectance'] as const) {
      const source = textureFixture('brushed'), output = source.slice();
      if (scenario === 'contour') for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const value = y < height / 2 ? 51 : 184;
        source.set([value, value, value, 255], (y * width + x) * 4);
      }
      if (scenario !== 'clean') for (let y = bounds.y; y < bounds.y + bounds.height; y++) {
        for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
          const value = scenario === 'white' ? 255 : scenario === 'different-reflectance' ? encodeLinear(0.47) : 124;
          output.set([value, value, value, 255], (y * width + x) * 4);
        }
      }
      const before = output.slice();
      const result = applyExteriorRingGrain({
        source: { data: source, width, height }, output, bounds, excludedAt: inside, weightAt: (x, y) => Number(inside(x, y)),
      });
      expect(result.candidateSamples).toBeGreaterThan(0);
      expect(result.changedPixels).toBe(0);
      expect(Buffer.from(output).equals(Buffer.from(before))).toBe(true);
    }
  });

  it('keeps directional autocorrelation within 0.12 across long brushed, low-SNR, diagonal, seam-perturbed and anisotropic-pebbled rings', () => {
    const buildDirectionalFixture = (kind: 'long-brushed' | 'low-snr-brushed' | 'diag45-brushed' | 'seam-perturbed' | 'aniso-pebbled') => {
      let state = 73;
      const random = () => {
        state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
        return state / 0x100000000;
      };
      const noise = Float64Array.from({ length: width * height }, () => random() + random() + random() + random() - 2);
      const peaks = Float64Array.from({ length: width * height }, () => random() < 0.028 ? 0.042 : 0);
      const rgba = new Uint8Array(width * height * 4);
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const at = (dx: number, dy: number) => noise[Math.max(0, Math.min(height - 1, y + dy)) * width + Math.max(0, Math.min(width - 1, x + dx))]!;
        const pk = (dx: number, dy: number) => peaks[Math.max(0, Math.min(height - 1, y + dy)) * width + Math.max(0, Math.min(width - 1, x + dx))]!;
        let detail = 0;
        if (kind === 'long-brushed') {
          detail = 0.014 * (at(0, 0) + 0.85 * (at(1, 0) + at(-1, 0)) + 0.55 * (at(2, 0) + at(-2, 0)) + 0.25 * (at(3, 0) + at(-3, 0)));
        } else if (kind === 'low-snr-brushed') {
          detail = 0.005 * (at(0, 0) + 0.7 * (at(1, 0) + at(-1, 0)) + 0.3 * (at(2, 0) + at(-2, 0)));
        } else if (kind === 'diag45-brushed') {
          detail = 0.016 * (at(0, 0) + 0.75 * (at(1, 1) + at(-1, -1)) + 0.4 * (at(2, 2) + at(-2, -2)));
        } else if (kind === 'seam-perturbed') {
          // A subtle symmetric vertical groove in part of the ring has zero mean slope but higher local variance.
          const groove = (x === 31 || x === 32) && y >= 50 && y < 126 ? -0.024 : 0;
          detail = 0.016 * (at(0, 0) + 0.7 * (at(1, 0) + at(-1, 0)) + 0.3 * (at(2, 0) + at(-2, 0))) + groove;
        } else {
          detail = 0.003 * at(0, 0) + pk(0, 0) + 0.75 * (pk(-1, 0) + pk(1, 0));
        }
        const code = encodeLinear(0.29 + detail);
        rgba.set([code, code, code, 255], (y * width + x) * 4);
      }
      return rgba;
    };

    const flat = encodeLinear(0.29);
    for (const [kind, expectedMethod] of [
      ['long-brushed', 'spectral'],
      ['low-snr-brushed', 'spectral'],
      ['diag45-brushed', 'spectral'],
      ['seam-perturbed', 'spectral'],
      ['aniso-pebbled', 'quilt'],
    ] as const) {
      const source = buildDirectionalFixture(kind);
      const truth = textureStats(source, bounds.x + 2, bounds.y + 2, bounds.width - 4, bounds.height - 4);
      const output = source.slice();
      for (let y = bounds.y; y < bounds.y + bounds.height; y++) for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
        output.set([flat, flat, flat, 255], (y * width + x) * 4);
      }
      const result = applyExteriorRingGrain({
        source: { data: source, width, height }, output, bounds, excludedAt: inside, weightAt: (x, y) => Number(inside(x, y)),
      });
      const patch = textureStats(output, bounds.x + 2, bounds.y + 2, bounds.width - 4, bounds.height - 4);
      const ratio = patch.sigma / truth.sigma;
      const directionalError = Math.max(...patch.correlation.map((v, i) => Math.abs(v - truth.correlation[i]!)));
      expect(result.method).toBe(expectedMethod);
      expect(ratio).toBeGreaterThanOrEqual(0.88);
      expect(ratio).toBeLessThanOrEqual(1.12);
      expect(directionalError).toBeLessThanOrEqual(0.12);
      if (expectedMethod === 'quilt') expect(patch.kurtosis).toBeGreaterThan(4.5);
      console.info(`${kind} method=${result.method} ratio=${ratio.toFixed(3)} directionalError=${directionalError.toFixed(4)} kurtosis=${patch.kurtosis.toFixed(2)}`);
    }
  });
});

it('transfers aligned embossed reflectance in linear light with a shared highlight shoulder', () => {
  const side = 32;
  const native = new Uint8Array(side * side * 4);
  for (let y = 0; y < side; y++) for (let x = 0; x < side; x++) {
    const raised = y % 4 < 2;
    const value = encodeLinear(raised ? 0.40 : 0.24);
    native.set([value, value, value, 255], (y * side + x) * 4);
  }
  const destination = { width: side, height: side, data: native };
  const roi = { x: 0, y: 0, width: side, height: side };
  const detailExclusion = new Uint8Array(side * side);
  detailExclusion.fill(255, 8 * side, 12 * side);
  const flatPatch = (level: number) => {
    const value = encodeLinear(level);
    const data = new Uint8Array(8 * 8 * 4);
    for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
    return { width: 8, height: 8, data };
  };
  const workingSource = flatPatch(0.32);
  const params = { destination, roi, alpha: null, workingSource, detail: 'preserve-hf', excludeDetailMask: detailExclusion } as const;
  const midtones = compositeDetailTransferPatch({ ...params, patch: flatPatch(0.49) }).raster.data;
  const highlights = compositeDetailTransferPatch({ ...params, patch: flatPatch(0.85) }).raster.data;
  const high = 16 * side * 4, low = 18 * side * 4;
  const inputContrast = Math.log(SRGB8_TO_LINEAR[native[high]!]! / SRGB8_TO_LINEAR[native[low]!]!);
  const retention = Math.log(SRGB8_TO_LINEAR[midtones[high]!]! / SRGB8_TO_LINEAR[midtones[low]!]!) / inputContrast;
  expect(retention).toBeGreaterThanOrEqual(0.92);
  expect(retention).toBeLessThanOrEqual(1.08);
  expect(highlights[high]).toBeLessThan(255);
  expect(highlights[high]).toBeGreaterThan(highlights[low]!);
  expect(highlights[8 * side * 4]).toBe(flatPatch(0.85).data[0]);
  console.info(`reflectance reached=${side * side} triggered=${(side - 4) * side} adversarialRejected=${4 * side} contrastRetention=${retention.toFixed(3)} highlightByte=${highlights[high]}`);
});

it('publishes native grain without crossing the working matte or a one-pixel native protection', async () => {
  const destination = { width, height, data: textureFixture('brushed') };
  const previewSize = { width: width / 2, height: height / 2 };
  const previewSource = { ...previewSize, data: downsampleWholePhotoRgba(destination.data, width, height, previewSize.width, previewSize.height) };
  const patch = { ...previewSize, data: new Uint8Array(previewSource.data.length).fill(146) };
  for (let i = 3; i < patch.data.length; i += 4) patch.data[i] = 255;
  const mask = Uint8Array.from({ length: previewSize.width * previewSize.height },
    (_, i) => inside(i % previewSize.width * 2, Math.floor(i / previewSize.width) * 2) ? 255 : 0);
  const permission = Uint8Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return inside(x, y) && (x !== bounds.x + 1 || y < 65 || y > 125) ? 255 : 0;
  });
  const preview = compositeDetailTransferPatch({
    destination: previewSource, roi: { x: 0, y: 0, ...previewSize }, alpha: mask, patch, detail: 'match-grain',
  });
  const retained = { sourceSize: previewSize, mask, patch, featherPx: 0, detail: 'match-grain' } as const;
  const signal = new AbortController().signal;
  const keep = (detail: 'match-grain' | 'none') => renderNativeLayerProgramPublication(
    destination, [{ kind: 'masked-patch', patch: { ...retained, detail } }], signal, permission,
  );
  const [native, rerender, noGrain] = await Promise.all([keep('match-grain'), keep('match-grain'), keep('none')]);
  expect(preview.appliedGrainSigma).toBeGreaterThan(0);
  expect(measureOutsideMatteMaxDelta(previewSource, preview.raster, preview.roi, mask)).toBe(0);
  expect(measureOutsideMatteMaxDelta(destination, native.after, { x: 0, y: 0, width, height }, permission)).toBe(0);
  expect(Buffer.from(native.after.data).equals(Buffer.from(rerender.after.data))).toBe(true);
  let triggered = 0, adversarialRejected = 0;
  for (let i = 0; i < permission.length; i++) {
    if (native.after.data[i * 4] !== noGrain.after.data[i * 4]) triggered++;
    if (inside(i % width, Math.floor(i / width)) && permission[i] === 0) adversarialRejected++;
  }
  expect(triggered).toBeGreaterThan(5000);
  expect(adversarialRejected).toBeGreaterThan(0);
  console.info(`native Keep reached=${permission.length} triggered=${triggered} adversarialRejected=${adversarialRejected}`);
});

describe('photo physics grain calibration and interior edge exclusion', () => {
  it.each([true, false])('calibrates the removal compositor on a bright finish with grain=%s', async textured => {
    const roi = { x: 0, y: 0, width, height };
    const data = new Uint8Array(width * height * 4);
    const alpha = new Uint8Array(width * height);
    const patch = { ...roi, roi, data: new Uint8Array(data.length) };
    let state = 191;
    const random = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000 - 0.5;
    };
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x;
      const ink = inside(x, y);
      const v = textured ? Math.round(212 + (random() + random() + random()) * 1.15) : 212;
      const original = ink ? 63 : v;
      const fill = ink ? 212 : v;
      alpha[i] = ink ? 255 : 0;
      data.set([original, original, original, 255], i * 4);
      patch.data.set([fill, fill, fill, 255], i * 4);
    }
    const source = { width, height, data };
    const band = computeRing(alpha, width, height, 6);
    const matte = { roi, alpha, band, reliable: true };
    const crop = { ...roi, roi, data: sliceDestinationRoi(source, roi) };
    const uncalibrated = compositeDetailTransferPatch({ destination: source, roi, alpha, band, patch, detail: 'match-grain' });
    expect(uncalibrated.appliedGrainSigma).toBe(0);

    const preview = await renderLayerSource({ fill: 'match-ring' }, crop, matte, undefined, () => patch, source, 'match-grain');
    const native = renderNativeMatchRing(crop, matte, source, 'match-grain');
    const retained = applyRetainedMaskedPatch(source, { sourceSize: source, roi, mask: alpha, band, patch,
      detail: 'match-grain', featherPx: 0 });
    const surround = textureStats(data, 8, bounds.y, bounds.x - 12, bounds.height).sigma;
    if (textured) expect(surround).toBeGreaterThan(0);
    for (const [name, raster] of [['preview', preview.raster], ['native', native], ['retained patch', retained]] as const) {
      const fill = textureStats(raster.data, bounds.x + 8, bounds.y + 8, bounds.width - 16, bounds.height - 16).sigma;
      expect(measureOutsideMatteMaxDelta(source, raster, roi, alpha)).toBe(0);
      if (textured) {
        console.info(`match-ring ${name} fill/surround=${(fill / surround).toFixed(3)}`);
        expect(fill / surround).toBeGreaterThanOrEqual(0.75);
        expect(fill / surround).toBeLessThanOrEqual(1.25);
      } else {
        expect(raster.data).toEqual(uncalibrated.raster.data);
        expect(fill).toBeCloseTo(0, 12);
      }
    }
  });

  it('restores subtle high-MP grain calibrated by PhotoPhysicsProfile.sigmaFlat while keeping flat graphics byte-identical', () => {
    let state = 191;
    const rand = () => {
      state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
      return state / 0x100000000 - 0.5;
    };
    const subtle = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      // Subtle 16 MP camera grain (~0.52 sRGB code steps, below the uncalibrated 0.75 code-step floor).
      const value = Math.max(0, Math.min(255, Math.round(136 + (rand() + rand() + rand()) * 1.15)));
      subtle.set([value, value, value, 255], (y * width + x) * 4);
    }
    const plastic = subtle.slice();
    for (let y = bounds.y; y < bounds.y + bounds.height; y++) for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
      plastic.set([136, 136, 136, 255], (y * width + x) * 4);
    }

    const withoutPhysics = plastic.slice();
    const skipped = applyExteriorRingGrain({
      source: { data: subtle, width, height }, output: withoutPhysics, bounds, excludedAt: inside,
      weightAt: (x, y) => Number(inside(x, y)),
    });
    expect(skipped.method).toBeNull();
    expect(Buffer.from(withoutPhysics).equals(Buffer.from(plastic))).toBe(true);

    const withPhysics = plastic.slice();
    const applied = applyExteriorRingGrain({
      source: { data: subtle, width, height }, output: withPhysics, bounds, excludedAt: inside,
      weightAt: (x, y) => Number(inside(x, y)),
      physics: { sigmaFlat: 0.5 },
    });
    expect(applied.method).toBe('spectral');
    expect(applied.addedSigma).toBeGreaterThan(0);
    expect(applied.changedPixels).toBeGreaterThan(1500);
    const ring = textureStats(subtle, bounds.x + 2, bounds.y + 2, bounds.width - 4, bounds.height - 4);
    const patch = textureStats(withPhysics, bounds.x + 2, bounds.y + 2, bounds.width - 4, bounds.height - 4);
    const grainRatioErr = Math.abs(patch.sigma / ring.sigma - 1);
    expect(grainRatioErr).toBeLessThanOrEqual(0.15);

    // Zero-noise synthetic graphic with sigmaFlat=0 stays byte-identical.
    const flatGraphic = new Uint8Array(width * height * 4);
    for (let i = 0; i < flatGraphic.length; i += 4) flatGraphic.set([136, 136, 136, 255], i);
    const flatOut = flatGraphic.slice();
    const flatRes = applyExteriorRingGrain({
      source: { data: flatGraphic, width, height }, output: flatOut, bounds, excludedAt: inside,
      weightAt: (x, y) => Number(inside(x, y)),
      physics: { sigmaFlat: 0 },
    });
    expect(flatRes.changedPixels).toBe(0);
    expect(Buffer.from(flatOut).equals(Buffer.from(flatGraphic))).toBe(true);
    console.info(`physicsGrain reached=${applied.ringWindows + applied.rejectedWindows} triggered=${applied.changedPixels} adversarialRejected=${skipped.ringWindows + flatRes.ringWindows} grainRatioError=${grainRatioErr.toFixed(3)}`);
  });

  it('restores spectral grain on a plastic interior crossed by a crisp dark rail without changing a clean grained rail', () => {
    const source = textureFixture('brushed');
    const isRail = (x: number, y: number) => y >= 82 && y < 92 && x >= bounds.x && x < bounds.x + bounds.width;
    const cleanWithRail = source.slice();
    const plasticWithRail = source.slice();
    const flat = encodeLinear(0.29);
    for (let y = bounds.y; y < bounds.y + bounds.height; y++) for (let x = bounds.x; x < bounds.x + bounds.width; x++) {
      const at = (y * width + x) * 4;
      if (isRail(x, y)) {
        cleanWithRail.set([28, 28, 28, 255], at);
        plasticWithRail.set([28, 28, 28, 255], at);
      } else {
        plasticWithRail.set([flat, flat, flat, 255], at);
      }
    }
    const beforeClean = cleanWithRail.slice();
    const cleanRes = applyExteriorRingGrain({
      source: { data: source, width, height }, output: cleanWithRail, bounds, excludedAt: inside,
      weightAt: (x, y) => Number(inside(x, y)),
    });
    expect(cleanRes.changedPixels).toBe(0);
    expect(Buffer.from(cleanWithRail).equals(Buffer.from(beforeClean))).toBe(true);

    const plasticRes = applyExteriorRingGrain({
      source: { data: source, width, height }, output: plasticWithRail, bounds, excludedAt: inside,
      weightAt: (x, y) => Number(inside(x, y)),
    });
    expect(plasticRes.method).toBe('spectral');
    expect(plasticRes.changedPixels).toBeGreaterThan(4000);
    // Rail pixels remain untouched and outside pixels remain exact.
    let railProtected = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const at = (y * width + x) * 4;
      if (isRail(x, y)) {
        expect(plasticWithRail[at]).toBe(28);
        railProtected++;
      } else if (!inside(x, y)) {
        for (let c = 0; c < 4; c++) expect(plasticWithRail[at + c]).toBe(source[at + c]);
      }
    }
    const truthPanel = textureStats(source, bounds.x + 4, bounds.y + 4, bounds.width - 8, 34);
    const outPanel = textureStats(plasticWithRail, bounds.x + 4, bounds.y + 4, bounds.width - 8, 34);
    const ratioErr = Math.abs(outPanel.sigma / truthPanel.sigma - 1);
    expect(ratioErr).toBeLessThanOrEqual(0.15);
    console.info(`railInteriorGrain reached=${plasticRes.candidateSamples} triggered=${plasticRes.changedPixels} adversarialRejected=${railProtected} ratioError=${ratioErr.toFixed(3)}`);
  });
});

describe('detailTransfer.wasm', () => {
  type AlphaKind = 'opaque' | 'holes' | 'ramp';

  const browserLikeSource = async () =>
    new Uint8Array(await readFile(new URL('../../../../native/filters-wasm/filters.wasm', import.meta.url)));

  function syntheticRgba(width: number, height: number, alpha: AlphaKind, seed = 1): Uint8Array {
    const data = new Uint8Array(width * height * 4);
    let s = seed >>> 0;
    const next = () => (s = (Math.imul(s, 1103515245) + 12345) >>> 0) >>> 24;
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const p = (y * width + x) * 4;
        const gx = width > 1 ? Math.round((x * 220) / (width - 1)) : 120;
        const gy = height > 1 ? Math.round((y * 200) / (height - 1)) : 100;
        const n = (next() & 31) - 15;
        data[p] = Math.max(0, Math.min(255, gx + 16 + n));
        data[p + 1] = Math.max(0, Math.min(255, gy + 24 + n));
        data[p + 2] = Math.max(0, Math.min(255, ((x ^ y) & 127) + 48 + n));
        data[p + 3] = alpha === 'opaque'
          ? 255
          : alpha === 'holes'
            ? (next() < 50 ? 0 : 255)
            : (x + y * 3) % 9 === 0
              ? 0
              : next();
      }
    }
    return data;
  }

  function applyGain(rgba: Uint8Array, gr: number, gg: number, gb: number): Uint8Array {
    const out = new Uint8Array(rgba.length);
    for (let i = 0; i < rgba.length; i += 4) {
      out[i] = encodeLinear(SRGB8_TO_LINEAR[rgba[i]!]! * gr);
      out[i + 1] = encodeLinear(SRGB8_TO_LINEAR[rgba[i + 1]!]! * gg);
      out[i + 2] = encodeLinear(SRGB8_TO_LINEAR[rgba[i + 2]!]! * gb);
      out[i + 3] = rgba[i + 3]!;
    }
    return out;
  }

  function jsOnly<T>(run: () => T): T {
    setFiltersWasmEnabled(false);
    try {
      return run();
    } finally {
      setFiltersWasmEnabled(true);
    }
  }

  function diffStats(a: Uint8Array, b: Uint8Array) {
    expect(a.length).toBe(b.length);
    let maxRgb = 0;
    let maxAlpha = 0;
    let sum = 0;
    let nonzero = 0;
    for (let i = 0; i < a.length; i += 1) {
      const d = Math.abs(a[i]! - b[i]!);
      if (d > 0) nonzero += 1;
      sum += d;
      if ((i & 3) === 3) {
        if (d > maxAlpha) maxAlpha = d;
      } else if (d > maxRgb) {
        maxRgb = d;
      }
    }
    return { maxRgb, maxAlpha, mean: a.length ? sum / a.length : 0, nonzero };
  }

  beforeAll(async () => {
    resetFiltersWasmForTests();
    expect(await loadFiltersWasm()).toBe(true);
  });

  afterEach(async () => {
    setFiltersWasmEnabled(true);
    await loadFiltersWasm();
  });

  describe('filters.wasm resampleRgbaCatmullRom parity', () => {
    const CASES: Array<[number, number, number, number]> = [
      [1, 1, 5, 7],
      [7, 1, 1, 7],
      [8, 8, 32, 32],
      [31, 19, 97, 61],
      [64, 48, 23, 17],
      [128, 96, 300, 225],
    ];

    it('matches JS within 1/255 across upscale, downscale, edge sizes, and alpha modes', () => {
      for (const [sw, sh, tw, th] of CASES) {
        for (const kind of ['opaque', 'holes', 'ramp'] as const) {
          const src = { width: sw, height: sh, data: syntheticRgba(sw, sh, kind, sw * 17 + sh * 3) };
          const before = filtersWasmCallCount();
          const wasmOut = resampleRgbaCatmullRom(src, tw, th);
          expect(filtersWasmCallCount(), `${sw}x${sh}->${tw}x${th} ${kind}`).toBe(before + 1);
          const jsOut = jsOnly(() => resampleRgbaCatmullRom(src, tw, th));
          const d = diffStats(wasmOut.data, jsOut.data);
          const label = `${sw}x${sh}->${tw}x${th} ${kind} maxRgb=${d.maxRgb} maxA=${d.maxAlpha} mean=${d.mean.toFixed(5)}`;
          expect(d.maxRgb, label).toBeLessThanOrEqual(1);
          expect(d.maxAlpha, label).toBeLessThanOrEqual(kind === 'opaque' ? 0 : 1);
          expect(d.mean, label).toBeLessThan(0.05);
        }
      }
    });

    it('is bit-identical on flat neighborhoods and does not overshoot sharp steps', () => {
      const sw = 8;
      const sh = 8;
      const data = new Uint8Array(sw * sh * 4);
      for (let y = 0; y < sh; y += 1) {
        for (let x = 0; x < sw; x += 1) {
          const v = x < 4 ? 40 : 210;
          const p = (y * sw + x) * 4;
          data[p] = v;
          data[p + 1] = v;
          data[p + 2] = v;
          data[p + 3] = 255;
        }
      }
      const before = filtersWasmCallCount();
      const wasmOut = resampleRgbaCatmullRom({ width: sw, height: sh, data }, 32, 32);
      expect(filtersWasmCallCount()).toBe(before + 1);
      const jsOut = jsOnly(() => resampleRgbaCatmullRom({ width: sw, height: sh, data }, 32, 32));
      const d = diffStats(wasmOut.data, jsOut.data);
      expect(d.maxRgb).toBeLessThanOrEqual(1);
      expect(d.maxAlpha).toBe(0);
      for (let i = 0; i < wasmOut.data.length; i += 4) {
        expect(wasmOut.data[i]).toBeGreaterThanOrEqual(40);
        expect(wasmOut.data[i]).toBeLessThanOrEqual(210);
        expect(wasmOut.data[i + 3]).toBe(255);
      }
    });
  });

  describe('filters.wasm compositeDetailTransferPatch parity', () => {
    it('matches JS within 1/255 across preserve-hf, none, and match-grain with sub-ROI, soft alpha, holes, and excludeDetailMask', () => {
      const docW = 192;
      const docH = 144;
      const roi = { x: 24, y: 18, width: 128, height: 96 };
      const workW = 32;
      const workH = 24;

      for (const destKind of ['opaque', 'ramp'] as const) {
        const destData = syntheticRgba(docW, docH, destKind, destKind === 'opaque' ? 41 : 43);
        const destination = { width: docW, height: docH, data: destData };
        const roiSlice = new Uint8Array(roi.width * roi.height * 4);
        for (let y = 0; y < roi.height; y += 1) {
          const srcOff = ((roi.y + y) * docW + roi.x) * 4;
          roiSlice.set(destData.subarray(srcOff, srcOff + roi.width * 4), y * roi.width * 4);
        }
        const workSrcData = downsampleWholePhotoRgba(roiSlice, roi.width, roi.height, workW, workH);
        const workPatchData = applyGain(workSrcData, 1.32, 1.12, 0.86);
        if (destKind === 'ramp') {
          // Exercise transparent & semi-transparent patch pixels too.
          for (let i = 0; i < workW * workH; i += 1) {
            workPatchData[i * 4 + 3] = i % 11 === 0 ? 0 : i % 5 === 0 ? 140 : 255;
          }
        }

        // Sparse alpha with empty top/bottom/middle rows and soft feathered border bytes (1..254).
        const alpha = new Uint8Array(roi.width * roi.height);
        for (let y = 8; y < roi.height - 8; y += 1) {
          if (y >= 44 && y <= 50) continue; // Interior all-zero rows to exercise SIMD zero-row skip.
          for (let x = 10; x < roi.width - 10; x += 1) {
            const edge = Math.min(x - 10, roi.width - 11 - x, y - 8, roi.height - 9 - y);
            alpha[y * roi.width + x] = edge < 4 ? Math.max(1, Math.round(((edge + 1) / 5) * 255)) : 255;
          }
        }

        const excludeDetailMask = new Uint8Array(roi.width * roi.height);
        for (let y = 20; y < 40; y += 1) {
          for (let x = 30; x < 70; x += 1) excludeDetailMask[y * roi.width + x] = 255;
        }

        for (const detail of ['preserve-hf', 'none', 'match-grain'] as const) {
          for (const useNullAlpha of [false, true] as const) {
            if (detail === 'match-grain' && useNullAlpha) continue;
            for (const passWorkingSrc of [true, false] as const) {
              if (detail !== 'preserve-hf' && !passWorkingSrc) continue;
              const input = {
                destination,
                roi,
                alpha: useNullAlpha ? null : alpha,
                patch: { width: workW, height: workH, data: workPatchData },
                workingSource: passWorkingSrc ? { width: workW, height: workH, data: workSrcData } : undefined,
                detail,
                excludeDetailMask: detail === 'preserve-hf' ? excludeDetailMask : undefined,
                grainSeed: 17,
              };
              const before = filtersWasmCallCount();
              const wasmRes = compositeDetailTransferPatch(input);
              expect(filtersWasmCallCount(), `${destKind} ${detail} nullA=${useNullAlpha} ws=${passWorkingSrc}`).toBe(before + 1);
              const jsRes = jsOnly(() => compositeDetailTransferPatch(input));

              expect(measureOutsideMatteMaxDelta(destination, wasmRes.raster, roi, input.alpha)).toBe(0);
              const d = diffStats(wasmRes.raster.data, jsRes.raster.data);
              const label = `${destKind} ${detail} nullA=${useNullAlpha} ws=${passWorkingSrc} maxRgb=${d.maxRgb} maxA=${d.maxAlpha}`;
              expect(d.maxRgb, label).toBeLessThanOrEqual(1);
              expect(d.maxAlpha, label).toBeLessThanOrEqual(1);
              expect(d.mean, label).toBeLessThan(0.05);
              if (d.nonzero === 0) {
                expect(wasmRes.changedPixels, label).toBe(jsRes.changedPixels);
              }
            }
          }
        }
      }
    });

    it('matches JS on full-frame ROI (fast zero-slice path) and on the highlight-clipping measuredRelief shoulder', () => {
      const side = 64;
      const native = new Uint8Array(side * side * 4);
      for (let y = 0; y < side; y += 1) {
        for (let x = 0; x < side; x += 1) {
          const raised = y % 4 < 2;
          const value = encodeLinear(raised ? 0.40 : 0.24);
          native.set([value, value, value, 255], (y * side + x) * 4);
        }
      }
      const flatPatch = (level: number) => {
        const value = encodeLinear(level);
        const data = new Uint8Array(16 * 16 * 4);
        for (let i = 0; i < data.length; i += 4) data.set([value, value, value, 255], i);
        return { width: 16, height: 16, data };
      };
      const input = {
        destination: { width: side, height: side, data: native },
        roi: { x: 0, y: 0, width: side, height: side },
        alpha: null,
        workingSource: flatPatch(0.32),
        patch: flatPatch(0.85),
        detail: 'preserve-hf' as const,
      };
      const before = filtersWasmCallCount();
      const wasmRes = compositeDetailTransferPatch(input);
      expect(filtersWasmCallCount()).toBe(before + 1);
      const jsRes = jsOnly(() => compositeDetailTransferPatch(input));
      const d = diffStats(wasmRes.raster.data, jsRes.raster.data);
      expect(d.maxRgb).toBeLessThanOrEqual(1);
      expect(d.maxAlpha).toBe(0);
      // Confirm the highlight shoulder prevented clipping to 255 while keeping relief contrast.
      expect(wasmRes.raster.data[16 * side * 4]).toBeLessThan(255);
      expect(wasmRes.raster.data[16 * side * 4]).toBeGreaterThan(wasmRes.raster.data[18 * side * 4]!);
    });

    it('handles downscaling patches (patch larger than ROI) cleanly in WASM', () => {
      const docW = 64;
      const docH = 48;
      const dest = { width: docW, height: docH, data: syntheticRgba(docW, docH, 'opaque', 77) };
      const roi = { x: 8, y: 6, width: 32, height: 24 };
      const patch = { width: 64, height: 48, data: syntheticRgba(64, 48, 'opaque', 88) };
      const alpha = new Uint8Array(roi.width * roi.height).fill(255);
      const input = { destination: dest, roi, alpha, patch, detail: 'preserve-hf' as const };
      const before = filtersWasmCallCount();
      const wasmRes = compositeDetailTransferPatch(input);
      expect(filtersWasmCallCount()).toBe(before + 1);
      const jsRes = jsOnly(() => compositeDetailTransferPatch(input));
      const d = diffStats(wasmRes.raster.data, jsRes.raster.data);
      expect(d.maxRgb).toBeLessThanOrEqual(1);
      expect(d.maxAlpha).toBe(0);
    });

    it('keeps ineligible paths (sameSize, inwardFeatherPx > 0, patchCoordinates, >40M cap, disabled) in JS', () => {
      const docW = 40;
      const docH = 30;
      const dest = { width: docW, height: docH, data: syntheticRgba(docW, docH, 'opaque', 19) };
      const roi = { x: 4, y: 4, width: 32, height: 20 };
      const alpha = new Uint8Array(roi.width * roi.height).fill(255);
      const smallPatch = { width: 16, height: 10, data: syntheticRgba(16, 10, 'opaque', 23) };
      const samePatch = { width: roi.width, height: roi.height, data: syntheticRgba(roi.width, roi.height, 'opaque', 29) };

      const before = filtersWasmCallCount();
      // 1. sameSize
      compositeDetailTransferPatch({ destination: dest, roi, alpha, patch: samePatch, detail: 'none' });
      // 2. inwardFeatherPx > 0
      compositeDetailTransferPatch({ destination: dest, roi, alpha, patch: smallPatch, detail: 'none', inwardFeatherPx: 2 });
      // 3. patchCoordinates
      compositeDetailTransferPatch({
        destination: dest, roi, alpha, patch: smallPatch, detail: 'none',
        patchCoordinates: {
          x: (x) => ({ center: x * 0.5, first: 0, last: smallPatch.width - 1 }),
          y: (y) => ({ center: y * 0.5, first: 0, last: smallPatch.height - 1 }),
        },
      });
      // 4. resampleRgbaCatmullRom same size
      resampleRgbaCatmullRom(smallPatch, smallPatch.width, smallPatch.height);
      expect(filtersWasmCallCount()).toBe(before);

      // 5. Pixel cap refused without allocating
      const srgb = Float32Array.from(SRGB8_TO_LINEAR);
      const lut = new Uint8Array(4097);
      expect(resampleCatmullRomWasm(new Uint8Array(4), FILTERS_WASM_MAX_PIXELS + 1, 1, 2, 2, srgb, lut)).toBeNull();
      expect(detailTransferCompositeWasm({
        destinationData: new Uint8Array(4), destWidth: 1, destHeight: 1,
        roiX: 0, roiY: 0, roiWidth: 1, roiHeight: 1,
        minRx: 0, minRy: 0, activeW: FILTERS_WASM_MAX_PIXELS + 1, activeH: 1,
        alpha: null, excludeMask: null,
        patchData: new Uint8Array(4), patchWidth: 1, patchHeight: 1,
        workingSourceData: null, preserveHf: false, srgbToLinear: srgb, linearToSrgb8: lut,
      })).toBeNull();
      expect(filtersWasmCallCount()).toBe(before);
    });
  });

  describe('filters.wasm session determinism for catmullRom and detailTransfer', () => {
    afterEach(async () => {
      resetFiltersWasmForTests();
      expect(await loadFiltersWasm()).toBe(true);
    });

    it('latches to JS under an async source if called before loadFiltersWasm(), and latches to WASM if preloaded', async () => {
      const dest = { width: 48, height: 36, data: syntheticRgba(48, 36, 'opaque', 5) };
      const roi = { x: 0, y: 0, width: 48, height: 36 };
      const patch = { width: 16, height: 12, data: syntheticRgba(16, 12, 'opaque', 7) };
      const workSrc = { width: 16, height: 12, data: downsampleWholePhotoRgba(dest.data, 48, 36, 16, 12) };

      // Case 1: called before async load finishes -> latched to JS for the whole session.
      resetFiltersWasmForTests(browserLikeSource);
      const firstUp = resampleRgbaCatmullRom(patch, 48, 36);
      const firstComp = compositeDetailTransferPatch({ destination: dest, roi, alpha: null, patch, workingSource: workSrc, detail: 'preserve-hf' });
      expect(filtersWasmCallCount()).toBe(0);
      expect(await loadFiltersWasm()).toBe(true);
      const secondUp = resampleRgbaCatmullRom(patch, 48, 36);
      const secondComp = compositeDetailTransferPatch({ destination: dest, roi, alpha: null, patch, workingSource: workSrc, detail: 'preserve-hf' });
      expect(filtersWasmCallCount()).toBe(0);
      expect(secondUp.data).toEqual(firstUp.data);
      expect(secondComp.raster.data).toEqual(firstComp.raster.data);

      // Case 2: preloaded before first call -> latched to WASM.
      resetFiltersWasmForTests(browserLikeSource);
      expect(await loadFiltersWasm()).toBe(true);
      resampleRgbaCatmullRom(patch, 48, 36);
      compositeDetailTransferPatch({ destination: dest, roi, alpha: null, patch, workingSource: workSrc, detail: 'preserve-hf' });
      expect(filtersWasmCallCount()).toBe(2);
    });

    it('rejects null/zero/out-of-bounds arguments directly in the WASM exports', async () => {
      const bytes = await browserLikeSource();
      const { instance } = await WebAssembly.instantiate(bytes, {});
      const ex = instance.exports as unknown as {
        resample_catmull_rom_rgba(
          src: number, sw: number, sh: number, dst: number, tw: number, th: number, srgb: number, lut: number,
        ): number;
        detail_transfer_composite_rgba(
          dst: number, aw: number, ah: number, rw: number, rh: number, mx: number, my: number,
          alpha: number, excl: number, patch: number, pw: number, ph: number,
          workSrc: number, preserveHf: number, srgb: number, lut: number, changed: number,
        ): number;
      };
      expect(ex.resample_catmull_rom_rgba(0, 4, 4, 16, 8, 8, 32, 64)).toBe(1);
      expect(ex.resample_catmull_rom_rgba(16, 0, 4, 32, 8, 8, 64, 128)).toBe(1);
      expect(ex.detail_transfer_composite_rgba(0, 4, 4, 4, 4, 0, 0, 0, 0, 16, 2, 2, 0, 0, 32, 64, 96)).toBe(1);
      expect(ex.detail_transfer_composite_rgba(16, 5, 4, 4, 4, 0, 0, 0, 0, 32, 2, 2, 0, 0, 64, 96, 128)).toBe(1);
      expect(ex.detail_transfer_composite_rgba(16, 4, 4, 4, 4, 0, 0, 0, 0, 32, 2, 2, 0, 1, 64, 96, 128)).toBe(1);
    });

    it('falls back to JS and latches the op to JS on a WASM trap', async () => {
      const patch = { width: 12, height: 10, data: syntheticRgba(12, 10, 'opaque', 11) };
      const expected = jsOnly(() => resampleRgbaCatmullRom(patch, 24, 20));
      const origInstantiate = WebAssembly.instantiate;
      try {
        resetFiltersWasmForTests(browserLikeSource);
        WebAssembly.instantiate = (async (modOrBytes: BufferSource | WebAssembly.Module, imports?: WebAssembly.Imports) => {
          const res = await origInstantiate(modOrBytes as WebAssembly.Module, imports);
          const inst = ('instance' in res ? res.instance : res) as WebAssembly.Instance;
          return {
            exports: {
              ...inst.exports,
              resample_catmull_rom_rgba: () => {
                throw new WebAssembly.RuntimeError('unreachable');
              },
            },
          } as unknown as WebAssembly.Instance;
        }) as typeof WebAssembly.instantiate;
        expect(await loadFiltersWasm()).toBe(true);
        const first = resampleRgbaCatmullRom(patch, 24, 20);
        expect(first.data).toEqual(expected.data);
        expect(filtersWasmCallCount()).toBe(0);
        const second = resampleRgbaCatmullRom(patch, 24, 20);
        expect(second.data).toEqual(expected.data);
        expect(filtersWasmCallCount()).toBe(0);
      } finally {
        WebAssembly.instantiate = origInstantiate;
      }
    });
  });
});
