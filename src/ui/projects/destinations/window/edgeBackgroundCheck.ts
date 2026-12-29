/**
 * Checks whether a photo's thumbnail has a light edge (such as off-white #f8f8f6) that differs from a destination's
 * chosen light background, so padded background bands will visibly show. Reads thumbnails only; never alters pixels.
 */
import { readBrowserRaster } from '@/lib/export/browserRaster';
import { isLibraryThumbnailReference, storedThumbnailMimeType, type StoredDocumentThumbnail } from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import type { PaddingSides } from '@/lib/library/deliverables/preflight';
import type { LibraryDocumentRef } from '@/lib/library/types';

export type EdgeRgb = readonly [r: number, g: number, b: number];

export interface BorderEdgeColors {
  /** Median opaque RGB along the left and right edges (touched by horizontal padding). */
  readonly horizontal: EdgeRgb | null;
  /** Median opaque RGB along the top and bottom edges (touched by vertical padding). */
  readonly vertical: EdgeRgb | null;
}

const LIGHT_LUMA_MIN = 180;
const LIGHT_CHANNEL_MIN = 165;
/** Ignore +/- 2-3 level JPEG thumbnail noise on pure white while catching off-white like #f8f8f6 (diff 9) or #fbfbfb (diff 4). */
const VISIBLE_BAND_DIFF = 4;
const OPAQUE_ALPHA = 250;
const DATA_URL = /^data:(image\/(?:png|jpeg|webp));base64,([A-Za-z0-9+/=]+)$/;

function histogramMedian(bins: Uint32Array, count: number): number {
  const target = (count - 1) >>> 1;
  let seen = 0;
  for (let value = 0; value < 256; value += 1) {
    seen += bins[value]!;
    if (seen > target) return value;
  }
  return 255;
}

function measureBand(
  width: number,
  height: number,
  rgba: Uint8Array | Uint8ClampedArray,
  horizontal: boolean,
): EdgeRgb | null {
  if (width < 2 || height < 2) return null;
  const rBins = new Uint32Array(256);
  const gBins = new Uint32Array(256);
  const bBins = new Uint32Array(256);
  let total = 0;
  let opaque = 0;
  const sample = (x: number, y: number) => {
    const offset = (y * width + x) * 4;
    total += 1;
    if (rgba[offset + 3]! < OPAQUE_ALPHA) return;
    opaque += 1;
    rBins[rgba[offset]!]! += 1;
    gBins[rgba[offset + 1]!]! += 1;
    bBins[rgba[offset + 2]!]! += 1;
  };
  if (horizontal) {
    const strip = Math.max(1, Math.min(2, Math.floor(width / 16)));
    for (let y = 0; y < height; y += 1) {
      for (let dx = 0; dx < strip; dx += 1) {
        sample(dx, y);
        sample(width - 1 - dx, y);
      }
    }
  } else {
    const strip = Math.max(1, Math.min(2, Math.floor(height / 16)));
    for (let x = 0; x < width; x += 1) {
      for (let dy = 0; dy < strip; dy += 1) {
        sample(x, dy);
        sample(x, height - 1 - dy);
      }
    }
  }
  // Mostly transparent edges blend cleanly into the added background without forming a seam.
  if (total === 0 || opaque * 2 < total) return null;
  return [histogramMedian(rBins, opaque), histogramMedian(gBins, opaque), histogramMedian(bBins, opaque)];
}

/** Measures the median opaque edge colors along the horizontal (left/right) and vertical (top/bottom) borders. */
export function sampleBorderEdges(width: number, height: number, rgba: Uint8Array | Uint8ClampedArray): BorderEdgeColors {
  return {
    horizontal: measureBand(width, height, rgba, true),
    vertical: measureBand(width, height, rgba, false),
  };
}

function parseHexRgb(hex: string | null): EdgeRgb | null {
  if (!hex || !/^#[0-9a-f]{6}$/i.test(hex)) return null;
  return [
    Number.parseInt(hex.slice(1, 3), 16),
    Number.parseInt(hex.slice(3, 5), 16),
    Number.parseInt(hex.slice(5, 7), 16),
  ];
}

const luma = ([r, g, b]: EdgeRgb) => 0.2126 * r + 0.7152 * g + 0.0722 * b;

/**
 * True when any side receiving added background has a light (near-white / light-gray) edge that differs from the
 * chosen light background by enough to leave a visible band.
 */
export function hasVisibleEdgeBand(edges: BorderEdgeColors, sides: PaddingSides, backgroundHex: string | null): boolean {
  const bg = parseHexRgb(backgroundHex);
  if (!bg || luma(bg) < LIGHT_LUMA_MIN) return false;
  const mismatch = (rgb: EdgeRgb | null) => {
    if (!rgb) return false;
    if (luma(rgb) < LIGHT_LUMA_MIN || Math.min(rgb[0], rgb[1], rgb[2]) < LIGHT_CHANNEL_MIN) return false;
    return Math.max(Math.abs(rgb[0] - bg[0]), Math.abs(rgb[1] - bg[1]), Math.abs(rgb[2] - bg[2])) >= VISIBLE_BAND_DIFF;
  };
  return (sides.horizontal && mismatch(edges.horizontal)) || (sides.vertical && mismatch(edges.vertical));
}

function decodeDataUrlBlob(dataUrl: string): Blob | null {
  const match = DATA_URL.exec(dataUrl);
  if (!match) return null;
  const binary = atob(match[2]!);
  const bytes = new Uint8Array(binary.length);
  for (let index = 0; index < binary.length; index += 1) bytes[index] = binary.charCodeAt(index);
  return new Blob([bytes], { type: match[1]! });
}

/** Samples border edge colors from each photo's stored thumbnail. Never reads full originals or asks for permission. */
export async function sampleThumbnailEdges(
  refs: readonly LibraryDocumentRef[],
  signal: AbortSignal,
): Promise<ReadonlyMap<string, BorderEdgeColors>> {
  const found = new Map<string, BorderEdgeColors>();
  const storedReferences = refs
    .map(ref => ref.thumbnail)
    .filter((value): value is string => typeof value === 'string' && isLibraryThumbnailReference(value));
  let records = new Map<string, StoredDocumentThumbnail | null>();
  if (storedReferences.length > 0 && !signal.aborted) {
    try {
      records = await readLibraryThumbnailRecords(storedReferences);
    } catch { /* Unavailable storage simply skips the advisory band check. */ }
  }
  if (signal.aborted) return found;
  const queue = refs.filter(ref => typeof ref.thumbnail === 'string' && ref.thumbnail.length > 0);
  const blobOf = (thumbnail: string): Blob | null => {
    const record = records.get(thumbnail);
    if (record) return new Blob([record.bytes], { type: storedThumbnailMimeType(record) });
    return decodeDataUrlBlob(thumbnail);
  };
  const readOne = async (ref: LibraryDocumentRef) => {
    const blob = ref.thumbnail ? blobOf(ref.thumbnail) : null;
    if (!blob || signal.aborted) return;
    try {
      const raster = await readBrowserRaster(blob, { colorSpaceConversion: 'default' });
      if (signal.aborted) return;
      found.set(ref.id, sampleBorderEdges(raster.width, raster.height, raster.data));
    } catch { /* An unreadable thumbnail simply skips the advisory band check. */ }
  };
  await Promise.all(Array.from({ length: 4 }, async () => {
    for (let ref = queue.shift(); ref && !signal.aborted; ref = queue.shift()) await readOne(ref);
  }));
  return found;
}
