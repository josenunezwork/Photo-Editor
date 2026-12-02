import { expect, it } from 'vitest';
import { compositeWithInwardMaskLock, detectBoundarySpillDiscontinuity, GeneralImagePixelLockViolationError, inwardFeatherWeights, verifyCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { srgbLuma709 } from '@/lib/marketplace/color';
import { composePaidCarrierResult } from './composePaidCarrierResult';
import { registerGeminiCarrierFrame } from './geminiFrameMapping';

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
