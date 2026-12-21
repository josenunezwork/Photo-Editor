import { describe, expect, it, vi } from 'vitest';
import { buildCurveLut } from '@/engine/ops/curveMath';
import { hexToRgba } from '@/lib/color/color';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { CurveControlPoint, CurveMap, LevelsChannelState, LevelsMap } from '@/model/AdjustmentNode';
import { applyAdjustmentNodeToRaster } from './layerProgramAdjustments';
import type { AdjustmentNodeValue, PixelRect, Raster } from './layerProgramTypes';

// Frozen reference copy of main's pre-LUT per-pixel evaluation for every per-channel op
// (src/lib/automation/generalImage/layerProgramAdjustments.ts at main 2e1aa77dc337).
const REF_LINEAR_BUCKETS = 4096;
const REF_LINEAR_TO_SRGB8 = Uint8Array.from(
  { length: REF_LINEAR_BUCKETS + 1 },
  (_, i) => encodeLinear(i / REF_LINEAR_BUCKETS),
);

function refClamp01(v: number): number {
  return v <= 0 ? 0 : v >= 1 ? 1 : v;
}

function refLinearToSrgb8Fast(v: number): number {
  if (!(v > 0)) return 0;
  if (v >= 1) return 255;
  return REF_LINEAR_TO_SRGB8[Math.round(v * REF_LINEAR_BUCKETS)] ?? encodeLinear(v);
}

function refLinearToSrgb01(v: number): number {
  const c = refClamp01(v);
  return c <= 0.0031308 ? c * 12.92 : 1.055 * c ** (1 / 2.4) - 0.055;
}

