import { describe, expect, it, afterEach } from 'vitest';
import { compositeWithInwardMaskLock, detectBoundarySpillDiscontinuity, GeneralImagePixelLockViolationError, inwardFeatherWeights, verifyCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { srgbLuma709 } from '@/lib/marketplace/color';
import {
  composePaidCarrierResult,
  refuseChangedHardware,
  composeGenerativeZone,
  ringGrainScope,
  weightGenerativeSoftZone,
} from './composePaidCarrierResult';
import { registerGeminiCarrierFrame } from './geminiFrameMapping';
import { createHash } from 'node:crypto';
import { correctGenerativeDrift, DRIFT_SKIP_CODE, GENERATIVE_DRIFT_RING_LIMITS } from './generativeDriftCorrection';
import { encodePasteZone, PASTE_ZONE, PASTE_ZONE_TOO_COMPLEX } from '@/lib/automation/generalImage/pasteZone';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import {
  GENERAL_IMAGE_PROTOCOL,
  type GeneralImageAsset,
  type GeneralImageServiceRequest,
  type GeneralImageServiceResult,
} from '@/lib/automation/generalImage/types';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { decodePngPixels } from '@/lib/image/pngDecoder';
import { createGeminiFullFrameImageService } from './geminiImageService';
import { createOpenAIImageService } from './openAIImageService';

const width = 256, height = 256;
const mask = new Uint8Array(width * height * 4);
for (let y = 96; y < 160; y++) mask.fill(255, (y * width + 96) * 4, (y * width + 160) * 4);

function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(pixel(x, y), (y * width + x) * 4);
  }
  return data;
}

function compose(source: Uint8Array, frame: Uint8Array) {
  return composePaidCarrierResult({ source, frame, mask, width, height, target: { source, mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, prompt: 'Remove the mark.' });
}

it('rejects a dark spill wider than the inward blend', () => {
  const source = raster(() => [245, 245, 245, 255]);
  const frame = raster((x, y) => x >= 86 && x < 126 && y >= 108 && y < 148 ? [0, 0, 0, 255] : [245, 245, 245, 255]);
  const locked = compositeWithInwardMaskLock(source, frame, mask, width, height, 2);
  expect(detectBoundarySpillDiscontinuity(source, frame, mask, width, height, locked.pixels, 2))
    .toMatchObject({ rejected: true });
  expect(() => compose(source, frame)).toThrow();
});

it('refuses a strong uncorrectable chroma cast on a textured surface', () => {
  const tone = (x: number, y: number) => 140 + Math.round(12 * Math.sin(x / 4) + 8 * Math.cos(y / 3));
  const source = raster((x, y) => [tone(x, y), tone(x, y), tone(x, y), 255]);
  const cast = raster((x, y) => [tone(x, y) + 18, tone(x, y), tone(x, y) - 18, 255]);
  expect(() => compose(source, cast)).toThrow();
  expect(compose(source, source.slice()).measurements.carrierRegistrationChecked).toBe(1);
});

it('refuses return-only letterbox bars on the active crop', () => {
  const tone = (x: number, y: number) => 140 + Math.round(15 * Math.sin(x / 4) + 24 * Math.cos(y / 3));
  const source = raster((x, y) => [tone(x, y), tone(x, y), tone(x, y), 255]);
  const letterboxed = raster((x, y) => y < 30 || y >= 226 ? [0, 0, 0, 255] : [tone(x, y), tone(x, y), tone(x, y), 255]);
  expect(() => compose(source, letterboxed)).toThrow(/letterboxing/);
});

it('does not translate the patch by one louver period to explain a one-sided shadow spill', () => {
  const tone = (y: number) => 135 + Math.round(32 * Math.sin(y * Math.PI / 5));
  const source = raster((_, y) => [tone(y), tone(y), tone(y), 255]);
  const frame = raster((x, y) => {
    const v = tone(y) - (x >= 90 && x < 166 && y >= 160 && y < 170 ? 38 : 0);
    return [v, v, v, 255];
  });
  const check = () => compose(source, frame);
  try {
    const { measurements } = check();
    expect(Math.abs(measurements.registrationShiftY ?? 0)).toBeLessThan(2);
    expect(measurements.carrierRegistrationChecked).toBe(1);
  } catch (error) {
    if (error instanceof Error && error.name !== 'AssertionError' && 'dispatch' in error) return;
    throw error;
  }
});

it('requires distant agreement before accepting one louver period as a translation', () => {
  const local = new Uint8Array(mask.length);
  for (let y = 45; y < 193; y++) local.fill(255, (y * width + 12) * 4, (y * width + 244) * 4);
  const tone = (y: number) => 135 + Math.round(32 * Math.sin(y * Math.PI / 5));
  const reference = raster((_, y) => [tone(y), tone(y), tone(y), 255]);
  const candidate = raster((x, y) => {
    const v = tone(y) - (x >= 12 && x < 244 && y >= 193 && y < 203 ? 38 : 0);
    return [v, v, v, 255];
  });
  const input = { candidate, candidateWidth: width, candidateHeight: height, reference, mask: local,
    targetWidth: width, targetHeight: height, mapping: null };
  const biased = registerGeminiCarrierFrame(input);
  expect(biased.anchorCount).toBeGreaterThan(64);
  expect(Math.abs(biased.shiftY)).toBeGreaterThanOrEqual(8);
  expect(registerGeminiCarrierFrame({ ...input, requireFarAgreement: true })).toMatchObject({
    shiftX: 0, shiftY: 0, scale: 1, reRegistered: false,
  });
});

function measureBoundaryStepP95(pixels: Uint8Array, maskRgba: Uint8Array, w: number, h: number): number {
  const steps: number[] = [];
  const lum = (i: number) => srgbLuma709(pixels[4 * i]!, pixels[4 * i + 1]!, pixels[4 * i + 2]!);
  for (let y = 1; y < h - 1; y++) for (let x = 1; x < w - 1; x++) {
    const i = y * w + x;
    if (maskRgba[4 * i + 3] === 0) continue;
    for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
      const q = (y + dy) * w + (x + dx);
      if (maskRgba[4 * q + 3] !== 0) continue;
      steps.push(Math.abs(lum(i) - lum(q)));
    }
  }
  steps.sort((a, b) => a - b);
  return steps.length ? steps[Math.ceil(0.95 * steps.length) - 1]! : 0;
}

function measureLaplacianRms(pixels: Uint8Array, x0: number, y0: number, x1: number, y1: number, w: number): number {
  const lum = (i: number) => srgbLuma709(pixels[4 * i]!, pixels[4 * i + 1]!, pixels[4 * i + 2]!);
  let sum = 0, count = 0;
  for (let y = y0; y < y1; y++) for (let x = x0; x < x1; x++) {
    const i = y * w + x;
    const r = lum(i) - (lum(i - 1) + lum(i + 1) + lum(i - w) + lum(i + w)) / 4;
    sum += r * r;
    count++;
  }
  return Math.sqrt(sum / Math.max(1, count));
}

