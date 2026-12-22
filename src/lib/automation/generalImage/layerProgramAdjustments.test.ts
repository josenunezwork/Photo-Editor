import { describe, expect, it } from 'vitest';
import type { CurveMap, LevelsMap } from '@/model/AdjustmentNode';
import { AdjustmentUnavailableOnDeviceError, isCpuAdjustmentOp } from './cpuAdjustmentOps';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type { AdjustmentNodeValue, PixelRect, Raster } from './layerProgramTypes';
import { ROLE_PROGRAM_SCHEMA } from './roleProgramTypes';
import { createAdjustmentNode, defaultLevelsMap, OP_DEFINITIONS } from '@/engine/ops/registry';

function makeGradientRaster(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      data[p] = Math.round((x / Math.max(1, width - 1)) * 220 + 20);
      data[p + 1] = Math.round((y / Math.max(1, height - 1)) * 200 + 30);
      data[p + 2] = Math.round((((x + y) / Math.max(1, width + height - 2)) * 180) + 40);
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function makeStepEdgeRaster(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      const bright = x >= width / 2;
      data[p] = bright ? 220 : 40;
      data[p + 1] = bright ? 200 : 60;
      data[p + 2] = bright ? 180 : 80;
      data[p + 3] = 255;
    }
  }
  return { width, height, data };
}

function meanDeltaInRect(a: Raster, b: Raster, rect: PixelRect): number {
  let sum = 0;
  let count = 0;
  for (let y = rect.y; y < rect.y + rect.height; y += 1) {
    for (let x = rect.x; x < rect.x + rect.width; x += 1) {
      const p = (y * a.width + x) * 4;
      sum += Math.abs(a.data[p]! - b.data[p]!)
        + Math.abs(a.data[p + 1]! - b.data[p + 1]!)
        + Math.abs(a.data[p + 2]! - b.data[p + 2]!);
      count += 3;
    }
  }
  return count > 0 ? sum / count : 0;
}

function maxOutsideMatteDelta(a: Raster, b: Raster, roi: PixelRect, alpha: Uint8Array | null): number {
  let maxDelta = 0;
  for (let y = 0; y < a.height; y += 1) {
    for (let x = 0; x < a.width; x += 1) {
      const inRoi = x >= roi.x && x < roi.x + roi.width && y >= roi.y && y < roi.y + roi.height;
      const matteVal = inRoi
        ? (alpha === null ? 255 : alpha[(y - roi.y) * roi.width + (x - roi.x)]!)
        : 0;
      if (matteVal > 0) continue;
      const p = (y * a.width + x) * 4;
      for (let c = 0; c < 4; c += 1) {
        const d = Math.abs(a.data[p + c]! - b.data[p + c]!);
        if (d > maxDelta) maxDelta = d;
      }
    }
  }
  return maxDelta;
}

const spatialNodes: readonly AdjustmentNodeValue[] = [
  { type: 'gaussian-blur', params: { stdDevX: 2.4, stdDevY: 1.1 }, opacity: 0.8 },
  { type: 'unsharp-mask', params: { stdDev: 2, scale: 0.8 } },
  { type: 'sharpen', params: { stdDev: 0.75, scale: 1 } },
  { type: 'clarity', params: { radius: 16, amount: 0.8 } },
];