function refSrgb01ToLinear(v: number): number {
  const c = refClamp01(v);
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function refNumParam(node: AdjustmentNodeValue, key: string, fallback: number): number {
  const value = node.params[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : fallback;
}

function refStrParam(node: AdjustmentNodeValue, key: string, fallback: string): string {
  const value = node.params[key];
  return typeof value === 'string' ? value : fallback;
}

function refBoolParam(node: AdjustmentNodeValue, key: string, fallback: boolean): boolean {
  const value = node.params[key];
  return typeof value === 'boolean' ? value : fallback;
}

function refEvaluateCurvePoints(points: readonly CurveControlPoint[], x: number): number {
  if (points.length === 0) return refClamp01(x);
  const sorted = points.slice().sort((a, b) => a.x - b.x);
  const cx = refClamp01(x);
  if (cx <= sorted[0]!.x) return refClamp01(sorted[0]!.y);
  const last = sorted[sorted.length - 1]!;
  if (cx >= last.x) return refClamp01(last.y);
  for (let i = 0; i < sorted.length - 1; i += 1) {
    const a = sorted[i]!;
    const b = sorted[i + 1]!;
    if (cx <= b.x) {
      const span = b.x - a.x;
      const t = span > 1e-6 ? (cx - a.x) / span : 0;
      return refClamp01(a.y + t * (b.y - a.y));
    }
  }
  return refClamp01(last.y);
}

function refSampleEditorCurve(table: Float32Array, channel: number, value: number): number {
  const position = refClamp01(value) * 255;
  const index = Math.floor(Math.min(position, 254));
  const first = table[index * 4 + channel]!;
  return first + (table[(index + 1) * 4 + channel]! - first) * (position - index);
}

function refEvaluateLevelsChannel(ch: LevelsChannelState | undefined, v: number): number {
  if (!ch) return refClamp01(v);
  const range = Math.max(1e-5, ch.highInput - ch.lowInput);
  let t = (v - ch.lowInput) / range;
  if (ch.clampInput) t = refClamp01(t);
  else t = Math.max(0, t);
  const gamma = Math.max(0.05, ch.gamma || 1);
  t = t > 0 ? t ** (1 / gamma) : 0;
  let out = ch.lowOutput + t * (ch.highOutput - ch.lowOutput);
  if (ch.clampOutput) out = refClamp01(out);
  return refClamp01(out);
}

function referencePerPixelAdjust(
  source: Raster,
  roi: PixelRect,
  alpha: Uint8Array | null,
  node: AdjustmentNodeValue,
  curveSampling?: 'editor',
): Raster {
  const opacity = refClamp01(node.opacity ?? 1);
  if (opacity <= 0) {
    return { width: source.width, height: source.height, data: source.data.slice() };
  }
  if (
    roi.x < 0
    || roi.y < 0
    || roi.width < 1
    || roi.height < 1
    || roi.x + roi.width > source.width
    || roi.y + roi.height > source.height
    || (alpha !== null && alpha.length !== roi.width * roi.height)
  ) {
    throw new RangeError('Adjustment ROI or matte dimensions do not match source raster.');
  }

  const out = source.data.slice();
  const exposureBlack = refNumParam(node, 'blackLevel', 0);
  // The editor's gain (exposureMap in the tone shader): the white point stays white once the black level is taken off.
  const exposureGain = exposureBlack === 0
    ? 2 ** refNumParam(node, 'exposure', 0)
    : 1 / Math.max(2 ** -refNumParam(node, 'exposure', 0) - exposureBlack, 1e-6);
  const bcBright = refNumParam(node, 'brightness', 0) * 0.5;
  const bcSlant = Math.tan((refNumParam(node, 'contrast', 0) + 1) * (Math.PI / 4));
  const temp = refNumParam(node, 'temperature', 0);
  const tint = refNumParam(node, 'tint', 0);
  const preserveLuma = refBoolParam(node, 'preserveLuminosity', true);
  const posterizeLevels = Math.max(1, Math.round(refNumParam(node, 'levels', 8)));
  const fillColor = hexToRgba(refStrParam(node, 'color', '#3b82f6'));
  const fillOpacity = refClamp01(refNumParam(node, 'opacity', 0.5));
  const filterDensity = refClamp01(refNumParam(node, 'density', 0.25));
  const curvesParam = node.params.curves as CurveMap | undefined;
  const levelsParam = node.params.levels as LevelsMap | undefined;
  const trcSpace = refStrParam(node, 'space', 'perceptual');
  const editorCurve = node.type === 'curves' && curvesParam && curveSampling === 'editor'
    ? buildCurveLut(curvesParam) : null;

  for (let ry = 0; ry < roi.height; ry += 1) {
    const matteRow = ry * roi.width;
    const docRow = (roi.y + ry) * source.width + roi.x;
    for (let rx = 0; rx < roi.width; rx += 1) {
      const mByte = alpha === null ? 255 : alpha[matteRow + rx]!;
      if (mByte === 0) continue;
      const w = (mByte / 255) * opacity;
      const dst = (docRow + rx) * 4;
      if (out[dst + 3] === 0) continue;

      const oR = SRGB8_TO_LINEAR[source.data[dst]!]!;
      const oG = SRGB8_TO_LINEAR[source.data[dst + 1]!]!;
      const oB = SRGB8_TO_LINEAR[source.data[dst + 2]!]!;
      let tR = oR;
      let tG = oG;
      let tB = oB;

      switch (node.type) {
        case 'exposure': {
          tR = refClamp01((oR - exposureBlack) * exposureGain);
          tG = refClamp01((oG - exposureBlack) * exposureGain);
          tB = refClamp01((oB - exposureBlack) * exposureGain);
          break;
        }
        case 'brightness-contrast': {
          const mapCh = (lin: number): number => {
            let s = refLinearToSrgb01(lin);
            s = bcBright < 0 ? s * (1 + bcBright) : s + (1 - s) * bcBright;
            s = (s - 0.5) * bcSlant + 0.5;
            return refSrgb01ToLinear(s);
          };
          tR = mapCh(oR);
          tG = mapCh(oG);
          tB = mapCh(oB);
          break;
        }
        case 'color-temperature': {
          const gR = 1 + 0.3 * temp + 0.06 * tint;
          const gG = 1 - 0.12 * tint;
          const gB = 1 - 0.3 * temp + 0.06 * tint;
          tR = refSrgb01ToLinear(refLinearToSrgb01(oR) * gR);
          tG = refSrgb01ToLinear(refLinearToSrgb01(oG) * gG);
          tB = refSrgb01ToLinear(refLinearToSrgb01(oB) * gB);
          break;
        }
        case 'curves': {
          if (curvesParam) {
            const mapCh = (lin: number, ch: 'red' | 'green' | 'blue', index: number): number => {
              const input = trcSpace === 'linear' ? lin : refLinearToSrgb01(lin);
              const output = editorCurve
                ? refSampleEditorCurve(editorCurve, 0, refSampleEditorCurve(editorCurve, index + 1, input))
                : refEvaluateCurvePoints(curvesParam[ch], refEvaluateCurvePoints(curvesParam.value, input));
              return trcSpace === 'linear' ? refClamp01(output) : refSrgb01ToLinear(output);
            };
            tR = mapCh(oR, 'red', 0);
            tG = mapCh(oG, 'green', 1);
            tB = mapCh(oB, 'blue', 2);
          }
          break;
        }
        case 'levels': {
          if (levelsParam) {
            const mapOne = (lin: number, ch: 'red' | 'green' | 'blue'): number => {
              const v0 = trcSpace === 'linear' ? lin : refLinearToSrgb01(lin);
              // The editor's order (levelsFragmentShader): the channel's own levels, then the master value.
              const v1 = refEvaluateLevelsChannel(levelsParam[ch], v0);
              const v2 = refEvaluateLevelsChannel(levelsParam.value, v1);
              return trcSpace === 'linear' ? refClamp01(v2) : refSrgb01ToLinear(v2);
            };
            tR = mapOne(oR, 'red');
            tG = mapOne(oG, 'green');
            tB = mapOne(oB, 'blue');
          }
          break;
        }
        case 'invert-perceptual': {
          tR = refSrgb01ToLinear(1 - refLinearToSrgb01(oR));
          tG = refSrgb01ToLinear(1 - refLinearToSrgb01(oG));
          tB = refSrgb01ToLinear(1 - refLinearToSrgb01(oB));
          break;
        }
        case 'invert-linear': {
          tR = 1 - oR;
          tG = 1 - oG;
          tB = 1 - oB;
          break;
        }
        case 'posterize': {
          const q = (lin: number) =>
            refSrgb01ToLinear(Math.round(refLinearToSrgb01(lin) * posterizeLevels) / posterizeLevels);
          tR = q(oR);
          tG = q(oG);
          tB = q(oB);
          break;
        }
        case 'color-fill': {
          const fR = refSrgb01ToLinear(fillColor.r);
          const fG = refSrgb01ToLinear(fillColor.g);
          const fB = refSrgb01ToLinear(fillColor.b);
          tR = oR + (fR - oR) * fillOpacity;
          tG = oG + (fG - oG) * fillOpacity;
          tB = oB + (fB - oB) * fillOpacity;
          break;
        }
        case 'photo-filter': {
          const rS = refLinearToSrgb01(oR);
          const gS = refLinearToSrgb01(oG);
          const bS = refLinearToSrgb01(oB);
          let nR = rS * (1 - filterDensity + filterDensity * fillColor.r);
          let nG = gS * (1 - filterDensity + filterDensity * fillColor.g);
          let nB = bS * (1 - filterDensity + filterDensity * fillColor.b);
          if (preserveLuma) {
            const oldY = 0.2126 * rS + 0.7152 * gS + 0.0722 * bS;
            const newY = 0.2126 * nR + 0.7152 * nG + 0.0722 * nB;
            if (newY > 1e-5) {
              const s = oldY / newY;
              nR = refClamp01(nR * s);
              nG = refClamp01(nG * s);
              nB = refClamp01(nB * s);
            }
          }
          tR = refSrgb01ToLinear(nR);
          tG = refSrgb01ToLinear(nG);
          tB = refSrgb01ToLinear(nB);
          break;
        }
        default:
          throw new Error(`Reference helper does not cover ${node.type}`);
      }

      out[dst] = refLinearToSrgb8Fast(oR + (tR - oR) * w);
      out[dst + 1] = refLinearToSrgb8Fast(oG + (tG - oG) * w);
      out[dst + 2] = refLinearToSrgb8Fast(oB + (tB - oB) * w);
    }
  }
  return { width: source.width, height: source.height, data: out };
}

/** 256×4 raster hitting every 0..255 byte across R, G, B plus opaque, partial-alpha, and alpha=0 rows. */
function makeFullByteRampRaster(): Raster {
  const width = 256;
  const height = 4;
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < 256; i += 1) {
    // Row 0: identical R=G=B=i, opaque
    const r0 = i * 4;
    data[r0] = i;
    data[r0 + 1] = i;
    data[r0 + 2] = i;
    data[r0 + 3] = 255;
    // Row 1: decorrelated R, G, B spanning 0..255 per channel, opaque
    const r1 = (width + i) * 4;
    data[r1] = i;
    data[r1 + 1] = (i * 73 + 19) & 255;
    data[r1 + 2] = 255 - i;
    data[r1 + 3] = 255;
    // Row 2: semi-transparent source alpha
    const r2 = (width * 2 + i) * 4;
    data[r2] = (i + 85) & 255;
    data[r2 + 1] = i;
    data[r2 + 2] = (i + 170) & 255;
    data[r2 + 3] = 128;
    // Row 3: fully transparent source alpha (must never be modified)
    const r3 = (width * 3 + i) * 4;
    data[r3] = i;
    data[r3 + 1] = 255 - i;
    data[r3 + 2] = (i * 37 + 5) & 255;
    data[r3 + 3] = 0;
  }
  return { width, height, data };
}

function makePatternRaster(width: number, height: number): Raster {
  const data = new Uint8Array(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const p = (y * width + x) * 4;
      data[p] = (x * 7 + y * 13 + 11) & 255;
      data[p + 1] = (x * 19 + y * 5 + 37) & 255;
      data[p + 2] = (x * 3 + y * 29 + 101) & 255;
      data[p + 3] = (x + y) % 17 === 0 ? 0 : 255;
    }
  }
  return { width, height, data };
}