it.each([undefined, 'paste-harmonize'] as const)('integrates contour-colour seams and restores spectral grain with 0 outside delta (%s)', patchKind => {
  let seed = 613;
  const rand = () => { seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0; return seed / 0x100000000 - 0.5; };
  // Real-like camera-grained panel (outside ~152, sigma ~ 1.0 sRGB) with an 18-level shifted smooth patch inside the mask.
  const truth = raster(() => {
    const v = Math.round(152 + (rand() + rand() + rand()) * 2.0);
    return [v, v, v, 255];
  });
  const shifted = truth.slice();
  for (let y = 96; y < 160; y++) for (let x = 96; x < 160; x++) {
    shifted.set([134, 134, 134, 255], (y * width + x) * 4);
  }
  const beforeSeamP95 = measureBoundaryStepP95(shifted, mask, width, height);
  const truthGrain = measureLaplacianRms(truth, 100, 100, 156, 156, width);
  const beforeGrainErr = Math.abs(measureLaplacianRms(shifted, 100, 100, 156, 156, width) / truthGrain - 1);

  const result = composePaidCarrierResult({
    source: shifted.slice(), frame: shifted.slice(), mask, width, height,
    target: { source: shifted.slice(), mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null,
    patchKind,
    prompt: patchKind ? 'Edit the highlighted area.' : 'Harmonize the pasted layer tone and repair the seam step.',
  });

  const afterSeamP95 = measureBoundaryStepP95(result.pixels, mask, width, height);
  const afterGrainErr = Math.abs(measureLaplacianRms(result.pixels, 100, 100, 156, 156, width) / truthGrain - 1);
  expect(beforeSeamP95).toBeGreaterThan(15);
  expect(afterSeamP95).toBeLessThanOrEqual(4);
  expect(afterSeamP95).toBeLessThanOrEqual(beforeSeamP95 * 0.5);
  expect(beforeGrainErr).toBeGreaterThan(0.9);
  expect(afterGrainErr).toBeLessThanOrEqual(0.15);
  expect(result.measurements.seamBlendContourApplied).toBe(1);
  expect(result.measurements.grainAppliedSigma).toBeGreaterThan(0);
  expect(result.measurements.outsideFeatherMaxDelta).toBe(0);

  // Clean-sham counterfactual: identical continuous surface stays byte-identical.
  const sham = composePaidCarrierResult({
    source: truth.slice(), frame: truth.slice(), mask, width, height,
    target: { source: truth.slice(), mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null,
    patchKind,
    prompt: patchKind ? 'Edit the highlighted area.' : 'Harmonize the pasted layer tone and repair the seam step.',
  });
  expect(Buffer.from(sham.pixels).equals(Buffer.from(truth))).toBe(true);
  expect(sham.measurements.seamBlendDrivenSamples).toBeUndefined();
  expect(sham.measurements.grainAppliedSigma).toBeUndefined();

  // Break-and-restore verification on pixel lock: mutating one outside pixel must throw.
  const mutated = result.pixels.slice();
  mutated[0] = mutated[0]! ^ 1;
  expect(() => verifyCandidatePixelLock(shifted, mutated, inwardFeatherWeights(mask, width, height, 2)))
    .toThrow(GeneralImagePixelLockViolationError);
  console.info('composePaidCarrierResult local-physics sandwich', {
    reached: result.measurements.seamBlendBoundarySamples ?? 0,
    triggered: result.measurements.seamBlendDrivenSamples ?? 0,
    adversarialRejected: 1,
    beforeSeamP95: Number(beforeSeamP95.toFixed(2)),
    afterSeamP95: Number(afterSeamP95.toFixed(2)),
    beforeGrainErr: Number(beforeGrainErr.toFixed(3)),
    afterGrainErr: Number(afterGrainErr.toFixed(3)),
  });
});

it('uses edge-stopped standard Poisson on removal without dark hardware halo bleed or thin-stroke ink re-blending', () => {
  const source = raster((x, y) => {
    // Dark hardware strip immediately outside the left edge of the mask (x=95, y=108..148).
    if (x === 95 && y >= 108 && y < 148) return [24, 24, 24, 255];
    // Thin red mark right up to the right mask edge inside the mask.
    if (x >= 156 && x < 160 && y >= 100 && y < 156) return [218, 38, 38, 255];
    return [160, 160, 160, 255];
  });
  // Paid removal return erased the red mark cleanly but carries a -16 sRGB interior tone offset.
  const frame = source.slice();
  for (let y = 96; y < 160; y++) for (let x = 96; x < 160; x++) {
    frame.set([144, 144, 144, 255], (y * width + x) * 4);
  }
  const result = composePaidCarrierResult({
    source: source.slice(), frame, mask, width, height,
    target: { source: source.slice(), mask, width, height },
    focus: null, fullFrame: true, gateMode: 'off', targetRects: null,
    prompt: 'Remove the red mark inside the mask.',
  });

  // Standard Poisson (not contour-colour) runs on removal.
  expect(result.measurements.seamBlendDrivenSamples).toBeGreaterThan(0);
  expect(result.measurements.seamBlendContourApplied).toBeUndefined();
  expect(result.measurements.outsideFeatherMaxDelta).toBe(0);

  // Hardware-adjacent interior halo stays <= 6.5 sRGB and never pulls toward dark 24.
  const halo: number[] = [];
  for (let y = 110; y < 146; y++) for (let x = 96; x <= 99; x++) {
    const val = result.pixels[(y * width + x) * 4]!;
    expect(val).toBeGreaterThanOrEqual(144);
    halo.push(Math.abs(val - 144));
  }
  halo.sort((a, b) => a - b);
  const haloP95 = halo[Math.ceil(0.95 * halo.length) - 1]!;
  expect(haloP95).toBeLessThanOrEqual(6.5);

  // Smooth top/bottom seam improves cleanly, and dark hardware pixel outside mask is byte-exact.
  expect(result.pixels[(96 * width + 128) * 4]!).toBeGreaterThan(154);
  expect(result.pixels[(120 * width + 95) * 4]!).toBe(24);
  console.info('composePaidCarrierResult hardware edge-stop', {
    reached: result.measurements.seamBlendBoundarySamples ?? 0,
    triggered: result.measurements.seamBlendDrivenSamples ?? 0,
    adversarialRejected: 40,
    haloP95,
  });
});

it.each(['clean-plate', 'remove'] as const)(
  'omits the 2 px inward feather for %s so a 4 px stroke at the mask edge leaves no rim, whether or not Poisson runs',
  patchKind => {
    const bg = 160;
    const stroke = 30;
    const contrast = bg - stroke;
    const strokeMask = new Uint8Array(width * height * 4);
    // 4 px wide mask right around a 4 px dark stroke: every in-mask pixel is within 2 px of the edge.
    for (let y = 72; y < 184; y++) {
      for (let x = 124; x < 128; x++) {
        strokeMask[(y * width + x) * 4 + 3] = 255;
      }
    }
    const source = raster((x, y) => {
      // Adversarial dark hardware neighbour touching the left mask edge at x = 123.
      if (x === 123 && y >= 100 && y < 156) return [24, 24, 24, 255];
      if (strokeMask[(y * width + x) * 4 + 3]! > 0) return [stroke, stroke, stroke, 255];
      return [bg, bg, bg, 255];
    });
    // Exact grey clean-plate candidate matching the surround: Poisson does not need to run.
    const cleanCandidate = raster((x, y) => {
      if (x === 123 && y >= 100 && y < 156) return [24, 24, 24, 255];
      return [bg, bg, bg, 255];
    });

    for (const regionalPatch of [undefined, true as const]) {
      const noPoisson = composePaidCarrierResult({
        source: source.slice(),
        frame: cleanCandidate.slice(),
        mask: strokeMask,
        width,
        height,
        target: { source: source.slice(), mask: strokeMask, width, height },
        focus: null,
        fullFrame: true,
        gateMode: 'off',
        targetRects: null,
        ...(regionalPatch ? { regionalPatch } : {}),
        patchKind,
        prompt: 'Rebuild the blank grey plate.',
      });

      expect(noPoisson.measurements.seamBlendDrivenSamples).toBeUndefined();
      expect(noPoisson.measurements.outsideFeatherMaxDelta).toBe(0);
      let maxRetainedContrast = 0;
      for (let y = 72; y < 184; y++) {
        for (let x = 124; x < 128; x++) {
          const off = (y * width + x) * 4;
          const retained = Math.max(
            Math.abs(noPoisson.pixels[off]! - bg),
            Math.abs(noPoisson.pixels[off + 1]! - bg),
            Math.abs(noPoisson.pixels[off + 2]! - bg),
          );
          if (retained > maxRetainedContrast) maxRetainedContrast = retained;
        }
      }
      expect(maxRetainedContrast).toBeLessThanOrEqual(contrast * 0.1);
      // Every outside pixel, including the dark neighbour touching x = 123, stays byte-identical.
      for (let i = 0; i < width * height; i++) {
        if (strokeMask[i * 4 + 3]! > 0) continue;
        for (let c = 0; c < 4; c++) {
          expect(noPoisson.pixels[i * 4 + c]).toBe(source[i * 4 + c]);
        }
      }
    }

    // Also verify when Poisson runs: a wider mask with a 4 px edge stroke and a slight interior tone offset.
    const wideSource = raster((x, y) => {
      if (x >= 96 && x < 100 && y >= 100 && y < 156) return [stroke, stroke, stroke, 255];
      return [bg, bg, bg, 255];
    });
    const wideFrame = raster((x, y) => {
      if (x >= 96 && x < 160 && y >= 96 && y < 160) return [bg - 12, bg - 12, bg - 12, 255];
      return [bg, bg, bg, 255];
    });
    const withPoisson = composePaidCarrierResult({
      source: wideSource.slice(),
      frame: wideFrame.slice(),
      mask,
      width,
      height,
      target: { source: wideSource.slice(), mask, width, height },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
      regionalPatch: true,
      patchKind,
      prompt: 'Rebuild the blank grey plate.',
    });
    expect(withPoisson.measurements.seamBlendDrivenSamples).toBeGreaterThan(0);
    expect(withPoisson.measurements.outsideFeatherMaxDelta).toBe(0);
    for (let y = 100; y < 156; y++) {
      for (let x = 96; x < 98; x++) {
        const off = (y * width + x) * 4;
        const retained = Math.abs(withPoisson.pixels[off]! - bg);
        expect(retained).toBeLessThanOrEqual(contrast * 0.1);
      }
    }
  },
);

it('keeps the 2 px inward feather for composite-relight and keeps Ask spill verdicts for clean-plate', () => {
  const bg = 160;
  const stroke = 30;
  const source = raster((x, y) => {
    if (x >= 96 && x < 100 && y >= 100 && y < 156) return [stroke, stroke, stroke, 255];
    return [bg, bg, bg, 255];
  });
  const candidate = raster(() => [bg, bg, bg, 255]);
  const expectedFeathered = compositeWithInwardMaskLock(source, candidate, mask, width, height, 2);

  const relight = composePaidCarrierResult({
    source: source.slice(),
    frame: candidate.slice(),
    mask,
    width,
    height,
    target: { source: source.slice(), mask, width, height },
    focus: null,
    fullFrame: true,
    gateMode: 'off',
    targetRects: null,
    regionalPatch: true,
    patchKind: 'composite-relight',
    prompt: 'Ground the subject onto the grey plate.',
  });

  expect(relight.measurements.outsideFeatherMaxDelta).toBe(0);
  // Distance 1 px and 2 px inside the mask match the 2 px linear-light inward feather; distance 3 px is full candidate.
  const d1 = (128 * width + 96) * 4;
  const d2 = (128 * width + 97) * 4;
  const d3 = (128 * width + 98) * 4;
  expect(relight.pixels[d1]).toBe(expectedFeathered.pixels[d1]);
  expect(relight.pixels[d1]!).toBeLessThan(bg - 40);
  expect(relight.pixels[d2]).toBe(expectedFeathered.pixels[d2]);
  expect(relight.pixels[d2]!).toBeLessThan(bg - 15);
  expect(relight.pixels[d3]).toBe(bg);

  // Boundary spill rejection still fires when regionalPatch is set on clean-plate / remove.
  const plate = raster(() => [245, 245, 245, 255]);
  const spill = raster((x, y) => x >= 86 && x < 126 && y >= 108 && y < 148 ? [0, 0, 0, 255] : [245, 245, 245, 255]);
  for (const patchKind of ['clean-plate', 'remove'] as const) {
    expect(() => composePaidCarrierResult({
      source: plate.slice(),
      frame: spill.slice(),
      mask,
      width,
      height,
      target: { source: plate.slice(), mask, width, height },
      focus: null,
      fullFrame: true,
      gateMode: 'off',
      targetRects: null,
      regionalPatch: true,
      patchKind,
      prompt: 'Rebuild the blank plate.',
    })).toThrow(/spilled|boundary/i);
  }
});

it('keeps refusing a regional removal whose carrier erased a neighbour, shifted or recoloured, and names the check', () => {
  // Live 2026-12-07 cable removals were refused because the carrier also erased a bowl beside the zone: a true refusal.
  // The good carrier differs only inside the mask; each bad one also changes what lies outside it.
  // (`scene(false, 3)` warps, `scene(false, 0, 24)` recolours the exterior.)
  const wood = (x: number, y: number) => 110 + Math.round(40 * Math.sin(x / 2.5 + y / 23) + 6 * Math.cos(y / 4));
  const bowl = (x: number, y: number) => x >= 176 && x < 240 && y >= 8 && y < 56;
  // `dx` shifts only the upper half (a warp registration cannot undo; a pure translation is re-registered by design).
  const scene = (erase: boolean, dx = 0, cast = 0) => raster((x, y) => {
    const sx = Math.min(width - 1, Math.max(0, x - (y < height / 2 ? dx : 0)));
    if (bowl(sx, y) && !erase) return [236, 234, 230, 255];
    const t = wood(sx, y);
    return [t + 30 + cast, t, t - 30 - cast, 255];
  });
  const source = scene(false);
  for (let y = 96; y < 160; y++) for (let x = 96; x < 160; x++) source.set([250, 250, 250, 255], (y * width + x) * 4);
  const run = (frame: Uint8Array) => {
    const checkTrace: Record<string, number | string> = {};
    try {
      composePaidCarrierResult({ source, frame, mask, width, height, target: { source, mask, width, height }, focus: null, fullFrame: true,
        gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove', prompt: 'Remove the mark.', checkTrace });
      return { refused: false, checkTrace };
    } catch { return { refused: true, checkTrace }; }
  };
  const good = run(scene(false));
  expect(good.refused).toBe(false);
  expect(good.checkTrace).toMatchObject({ checkBandPx: 8 });
  expect(good.checkTrace.rejectedCheck).toBeUndefined();
  for (const bad of [scene(true), scene(false, 3), scene(false, 0, 24)]) {
    const verdict = run(bad);
    expect(verdict.refused).toBe(true);
    expect(['drift', 'alignment-outside-mask', 'textured-residual', 'exterior-residual']).toContain(verdict.checkTrace.rejectedCheck);
  }
});

describe('paid removals never invent or delete product hardware', () => {
  const panel = [182, 180, 176, 255] as const;
  const lock = (data: Uint8Array, cx: number, cy: number) => {
    for (let y = cy - 7; y <= cy + 7; y++) for (let x = cx - 7; x <= cx + 7; x++) {
      const d2 = (x - cx) ** 2 + (y - cy) ** 2;
      if (d2 > 49) continue;
      const keyway = Math.abs(x - cx) <= 1 && y >= cy - 3 && y <= cy + 4;
      data.set(keyway ? [16, 18, 20, 255] : d2 >= 30 ? [28, 30, 34, 255] : [82, 84, 88, 255], (y * width + x) * 4);
    }
  };
  const row = [28, 68, 108, 148, 188, 228];
  // Brushed-metal grain (+-8): too faint to read as hardware, but enough that the surround is not a flat panel.
  const grain = (x: number, y: number) => ((x * 7 + y * 13) % 17) - 8;
  const withLocks = (xs: readonly number[]) => {
    const data = raster((x, y) => [panel[0] + grain(x, y), panel[1] + grain(x, y), panel[2] + grain(x, y), 255]);
    for (const x of xs) lock(data, x, 128);
    return data;
  };
  // An opaque sticker between the two locks inside the 96..160 mask; the paid model is asked to remove it.
  const truth = withLocks(row);
  const source = truth.slice();
  for (let y = 104; y < 152; y++) for (let x = 118; x < 138; x++) source.set([224, 36, 23, 255], (y * width + x) * 4);

  it('accepts a clean plate that keeps the row of locks (control)', () => {
    const { measurements } = compose(source, truth.slice());
    expect(measurements.hardwareInventoryChecked).toBe(1);
  });

  it('refuses a return that deletes a lock from the row, naming the check', () => {
    expect(() => compose(source, withLocks(row.filter(x => x !== 148)))).toThrow(/check hardware-inventory: .*latticeRemoved=1/);
  });

  it('refuses a return that invents a lock where the sticker was', () => {
    const invented = truth.slice();
    lock(invented, 128, 112);
    // The edge-island check already refuses this one in the full composition; the hardware check refuses it on its own.
    expect(() => compose(source, invented.slice())).toThrow(); // the composition zeroes its frame
    const full = { frame: invented, frameWidth: width, frameHeight: height, focus: null, core: null };
    expect(() => refuseChangedHardware(source, invented, mask, width, height, full)).toThrow(/check hardware-inventory: .*invented=/);
    expect(refuseChangedHardware(source, truth, mask, width, height, { ...full, frame: truth }).hardwareInventoryChecked).toBe(1);
  });
});

describe('composePaidCarrierResult.collateralDraft', () => {
// The composer's object-level collateral check (removalCollateralDraft.ts) on synthetic scenes: the round-1 and round-2
// reviewer scenes of lane q5-collateral, written as ordinary passing tests. A removal zone (x 100..399, y 180..339 unless
// stated) holds a cable bar (the soft-zone core); a neighbour the zone cuts must keep its own colour.

// Long synchronous pixel loops: give the worker's event loop a turn between tests, or the runner's task updates time
// out on a loaded machine and the run exits non-zero with every test green.
afterEach(() => new Promise<void>(resolve => { setImmediate(resolve); }));

const W = 512, H = 512, P = W * H;
const clamp = (v: number) => Math.max(0, Math.min(255, Math.round(v)));

// Precompute the shared 512x512 procedural ground buffers once at module load so scenes clone via Uint8Array.from
// instead of recomputing trig/grain and allocating ~100M short-lived RGB arrays per run.
const GRAIN = new Float64Array(P);
const WOOD_BASE = new Uint8Array(P * 4);
const LIGHT_WOOD_BASE = new Uint8Array(P * 4);
const LINEN_BASE = new Uint8Array(P * 4);
const COUNTER_BASE = new Uint8Array(P * 4);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = y * W + x, at = i * 4;
    const hash = ((x * 73856093) ^ (y * 19349663)) >>> 0;
    const g = 28 * Math.sin(y / 3 + Math.sin(x / 40) * 2) + (hash % 31) - 15;
    GRAIN[i] = g;
    WOOD_BASE[at] = clamp(120 + g);
    WOOD_BASE[at + 1] = clamp(72 + g * 0.6);
    WOOD_BASE[at + 2] = clamp(40 + g * 0.3);
    WOOD_BASE[at + 3] = 255;
    LIGHT_WOOD_BASE[at] = clamp(196 + g * 0.9);
    LIGHT_WOOD_BASE[at + 1] = clamp(184 + g * 0.85);
    LIGHT_WOOD_BASE[at + 2] = clamp(168 + g * 0.75);
    LIGHT_WOOD_BASE[at + 3] = 255;
    LINEN_BASE[at] = clamp(205 + g);
    LINEN_BASE[at + 1] = clamp(200 + g);
    LINEN_BASE[at + 2] = clamp(192 + g);
    LINEN_BASE[at + 3] = 255;
    const n = (hash % 3) - 1;
    COUNTER_BASE[at] = 212 + n;
    COUNTER_BASE[at + 1] = 210 + n;
    COUNTER_BASE[at + 2] = 206 + n;
    COUNTER_BASE[at + 3] = 255;
  }
}

const WOOD_BASE_SHA256 = '0466ce019e635538aa8b1bd1888644b6ff671d296b199bd9679eb2256befe999';

const putRgb = (buf: Uint8Array, at: number, r: number, g: number, b: number) => {
  buf[at] = r; buf[at + 1] = g; buf[at + 2] = b; buf[at + 3] = 255;
};
const copyPx = (from: Uint8Array, to: Uint8Array, at: number) => {
  to[at] = from[at]!; to[at + 1] = from[at + 1]!; to[at + 2] = from[at + 2]!; to[at + 3] = 255;
};
const putWood = (buf: Uint8Array, at: number, i: number, light = 1) => {
  if (light === 1) { copyPx(WOOD_BASE, buf, at); return; }
  const g = GRAIN[i]!;
  putRgb(buf, at, clamp((120 + g) * light), clamp((72 + g * 0.6) * light), clamp((40 + g * 0.3) * light));
};
const putCup = (cx: number, buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
  putRgb(buf, at, Math.round((200 + (x - cx) / 10) * light), Math.round((190 + (y - 260) / 10) * light), Math.round(172 * light));
};
const standardZone = (x: number, y: number) => x >= 100 && x < 400 && y >= 180 && y < 340;

type PixelWriter = (buf: Uint8Array, at: number, x: number, y: number, i: number) => void;

interface Scene {
  /** Optional precomputed 512x512 RGBA base cloned into source before `source` writes overrides. */
  base?: Uint8Array;
  /** Writes the colour of the source at (x, y) into `buf` at byte offset `at`. */
  source: PixelWriter;
  /** Writes the colour of the reply inside the zone at (x, y); outside the zone the reply equals the source. */
  reply: PixelWriter;
  inZone?(x: number, y: number): boolean;
  inBar(x: number, y: number): boolean;
}

function compose(scene: Scene) {
  const inZone = scene.inZone ?? standardZone;
  const source = scene.base ? Uint8Array.from(scene.base) : new Uint8Array(P * 4);
  const zone = new Uint8Array(P * 4), core = new Uint8Array(P);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      const i = row + x, at = i * 4;
      scene.source(source, at, x, y, i);
      if (inZone(x, y)) zone[at + 3] = 255;
      if (scene.inBar(x, y)) core[i] = 255;
    }
  }
  const reply = Uint8Array.from(source);
  for (let y = 0; y < H; y++) {
    const row = y * W;
    for (let x = 0; x < W; x++) {
      if (!inZone(x, y)) continue;
      const i = row + x;
      scene.reply(reply, i * 4, x, y, i);
    }
  }
  const checkTrace: Record<string, number | string> = {};
  let message = '', pixels = null as Uint8Array | null;
  try {
    pixels = composePaidCarrierResult({ source, frame: reply, mask: zone, width: W, height: H, target: { source, mask: zone, width: W, height: H },
      focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove',
      prompt: 'Remove the cable.', softZone: { core, protectedPixels: new Uint8Array(P) }, checkTrace }).pixels;
  } catch (error) { message = error instanceof Error ? error.message : String(error); }
  return { checkTrace, message, pixels };
}

const bar = (x: number, y: number) => x >= 150 && x < 330 && y >= 240 && y < 260;
const cupAt = (cx: number, radius: number) => (x: number, y: number) => Math.hypot(x - cx, y - 260) < radius;

/** Wood with a pale cable bar, its cast shadow below, and a pale cup the zone's right edge cuts. */
function cupScene(reply: 'clean' | 'erased-flat' | 'erased-grain' | 'half' | 'no-cup'): Scene {
  const inCup = reply === 'no-cup' ? () => false : cupAt(430, 70);
  const inShadow = (x: number, y: number) => x >= 150 && x < 330 && y >= 260 && y < 285;
  return {
    base: WOOD_BASE,
    inBar: bar,
    source: (buf, at, x, y, i) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inCup(x, y)) putCup(430, buf, at, x, y);
      else if (inShadow(x, y)) putWood(buf, at, i, 0.55);
    },
    reply: (buf, at, x, y) => {
      if (!inCup(x, y) || bar(x, y)) { copyPx(WOOD_BASE, buf, at); return; }
      if (reply === 'erased-flat') { putRgb(buf, at, 120, 72, 40); return; }
      if (reply === 'erased-grain' || (reply === 'half' && y < 255)) { copyPx(WOOD_BASE, buf, at); return; }
      putCup(430, buf, at, x, y);
    },
  };
}

