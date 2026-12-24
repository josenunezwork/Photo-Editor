import type { EditorCommandParameters } from '@/lib/automation/recipe/editorCommands';
import { resolveWholeLayerFilterParams } from '@/ui/canvas/pixelOps/wholeLayerFilterResolvedParams';

interface SpatialParamScaleRule {
  readonly name: string;
  readonly integer: boolean;
  readonly min: number;
  readonly max: number;
}

interface FilterPreviewScaleSpec {
  /** Mirrors the worker's working-resolution cap when the filter declares one. */
  readonly workingEdge?: number;
  readonly params: readonly SpatialParamScaleRule[];
}

/**
 * `denoiseImage` is left out on purpose: its window is not scaled. Noise is measured again in the reduced picture, where
 * shrinking has already averaged most of it away, and the full window on that matches a reduced full-size result best.
 */
const PREVIEW_SCALE_SPECS: Readonly<Record<string, FilterPreviewScaleSpec>> = Object.freeze({
  dehazeImage: {
    params: [
      { name: 'patchRadius', integer: true, min: 1, max: 11 },
      { name: 'smoothRadius', integer: true, min: 1, max: 40 },
    ],
  },
  surfaceBlur: {
    workingEdge: 1600,
    params: [{ name: 'radius', integer: true, min: 1, max: 6 }],
  },
  superpixelMosaic: {
    workingEdge: 2048,
    params: [{ name: 'regionSize', integer: true, min: 4, max: 64 }],
  },
  lowPolyImage: {
    workingEdge: 1600,
    params: [{ name: 'cellSize', integer: true, min: 4, max: 120 }],
  },
  inkSketch: {
    params: [{ name: 'sigma', integer: false, min: 0.3, max: 5 }],
  },
  anisotropicSmooth: {
    workingEdge: 2048,
    params: [{ name: 'iterations', integer: true, min: 1, max: 30 }],
  },
  stippleImage: {
    workingEdge: 360,
    params: [{ name: 'dotRadius', integer: false, min: 0.5, max: 4 }],
  },
  oilPaintImage: {
    workingEdge: 1200,
    params: [
      { name: 'radius', integer: true, min: 1, max: 8 },
      { name: 'tensorRadius', integer: true, min: 1, max: 6 },
    ],
  },
  halftoneImage: {
    params: [{ name: 'cellSize', integer: true, min: 2, max: 30 }],
  },
  cannyEdges: {
    params: [{ name: 'sigma', integer: false, min: 0.3, max: 5 }],
  },
  tvDenoise: {
    workingEdge: 1024,
    params: [{ name: 'iterations', integer: true, min: 5, max: 80 }],
  },
  crosshatchImage: {
    params: [
      { name: 'spacing', integer: true, min: 2, max: 20 },
      { name: 'lineWidth', integer: false, min: 0.5, max: 4 },
    ],
  },
  medianDenoise: {
    params: [{ name: 'radius', integer: true, min: 1, max: 2 }],
  },
});

/**
 * Resolves and scales spatial filter parameters from the full layer's effective
 * working resolution down to `previewLongEdge` so draft and refined dialog
 * previews match the spatial scale of the full-resolution commit.
 */
export function scalePhotoActionPreviewParams(
  method: string,
  rawParams: EditorCommandParameters,
  sourceLongEdge: number,
  previewLongEdge: number,
): EditorCommandParameters {
  const resolved = resolveWholeLayerFilterParams(method, rawParams);
  const spec = PREVIEW_SCALE_SPECS[method];
  if (!spec || sourceLongEdge <= 0 || previewLongEdge <= 0) {
    return resolved;
  }

  const effectiveSourceEdge = spec.workingEdge !== undefined
    ? Math.min(sourceLongEdge, spec.workingEdge)
    : sourceLongEdge;
  if (previewLongEdge >= effectiveSourceEdge) {
    return resolved;
  }

  const ratio = previewLongEdge / effectiveSourceEdge;
  const scaled: Record<string, boolean | number | string> = { ...resolved };
  for (const rule of spec.params) {
    const current = resolved[rule.name];
    if (typeof current !== 'number' || !Number.isFinite(current)) continue;
    const rawScaled = current * ratio;
    const clamped = Math.min(rule.max, Math.max(rule.min, rawScaled));
    scaled[rule.name] = rule.integer ? Math.round(clamped) : Number(clamped.toFixed(3));
  }
  return scaled;
}

/**
 * The smallest size, in preview pixels, at which a drawn mark still reads as it does at full size. Below it the scale
 * above can only clamp, and dots two pixels wide tint the whole picture: a reduced halftone turned tan shoes red.
 */
