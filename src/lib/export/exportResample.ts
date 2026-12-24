import type { EncodeOptions, PixelBuffer } from './exportFormats';
import { exportOutputDimensions, resolveExportOptions } from './exportOptions';

type Size = { width: number; height: number };

/**
 * The resampling half of `encodePixelsToBlob` (exportEncoders.ts), split out so the export preview can
 * resample a large photo once per size and encode each Quality or format from those pixels.
 * `plan.options` encode the resampled pixels to the same bytes the source pixels give with the
 * original options: the resize is already done, and a square only pads (its fit is done too).
 */
export type ExportResamplePlan = {
  /** Size after the resize or scale, or null when it keeps the source size. */
  resize: Size | null;
  /** Size after fitting inside the square, or null when there is no square or it already fits. */
  fit: Size | null;
  /** Options that encode the resampled pixels (only valid when `resize` or `fit` is set). */
  options: EncodeOptions;
  /** Equal for two settings that resample to the same pixels. */
  key: string;
};

export function exportResamplePlan(width: number, height: number, options: EncodeOptions): ExportResamplePlan {
  const resolved = resolveExportOptions({ width, height }, options);
  const dimensions = exportOutputDimensions(width, height, resolved);
  const resize = dimensions.width !== width || dimensions.height !== height ? dimensions : null;
  // After resampling the encoder reads neither, and a kept resize would resize the fitted pixels again.
  const encodeOptions = { ...resolved, resize: undefined, scale: 1 };
  const current = resize ?? { width, height };
  const edge = resolved.squareSize;
  const longEdge = Math.max(current.width, current.height);
  // Same fit as squareExportPixels; an invalid square is left for the encoder to refuse.
  const fit = edge !== undefined && Number.isSafeInteger(edge) && edge >= 1 && edge <= 32768 && longEdge !== edge
    ? { width: Math.max(1, Math.round(current.width * (edge / longEdge))), height: Math.max(1, Math.round(current.height * (edge / longEdge))) }
    : null;
  const size = (value: Size | null) => value ? value.width + ',' + value.height : '-';
  return { resize, fit, options: encodeOptions, key: size(resize) + '/' + size(fit) };
}

/** Runs the plan's resamples with the encoder's resampler, so the pixels match what the encoder would make. */
export async function resampleExportPixels(pixels: PixelBuffer, plan: ExportResamplePlan): Promise<PixelBuffer> {
  if (!plan.resize && !plan.fit) return pixels;
  const { preloadExportResizeWasm, resizeExportPixels } = await import('./resize');
  await preloadExportResizeWasm();
  let result = pixels;
  if (plan.resize) result = resizeExportPixels(result, plan.resize.width, plan.resize.height);
  if (plan.fit) result = resizeExportPixels(result, plan.fit.width, plan.fit.height);
  return result;
}