describe('composePaidCarrierResult object-level collateral check (reference difference)', () => {
  it('pins the precomputed wood base buffer to the exact original pixel formula', () => {
    expect(createHash('sha256').update(WOOD_BASE).digest('hex')).toBe(WOOD_BASE_SHA256);
  });

  it('refuses a removal reply that painted the cup over in the wood colour', () => {
    const { checkTrace, message } = compose(cupScene('erased-flat'));
    expect(message).toMatch(/check collateral-object-erased/);
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
    expect(checkTrace.collateralObjectsErased).toBeGreaterThanOrEqual(1);
  });

  for (const reply of ['erased-grain', 'half'] as const) {
    it(`refuses the cup repainted as wood grain (${reply}; main's hardware inventory already catches it first)`, () => {
      const { checkTrace, message } = compose(cupScene(reply));
      expect(message).not.toBe('');
      expect(['hardware-inventory', 'collateral-object-erased']).toContain(checkTrace.rejectedCheck);
    });
  }

  it('accepts the reply that kept the cup and lifted the cable shadow, without measuring anything', () => {
    const { checkTrace, message, pixels } = compose(cupScene('clean'));
    expect(message).toBe('');
    expect(pixels).not.toBeNull();
    expect(checkTrace.rejectedCheck).toBeUndefined();
    expect('collateralObjects' in checkTrace).toBe(false);
  });

  it('leaves a zone with no neighbour unmeasured', () => {
    const { checkTrace, message } = compose(cupScene('no-cup'));
    expect(message).toBe('');
    expect('collateralObjects' in checkTrace).toBe(false);
  });
});

