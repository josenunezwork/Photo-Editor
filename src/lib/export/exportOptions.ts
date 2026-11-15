import type { EncodeOptions, PixelBuffer } from './encode';

export type ExportResize =
  | { mode: 'long-edge'; value: number }
  | { mode: 'percent'; value: number }
  | { mode: 'pixels'; width: number; height: number };
export type ExportPreset = 'web' | 'full-quality';

export function exportResizeDimensions(width: number, height: number, resize: ExportResize): { width: number; height: number } {
  const scale = resize.mode === 'long-edge' ? resize.value / Math.max(width, height)
    : resize.mode === 'percent' ? resize.value / 100 : 1;
  const result = resize.mode === 'pixels' ? { width: resize.width, height: resize.height }
    : { width: Math.max(1, Math.round(width * scale)), height: Math.max(1, Math.round(height * scale)) };
  if (!Number.isFinite(result.width) || !Number.isFinite(result.height) || result.width < 1 || result.height < 1
    || !Number.isSafeInteger(result.width) || !Number.isSafeInteger(result.height)
    || !Number.isFinite(scale) || scale <= 0) throw new Error('Choose a positive export size in pixels.');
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
