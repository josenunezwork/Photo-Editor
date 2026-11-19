import {
  encodeStoredThumbnail,
  parseLibraryThumbnailReference,
  storedThumbnailMimeType,
  type StoredDocumentThumbnail,
} from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import type { ImportUpgradeMatchPair } from './projectImportUpgradeMatch';

/** Both pictures are fitted to a 24 × 24 grey square before normalised comparison. */
export const UPGRADE_VISUAL_PATCH_EDGE = 24;

/** Maximum integer shift (±2 px on 24 × 24 = ±8.3%) to tolerate minor framing shifts. */
export const UPGRADE_VISUAL_MAX_SHIFT = 2;

/**
 * Normalised cross-correlation floor chosen from the 27 real locker pairs
 * (lowest true pair 0.9572 on a ~9%-shifted photo, remaining 26 >= 0.9649)
 * against the known mismatch 64-18-23364BLU_f.jpg (0.6352) and unrelated swaps
 * (0.4029): leaves +0.215 margin above the mismatch and -0.107 below the hardest true pair.
 */
export const UPGRADE_VISUAL_SIMILARITY_THRESHOLD = 0.85;

/** Flat-patch brightness tolerance (0..255) when both images have near-zero variance. */
const FLAT_PATCH_MEAN_TOLERANCE = 12;

function lumaOverWhite(r: number, g: number, b: number, a: number): number {
  const alpha = a / 255;
  const cr = r * alpha + 255 * (1 - alpha);
  const cg = g * alpha + 255 * (1 - alpha);
  const cb = b * alpha + 255 * (1 - alpha);
  return 0.2126 * cr + 0.7152 * cg + 0.0722 * cb;
}

/**
 * Fits an RGBA buffer into an `edge × edge` grayscale patch via bilinear sampling,
 * compositing transparent pixels over white so transparent PNGs compare cleanly
 * against white-background JPEGs.
 */
export function rgbaToGreyPatch(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  edge: number = UPGRADE_VISUAL_PATCH_EDGE,
): Float32Array {
  const patch = new Float32Array(edge * edge);
  if (width <= 0 || height <= 0 || edge <= 0) return patch;
  for (let y = 0; y < edge; y += 1) {
    const sy = ((y + 0.5) * height) / edge - 0.5;
    const y0 = Math.max(0, Math.min(height - 1, Math.floor(sy)));
    const y1 = Math.max(0, Math.min(height - 1, y0 + 1));
    const fy = Math.max(0, Math.min(1, sy - y0));
    for (let x = 0; x < edge; x += 1) {
      const sx = ((x + 0.5) * width) / edge - 0.5;
      const x0 = Math.max(0, Math.min(width - 1, Math.floor(sx)));
      const x1 = Math.max(0, Math.min(width - 1, x0 + 1));
      const fx = Math.max(0, Math.min(1, sx - x0));

      const i00 = (y0 * width + x0) * 4;
      const i10 = (y0 * width + x1) * 4;
      const i01 = (y1 * width + x0) * 4;
      const i11 = (y1 * width + x1) * 4;

      const l00 = lumaOverWhite(rgba[i00]!, rgba[i00 + 1]!, rgba[i00 + 2]!, rgba[i00 + 3]!);
      const l10 = lumaOverWhite(rgba[i10]!, rgba[i10 + 1]!, rgba[i10 + 2]!, rgba[i10 + 3]!);
      const l01 = lumaOverWhite(rgba[i01]!, rgba[i01 + 1]!, rgba[i01 + 2]!, rgba[i01 + 3]!);
      const l11 = lumaOverWhite(rgba[i11]!, rgba[i11 + 1]!, rgba[i11 + 2]!, rgba[i11 + 3]!);

      const top = l00 * (1 - fx) + l10 * fx;
      const bottom = l01 * (1 - fx) + l11 * fx;
      patch[y * edge + x] = top * (1 - fy) + bottom * fy;
    }
  }
  return patch;
}

/**
 * Returns the highest zero-mean normalised cross-correlation across integer
 * shifts `[-maxShift..maxShift]`, in `[-1, 1]`. Invariant to global brightness
 * and contrast changes while sensitive to layout, subject, and overlay shifts.
 */