describe('q5-collateral review round 1 scenes', () => {
  it('neon 1a: accepts a clean removal on a plain counter with a clipped sun stripe crossing the zone edge', () => {
    const shortBar = (x: number, y: number) => x >= 150 && x < 300 && y >= 240 && y < 260;
    const stripe = (x: number, y: number) => x >= 340 && x < 460 && y >= 210 && y < 310;
    const { checkTrace, message } = compose({ base: COUNTER_BASE, inBar: shortBar,
      source: (buf, at, x, y) => {
        if (shortBar(x, y)) putRgb(buf, at, 40, 40, 40);
        else if (stripe(x, y)) putRgb(buf, at, 255, 255, 255);
      },
      reply: (buf, at) => copyPx(COUNTER_BASE, buf, at) });
    expect(message).toBe('');
    expect(checkTrace.rejectedCheck).toBeUndefined();
  });

  it('neon 1b: accepts a deep cast shadow (light 0.08) on wood grain crossing the zone edge, lifted', () => {
    const shortBar = (x: number, y: number) => x >= 150 && x < 300 && y >= 240 && y < 260;
    const shadow = (x: number, y: number) => x >= 340 && x < 450 && y >= 220 && y < 300;
    const { checkTrace, message } = compose({ base: WOOD_BASE, inBar: shortBar,
      source: (buf, at, x, y, i) => {
        if (shortBar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (shadow(x, y)) putWood(buf, at, i, 0.08);
      },
      reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
    expect(message).toBe('');
    expect(checkTrace.rejectedCheck).toBeUndefined();
  });

  it('neon 2: refuses erasing a large bowl that fills most of the zone', () => {
    const inZone = (x: number, y: number) => x >= 130 && x < 420 && y >= 190 && y < 330;
    const shortBar = (x: number, y: number) => x >= 150 && x < 260 && y >= 245 && y < 265;
    const bowl = cupAt(390, 120);
    const { checkTrace } = compose({ base: WOOD_BASE, inZone, inBar: shortBar,
      source: (buf, at, x, y) => {
        if (shortBar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (bowl(x, y)) putCup(390, buf, at, x, y);
      },
      reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });

  it('neon 3: refuses erasing a cup the zone cuts at the frame edge', () => {
    const inZone = (x: number, y: number) => x >= 200 && y >= 180 && y < 340;
    const midBar = (x: number, y: number) => x >= 240 && x < 410 && y >= 240 && y < 260;
    const cup = cupAt(530, 70);
    const { checkTrace } = compose({ base: WOOD_BASE, inZone, inBar: midBar,
      source: (buf, at, x, y) => {
        if (midBar(x, y)) putRgb(buf, at, 232, 230, 226);
        else if (cup(x, y)) putCup(530, buf, at, x, y);
      },
      reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });

  // Fable round 1: the cable's soft shadow on a smooth pale placemat the zone edge cuts, lifted in the reply.
  for (const [depth, centreX] of [[0.3, 375], [0.45, 375], [0.45, 395]] as const) {
    it(`fable: accepts the soft shadow (depth ${depth}, centre x ${centreX}) lifted off a kept pale placemat`, () => {
      const mat = (x: number, y: number) => x >= 350 && y >= 150 && y < 400;
      const shade = (x: number, y: number) => 1 - depth * Math.exp(-(((x - centreX) / 30) ** 2 + ((y - 285) / 35) ** 2) / 2);
      const { checkTrace, message } = compose({ base: WOOD_BASE, inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
          else if (mat(x, y)) putCup(430, buf, at, x, y, shade(x, y));
        },
        reply: (buf, at, x, y) => {
          if (mat(x, y)) putCup(430, buf, at, x, y);
          else copyPx(WOOD_BASE, buf, at);
        } });
      expect(message).toBe('');
      expect(checkTrace.rejectedCheck).toBeUndefined();
    });
  }
});

describe('q5-collateral review round 2 scenes', () => {
  for (const centreX of [375, 395]) {
    it(`neon F1: accepts the shadow lifted off a kept taupe mat darker than the light oak (centre x ${centreX})`, () => {
      const mat = (x: number, y: number) => x >= 350 && y >= 150 && y < 400;
      const shade = (x: number, y: number) => 1 - 0.45 * Math.exp(-(((x - centreX) / 30) ** 2 + ((y - 285) / 35) ** 2) / 2);
      const putMat = (buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
        putRgb(buf, at, clamp((152 + (x - 430) / 15) * light), clamp((146 + (y - 260) / 15) * light), clamp(138 * light));
      };
      const { checkTrace, message } = compose({ base: LIGHT_WOOD_BASE, inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 48, 46, 44);
          else if (mat(x, y)) putMat(buf, at, x, y, shade(x, y));
        },
        reply: (buf, at, x, y) => {
          if (mat(x, y)) putMat(buf, at, x, y);
          else copyPx(LIGHT_WOOD_BASE, buf, at);
        } });
      expect(message).toBe('');
      expect(checkTrace.rejectedCheck).toBeUndefined();
    });
  }

  it('neon F2: accepts a clean sun-stripe removal on a plain counter beside a textured wood border', () => {
    const shortBar = (x: number, y: number) => x >= 150 && x < 300 && y >= 240 && y < 260;
    const stripe = (x: number, y: number) => x >= 280 && x < 460 && y >= 190 && y < 335;
    const border = (x: number, y: number) => y < 188 || y >= 336;
    const { checkTrace, message } = compose({ base: COUNTER_BASE, inBar: shortBar,
      source: (buf, at, x, y) => {
        if (border(x, y)) copyPx(WOOD_BASE, buf, at);
        else if (shortBar(x, y)) putRgb(buf, at, 40, 40, 40);
        else if (stripe(x, y)) putRgb(buf, at, 255, 255, 255);
      },
      reply: (buf, at, x, y) => copyPx(border(x, y) ? WOOD_BASE : COUNTER_BASE, buf, at) });
    expect(message).toBe('');
    expect(checkTrace.rejectedCheck).toBeUndefined();
  });

  it('neon F3: refuses a bowl painted flat wood where it fills the zone away from the target', () => {
    const inZone = (x: number, y: number) => x >= 120 && x < 390 && y >= 228 && y < 292;
    const wideBar = (x: number, y: number) => x >= 130 && x < 290 && y >= 242 && y < 278;
    const bowl = (x: number, y: number) => x >= 302 && x < 430 && y >= 210 && y < 310;
    const { checkTrace } = compose({ base: WOOD_BASE, inZone, inBar: wideBar,
      source: (buf, at, x, y) => {
        if (wideBar(x, y)) putRgb(buf, at, 48, 46, 44);
        else if (bowl(x, y)) putCup(390, buf, at, x, y);
      },
      reply: (buf, at, x, y) => {
        if (bowl(x, y)) putRgb(buf, at, 120, 72, 40);
        else copyPx(WOOD_BASE, buf, at);
      } });
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });

  // Fable round 2: dark mat on pale linen (and pale mat on wood); the shadow lifted, the mat kept. The six dark-mat shapes
  // the round-2 code refused, and the corners of the 48-shape grid for both polarities (the full grid was run by hand).
  const shapes: (readonly [boolean, number, number, number])[] = [[false, 0.3, 395, 40], [false, 0.4, 400, 40], [false, 0.5, 410, 40],
    [false, 0.4, 395, 20], [false, 0.5, 395, 30], [false, 0.5, 400, 30]];
  for (const pale of [false, true]) for (const depth of [0.3, 0.6]) for (const centreX of [385, 410]) for (const sx of [20, 40]) shapes.push([pale, depth, centreX, sx]);
  it('fable A: accepts every shadow shape lifted off a kept mat, dark on linen and pale on wood', { timeout: 120_000 }, () => {
    const refusedHere: string[] = [];
    for (const [pale, depth, centreX, sx] of shapes) {
      const groundBase = pale ? WOOD_BASE : LINEN_BASE;
      const mat = (x: number, y: number) => x >= 350 && y >= 150 && y < 400;
      const shade = (x: number, y: number) => 1 - depth * Math.exp(-(((x - centreX) / sx) ** 2 + ((y - 285) / (sx + 5)) ** 2) / 2);
      const putMat = (buf: Uint8Array, at: number, x: number, y: number, light = 1) => {
        if (pale) putRgb(buf, at, Math.round((200 + (x - 430) / 10) * light), Math.round((190 + (y - 260) / 10) * light), Math.round(172 * light));
        else putRgb(buf, at, Math.round((120 + (x - 430) / 10) * light), Math.round((126 + (y - 260) / 10) * light), Math.round(134 * light));
      };
      const { checkTrace } = compose({ base: groundBase, inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 200, 40, 40);
          else if (mat(x, y)) putMat(buf, at, x, y, shade(x, y));
        },
        reply: (buf, at, x, y) => {
          if (mat(x, y)) putMat(buf, at, x, y);
          else copyPx(groundBase, buf, at);
        } });
      // Some of these are refused earlier by the hardware inventory, which is not this check.
      if (checkTrace.rejectedCheck === 'collateral-object-erased') refusedHere.push(`${pale ? 'pale' : 'dark'} ${depth} ${centreX} ${sx}`);
    }
    expect(refusedHere).toEqual([]);
  });

  for (const shadow of [0, 0.5, 0.25]) for (const edge of ['right', 'bottom-right'] as const) {
    it(`fable B: accepts a frame-edge zone on wood with no neighbour (shadow light ${shadow}, ${edge})`, () => {
      const inZone = (x: number, y: number) => edge === 'right' ? (x >= 200 && y >= 180 && y < 340) : (x >= 200 && y >= 352);
      const by = edge === 'right' ? 240 : 420;
      const edgeBar = (x: number, y: number) => x >= 240 && x < 410 && y >= by && y < by + 20;
      const inShadow = (x: number, y: number) => shadow > 0 && x >= 430 && y >= by - 20 && y < by + 60;
      const { checkTrace, message } = compose({ base: WOOD_BASE, inZone, inBar: edgeBar,
        source: (buf, at, x, y, i) => {
          if (edgeBar(x, y)) putRgb(buf, at, 232, 230, 226);
          else if (inShadow(x, y)) putWood(buf, at, i, shadow);
        },
        reply: (buf, at) => copyPx(WOOD_BASE, buf, at) });
      expect(message).toBe('');
      expect(checkTrace.rejectedCheck).toBeUndefined();
    });
  }
});

// Review (sonnet) round 1, finding 1: a clean removal on a periodic pattern, regenerated out of phase, with no neighbour.
// The class: vertical and horizontal stripes of several periods and phase shifts, and a checkerboard of tiles.
describe('periodic patterns regenerated out of phase are not an erased neighbour', () => {
  const putRedBeige = (buf: Uint8Array, at: number, isRed: boolean) => {
    if (isRed) putRgb(buf, at, 200, 60, 60);
    else putRgb(buf, at, 235, 215, 180);
  };
  const cases: (readonly [string, (x: number, y: number, shift: number) => boolean, number])[] = [];
  for (const [period, shift] of [[8, 8], [16, 8], [16, 12], [24, 8], [24, 12], [32, 16], [48, 24]] as const) {
    cases.push([`vertical stripes period ${period} shift ${shift}`, (x, _y, s) => Math.floor((x + s) / period) % 2 !== 0, shift]);
    if (period !== 24 || shift !== 8) cases.push([`horizontal stripes period ${period} shift ${shift}`, (_x, y, s) => Math.floor((y + s) / period) % 2 !== 0, shift]);
  }
  for (const [tile, shift] of [[16, 8], [32, 16]] as const) {
    cases.push([`tiles ${tile} shift ${shift}`, (x, y, s) => (Math.floor((x + s) / tile) + Math.floor((y + s) / tile)) % 2 !== 0, shift]);
  }
  it('accepts every case', { timeout: 120_000 }, () => {
    const refused: string[] = [];
    for (const [name, isRed, shift] of cases) {
      const { checkTrace } = compose({ inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
          else putRedBeige(buf, at, isRed(x, y, 0));
        },
        reply: (buf, at, x, y) => putRedBeige(buf, at, isRed(x, y, shift)) });
      if (checkTrace.rejectedCheck === 'collateral-object-erased') refused.push(`${name}: ${String(checkTrace.collateralObjectsDetail)}`);
    }
    expect(refused.join(' | ')).toBe('');
  });

  // Known limits: a band along the zone's top or bottom edge whose colour the composed reply mostly keeps but does not
  // put anywhere new (horizontal period 24, shift 8: held 0.47, moved 0.17, like the erased saved bowl's 0.60 / 0.19),
  // and wide bands (period 64) in exact inversion, read as erased bands. A false refusal costs one paid reply.
  for (const [period, shift] of [[24, 8], [64, 32]] as const) {
    it(`known limit: horizontal bands period ${period} shift ${shift} read as an erased band`, () => {
      const { checkTrace } = compose({ inBar: bar,
        source: (buf, at, x, y) => {
          if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
          else putRedBeige(buf, at, Math.floor(y / period) % 2 !== 0);
        },
        reply: (buf, at, _x, y) => putRedBeige(buf, at, Math.floor((y + shift) / period) % 2 !== 0) });
      expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
    });
  }

  // Known limit (module note; review fable round 2, third pass): a white mug on red and white bands (period 64), cut by
  // the zone's right edge. Erased with the bands 16 or 18 px off, the reply is accepted end to end, as on a tree without
  // this check; kept with the bands 16 px off, it is refused. In phase or an eighth of a period off, the erasure is refused.
  describe('known limit: a neighbour sharing a colour with a banded ground', () => {
    const inMug = cupAt(430, 70);
    const putBand = (buf: Uint8Array, at: number, y: number, shift: number) => {
      if (Math.floor((y + shift) / 32) % 2 !== 0) putRgb(buf, at, 200, 60, 60);
      else putRgb(buf, at, 228, 226, 220);
    };
    const source: PixelWriter = (buf, at, x, y) => {
      if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
      else if (inMug(x, y)) putRgb(buf, at, 240, 238, 232);
      else putBand(buf, at, y, 0);
    };
    for (const shift of [0, 8]) {
      it(`refuses the white mug erased, the bands ${shift} px out of phase`, () => {
        expect(compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, shift) }).checkTrace.rejectedCheck).toBe('collateral-object-erased');
      });
    }
    it('accepts the white mug erased with the bands 16 px out of phase (not protected)', () => {
      const { checkTrace, message } = compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, 16) });
      expect(message).toBe('');
      expect(checkTrace.collateralObjectsErased).toBe(0);
    });
    it('accepts the white mug erased with the bands 18 px out of phase (not protected)', () => {
      expect(compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, 18) }).message).toBe('');
    });
    // Exact inversion: this check lets the erasure through (measure-level test); another composer check refuses the reply.
    it('the white mug erased with the bands in exact inversion (32 px) is refused, by another check', () => {
      const { checkTrace } = compose({ inBar: bar, source, reply: (buf, at, _x, y) => putBand(buf, at, y, 32) });
      expect(checkTrace.rejectedCheck).toBeDefined();
      expect(checkTrace.rejectedCheck).not.toBe('collateral-object-erased');
    });
    // A fix of the limit must flip this one too: the reply is right and is refused.
    it('refuses the white mug kept with the bands 16 px out of phase (false refusal)', () => {
      expect(compose({ inBar: bar, source, reply: (buf, at, x, y) => {
        if (inMug(x, y)) putRgb(buf, at, 240, 238, 232);
        else putBand(buf, at, y, 16);
      } }).checkTrace.rejectedCheck).toBe('collateral-object-erased');
    });
  });

  it('still refuses the cup erased beside a kept striped border outside the zone', () => {
    const { checkTrace } = compose(cupScene('erased-flat'));
    expect(checkTrace.rejectedCheck).toBe('collateral-object-erased');
  });
});