const SAMPLE_CURVES: CurveMap = {
  value: [{ x: 0, y: 0.04 }, { x: 0.35, y: 0.52 }, { x: 0.75, y: 0.88 }, { x: 1, y: 0.98 }],
  red: [{ x: 0, y: 0 }, { x: 0.5, y: 0.65 }, { x: 1, y: 1 }],
  green: [{ x: 0, y: 0.05 }, { x: 0.5, y: 0.45 }, { x: 1, y: 0.95 }],
  blue: [{ x: 0, y: 0.1 }, { x: 0.6, y: 0.5 }, { x: 1, y: 1 }],
  alpha: [{ x: 0, y: 0 }, { x: 1, y: 1 }],
};

const SAMPLE_LEVELS: LevelsMap = {
  value: { lowInput: 0.08, highInput: 0.92, gamma: 1.35, lowOutput: 0.02, highOutput: 0.98, clampInput: true, clampOutput: true },
  red: { lowInput: 0.05, highInput: 0.95, gamma: 0.8, lowOutput: 0, highOutput: 1, clampInput: false, clampOutput: true },
  green: { lowInput: 0, highInput: 1, gamma: 1.15, lowOutput: 0.04, highOutput: 0.96, clampInput: true, clampOutput: false },
  blue: { lowInput: 0.1, highInput: 0.85, gamma: 1.6, lowOutput: 0.05, highOutput: 0.9, clampInput: false, clampOutput: false },
  alpha: { lowInput: 0, highInput: 1, gamma: 1, lowOutput: 0, highOutput: 1, clampInput: true, clampOutput: true },
};