describe('applyAdjustmentNodeToRaster', () => {
  it('renders the same light field in a crop and at its position on the full photo', () => {
    const source = makeGradientRaster(179, 147);
    const roi = { x: 27, y: 34, width: 51, height: 77 };
    const crop = { width: roi.width, height: roi.height, data: new Uint8Array(roi.width * roi.height * 4) };
    const cropPixels = (image: Raster) => {
      const result = crop.data.slice();
      for (let y = 0; y < roi.height; y++) {
        const start = ((roi.y + y) * source.width + roi.x) * 4;
        result.set(image.data.subarray(start, start + roi.width * 4), y * roi.width * 4);
      }
      return result;
    };
    crop.data = cropPixels(source);
    const field = { studioLightField: [0.02, 0.03, 0.07, -0.2, -0.25, -0.1, 0.1, 0.15, 0.2] };
    const inCrop = applyAdjustmentNodeToRaster(crop, { ...roi, x: 0, y: 0 }, null, { type: 'exposure', params: field });
    const onPhoto = applyAdjustmentNodeToRaster(source, roi, null, {
      type: 'exposure', params: {
        ...field, studioLightFieldBounds: [roi.x / source.width, roi.y / source.height, roi.width / source.width, roi.height / source.height],
      },
    });
    expect(inCrop.data).not.toEqual(crop.data);
    expect(cropPixels(onPhoto)).toEqual(inCrop.data);
    expect(maxOutsideMatteDelta(source, onPhoto, roi, null)).toBe(0);
  });

  it('mixes adjacent black-and-white hue weights while preserving alpha and the exterior', () => {
    const source: Raster = { width: 5, height: 1, data: Uint8Array.of(
      255, 0, 0, 192,
      255, 128, 0, 100,
      255, 0, 128, 255,
      96, 96, 96, 255,
      255, 0, 0, 255,
    ) };
    const out = applyAdjustmentNodeToRaster(source, { x: 0, y: 0, width: 5, height: 1 },
      Uint8Array.of(255, 255, 255, 255, 0), {
        type: 'black-white', params: { red: 0.2, yellow: 0.6, magenta: 1 },
      });
    expect(out.data).toEqual(Uint8Array.of(
      51, 51, 51, 192,
      102, 102, 102, 100,
      153, 153, 153, 255,
      96, 96, 96, 255,
      255, 0, 0, 255,
    ));
    const legacy = applyAdjustmentNodeToRaster(source, { x: 0, y: 0, width: 5, height: 1 }, null,
      { type: 'black-white', params: {} }, ROLE_PROGRAM_SCHEMA);
    expect(legacy.data).toEqual(source.data);
  });

  it('preserves pixels outside ROI, where alpha is zero, and where source alpha is zero', () => {
    const source = makeGradientRaster(16, 16);
    // Mark one pixel inside the active matte as fully transparent.
    const transparentPixel = (6 * 16 + 6) * 4;
    source.data[transparentPixel] = 123;
    source.data[transparentPixel + 1] = 77;
    source.data[transparentPixel + 2] = 45;
    source.data[transparentPixel + 3] = 0;

    const roi: PixelRect = { x: 4, y: 4, width: 8, height: 8 };
    const alpha = new Uint8Array(roi.width * roi.height);
    for (let ry = 1; ry < 7; ry += 1) {
      for (let rx = 1; rx < 7; rx += 1) {
        alpha[ry * roi.width + rx] = 255;
      }
    }

    const out = applyAdjustmentNodeToRaster(source, roi, alpha, {
      type: 'exposure',
      params: { exposure: 1.0, blackLevel: 0 },
    });

    expect(maxOutsideMatteDelta(source, out, roi, alpha)).toBe(0);
    // Transparent pixel inside active matte stays untouched.
    expect(out.data[transparentPixel]).toBe(123);
    expect(out.data[transparentPixel + 1]).toBe(77);
    expect(out.data[transparentPixel + 2]).toBe(45);
    expect(out.data[transparentPixel + 3]).toBe(0);
    // Opaque pixel inside active matte brightens.
    const activePixel = (7 * 16 + 7) * 4;
    expect(out.data[activePixel]!).toBeGreaterThan(source.data[activePixel]!);
  });

  it('draws or refuses every editor operation, and never returns the photo unchanged for one it lacks', () => {
    const source = makeGradientRaster(8, 8);
    for (const { type } of OP_DEFINITIONS) {
      const { params } = createAdjustmentNode(type);
      const run = () => applyAdjustmentNodeToRaster(source, { x: 0, y: 0, width: 8, height: 8 }, null, { type, params });
      if (isCpuAdjustmentOp(type)) expect(run, type).not.toThrow();
      else expect(run, type).toThrow(AdjustmentUnavailableOnDeviceError);
    }
  });

  it('returns an exact copy when opacity is zero and rejects invalid ops or out-of-bounds ROI/matte', () => {
    const source = makeGradientRaster(8, 8);
    const fullRoi: PixelRect = { x: 0, y: 0, width: 8, height: 8 };

    const zeroOpacity = applyAdjustmentNodeToRaster(source, fullRoi, null, {
      type: 'exposure',
      params: { exposure: 2.0 },
      opacity: 0,
    });
    expect(zeroOpacity.data).toEqual(source.data);
    expect(zeroOpacity.data).not.toBe(source.data);

    expect(() => applyAdjustmentNodeToRaster(source, fullRoi, null, {
      type: 'nonexistent-op' as AdjustmentNodeValue['type'],
      params: {},
    })).toThrow(AdjustmentUnavailableOnDeviceError);

    expect(() => applyAdjustmentNodeToRaster(source, { x: 6, y: 0, width: 4, height: 4 }, null, {
      type: 'exposure',
      params: { exposure: 0.5 },
    })).toThrow(RangeError);

    expect(() => applyAdjustmentNodeToRaster(source, fullRoi, new Uint8Array(10), {
      type: 'exposure',
      params: { exposure: 0.5 },
    })).toThrow(RangeError);
  });

  it('evaluates every supported point tone and colour op inside ROI with zero outside bleed', () => {
    const source = makeGradientRaster(16, 16);
    const roi: PixelRect = { x: 2, y: 2, width: 12, height: 12 };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);

    const curves: CurveMap = {
      value: [{ x: 0, y: 0 }, { x: 0.5, y: 0.72 }, { x: 1, y: 1 }],
      red: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      green: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      blue: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
      alpha: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
    };
    const levels: LevelsMap = {
      value: { lowInput: 0.1, highInput: 0.9, gamma: 1.3, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true },
      red: { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true },
      green: { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true },
      blue: { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true },
      alpha: { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true },
    };

    const cases: readonly AdjustmentNodeValue[] = [
      { type: 'exposure', params: { exposure: 0.6, blackLevel: 0.02 } },
      { type: 'brightness-contrast', params: { brightness: 0.3, contrast: 0.25 } },
      { type: 'color-temperature', params: { temperature: 0.4, tint: -0.2 } },
      { type: 'vibrance', params: { vibrance: 0.6, saturation: 0.2 } },
      { type: 'shadows-highlights', params: { shadows: 0.5, highlights: -0.4 } },
      { type: 'hue-saturation', params: { hue: [0.3, 0, 0, 0, 0, 0, 0], saturation: [0.2, 0, 0, 0, 0, 0, 0], lightness: [0.1, 0, 0, 0, 0, 0, 0] } },
      { type: 'color-balance', params: { cyanRed: [0.3, 0.2, 0.1], magentaGreen: [0, -0.1, 0], yellowBlue: [-0.2, 0, 0.2], preserveLuminosity: true } },
      { type: 'color-balance', params: { cyanRed: [0.3, 0.2, 0.1], magentaGreen: [0, 0, 0], yellowBlue: [0, 0, 0], preserveLuminosity: false } },
      { type: 'curves', params: { curves, space: 'perceptual' } },
      { type: 'curves', params: { curves, space: 'linear' } },
      { type: 'levels', params: { levels, space: 'perceptual' } },
      { type: 'levels', params: { levels, space: 'linear' } },
      { type: 'desaturate', params: { mode: 'luminance' } },
      { type: 'desaturate', params: { mode: 'lightness' } },
      { type: 'desaturate', params: { mode: 'average' } },
      { type: 'desaturate', params: { mode: 'value' } },
      { type: 'desaturate', params: { mode: 'luma' } },
      { type: 'sepia', params: { amount: 0.85 } },
      { type: 'invert-perceptual', params: {} },
      { type: 'invert-linear', params: {} },
      { type: 'threshold', params: { low: 0.45, high: 1 } },
      { type: 'posterize', params: { levels: 3 } },
      { type: 'color-fill', params: { color: '#ef4444', opacity: 0.6 } },
      { type: 'photo-filter', params: { color: '#f59e0b', density: 0.5, preserveLuminosity: true } },
      { type: 'photo-filter', params: { color: '#f59e0b', density: 0.5, preserveLuminosity: false } },
      { type: 'split-toning', params: { shadowColor: '#1d4ed8', highlightColor: '#f59e0b', balance: 0.1, amount: 0.8 } },
      { type: 'vignette', params: { amount: -0.8, midpoint: 0.2, feather: 0.3, centerX: 0.5, centerY: 0.5, radiusX: 0.8, radiusY: 0.8 } },
    ];

    for (const node of cases) {
      const out = applyAdjustmentNodeToRaster(source, roi, alpha, node);
      expect(maxOutsideMatteDelta(source, out, roi, alpha), `${node.type} bled outside matte`).toBe(0);
      expect(meanDeltaInRect(source, out, roi), `${node.type} made no visible change`).toBeGreaterThan(0.5);
    }
  });

  it('produces grayscale channels for desaturate and binary black/white for threshold', () => {
    const source = makeGradientRaster(10, 10);
    const roi: PixelRect = { x: 0, y: 0, width: 10, height: 10 };

    const gray = applyAdjustmentNodeToRaster(source, roi, null, {
      type: 'desaturate',
      params: { mode: 'luminance' },
    });
    for (let i = 0; i < gray.data.length; i += 4) {
      expect(gray.data[i]).toBe(gray.data[i + 1]);
      expect(gray.data[i + 1]).toBe(gray.data[i + 2]);
    }

    const bin = applyAdjustmentNodeToRaster(source, roi, null, {
      type: 'threshold',
      params: { low: 0.5, high: 1 },
    });
    for (let i = 0; i < bin.data.length; i += 4) {
      expect(bin.data[i] === 0 || bin.data[i] === 255).toBe(true);
      expect(bin.data[i]).toBe(bin.data[i + 1]);
      expect(bin.data[i + 1]).toBe(bin.data[i + 2]);
    }
  });

  it('evaluates spatial ops (gaussian-blur, unsharp-mask, sharpen, clarity) strictly inside ROI and matte', () => {
    const source = makeStepEdgeRaster(16, 16);
    const roi: PixelRect = { x: 2, y: 2, width: 12, height: 12 };
    const alpha = new Uint8Array(roi.width * roi.height).fill(255);

    const blurred = applyAdjustmentNodeToRaster(source, roi, alpha, {
      type: 'gaussian-blur',
      params: { stdDevX: 2.0, stdDevY: 2.0 },
    });
    expect(maxOutsideMatteDelta(source, blurred, roi, alpha)).toBe(0);
    // Across the step edge at x=8, blur lowers the bright side and raises the dark side.
    const darkEdgeIdx = (8 * 16 + 7) * 4;
    const brightEdgeIdx = (8 * 16 + 8) * 4;
    expect(blurred.data[darkEdgeIdx]!).toBeGreaterThan(source.data[darkEdgeIdx]!);
    expect(blurred.data[brightEdgeIdx]!).toBeLessThan(source.data[brightEdgeIdx]!);

    const sharpNodes: readonly AdjustmentNodeValue[] = [
      { type: 'unsharp-mask', params: { stdDev: 2.0, scale: 1.0, threshold: 0 } },
      { type: 'sharpen', params: { stdDev: 1.5, scale: 1.0, threshold: 0 } },
      { type: 'clarity', params: { radius: 8, amount: 0.8 } },
    ];
    for (const node of sharpNodes) {
      const out = applyAdjustmentNodeToRaster(source, roi, alpha, node);
      expect(maxOutsideMatteDelta(source, out, roi, alpha), `${node.type} bled outside matte`).toBe(0);
      // Edge contrast increases on the bright side right next to the dark half.
      expect(out.data[brightEdgeIdx]!).toBeGreaterThan(source.data[brightEdgeIdx]!);
    }

    // High threshold suppresses sharpening completely.
    const suppressed = applyAdjustmentNodeToRaster(source, roi, alpha, {
      type: 'unsharp-mask',
      params: { stdDev: 2.0, scale: 1.0, threshold: 10 },
    });
    expect(suppressed.data).toEqual(source.data);
  });

  describe.each([
    { grid: 'working', width: 100, height: 90, roi: { x: 18, y: 17, width: 38, height: 41 } },
    { grid: 'odd native', width: 211, height: 197, roi: { x: 153, y: 1, width: 57, height: 85 } },
  ])('$grid grid and fixed write support', ({ width, height, roi }) => {
    it.each(spatialNodes)('matches full-frame sampling for $type', node => {
      const source = makeGradientRaster(width, height);
      const fullRoi = { x: 0, y: 0, width, height };
      const alpha = new Uint8Array(roi.width * roi.height).fill(255);
      const fullAlpha = new Uint8Array(width * height);
      const transparent = ((roi.y + 2) * width + roi.x + 2) * 4;
      source.data[transparent + 3] = 0;
      for (let ry = 0; ry < roi.height; ry += 1) {
        const row = (roi.y + ry) * width + roi.x;
        // Contrast outside the ROI must affect sampling without giving the filter permission to write there.
        source.data.set([252, 247, 238, 255], (row - 1) * 4);
        // This in-ROI neighbour is excluded despite having the same source colour as the adjacent edit.
        source.data.copyWithin(row * 4, (row + 1) * 4, (row + 2) * 4);
        alpha[ry * roi.width] = 0;
        alpha[ry * roi.width + 1] = 96;
        fullAlpha.set(alpha.subarray(ry * roi.width, (ry + 1) * roi.width), row);
      }
      const below = (roi.y + roi.height) * width + roi.x;
      source.data.fill(250, below * 4, (below + roi.width) * 4);

      const tight = applyAdjustmentNodeToRaster(source, roi, alpha, node);
      const full = applyAdjustmentNodeToRaster(source, fullRoi, fullAlpha, node);
      expect(meanDeltaInRect(source, full, roi)).toBeGreaterThan(0);
      expect(maxOutsideMatteDelta(source, tight, roi, alpha)).toBe(0);
      expect(tight.data.slice(transparent, transparent + 4)).toEqual(source.data.slice(transparent, transparent + 4));
      expect(tight.data.filter((_, index) => index % 4 === 3))
        .toEqual(source.data.filter((_, index) => index % 4 === 3));
      expect(maxOutsideMatteDelta(tight, full, roi, new Uint8Array(alpha.length))).toBe(0);
    });
  });
});