// Review (fable) round 2: an erased neighbour must be refused whatever else the reply recoloured: a cup on a striped or
// checked cloth regenerated out of phase, several objects erased at once, an erased cup beside erased crumbs. Each piece
// is judged on its own (the zone-wide piece count no longer exempts anything).
describe('an erased neighbour is refused beside a regenerated pattern or other erasures', () => {
  const inSideCup = cupAt(430, 70);
  const putStripe = (buf: Uint8Array, at: number, x: number, shift: number) => {
    if (Math.floor((x + shift) / 16) % 2 !== 0) putRgb(buf, at, 200, 60, 60);
    else putRgb(buf, at, 235, 215, 180);
  };
  const putTile = (buf: Uint8Array, at: number, x: number, y: number, shift: number) => {
    if ((Math.floor((x + shift) / 24) + Math.floor(y / 24)) % 2 !== 0) putRgb(buf, at, 70, 100, 190);
    else putRgb(buf, at, 225, 225, 220);
  };
  const refusedBy = (scene: Scene) => compose(scene).checkTrace.rejectedCheck;
  const stripeCup: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putRgb(buf, at, 60, 90, 200);
    else putStripe(buf, at, x, 0);
  };
  const tileCup: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putRgb(buf, at, 190, 120, 60);
    else putTile(buf, at, x, y, 0);
  };

  it('refuses a blue cup on stripes erased, the stripes in phase (saturated cup: the rim does not hide it)', () => {
    expect(refusedBy({ inBar: bar, source: stripeCup, reply: (buf, at, x) => putStripe(buf, at, x, 0) })).toBe('collateral-object-erased');
  });
  it('refuses a blue cup on stripes erased, the stripes half a period out of phase', () => {
    expect(refusedBy({ inBar: bar, source: stripeCup, reply: (buf, at, x) => putStripe(buf, at, x, 8) })).toBe('collateral-object-erased');
  });
  it('refuses a blue cup on stripes erased, the stripes out of phase only far from it', () => {
    expect(refusedBy({ inBar: bar, source: stripeCup, reply: (buf, at, x) => putStripe(buf, at, x, x < 250 ? 8 : 0) })).toBe('collateral-object-erased');
  });
  it('refuses an orange cup on checked cloth erased, the tiles in phase and shifted', () => {
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => putTile(buf, at, x, y, 0) })).toBe('collateral-object-erased');
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => putTile(buf, at, x, y, 12) })).toBe('collateral-object-erased');
  });
  it('accepts the orange cup kept with the tiles shifted around it', () => {
    expect(refusedBy({ inBar: bar, source: tileCup, reply: (buf, at, x, y) => {
      if (inSideCup(x, y)) putRgb(buf, at, 190, 120, 60);
      else putTile(buf, at, x, y, 12);
    } })).toBeUndefined();
  });

  const jar = (x: number, y: number) => y >= 300 && x >= 110 && x < 390 && Math.floor((x - 110) / 28) % 2 === 0;
  const jars: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (jar(x, y) && y < 400) putRgb(buf, at, 200, 190, 172);
  };
  const inJarZone = (x: number, y: number) => standardZone(x, y);
  it('refuses five jars cut by the zone edge, all erased, as it refuses one', () => {
    expect(refusedBy({ base: WOOD_BASE, inBar: bar, inZone: inJarZone, source: jars, reply: (buf, at) => copyPx(WOOD_BASE, buf, at) })).toBe('collateral-object-erased');
    expect(refusedBy({ base: WOOD_BASE, inBar: bar, inZone: inJarZone, source: jars, reply: (buf, at, x, y) => {
      if (jar(x, y) && x >= 138) putRgb(buf, at, 200, 190, 172);
      else copyPx(WOOD_BASE, buf, at);
    } })).toBe('collateral-object-erased');
  });

  const crumb = (x: number, y: number) => y >= 300 && y < 320 && x >= 120 && x < 260 && Math.floor((x - 120) / 20) % 2 === 0;
  const crumbs: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (inSideCup(x, y)) putCup(430, buf, at, x, y);
    else if (crumb(x, y)) putRgb(buf, at, 70, 110, 60);
  };
  it('refuses a pale cup erased beside four erased crumbs (another check may refuse first)', () => {
    expect(refusedBy({ base: WOOD_BASE, inBar: bar, source: crumbs, reply: (buf, at) => copyPx(WOOD_BASE, buf, at) })).toBeDefined();
  });

  const mat = (x: number, y: number) => x >= 352 && y >= 120 && y < 420;
  const matScene: PixelWriter = (buf, at, x, y) => {
    if (bar(x, y)) putRgb(buf, at, 232, 230, 226);
    else if (mat(x, y)) putRgb(buf, at, 200, 190, 172);
  };
  for (const [from, to] of [[352, 400], [360, 388], [370, 386], [374, 386]] as const) {
    it(`refuses a strip x ${from}..${to - 1} bitten out of a kept mat (another check may refuse first)`, () => {
      const bite = (x: number, y: number) => x >= from && x < to && y >= 200 && y < 320;
      expect(refusedBy({ base: WOOD_BASE, inBar: bar, source: matScene, reply: (buf, at, x, y) => {
        if (mat(x, y) && !bite(x, y)) putRgb(buf, at, 200, 190, 172);
        else copyPx(WOOD_BASE, buf, at);
      } })).toBeDefined();
    });
  }
});
});

describe('composePaidCarrierResult.driftGuard', () => {
// A carrier that recoloured the whole surround leaves no ring pixel agreeing with the source, so drift calibration
// fails. The drift it reports is then the pooled ring drift (it used to be 0, from an empty sample), and a regional
// patch whose pooled drift is over the composer's limit (6) is refused by the existing `drift` check.
const width = 384, height = 384;
const inMask = (x: number, y: number) => x >= 160 && x < 224 && y >= 160 && y < 224;
const mask = new Uint8Array(width * height * 4);
for (let y = 160; y < 224; y++) mask.fill(255, (y * width + 160) * 4, (y * width + 224) * 4);
function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    data.set(pixel(x, y).map(value => Math.max(0, Math.min(255, Math.round(value)))), (y * width + x) * 4);
  }
  return data;
}
const wood = (x: number, y: number) => 120 + 30 * Math.sin(x / 2.5 + y / 23) + 6 * Math.cos(y / 4);
const texture = (x: number, y: number) => [wood(x, y) + 30, wood(x, y), wood(x, y) - 30, 255] as const;
/** Textured surround with a white mark; the carrier fills the mark with the texture and shifts the surround. */
const source = raster((x, y) => inMask(x, y) ? [250, 250, 250, 255] : texture(x, y));
const carrier = (shift: (t: readonly number[]) => readonly number[]) => raster((x, y) => inMask(x, y) ? texture(x, y) : shift(texture(x, y)));
const blueCast = (amount: number) => carrier(t => [t[0]!, t[1]!, t[2]! + amount, 255]);
const flatSource = raster((x, y) => inMask(x, y) ? [40, 40, 40, 255] : [220, 220, 220, 255]);
const flatCarrier = (shift: number) => raster((x, y) => inMask(x, y) ? [220, 220, 220, 255] : [220 + shift, 220 + shift, 220 + shift, 255]);
const ringOptions = { apply: true, ringOnly: true, ...GENERATIVE_DRIFT_RING_LIMITS } as const;

