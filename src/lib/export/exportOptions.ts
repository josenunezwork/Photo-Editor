import type { EncodeOptions, PixelBuffer } from './exportFormats';

export type ExportResize =
  | { mode: 'long-edge'; value: number }
  | { mode: 'percent'; value: number }
  | { mode: 'pixels'; width: number; height: number };
export type ExportPreset = 'web' | 'full-quality';

/** To fit a file under a size limit, quality is lowered no further than this (or the chosen quality, when lower); then the picture gets smaller. */
export const FILE_SIZE_QUALITY_FLOOR = 60;

const INVALID_SIZE = 'Choose a positive export size in pixels.';

/** Output size for an explicit resize, else for the plain scale factor; a scale that is not a positive finite number is refused, never clamped to 1x1. */
export function exportOutputDimensions(width: number, height: number, options: Pick<EncodeOptions, 'resize' | 'scale'>): { width: number; height: number } {
  if (options.resize) return exportResizeDimensions(width, height, options.resize);
  const scale = options.scale ?? 1;
  if (!Number.isFinite(scale) || scale <= 0) throw new Error(INVALID_SIZE);
  return { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
}

export function exportResizeDimensions(width: number, height: number, resize: ExportResize): { width: number; height: number } {
  const scale = resize.mode === 'long-edge' ? resize.value / Math.max(width, height)
    : resize.mode === 'percent' ? resize.value / 100 : 1;
  const result = resize.mode === 'pixels' ? { width: resize.width, height: resize.height }
    : { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  if (!Number.isFinite(result.width) || !Number.isFinite(result.height) || result.width < 1 || result.height < 1
    || !Number.isSafeInteger(result.width) || !Number.isSafeInteger(result.height)
    || !Number.isFinite(scale) || scale <= 0) throw new Error(INVALID_SIZE);
  return result;
}

export function resolveExportOptions(pixels: Pick<PixelBuffer, 'width' | 'height'>, options: EncodeOptions): EncodeOptions {
  const preset = options.preset === 'web' ? {
    quality: .82, scale: Math.min(1, 2048 / Math.max(pixels.width, pixels.height)), metadataPolicy: 'strip-all' as const,
  } : options.preset === 'full-quality' ? { quality: 1, scale: 1 } : {};
  const resolved = { ...options, quality: options.quality ?? preset.quality, scale: options.scale ?? preset.scale,
    metadataPolicy: options.metadataPolicy ?? ('metadataPolicy' in preset ? preset.metadataPolicy : undefined), preset: undefined };
  if (resolved.metadataPolicy === 'strip-all') resolved.metadata = undefined;
  return resolved;
}
