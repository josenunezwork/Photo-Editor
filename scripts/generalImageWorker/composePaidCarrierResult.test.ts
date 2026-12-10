import { describe, expect, it } from 'vitest';
import { compositeWithInwardMaskLock, detectBoundarySpillDiscontinuity, GeneralImagePixelLockViolationError, inwardFeatherWeights, verifyCandidatePixelLock } from '@/lib/automation/generalImage/pixelLock';
import { srgbLuma709 } from '@/lib/marketplace/color';
import { composePaidCarrierResult, refuseChangedHardware } from './composePaidCarrierResult';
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