function compose(frame: Uint8Array) {
  const checkTrace: Record<string, number | string> = {};
  try {
    // The composer zeroes its input frame: pass a copy.
    composePaidCarrierResult({ source, frame: frame.slice(), mask, width, height, target: { source, mask, width, height }, focus: null,
      fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, prompt: 'Remove the mark.', checkTrace });
    return { refused: false, checkTrace };
  } catch { return { refused: true, checkTrace }; }
}

describe('drift calibration failure reports the pooled ring drift', () => {
  it('reports a textured surround recoloured past calibration as its pooled drift, never 0', () => {
    const { pixels, measurements } = correctGenerativeDrift(source, blueCast(27), mask, width, height, ringOptions);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.tooFewPixels);
    expect(measurements.driftCalibrationPixels).toBe(0);
    expect(measurements.driftDeltaEOutsideBefore).toBeGreaterThan(6);
    expect(measurements.driftDeltaEOutsideAfter).toBe(measurements.driftDeltaEOutsideBefore);
    expect(Buffer.from(pixels).equals(Buffer.from(blueCast(27)))).toBe(true);
  });

  it('reports a uniform surround shifted past the uniform-refusal ceiling (220 to 40) as its pooled drift', () => {
    const { measurements } = correctGenerativeDrift(flatSource, flatCarrier(-180), mask, width, height, ringOptions);
    expect(measurements.driftSkipCode).toBe(DRIFT_SKIP_CODE.tooFewPixels);
    expect(measurements.driftDeltaEOutsideAfter).toBeGreaterThan(40);
  });

  it('leaves every measurement unchanged when calibration succeeds, and the uniform refusal as it was', () => {
    // Values recorded on main (c78d42f33) for the same inputs.
    const cases: readonly (readonly [Uint8Array, Uint8Array, Record<string, number>])[] = [
      [source, blueCast(4), { driftDeltaEOutsideBefore: 2.26, driftDeltaEOutsideAfter: 0.01, driftCalibrationPixels: 55297, driftSkipCode: 0 }],
      [source, blueCast(15), { driftDeltaEOutsideBefore: 8.5, driftDeltaEOutsideAfter: 8.5, driftCalibrationPixels: 55297, driftSkipCode: 5 }],
      [source, carrier(t => [t[0]! + 6, t[1]! + 6, t[2]! + 6, 255]), { driftDeltaEOutsideBefore: 2.35, driftDeltaEOutsideAfter: 0.01, driftCalibrationPixels: 55297, driftSkipCode: 0 }],
      [flatSource, flatCarrier(-10), { driftDeltaEOutsideBefore: 3.56, driftDeltaEOutsideAfter: 0, driftCalibrationPixels: 60275, driftSkipCode: 6 }],
      [flatSource, flatCarrier(-60), { driftDeltaEOutsideBefore: 21.89, driftDeltaEOutsideAfter: 21.89, driftCalibrationPixels: 0, driftSkipCode: 7 }],
    ];
    for (const [from, to, expected] of cases) expect(correctGenerativeDrift(from, to, mask, width, height, ringOptions).measurements).toEqual(expected);
  });
});

describe('a regional patch that recoloured the whole surround', () => {
  it('is refused by the drift check (accepted before: every other check passes it)', () => {
    const verdict = compose(blueCast(27));
    expect(verdict.refused).toBe(true);
    expect(verdict.checkTrace.rejectedCheck).toBe('drift');
    expect(verdict.checkTrace).toMatchObject({ driftSkipCode: DRIFT_SKIP_CODE.tooFewPixels, driftCalibrationPixels: 0 });
    expect(verdict.checkTrace.driftDeltaEOutsideAfter).toBeGreaterThan(6);
  });

  it('still accepts the clean carrier (control)', () => {
    const verdict = compose(carrier(t => t));
    expect(verdict.refused).toBe(false);
    expect(verdict.checkTrace.rejectedCheck).toBeUndefined();
  });
});

describe('a calibration pool under the calibration minimum (review round 1)', () => {
  it('keeps main\'s measurement for tiny masks and short pools (no pooled report below the uniform-refusal preconditions)', () => {
    // 2x2 frame, one masked pixel, uniformly recoloured surround: pool 3 < 5000 and mask 1 < 64.
    const tinySource = new Uint8Array([200, 200, 200, 255, 10, 10, 10, 255, 200, 200, 200, 255, 200, 200, 200, 255]);
    const tinyCarrier = new Uint8Array([20, 20, 20, 255, 20, 20, 20, 255, 20, 20, 20, 255, 20, 20, 20, 255]);
    const tinyMask = new Uint8Array(16); tinyMask[7] = 255;
    expect(correctGenerativeDrift(tinySource, tinyCarrier, tinyMask, 2, 2).measurements)
      .toEqual({ driftDeltaEOutsideBefore: 0, driftDeltaEOutsideAfter: 0, driftCalibrationPixels: 0, driftSkipCode: DRIFT_SKIP_CODE.tooFewPixels });
  });

  it('accepts a zero-mean-exterior-drift surgical repair whose unprotected collar is under 5000 pixels', () => {
    // The 9x9 local means of a 2 px collar reach into the edited mask interior; reporting them as exterior drift
    // refused an already-billed patch whose exterior did not drift on average.
    const src = new Uint8Array(width * height * 4), frm = new Uint8Array(width * height * 4);
    const core = new Uint8Array(width * height), protectedPixels = new Uint8Array(width * height);
    const inCollar = (x: number, y: number) => !inMask(x, y) && x >= 158 && x < 226 && y >= 158 && y < 226;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const i = y * width + x, at = i * 4, base = 90 + ((x * 7 + y * 3) % 15);
      if (inMask(x, y)) { core[i] = 255; src.set([15, 15, 15, 255], at); frm.set([235, 235, 235, 255], at); continue; }
      src.set([base, base + 10, base, 255], at);
      if (inCollar(x, y)) { const sign = ((x + y) & 1) === 0 ? 1 : -1; frm.set([base + 12 * sign, base + 10 - 13 * sign, base, 255], at); }
      else { protectedPixels[i] = 255; frm.set([base, base + 10, base, 255], at); }
    }
    const checkTrace: Record<string, number | string> = {};
    expect(() => composePaidCarrierResult({ source: src, frame: frm.slice(), mask, width, height, target: { source: src, mask, width, height },
      focus: null, fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'surgical-repair',
      prompt: 'Repair the dark scratch.', softZone: { core, protectedPixels }, checkTrace })).not.toThrow();
    expect(checkTrace).toMatchObject({ driftSkipCode: DRIFT_SKIP_CODE.tooFewPixels, driftDeltaEOutsideAfter: 0 });
  });
});

// Cut reply g-reviewerpath/short-5: the ring around the zone was mostly a bright wall, the zone was dark wood the reply
// had kept. The shift fitted on the wall lifted the wood into a grey ghost (ADR 0228).
describe('a tone correction fitted on another surface than the zone', () => {
  const zone = (x: number, y: number) => x >= 130 && x < 254 && y >= 130 && y < 254;
  const core = Uint8Array.from({ length: width * height }, (_, i) => inMask(i % width, Math.floor(i / width)) ? 255 : 0);
  const zoneMask = raster((x, y) => zone(x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]);
  const dark = (t: readonly number[]) => [t[0]! - 70, t[1]! - 70, t[2]! - 50, 255];
  const photo = raster((x, y) => inMask(x, y) ? [250, 250, 250, 255] : zone(x, y) ? dark(texture(x, y)) : texture(x, y));
  /** The reply empties the mark, darkens the wall by `wall` and the zone by `wood`. */
  const answer = (wall: number, wood: number) => raster((x, y) => {
    const by = zone(x, y) ? wood : wall;
    return (zone(x, y) ? dark(texture(x, y)) : texture(x, y)).map((v, c) => c < 3 ? v - by : v);
  });
  const run = (frame: Uint8Array) => {
    const checkTrace: Record<string, number | string> = {};
    const result = composePaidCarrierResult({ source: photo, frame: frame.slice(), mask: zoneMask, width, height, target: { source: photo, mask: zoneMask, width, height }, focus: null,
      fullFrame: true, gateMode: 'off', targetRects: null, regionalPatch: true, patchKind: 'remove', prompt: 'Remove the mark.', softZone: { core }, checkTrace });
    let sum = 0, count = 0;
    for (let i = 0; i < core.length; i++) if (zoneMask[i * 4 + 3] && !core[i]) { sum += Math.abs(result.pixels[i * 4]! - photo[i * 4]!); count++; }
    return { checkTrace, lift: sum / count };
  };

  it('is dropped when the zone already matched the photo', () => {
    const { checkTrace, lift } = run(answer(5, 0));
    expect(checkTrace.driftSkipCode).toBe(DRIFT_SKIP_CODE.zoneWorse);
    expect(checkTrace.driftDeltaEOutsideAfter).toBe(checkTrace.driftDeltaEOutsideBefore);
    expect(lift, 'the ring fit lifts it by about 5').toBeLessThan(1.5);
  });

  it('still runs when the zone drifted with the ring', () => {
    const { checkTrace } = run(answer(5, 5));
    expect(checkTrace.driftSkipCode).toBe(DRIFT_SKIP_CODE.applied);
    expect(checkTrace.driftZoneErrorAfter as number).toBeLessThan(checkTrace.driftZoneErrorBefore as number);
  });
});
});