describe('applyAdjustmentNodeToRaster per-channel 256-entry LUT path', () => {
  it('builds a 256-entry LUT once per node instead of per-pixel encoding on opaque rasters', () => {
    const small = makePatternRaster(64, 64);
    const large = makePatternRaster(128, 128);
    // Make every pixel opaque so every pixel in the ROI is processed.
    for (let i = 3; i < small.data.length; i += 4) small.data[i] = 255;
    for (let i = 3; i < large.data.length; i += 4) large.data[i] = 255;

    const singleChannelCases: readonly AdjustmentNodeValue[] = [
      { type: 'brightness-contrast', params: { brightness: 0.3, contrast: 0.1 } },
      { type: 'brightness-contrast', params: { brightness: -0.4, contrast: 0.6 }, opacity: 0.5 },
      { type: 'exposure', params: { exposure: 0.7, blackLevel: 0.02 } },
      { type: 'invert-perceptual', params: {} },
      { type: 'invert-linear', params: {} },
    ];
    const threeChannelCases: readonly AdjustmentNodeValue[] = [
      { type: 'color-temperature', params: { temperature: 0.35, tint: -0.2 } },
      { type: 'curves', params: { curves: SAMPLE_CURVES, space: 'perceptual' } },
      { type: 'levels', params: { levels: SAMPLE_LEVELS, space: 'perceptual' } },
      { type: 'color-fill', params: { color: '#ef4444', opacity: 0.45 } },
      { type: 'photo-filter', params: { color: '#f59e0b', density: 0.5, preserveLuminosity: false } },
    ];

    const roundSpy = vi.spyOn(Math, 'round');
    try {
      for (const node of singleChannelCases) {
        roundSpy.mockClear();
        applyAdjustmentNodeToRaster(small, { x: 0, y: 0, width: small.width, height: small.height }, null, node);
        const smallCalls = roundSpy.mock.calls.length;

        roundSpy.mockClear();
        applyAdjustmentNodeToRaster(large, { x: 0, y: 0, width: large.width, height: large.height }, null, node);
        const largeCalls = roundSpy.mock.calls.length;

        expect(smallCalls, `${node.type} small raster should use <=256 Math.round calls`).toBeLessThanOrEqual(256);
        expect(largeCalls, `${node.type} large raster should match small raster LUT work`).toBe(smallCalls);
      }

      for (const node of threeChannelCases) {
        roundSpy.mockClear();
        applyAdjustmentNodeToRaster(small, { x: 0, y: 0, width: small.width, height: small.height }, null, node);
        const smallCalls = roundSpy.mock.calls.length;

        roundSpy.mockClear();
        applyAdjustmentNodeToRaster(large, { x: 0, y: 0, width: large.width, height: large.height }, null, node);
        const largeCalls = roundSpy.mock.calls.length;

        expect(smallCalls, `${node.type} small raster should use <=768 Math.round calls`).toBeLessThanOrEqual(768);
        expect(largeCalls, `${node.type} large raster should match small raster LUT work`).toBe(smallCalls);
      }

      // Posterize calls Math.round once per LUT entry during quantization plus once in byte LUT build (<=513).
      const posterizeNode: AdjustmentNodeValue = { type: 'posterize', params: { levels: 6 } };
      roundSpy.mockClear();
      applyAdjustmentNodeToRaster(small, { x: 0, y: 0, width: small.width, height: small.height }, null, posterizeNode);
      const postSmall = roundSpy.mock.calls.length;
      roundSpy.mockClear();
      applyAdjustmentNodeToRaster(large, { x: 0, y: 0, width: large.width, height: large.height }, null, posterizeNode);
      const postLarge = roundSpy.mock.calls.length;
      expect(postSmall).toBeLessThanOrEqual(513);
      expect(postLarge).toBe(postSmall);
    } finally {
      roundSpy.mockRestore();
    }
  });

  it('honours a tight ROI without running per-pixel work on outside-ROI pixels', () => {
    const source = makePatternRaster(256, 256);
    for (let i = 3; i < source.data.length; i += 4) source.data[i] = 255;
    const roi: PixelRect = { x: 113, y: 71, width: 9, height: 7 };
    const featheredAlpha = new Uint8Array(roi.width * roi.height).fill(128);
    const node: AdjustmentNodeValue = { type: 'brightness-contrast', params: { brightness: 0.3, contrast: 0.1 } };

    const roundSpy = vi.spyOn(Math, 'round');
    let actual: Raster;
    try {
      actual = applyAdjustmentNodeToRaster(source, roi, featheredAlpha, node);
      // 256 opaque-LUT entries + at most 9*7*3 = 189 feathered pixels inside ROI (never 256*256*3 = 196,608).
      expect(roundSpy.mock.calls.length).toBeLessThanOrEqual(256 + roi.width * roi.height * 3);
    } finally {
      roundSpy.mockRestore();
    }

    const expected = referencePerPixelAdjust(source, roi, featheredAlpha, node);
    expect(actual.data).toEqual(expected.data);
  });

  it('matches the frozen per-pixel reference bit-identically across all 0..255 inputs for every LUT op', () => {
    const source = makeFullByteRampRaster();
    const fullRoi: PixelRect = { x: 0, y: 0, width: source.width, height: source.height };

    // Matte covering 0, feathered values 1..254, and 255 across all 256 columns.
    const mixedMatte = new Uint8Array(source.width * source.height);
    for (let y = 0; y < source.height; y += 1) {
      for (let x = 0; x < source.width; x += 1) {
        const idx = y * source.width + x;
        mixedMatte[idx] = y === 0 ? 255 : y === 1 ? x : y === 2 ? (x % 3 === 0 ? 0 : 127) : 255;
      }
    }

    const nodes: readonly { label: string; node: AdjustmentNodeValue; curveSampling?: 'editor' }[] = [
      // brightness-contrast across normal + extreme / edge parameters
      { label: 'bc default', node: { type: 'brightness-contrast', params: {} } },
      { label: 'bc mild', node: { type: 'brightness-contrast', params: { brightness: 0.3, contrast: 0.1 } } },
      { label: 'bc min/min', node: { type: 'brightness-contrast', params: { brightness: -1, contrast: -1 } } },
      { label: 'bc min/max', node: { type: 'brightness-contrast', params: { brightness: -1, contrast: 1 } } },
      { label: 'bc max/min', node: { type: 'brightness-contrast', params: { brightness: 1, contrast: -1 } } },
      { label: 'bc max/max', node: { type: 'brightness-contrast', params: { brightness: 1, contrast: 1 } } },
      { label: 'bc near-poles', node: { type: 'brightness-contrast', params: { brightness: -0.9999, contrast: 0.9999 } } },
      { label: 'bc out-of-range', node: { type: 'brightness-contrast', params: { brightness: 2.5, contrast: -0.9999 } } },
      { label: 'bc negative extreme', node: { type: 'brightness-contrast', params: { brightness: -2.5, contrast: 0.75 } } },
      { label: 'bc non-finite fallback', node: { type: 'brightness-contrast', params: { brightness: Number.NaN, contrast: Number.POSITIVE_INFINITY } } },
      { label: 'bc opacity 0.37', node: { type: 'brightness-contrast', params: { brightness: 0.45, contrast: -0.3 }, opacity: 0.37 } },
      { label: 'bc opacity 0', node: { type: 'brightness-contrast', params: { brightness: 0.8, contrast: 0.5 }, opacity: 0 } },
      // exposure (non-studio)
      { label: 'exposure +1.2', node: { type: 'exposure', params: { exposure: 1.2, blackLevel: 0.03 } } },
      { label: 'exposure -2.5', node: { type: 'exposure', params: { exposure: -2.5, blackLevel: -0.05 }, opacity: 0.65 } },
      // color-temperature
      { label: 'temp warm', node: { type: 'color-temperature', params: { temperature: 0.8, tint: -0.5 } } },
      { label: 'temp cool', node: { type: 'color-temperature', params: { temperature: -1, tint: 1 }, opacity: 0.4 } },
      // curves (perceptual, linear, editor sampling, and missing curves map)
      { label: 'curves perceptual', node: { type: 'curves', params: { curves: SAMPLE_CURVES, space: 'perceptual' } } },
      { label: 'curves linear', node: { type: 'curves', params: { curves: SAMPLE_CURVES, space: 'linear' } } },
      { label: 'curves editor', node: { type: 'curves', params: { curves: SAMPLE_CURVES, space: 'perceptual' }, opacity: 0.8 }, curveSampling: 'editor' },
      { label: 'curves missing param', node: { type: 'curves', params: {} } },
      // levels (perceptual, linear, and missing levels map)
      { label: 'levels perceptual', node: { type: 'levels', params: { levels: SAMPLE_LEVELS, space: 'perceptual' } } },
      { label: 'levels linear', node: { type: 'levels', params: { levels: SAMPLE_LEVELS, space: 'linear' }, opacity: 0.55 } },
      { label: 'levels missing param', node: { type: 'levels', params: {} } },
      // invert
      { label: 'invert-perceptual', node: { type: 'invert-perceptual', params: {} } },
      { label: 'invert-perceptual half', node: { type: 'invert-perceptual', params: {}, opacity: 0.5 } },
      { label: 'invert-linear', node: { type: 'invert-linear', params: {} } },
      { label: 'invert-linear partial', node: { type: 'invert-linear', params: {}, opacity: 0.25 } },
      // posterize
      { label: 'posterize 1', node: { type: 'posterize', params: { levels: 1 } } },
      { label: 'posterize 5', node: { type: 'posterize', params: { levels: 5 } } },
      { label: 'posterize 0 clamped', node: { type: 'posterize', params: { levels: 0 }, opacity: 0.7 } },
      // color-fill
      { label: 'color-fill', node: { type: 'color-fill', params: { color: '#ef4444', opacity: 0.6 } } },
      { label: 'color-fill full', node: { type: 'color-fill', params: { color: '#0ea5e9', opacity: 1 }, opacity: 0.35 } },
      // photo-filter (both non-luma LUT path and luma-preserving fallback path)
      { label: 'photo-filter !preserveLuma', node: { type: 'photo-filter', params: { color: '#f59e0b', density: 0.65, preserveLuminosity: false } } },
      { label: 'photo-filter !preserveLuma partial', node: { type: 'photo-filter', params: { color: '#10b981', density: 1, preserveLuminosity: false }, opacity: 0.5 } },
      { label: 'photo-filter preserveLuma', node: { type: 'photo-filter', params: { color: '#f59e0b', density: 0.65, preserveLuminosity: true } } },
    ];

    const sourceSnapshot = source.data.slice();

    for (const { label, node, curveSampling } of nodes) {
      for (const [matteName, matte] of [['null', null], ['mixed', mixedMatte]] as const) {
        const expected = referencePerPixelAdjust(source, fullRoi, matte, node, curveSampling);
        const actual = applyAdjustmentNodeToRaster(source, fullRoi, matte, node, undefined, curveSampling);
        expect(actual.width).toBe(expected.width);
        expect(actual.height).toBe(expected.height);
        expect(actual.data, `${label} (matte=${matteName}) drifted from per-pixel reference`).toEqual(expected.data);
        expect(actual.data).not.toBe(source.data);
      }
    }

    // Source raster was never mutated.
    expect(source.data).toEqual(sourceSnapshot);
  });

  it('matches main on edge geometries: zero ROI, all-zero matte, 1x1, and odd sizes/offsets', () => {
    const bc: AdjustmentNodeValue = { type: 'brightness-contrast', params: { brightness: 0.35, contrast: 0.25 } };
    const temp: AdjustmentNodeValue = { type: 'color-temperature', params: { temperature: -0.4, tint: 0.3 }, opacity: 0.75 };

    // Zero-dimension ROIs continue to throw RangeError identically to main.
    const small = makePatternRaster(8, 8);
    expect(() => applyAdjustmentNodeToRaster(small, { x: 0, y: 0, width: 0, height: 8 }, null, bc)).toThrow(RangeError);
    expect(() => applyAdjustmentNodeToRaster(small, { x: 0, y: 0, width: 8, height: 0 }, null, bc)).toThrow(RangeError);
    expect(() => applyAdjustmentNodeToRaster(small, { x: 0, y: 0, width: 0, height: 0 }, new Uint8Array(0), bc)).toThrow(RangeError);

    // All-zero matte leaves every byte untouched and returns a fresh copy.
    const zeroMatte = new Uint8Array(4 * 4);
    const untouched = applyAdjustmentNodeToRaster(small, { x: 2, y: 2, width: 4, height: 4 }, zeroMatte, bc);
    expect(untouched.data).toEqual(small.data);
    expect(untouched.data).not.toBe(small.data);

    // 1×1 raster across opaque, feathered, zero-matte, and transparent source alpha.
    for (const srcAlpha of [0, 128, 255]) {
      const one: Raster = { width: 1, height: 1, data: Uint8Array.of(91, 147, 203, srcAlpha) };
      const roi1: PixelRect = { x: 0, y: 0, width: 1, height: 1 };
      for (const matte of [null, Uint8Array.of(0), Uint8Array.of(77), Uint8Array.of(255)]) {
        for (const node of [bc, temp]) {
          expect(applyAdjustmentNodeToRaster(one, roi1, matte, node).data)
            .toEqual(referencePerPixelAdjust(one, roi1, matte, node).data);
        }
      }
    }

    // Odd-sized rasters and odd-offset tight ROIs.
    const oddGeometries: readonly { width: number; height: number; roi: PixelRect }[] = [
      { width: 17, height: 13, roi: { x: 1, y: 1, width: 15, height: 11 } },
      { width: 37, height: 29, roi: { x: 7, y: 5, width: 13, height: 11 } },
      { width: 19, height: 1, roi: { x: 3, y: 0, width: 11, height: 1 } },
      { width: 1, height: 23, roi: { x: 0, y: 5, width: 1, height: 9 } },
    ];
    for (const { width, height, roi } of oddGeometries) {
      const raster = makePatternRaster(width, height);
      const matte = new Uint8Array(roi.width * roi.height);
      for (let i = 0; i < matte.length; i += 1) {
        matte[i] = i % 5 === 0 ? 0 : i % 5 === 1 ? 255 : (i * 53) & 255;
      }
      for (const node of [bc, temp]) {
        for (const alpha of [null, matte]) {
          const actual = applyAdjustmentNodeToRaster(raster, roi, alpha, node);
          const expected = referencePerPixelAdjust(raster, roi, alpha, node);
          expect(actual.data).toEqual(expected.data);
        }
      }
    }
  });

  it('keeps spatially varying studioLightField exposure off the static LUT path', () => {
    const source: Raster = {
      width: 16,
      height: 8,
      data: Uint8Array.from({ length: 16 * 8 * 4 }, (_, i) => (i % 4 === 3 ? 255 : 120)),
    };
    const roi: PixelRect = { x: 0, y: 0, width: 16, height: 8 };
    const out = applyAdjustmentNodeToRaster(source, roi, null, {
      type: 'exposure',
      params: {
        exposure: 0.1,
        studioLightField: [0.02, 0.03, 0.07, -0.3, -0.3, -0.3, 0.15, 0.15, 0.15],
      },
    });
    // Leftmost and rightmost pixels start identical (120) and must diverge across the spatial light field.
    const leftPixel = out.data[0]!;
    const rightPixel = out.data[(15) * 4]!;
    expect(leftPixel).not.toBe(rightPixel);
    expect(leftPixel).toBeGreaterThan(rightPixel);
  });
});
