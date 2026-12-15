import { MAX_IMAGE_DATA_DIMENSION, MAX_RGBA8_BUFFER_BYTES } from '@/lib/dimensions';

import type { ExportFormat } from './encode';
import { exportOutputDimensions } from './exportOptions';
import { clampExportScale, MAX_EXPORT_SCALE, MIN_EXPORT_SCALE } from './resolution';

/**
 * The one answer to "how big, and how small, can this export be". A size is savable when every side
 * fits the format and the whole picture fits the memory limit. Fields, presets, saved settings and
 * the exports that open no dialog all ask here; a limit worked out anywhere else will disagree.
 */

/** What a size is saved as. With several formats, a size must suit all of them. */
export interface ExportSizeEncoding {
  formats: readonly ExportFormat[];
  quality?: number;
}

export interface ExportSizeLimits { minScale: number; maxScale: number }

/** The limits before a photo's size is known. */
export const EXPORT_SCALE_LIMITS: ExportSizeLimits = { minScale: MIN_EXPORT_SCALE, maxScale: MAX_EXPORT_SCALE };

const MAX_PIXELS = MAX_RGBA8_BUFFER_BYTES / 4;
/** Scales are kept to this many steps per 1x (`clampExportScale`). */
const SCALE_STEPS = 10_000;

/** The longest side the format holds. WebP's own limit is lower, and one pixel lower again when it is lossy. */
export function longestExportSide({ formats, quality }: ExportSizeEncoding): number {
  if (!formats.includes('webp')) return MAX_IMAGE_DATA_DIMENSION;
  return quality === 1 ? 16_384 : 16_383;
}

function savable(width: number, height: number, encoding: ExportSizeEncoding): boolean {
  return Math.max(width, height) <= longestExportSide(encoding) && width * height <= MAX_PIXELS;
}

export function largestExportSquare(encoding: ExportSizeEncoding): number {
  return Math.min(longestExportSide(encoding), Math.floor(Math.sqrt(MAX_PIXELS)));
}

/** Null when the photo's size is unknown, or when the photo is itself too large to read for any export. */
export function exportSizeLimits(width: number | null, height: number | null, encoding: ExportSizeEncoding): ExportSizeLimits | null {
  if (!width || !height || !(width > 0 && height > 0) || !savable(width, height, { formats: [] })) return null;
  const fits = (step: number) => {
    const output = exportOutputDimensions(width, height, { scale: step / SCALE_STEPS });
    return savable(output.width, output.height, encoding);
  };
  // A larger scale never gives a smaller picture, so the last step that fits is the limit, rounding included.
  let low = Math.round(MIN_EXPORT_SCALE * SCALE_STEPS), high = Math.round(MAX_EXPORT_SCALE * SCALE_STEPS);
  while (low < high) {
    const middle = Math.ceil((low + high) / 2);
    if (fits(middle)) low = middle; else high = middle - 1;
  }
  return { minScale: MIN_EXPORT_SCALE, maxScale: low / SCALE_STEPS };
}

export function fitExportScale(scale: number, { minScale, maxScale }: ExportSizeLimits): number {
  return Math.min(maxScale, Math.max(minScale, clampExportScale(scale)));
}

/** What a width, height or long-edge field may hold: the numbers it shows at the smallest and largest scale. */
export function exportSideRange(side: number, { minScale, maxScale }: ExportSizeLimits): { min: number; max: number } {
  return { min: Math.max(1, Math.round(side * minScale)), max: Math.max(1, Math.round(side * maxScale)) };
}

/** The scale that gives a side this many pixels, never past the limits by rounding. */
export function exportScaleForSide(side: number, pixels: number, limits: ExportSizeLimits): number {
  return fitExportScale(pixels / side, limits);
}

export interface FittedExportSize {
  scale?: number;
  squareSize?: number;
  /** The file's size when it had to be made smaller than asked: the person must be told. */
  reducedTo?: { width: number; height: number };
}

/** A stored size for a photo nobody reviewed it with. One that can be saved passes through untouched. */
export function fitExportSize(
  width: number, height: number, asked: { scale?: number; squareSize?: number }, encoding: ExportSizeEncoding,
): FittedExportSize {
  const limits = exportSizeLimits(width, height, encoding);
  if (!limits) return asked;
  const square = asked.squareSize === undefined ? undefined : Math.min(asked.squareSize, largestExportSquare(encoding));
  const squared = square !== asked.squareSize;
  const scale = squared ? square! / Math.max(width, height) : asked.scale;
  const output = exportOutputDimensions(width, height, { scale });
  const fits = savable(output.width, output.height, encoding);
  const fitted: FittedExportSize = { scale: fits ? scale : limits.maxScale, ...(square === undefined ? {} : { squareSize: square }) };
  if (squared) fitted.reducedTo = { width: square!, height: square! };
  else if (!fits && square === undefined) fitted.reducedTo = exportOutputDimensions(width, height, { scale: limits.maxScale });
  return fitted;
}