describe('composePaidCarrierResult.softZone', () => {
  // Synthetic textured surface: a dark mark in the tight core, a cast-shadow halo ring around it inside the soft zone,
  // and a protected print the generated carrier also changes. softZone is a new input: before it existed the protected
  // print sat inside the paste mask by construction of this fixture, so its old output is not a defect on main. Pixels are generated here; no photograph is involved.
  const width = 192, height = 192;
  const inBox = (x: number, y: number, x0: number, x1: number) => x >= x0 && x < x1 && y >= x0 && y < x1;
  const isZone = (x: number, y: number) => inBox(x, y, 56, 136);
  const isCore = (x: number, y: number) => inBox(x, y, 80, 112);
  const isHalo = (x: number, y: number) => inBox(x, y, 70, 122) && !isCore(x, y);
  const isProtected = (x: number, y: number) => x >= 60 && x < 66 && y >= 90 && y < 100;
  const hash = (x: number, y: number, seed: number) => {
    const n = Math.sin(x * 12.9898 + y * 78.233 + seed * 37.719) * 43758.5453;
    return n - Math.floor(n);
  };
  const tone = (x: number, y: number) => 128 + Math.round(10 * Math.sin(x / 6) + 8 * Math.cos(y / 5));
  const noise = (x: number, y: number, seed: number) => Math.round((hash(x, y, seed) - 0.5) * 4);

  function raster(pixel: (x: number, y: number) => readonly number[]): Uint8Array {
    const data = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data.set(pixel(x, y), (y * width + x) * 4);
    return data;
  }
  const grey = (v: number) => [v, v, v, 255];
  const source = raster((x, y) => {
    if (isCore(x, y)) return [30, 25, 20, 255];
    const base = tone(x, y) + noise(x, y, 1);
    return grey(isHalo(x, y) ? base - 30 : base);
  });
  // The generated carrier is the clean surface with independent noise, plus a +40 change on the protected print.
  const clean = raster((x, y) => grey(tone(x, y) + noise(x, y, 2) + (isProtected(x, y) ? 40 : 0)));
  const plane = (test: (x: number, y: number) => boolean) => {
    const out = new Uint8Array(width * height);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) out[y * width + x] = test(x, y) ? 255 : 0;
    return out;
  };
  const zone = plane(isZone), core = plane(isCore), protectedPixels = plane(isProtected);
  const zoneRgba = new Uint8Array(width * height * 4);
  for (let i = 0; i < zone.length; i++) zoneRgba[i * 4 + 3] = zone[i]!;

  function audit(output: Uint8Array) {
    let outsideWrites = 0, protectedWrites = 0, keptSoft = 0, softUnchanged = 0, haloError = 0, haloSamples = 0;
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
      const p = (y * width + x) * 4;
      const same = [0, 1, 2, 3].every(c => output[p + c] === source[p + c]);
      if (!isZone(x, y)) outsideWrites += Number(!same);
      if (isProtected(x, y)) protectedWrites += Number(!same);
      // Soft-zone band with no halo, two pixels clear of the halo: generated differs only by noise, so source is kept.
      if (isZone(x, y) && !inBox(x, y, 68, 124) && !isProtected(x, y)) { keptSoft++; softUnchanged += Number(same); }
      if (isHalo(x, y) && !inBox(x, y, 72, 120)) { haloError += Math.abs(output[p]! - tone(x, y)); haloSamples++; }
    }
    return { outsideWrites, protectedWrites, keptSoft, softUnchanged, haloMae: haloError / haloSamples };
  }

  it('the new softZone input removes a halo outside the core, keeps quiet soft-zone pixels, and leaves protected pixels unwritten', () => {
    const result = composePaidCarrierResult({
      source, frame: clean.slice(), mask: zoneRgba, width, height, target: { source, mask: zoneRgba, width, height },
      focus: null, fullFrame: true, gateMode: 'off', targetRects: null, patchKind: 'remove', prompt: 'Remove the mark.',
      softZone: { core, protectedPixels },
    });
    const report = audit(result.pixels);
    expect(report.outsideWrites).toBe(0);
    expect(report.protectedWrites).toBe(0);
    expect(report.softUnchanged).toBe(report.keptSoft);
    expect(report.haloMae).toBeLessThan(6);
    expect(result.measurements.softZoneTaken).toBeGreaterThan(0);
    expect(result.measurements.softZoneKept).toBeGreaterThan(0);
  });

  it('the shared zone composition drift-corrects a tone-shifted carrier and locks every pixel outside the zone', () => {
    const shifted = clean.map((value, i) => i % 4 === 3 ? value : Math.min(255, value + 3));
    const result = composeGenerativeZone({ source, candidate: shifted, width, height, zone, core, protectedPixels });
    const report = audit(result.pixels);
    expect(result.measurements.outsideWrites).toBe(0);
    expect(report.outsideWrites).toBe(0);
    expect(report.protectedWrites).toBe(0);
    expect(report.haloMae).toBeLessThan(6);
    expect(result.measurements.driftApplied).toBe(1);
    // The core interior lands on the clean tone, not the +3 carrier.
    let error = 0, samples = 0;
    for (let y = 88; y < 104; y++) for (let x = 88; x < 104; x++) { error += result.pixels[(y * width + x) * 4]! - tone(x, y); samples++; }
    expect(Math.abs(error / samples)).toBeLessThan(1.5);
  });

  it('without a soft zone the Ask composition is unchanged', () => {
    const args = { source, mask: zoneRgba, width, height, target: { source, mask: zoneRgba, width, height },
      focus: null, fullFrame: true, gateMode: 'off' as const, targetRects: null, patchKind: 'remove' as const, prompt: 'Remove the mark.' };
    const plain = composePaidCarrierResult({ ...args, frame: clean.slice() });
    const nullZone = composePaidCarrierResult({ ...args, frame: clean.slice(), softZone: null });
    expect(Buffer.from(nullZone.pixels).equals(Buffer.from(plain.pixels))).toBe(true);
    expect(plain.measurements.softZoneTaken).toBeUndefined();
  });

  it('soft-zone weighting fades a cast-shadow tail into the source with no step at the cut (before any seam blend)', () => {
    // A smooth shadow tail falling from 32 levels at the core to 0 inside the zone, on a quiet surface; the carrier is
    // the clean surface with its own noise. The weight ramps from source to generated, so the composite before the seam
    // blend has no ring-to-ring jump beyond the tail's own slope and nothing outside the zone is in the write scope.
    const w = 224, h = 224, c0 = 96, c1 = 128, z0 = 48, z1 = 176, tail = 34;
    const dist = (x: number, y: number) => Math.max(c0 - x, x - (c1 - 1), c0 - y, y - (c1 - 1), 0);
    const flat = (x: number, y: number) => 140 + Math.round(6 * Math.sin(x / 9) + 5 * Math.cos(y / 7));
    const grid = (pixel: (x: number, y: number) => number) => {
      const data = new Uint8Array(w * h * 4);
      for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
        const v = Math.max(0, Math.min(255, Math.round(pixel(x, y))));
        data.set([v, v, v, 255], (y * w + x) * 4);
      }
      return data;
    };
    const shade = (x: number, y: number) => dist(x, y) === 0 ? 0 : Math.max(0, 32 * (1 - dist(x, y) / tail));
    const src = grid((x, y) => dist(x, y) === 0 ? 40 : flat(x, y) - shade(x, y));
    const gen = grid((x, y) => flat(x, y) + Math.round((hash(x, y, 2) - 0.5) * 3));
    const zonePlane = new Uint8Array(w * h), corePlane = new Uint8Array(w * h);
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      zonePlane[y * w + x] = x >= z0 && x < z1 && y >= z0 && y < z1 ? 255 : 0;
      corePlane[y * w + x] = dist(x, y) === 0 ? 255 : 0;
    }
    const weighted = weightGenerativeSoftZone(src, gen, zonePlane, { core: corePlane }, w, h) as ReturnType<typeof weightGenerativeSoftZone> & { generated?: Uint8Array };
    const taken = weighted.generated ?? gen;
    const sum = new Array<number>(tail + 6).fill(0), n = new Array<number>(tail + 6).fill(0);
    let outside = 0;
    for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) {
      const i = y * w + x, out = weighted.write[i] ? taken[i * 4]! : src[i * 4]!;
      if (!zonePlane[i] && weighted.write[i]) outside++;
      const d = dist(x, y);
      if (d >= 1 && d < sum.length && zonePlane[i]) { sum[d]! += flat(x, y) - out; n[d]!++; }
    }
    const profile = sum.map((value, d) => value / Math.max(1, n[d]!));
    let maxJump = 0;
    for (let d = 2; d < profile.length; d++) maxJump = Math.max(maxJump, Math.abs(profile[d]! - profile[d - 1]!));
    expect(outside).toBe(0);
    // The tail itself falls about 0.94 levels per ring.
    expect(maxJump, JSON.stringify(profile.map(v => Math.round(v * 10) / 10))).toBeLessThan(2);
  });

  it('carries the generated surface across the core rim, so a faint dark outline beside the core leaves no ring', () => {
    // A round sticker core with a 2 px contact-shadow rim just outside it, 5 levels dark: below the 2-sigma soft-zone ramp,
    // so before the rim weight the source rim survived and stepped exactly on the sticker's outline (live sneaker, check 10).
    const cx = 96, cy = 96, r = 24;
    const dist = (x: number, y: number) => Math.hypot(x - cx, y - cy);
    const roundCore = plane((x, y) => dist(x, y) <= r);
    const rimSource = raster((x, y) => {
      const d = dist(x, y);
      if (d <= r) return [200, 30, 30, 255];
      const base = tone(x, y) + noise(x, y, 1);
      return grey(d <= r + 2 ? base - 5 : base);
    });
    const carrier = raster((x, y) => grey(tone(x, y) + noise(x, y, 2) + 2));
    const result = composePaidCarrierResult({
      source: rimSource, frame: carrier.slice(), mask: zoneRgba, width, height, target: { source: rimSource, mask: zoneRgba, width, height },
      focus: null, fullFrame: true, gateMode: 'off', targetRects: null, patchKind: 'remove', prompt: 'Remove the sticker.',
      softZone: { core: roundCore, protectedPixels: null },
    });
    // Residual against the clean tone, averaged per band: just inside the core edge, on the rim, and beyond it.
    const band = (lo: number, hi: number) => {
      let sum = 0, count = 0;
      for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
        const d = dist(x, y);
        if (d > lo && d <= hi) { sum += result.pixels[(y * width + x) * 4]! - tone(x, y); count++; }
      }
      return sum / count;
    };
    const inside = band(r - 4, r), rim = band(r, r + 2), beyond = band(r + 2, r + 5);
    expect(Math.abs(rim - inside)).toBeLessThan(1.5);
    expect(Math.abs(rim - beyond)).toBeLessThan(1.5);
  });

  it('reads ring-grain statistics outside the whole soft zone and grains only where the scope wrote', () => {
    // Live check 10 (cable photo): with the write scope as the grain mask, its "exterior" was kept source inside the zone
    // (shadow edges); the grain went to quilt mode and stamped dark stipple over the fill.
    const n = 16, lock = new Uint8Array(n * 4), zoneRgba = new Uint8Array(n * 4);
    for (let i = 0; i < n; i++) { if (i >= 4 && i < 8) lock[i * 4 + 3] = 255; if (i >= 2 && i < 12) zoneRgba[i * 4 + 3] = 255; }
    const restoration = Float32Array.from({ length: n }, () => 0.95);
    const plain = ringGrainScope(lock, null, restoration);
    expect(plain.mask).toBe(lock);
    expect(plain.generatedWeight).toBe(restoration);
    const soft = ringGrainScope(lock, zoneRgba, restoration);
    expect(soft.mask).toBe(zoneRgba);
    expect(Array.from(soft.generatedWeight!).map(v => Math.round(v * 100) / 100)).toEqual(Array.from({ length: n }, (_, i) => i >= 4 && i < 8 ? 0.95 : 0));
    expect(Array.from(ringGrainScope(lock, zoneRgba, undefined).generatedWeight!)).toEqual(Array.from({ length: n }, (_, i) => i >= 4 && i < 8 ? 1 : 0));
  });

  it('reads the local carrier offset only where carrier and source agree: a shadow leaving the zone does not darken the fill', () => {
    // Live check 10 (cable photo): the plug's shadow ran out of the zone; the source shadow on the ring differs from the
    // carrier by design, and averaging it in stamped a dark block on the zone corner.
    const zoneBox = (x: number, y: number) => inBox(x, y, 40, 152);
    const coreBox = (x: number, y: number) => x >= 70 && x < 110 && y >= 132 && y < 146;
    const shadowOut = (x: number, y: number) => x >= 60 && x < 100 && y >= 140 && y < 170; // crosses the zone's bottom side
    const surface = (x: number, y: number) => tone(x, y) + noise(x, y, 1);
    const src = raster((x, y) => coreBox(x, y) ? [30, 25, 20, 255] : grey(surface(x, y) - (shadowOut(x, y) ? 50 : 0)));
    const carrier = raster((x, y) => grey(tone(x, y) + noise(x, y, 2)));
    const zonePlane = plane(zoneBox);
    const result = weightGenerativeSoftZone(src, carrier, zonePlane, { core: plane(coreBox), protectedPixels: null }, width, height);
    // Written core pixels nearest the shadow keep the carrier's level (no dark pull).
    let pull = 0, n = 0;
    for (let y = 138; y < 146; y++) for (let x = 70; x < 100; x++) { pull += result.generated[(y * width + x) * 4]! - carrier[(y * width + x) * 4]!; n++; }
    expect(Math.abs(pull / n)).toBeLessThan(1.5);
  });
});