const LEAST_MARK_PX: Readonly<Record<string, Readonly<Record<string, number>>>> = {
  cannyEdges: { sigma: 0.6 },
  crosshatchImage: { lineWidth: 0.8, spacing: 3 },
  halftoneImage: { cellSize: 4 },
  inkSketch: { sigma: 0.6 },
};

/** True for a filter that draws marks of a set pixel size over the full photo. */
export function drawsPixelMarks(method: string): boolean {
  return LEAST_MARK_PX[method] !== undefined;
}

/** The least long edge a preview of these settings may be filtered at and still look like the result; 0 for any. */
export function leastPreviewEdge(method: string, values: EditorCommandParameters, sourceLongEdge: number): number {
  let share = 0;
  for (const [name, least] of Object.entries(LEAST_MARK_PX[method] ?? {})) {
    const value = values[name];
    if (typeof value === 'number' && value > 0) share = Math.max(share, least / value);
  }
  return Math.ceil(Math.min(1, share) * sourceLongEdge);
}

/**
 * Box-filtered downsample of an 8-bit RGBA sample buffer for fast in-memory
 * construction of the 256 px draft preview tier from the 640 px layer sample.
 *
 * Colour is averaged weighted by alpha, so the colour hidden under clear pixels
 * does not darken a cutout edge; a block that is clear everywhere keeps the plain
 * average of its hidden colour. Fully opaque blocks equal the plain average.
 */
export function downsamplePreviewRgba(
  source: { readonly width: number; readonly height: number; readonly data: Uint8Array },
  maxEdge: number,
): { width: number; height: number; data: Uint8Array } {
  const longest = Math.max(source.width, source.height);
  if (longest <= maxEdge || maxEdge <= 0) {
    return { width: source.width, height: source.height, data: source.data.slice() };
  }
  const scale = maxEdge / longest;
  const width = Math.max(1, Math.round(source.width * scale));
  const height = Math.max(1, Math.round(source.height * scale));
  const out = new Uint8Array(width * height * 4);
  const xRatio = source.width / width;
  const yRatio = source.height / height;

  for (let y = 0; y < height; y += 1) {
    const sy0 = Math.floor(y * yRatio);
    const sy1 = Math.max(sy0 + 1, Math.min(source.height, Math.ceil((y + 1) * yRatio)));
    for (let x = 0; x < width; x += 1) {
      const sx0 = Math.floor(x * xRatio);
      const sx1 = Math.max(sx0 + 1, Math.min(source.width, Math.ceil((x + 1) * xRatio)));
      let r = 0;
      let g = 0;
      let b = 0;
      let wr = 0;
      let wg = 0;
      let wb = 0;
      let a = 0;
      let count = 0;
      for (let sy = sy0; sy < sy1; sy += 1) {
        let idx = (sy * source.width + sx0) * 4;
        for (let sx = sx0; sx < sx1; sx += 1) {
          const alpha = source.data[idx + 3];
          r += source.data[idx];
          g += source.data[idx + 1];
          b += source.data[idx + 2];
          wr += source.data[idx] * alpha;
          wg += source.data[idx + 1] * alpha;
          wb += source.data[idx + 2] * alpha;
          a += alpha;
          count += 1;
          idx += 4;
        }
      }
      const outIdx = (y * width + x) * 4;
      out[outIdx] = Math.round(a > 0 ? wr / a : r / count);
      out[outIdx + 1] = Math.round(a > 0 ? wg / a : g / count);
      out[outIdx + 2] = Math.round(a > 0 ? wb / a : b / count);
      out[outIdx + 3] = Math.round(a / count);
    }
  }
  return { width, height, data: out };
}

export interface PreviewFrame {
  readonly width: number;
  readonly height: number;
  readonly data: Uint8ClampedArray | Uint8Array;
}

/** Draws sRGB bytes onto a preview canvas, sizing it to them; nothing happens where there is no 2D context. */
export function paintPreviewPixels(
  canvas: HTMLCanvasElement | null,
  width: number,
  height: number,
  bytes: Uint8ClampedArray | Uint8Array,
): void {
  if (!canvas || typeof ImageData !== 'function') return;
  if (canvas.width !== width) canvas.width = width;
  if (canvas.height !== height) canvas.height = height;
  let context: CanvasRenderingContext2D | null = null;
  try {
    context = canvas.getContext('2d');
  } catch {
    context = null;
  }
  if (!context) return;
  const clamped = bytes instanceof Uint8ClampedArray && bytes.byteOffset === 0 && bytes.byteLength === bytes.buffer.byteLength
    ? bytes
    : new Uint8ClampedArray(bytes);
  context.putImageData(new ImageData(new Uint8ClampedArray(clamped.buffer as ArrayBuffer, clamped.byteOffset, clamped.byteLength), width, height), 0, 0);
}