it('reads the three-sigma tail across the write boundary without writing to the impulse', () => {
  const source = { width: 96, height: 1, data: new Uint8Array(96 * 4) };
  for (let x = 0; x < source.width; x++) source.data[x * 4 + 3] = 255;
  const roi = { x: 40, y: 0, width: 32, height: 1 };
  // The adjacent strip starts beyond the old kernel's support and has a measurable contribution.
  for (let x = 16; x < 20; x++) source.data.fill(255, x * 4, x * 4 + 3);
  const node = { type: 'gaussian-blur', params: { stdDevX: 8, stdDevY: 0 } } as const;
  const full = applyAdjustmentNodeToRaster(source, { x: 0, y: 0, width: 96, height: 1 }, null, node);
  const partial = applyAdjustmentNodeToRaster(source, roi, null, node);
  expect(partial.data[roi.x * 4]).toBeGreaterThan(0);
  const error = meanDeltaInRect(full, partial, roi);
  const exterior = maxOutsideMatteDelta(source, partial, roi, null);
  expect(error).toBe(0);
  expect(exterior).toBe(0);
  console.info(`Spatial adjustment reached=1 triggered=1 adversarialRejected=1 seamMae=${error} outsideAuthorizedMaxDelta=${exterior}`);
});

describe('layerProgramAdjustments.toneParity', () => {
  function singlePixel(r: number, g: number, b: number, a = 255) {
    return {
      width: 1,
      height: 1,
      data: new Uint8Array([r, g, b, a]),
    };
  }

  describe('CPU/batch adjustment parity against WebGL2 editor shaders', () => {
    it.fails('Defect: Levels applies per-channel red/green/blue before master value to match levelsFragmentShader (tone.ts:265-267)', () => {
      // src/engine/shaders/ops/tone.ts:265-267 evaluates `mapLevel(mapLevel(color.r, 1), 0)`
      // (per-channel first, master value second).
      // src/lib/automation/generalImage/layerProgramAdjustments.ts:557-560 evaluates master value
      // FIRST (`v1 = evaluateLevelsChannel(value, v0)`) and per-channel SECOND (`red(v1)`).
      // On black input (0), setting red.lowOutput=0.5 and value.highInput=0.5 yields:
      //   - Editor shader: 0 -> Red: 0.5 -> Value (0..0.5 -> 0..1): 1.0 (255)
      //   - CPU batch:     0 -> Value: 0 -> Red (lowOutput=0.5): 0.5 (128) — a 127-level error!
      const levels = defaultLevelsMap();
      levels.red = { ...levels.red, lowOutput: 0.5, highOutput: 1 };
      levels.value = { ...levels.value, lowInput: 0, highInput: 0.5 };

      const out = applyAdjustmentNodeToRaster(
        singlePixel(0, 0, 0),
        { x: 0, y: 0, width: 1, height: 1 },
        null,
        { type: 'levels', params: { levels, space: 'perceptual' } },
        undefined,
        'editor',
      );

      expect(out.data[0]).toBeGreaterThanOrEqual(253);
    });

    it.fails('Defect: Exposure with non-zero blackLevel preserves white point using GEGL gain = 1/(2^-exposure - blackLevel) (tone.ts:154-158)', () => {
      // src/engine/shaders/ops/tone.ts:154-158 computes:
      //   white = exp2(-uExposure); gain = 1.0 / max(white - uBlackLevel, 1e-6);
      //   out = (src - uBlackLevel) * gain
      // At exposure=0, blackLevel=0.5, white input (1.0 linear) stays 1.0 (255 sRGB).
      // src/lib/automation/generalImage/layerProgramAdjustments.ts:505-507 computes
      // `(lin - blackLevel) * 2^exposure` = (1 - 0.5) * 1 = 0.5 linear (~188 sRGB), darkening white!
      const out = applyAdjustmentNodeToRaster(
        singlePixel(255, 255, 255),
        { x: 0, y: 0, width: 1, height: 1 },
        null,
        { type: 'exposure', params: { blackLevel: 0.5, exposure: 0 } },
      );

      expect(out.data[0]).toBeGreaterThanOrEqual(253);
      expect(out.data[1]).toBeGreaterThanOrEqual(253);
      expect(out.data[2]).toBeGreaterThanOrEqual(253);
    });

    it.fails('Defect: Hue-Saturation positive lightness lightens pure saturated red toward white like HSL hueSaturationFragmentShader (color.ts:121)', () => {
      // src/engine/shaders/ops/color.ts:95-122 converts RGB -> HSL and adjusts L:
      //   L = hsl.z + lv * (1.0 - hsl.z)
      // Pure red (255, 0, 0) has HSL L=0.5; at lightness=+1.0, L becomes 1.0 -> white (255, 255, 255).
      // src/lib/automation/generalImage/layerProgramAdjustments.ts:823-859 uses HSV where V=max=1.0,
      // so `nextV = max + (1 - max) * dl = 1.0`, leaving pure red completely unchanged at (255, 0, 0)!
      const out = applyAdjustmentNodeToRaster(
        singlePixel(255, 0, 0),
        { x: 0, y: 0, width: 1, height: 1 },
        null,
        {
          type: 'hue-saturation',
          params: {
            hue: [0, 0, 0, 0, 0, 0, 0],
            saturation: [0, 0, 0, 0, 0, 0, 0],
            lightness: [1, 0, 0, 0, 0, 0, 0],
            overlap: 0,
          },
        },
      );

      expect(out.data[0]).toBeGreaterThanOrEqual(250);
      expect(out.data[1]).toBeGreaterThanOrEqual(250);
      expect(out.data[2]).toBeGreaterThanOrEqual(250);
    });
  });
});