describe('paidPasteZone', () => {
// A removal may be written over a wider area than the mask it was sent with (ADR 0228). That area is for the worker
// alone: were it to reach the crop, the mask, the image size or the quote, more of the photo would leave the device and
// more money would be held than the person agreed to.
const CAP = 500_000;
interface Box { readonly x: number; readonly y: number; readonly w: number; readonly h: number }
const inside = (box: Box, x: number, y: number) => x >= box.x && x < box.x + box.w && y >= box.y && y < box.y + box.h;
/** A red mark and the green-tinted shadow on its right; the sent mask stops inside the shadow, as a search box does. */
const MARK: Box = { x: 640, y: 460, w: 90, h: 50 }, SHADOW_FROM = 680, SENT: Box = { x: 630, y: 450, w: 84, h: 70 }, WIDE: Box = { x: 630, y: 450, w: 112, h: 70 };
/** A strip of the sent mask the paste-back must leave alone (a part the target leaves out). */
const HELD: Box = { x: 640, y: 460, w: 10, h: 50 };
/** A grey cast shadow below the mark, past every zone, and how far the worker may follow it. */
const CAST: Box = { x: 655, y: 505, w: 36, h: 30 }, SHADE = 0.42, REACH: Box = { x: 560, y: 380, w: 250, h: 210 };
/** The reply: what was sent, with every mark and shadow pixel filled from the nearest clean one on its left, and the cast shadow lit again. */
async function answer(png: Buffer): Promise<string> {
  const base = await decodePngPixels(png);
  for (let y = 0; y < base.height; y++) for (let x = 1; x < base.width; x++) {
    const at = (y * base.width + x) * 4;
    if (base.data[at]! > base.data[at + 1]! + 70 || base.data[at]! < base.data[at + 1]!) base.data.copyWithin(at, at - 4, at);
    else if (base.data[at]! < 75) for (let c = 0; c < 3; c++) base.data[at + c] = Math.round(base.data[at + c]! / SHADE);
  }
  return Buffer.from(encodeRgba8Png(base)).toString('base64');
}
interface Call { readonly sent: string; readonly result: GeneralImageServiceResult }
/** A photo of this size; the mark, its boxes and the crop are the same at every size. */
function scene(width: number, height: number) {
  const plane = (paint: (x: number, y: number) => readonly [number, number, number, number]) => {
    const rgba = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) rgba.set(paint(x, y), (y * width + x) * 4);
    return rgba;
  };
  let seed = 12345;
  const noise = () => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return (seed % 7) - 3; };
  const source = plane((x, y) => {
    const light = 110 + 60 * (x / width) + 20 * Math.sin(y / 37), grain = 10 * Math.sin(y / 3 + Math.sin(x / 41) * 2) + noise();
    const surface = [Math.round(light + grain), Math.round(light * 0.8 + grain), Math.round(light * 0.55 + grain), 255] as const;
    if (inside(CAST, x, y)) return [surface[0] * SHADE, surface[1] * SHADE, surface[2] * SHADE, 255];
    return !inside(MARK, x, y) ? surface : x < SHADOW_FROM ? [220, 30, 40, 255] : [surface[1] - 2, surface[1], surface[2], 255];
  });
  const asset = (role: 'source' | 'mask', rgba: Uint8Array) => ({ ...encodeGeneralImagePixels(width, height, rgba)!, id: role, name: role, role }) as GeneralImageAsset;
  const photo = asset('source', source), mask = asset('mask', plane((x, y) => inside(SENT, x, y) ? [255, 255, 255, 255] : [0, 0, 0, 0]));
  const softZone = (paste: ((x: number, y: number) => boolean) | null) => encodeGeneralImagePixels(width, height,
    plane((x, y) => [inside(MARK, x, y) && x < SHADOW_FROM ? 255 : 0, 0, paste?.(x, y) ? 255 : 0, 255]))!;

  const pasteZone = (paste: (x: number, y: number) => boolean) => encodePasteZone(Uint8Array.from({ length: width * height }, (_, i) => {
    const x = i % width, y = Math.floor(i / width);
    return (inside(MARK, x, y) && x < SHADOW_FROM ? PASTE_ZONE.target : 0) | (paste(x, y) ? PASTE_ZONE.write : inside(REACH, x, y) && !inside(WIDE, x, y) ? PASTE_ZONE.follow : 0);
  }), width, height)!;
  async function send(provider: 'gemini' | 'openai', zones: Pick<GeneralImageServiceRequest, 'softZone' | 'pasteZone'>): Promise<Call> {
    let sent = '';
    const fetcher = (async (_url: unknown, init?: RequestInit) => {
      if (init?.method !== 'POST') return Response.json({ models: [{ name: 'models/gemini-nano-banana-3' }] });
      if (provider === 'openai') {
        const form = init.body instanceof FormData ? init.body : await new Response(init.body, { headers: init.headers }).formData(), parts: string[] = [];
        for (const [name, entry] of form.entries()) parts.push(`${name}=${typeof entry === 'string' ? entry : Buffer.from(await entry.arrayBuffer()).toString('base64')}`);
        sent = parts.join('\n');
        return Response.json({ data: [{ b64_json: await answer(Buffer.from(await (form.get('image[]') as Blob).arrayBuffer())) }] });
      }
      sent = String(init.body);
      const body = JSON.parse(sent) as { model: string; input: { type: string; data?: string }[] };
      return Response.json({ status: 'completed', model: body.model, usage: { total_input_tokens: 2600, total_output_tokens: 1200, total_thought_tokens: 90, total_tokens: 3890,
        input_tokens_by_modality: [{ modality: 'text', tokens: 400 }, { modality: 'image', tokens: 2200 }], output_tokens_by_modality: [{ modality: 'image', tokens: 1200 }] },
      steps: [{ type: 'model_output', content: [{ type: 'image', mime_type: 'image/png', data: await answer(Buffer.from(body.input.find(part => part.type === 'image')!.data!, 'base64')) }] }] });
    }) as typeof fetch;
    const signal = new AbortController().signal;
    const gemini = provider === 'gemini' ? createGeminiFullFrameImageService({ model: 'gemini-nano-banana-3', apiKey: 'fixture-key', maxCostMicrosPerCall: CAP, regionalMask: 'hard-mask', fetcher }) : null;
    const request: GeneralImageServiceRequest = { version: GENERAL_IMAGE_PROTOCOL, taskId: 'paste-zone', intentEpoch: 0, prompt: 'the red sticker', source: photo, mask,
      ...zones, cropOnly: true, quality: 'low', patchKind: 'remove', maxCostMicros: CAP, ...(gemini ? { imageService: await gemini.status(signal) } : {}) };
    const service = gemini ?? createOpenAIImageService({ apiKey: 'fixture-key', maxCostMicrosPerCall: CAP, fetcher });
    const result = await service.imageEdit(request, signal);
    return { sent, result };
  }
  const changed = (pixels: Uint8Array, box: Box, within: (x: number, y: number) => boolean) => {
    let count = 0;
    for (let y = box.y; y < box.y + box.h; y++) for (let x = box.x; x < box.x + box.w; x++) {
      const at = (y * width + x) * 4;
      if (within(x, y) && (pixels[at] !== source[at] || pixels[at + 1] !== source[at + 1] || pixels[at + 2] !== source[at + 2])) count++;
    }
    return count;
  };
  return { softZone, pasteZone, send, changed };
}

describe.each(['gemini', 'openai'] as const)('a paste-back area wider than the sent mask, %s', provider => {
  const wide = (x: number, y: number) => inside(WIDE, x, y) && !inside(HELD, x, y);
  const past = (x: number, y: number) => inside(MARK, x, y) && !inside(SENT, x, y), cast = (x: number, y: number) => !inside(WIDE, x, y);
  // The second photo is over a third of the request's pixel limit, where no soft-zone picture can travel.
  it.each([[1400, 1000, true], [2400, 1300, false]] as const)('never reaches the provider, the crop or the hold, and is written from the reply inside it alone: %i x %i', async (width, height, picture) => {
    const { softZone, pasteZone, send, changed } = scene(width, height), whole = { x: 0, y: 0, w: width, h: height };
    const today = picture ? { softZone: softZone(wide) } : {};
    const before = await send(provider, picture ? { softZone: softZone(null) } : {}), old = decodeGeneralImagePixels(before.result.pixels)!;
    expect(before.sent.length).toBeGreaterThan(1000);
    expect(changed(old, MARK, past), 'cut at the sent mask').toBe(0);
    const replies = { labels: await send(provider, { ...today, pasteZone: pasteZone(wide) }), complex: await send(provider, { ...today, pasteZone: PASTE_ZONE_TOO_COMPLEX }),
      ...(picture ? { picture: await send(provider, today) } : {}) };
    for (const [name, after] of Object.entries(replies)) {
      expect(after.sent === before.sent, `${name}: the same bytes are sent`).toBe(true);
      expect([after.result.reservedMicros, after.result.chargedMicros, after.result.disclosure], name).toEqual([before.result.reservedMicros, before.result.chargedMicros, before.result.disclosure]);
      const pixels = decodeGeneralImagePixels(after.result.pixels)!;
      if (name === 'labels' || picture) {
        expect(changed(pixels, MARK, past), `${name}: taken from the reply`).toBeGreaterThan(0.9 * MARK.h * (MARK.x + MARK.w - SENT.x - SENT.w));
        expect(changed(pixels, HELD, () => true), `${name}: kept though it was sent`).toBe(0);
      } else expect(pixels, `${name}: as today`).toEqual(old);
      expect(after.result.measurements.pasteZoneTooComplex, name).toBe(name === 'complex' ? 1 : undefined);
      expect(changed(pixels, whole, (x, y) => !inside(WIDE, x, y) && !inside(SENT, x, y)), `${name}: nothing outside`).toBe(0);
      // Following is built but off (ADR 0288): the labels allow it, so the receipt says so and the cast shadow stays.
      expect(changed(pixels, CAST, cast), `${name}: no following`).toBe(0);
      expect(after.result.measurements.followedShadowOff, name).toBe(name === 'labels' ? 1 : undefined);
    }
  }, 60_000);
});
});