export function compareUpgradeGreyPatches(
  a: Float32Array | readonly number[],
  b: Float32Array | readonly number[],
  edge: number = UPGRADE_VISUAL_PATCH_EDGE,
  maxShift: number = UPGRADE_VISUAL_MAX_SHIFT,
): number {
  const expected = edge * edge;
  if (a.length !== expected || b.length !== expected || edge <= 0) return 0;
  let best = -1;
  for (let dy = -maxShift; dy <= maxShift; dy += 1) {
    const ys0 = Math.max(0, -dy);
    const ys1 = Math.min(edge, edge - dy);
    for (let dx = -maxShift; dx <= maxShift; dx += 1) {
      const xs0 = Math.max(0, -dx);
      const xs1 = Math.min(edge, edge - dx);
      const count = (xs1 - xs0) * (ys1 - ys0);
      if (count <= 0) continue;
      let sumA = 0;
      let sumB = 0;
      for (let y = ys0; y < ys1; y += 1) {
        const rowA = y * edge;
        const rowB = (y + dy) * edge + dx;
        for (let x = xs0; x < xs1; x += 1) {
          sumA += a[rowA + x]!;
          sumB += b[rowB + x]!;
        }
      }
      const meanA = sumA / count;
      const meanB = sumB / count;
      let numerator = 0;
      let varA = 0;
      let varB = 0;
      for (let y = ys0; y < ys1; y += 1) {
        const rowA = y * edge;
        const rowB = (y + dy) * edge + dx;
        for (let x = xs0; x < xs1; x += 1) {
          const da = a[rowA + x]! - meanA;
          const db = b[rowB + x]! - meanB;
          numerator += da * db;
          varA += da * da;
          varB += db * db;
        }
      }
      let score: number;
      if (varA < 1e-6 && varB < 1e-6) {
        score = Math.abs(meanA - meanB) <= FLAT_PATCH_MEAN_TOLERANCE ? 1 : 0;
      } else if (varA < 1e-6 || varB < 1e-6) {
        score = 0;
      } else {
        score = numerator / Math.sqrt(varA * varB);
      }
      if (score > best) best = score;
    }
  }
  return best;
}

export function patchesLookDifferent(
  a: Float32Array | readonly number[],
  b: Float32Array | readonly number[],
  edge: number = UPGRADE_VISUAL_PATCH_EDGE,
): boolean {
  return compareUpgradeGreyPatches(a, b, edge) < UPGRADE_VISUAL_SIMILARITY_THRESHOLD;
}

async function decodeThumbnailGreyPatch(
  value: string | null | undefined,
  record: StoredDocumentThumbnail | null | undefined,
  signal?: AbortSignal,
): Promise<Float32Array | null> {
  if (!value || typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return null;
  }
  const reference = parseLibraryThumbnailReference(value);
  const thumbnail = reference
    ? (record?.rev === reference.rev ? record : null)
    : isBoundedLocalLibraryThumbnail(value)
      ? encodeStoredThumbnail('', '', value, '')
      : null;
  if (!thumbnail) return null;
  signal?.throwIfAborted();
  const bitmap = await createImageBitmap(
    new Blob([thumbnail.bytes], { type: storedThumbnailMimeType(thumbnail) }),
    {
      resizeWidth: UPGRADE_VISUAL_PATCH_EDGE,
      resizeHeight: UPGRADE_VISUAL_PATCH_EDGE,
      resizeQuality: 'high',
    },
  );
  try {
    signal?.throwIfAborted();
    const canvas = document.createElement('canvas');
    canvas.width = UPGRADE_VISUAL_PATCH_EDGE;
    canvas.height = UPGRADE_VISUAL_PATCH_EDGE;
    const context = canvas.getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    context.fillStyle = '#ffffff';
    context.fillRect(0, 0, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
    context.drawImage(bitmap, 0, 0, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
    const { data } = context.getImageData(0, 0, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
    return rgbaToGreyPatch(data, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
  } finally {
    bitmap.close();
  }
}

/**
 * Compares each candidate pair's stored thumbnails on device and returns a map
 * from `existingId` to `true` when the two pictures fall below the similarity
 * threshold. Missing thumbnails or unavailable decode APIs degrade silently.
 */
export async function compareThumbnailsLookDifferent(
  pairs: readonly Pick<ImportUpgradeMatchPair, 'existingId' | 'incomingId'>[],
  documents: readonly LibraryDocumentRef[],
  signal?: AbortSignal,
): Promise<ReadonlyMap<string, boolean>> {
  const results = new Map<string, boolean>();
  if (pairs.length === 0 || typeof createImageBitmap !== 'function' || typeof document === 'undefined') {
    return results;
  }
  signal?.throwIfAborted();
  const byId = new Map(documents.map(doc => [doc.id, doc]));
  const thumbnailValues: string[] = [];
  for (const pair of pairs) {
    const existingThumb = byId.get(pair.existingId)?.thumbnail;
    const incomingThumb = byId.get(pair.incomingId)?.thumbnail;
    if (existingThumb) thumbnailValues.push(existingThumb);
    if (incomingThumb) thumbnailValues.push(incomingThumb);
  }
  const records = thumbnailValues.length > 0
    ? await readLibraryThumbnailRecords(thumbnailValues).catch(() => new Map<string, StoredDocumentThumbnail | null>())
    : new Map<string, StoredDocumentThumbnail | null>();
  signal?.throwIfAborted();

  for (const pair of pairs) {
    signal?.throwIfAborted();
    const existingThumb = byId.get(pair.existingId)?.thumbnail;
    const incomingThumb = byId.get(pair.incomingId)?.thumbnail;
    if (!existingThumb || !incomingThumb) continue;
    try {
      const [existingPatch, incomingPatch] = await Promise.all([
        decodeThumbnailGreyPatch(existingThumb, records.get(existingThumb), signal),
        decodeThumbnailGreyPatch(incomingThumb, records.get(incomingThumb), signal),
      ]);
      if (existingPatch && incomingPatch) {
        results.set(pair.existingId, patchesLookDifferent(existingPatch, incomingPatch));
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return results;
}
