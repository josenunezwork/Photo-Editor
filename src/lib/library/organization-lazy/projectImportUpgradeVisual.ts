import {
  encodeStoredThumbnail,
  parseLibraryThumbnailReference,
  storedThumbnailMimeType,
  type StoredDocumentThumbnail,
} from '@/lib/library/documentThumbnailStore';
import { readLibraryThumbnailRecords } from '@/lib/library/libraryDb';
import { isBoundedLocalLibraryThumbnail } from '@/lib/library/thumbnailSizing';
import type { LibraryDocumentRef } from '@/lib/library/types';
import { photoHasKeptEdits, type ImportUpgradeMatchPair } from './projectImportUpgradeMatch';

/** Both pictures are fitted to a 24 × 24 4-channel (premultiplied RGB + alpha) square. */
export const UPGRADE_VISUAL_PATCH_EDGE = 24;

/** Channels stored per pixel in a visual patch: premultiplied R, G, B and alpha in `[0, 255]`. */
export const UPGRADE_VISUAL_PATCH_CHANNELS = 4;

/** Maximum integer shift (±2 px on 24 × 24 = ±8.3%) to tolerate minor framing shifts. */
export const UPGRADE_VISUAL_MAX_SHIFT = 2;

/**
 * Combined 4-channel structural + colour/alpha similarity floor calibrated against
 * the 27 real locker pairs (lowest true pair 0.9153, median 0.9801, max 0.9906),
 * the known mismatch 64-18-23364BLU_f.jpg (0.4706), and all 702 locker cross-pairs
 * (median 0.6792; 86.3% of different-colour cross-pairs rejected). Leaves +0.3294
 * margin above the mismatch and -0.1153 below the weakest true pair while scoring
 * solid red vs green at 0.0858 and transparent vs opaque white at 0.0000.
 */
export const UPGRADE_VISUAL_SIMILARITY_THRESHOLD = 0.80;

/**
 * Fits an RGBA buffer into an `edge × edge × 4` premultiplied-RGB + alpha patch
 * via bilinear sampling. Scaling RGB by alpha ensures fully transparent pixels
 * carry no undefined RGB noise while preserving transparency as its own channel.
 */
export function rgbaToVisualPatch(
  rgba: Uint8Array | Uint8ClampedArray,
  width: number,
  height: number,
  edge: number = UPGRADE_VISUAL_PATCH_EDGE,
): Float32Array {
  const patch = new Float32Array(edge * edge * UPGRADE_VISUAL_PATCH_CHANNELS);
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

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const a00 = rgba[i00 + 3]!;
      const a10 = rgba[i10 + 3]!;
      const a01 = rgba[i01 + 3]!;
      const a11 = rgba[i11 + 3]!;

      const s00 = (a00 / 255) * w00;
      const s10 = (a10 / 255) * w10;
      const s01 = (a01 / 255) * w01;
      const s11 = (a11 / 255) * w11;

      const outOffset = (y * edge + x) * UPGRADE_VISUAL_PATCH_CHANNELS;
      patch[outOffset] = rgba[i00]! * s00 + rgba[i10]! * s10 + rgba[i01]! * s01 + rgba[i11]! * s11;
      patch[outOffset + 1] = rgba[i00 + 1]! * s00 + rgba[i10 + 1]! * s10 + rgba[i01 + 1]! * s01 + rgba[i11 + 1]! * s11;
      patch[outOffset + 2] = rgba[i00 + 2]! * s00 + rgba[i10 + 2]! * s10 + rgba[i01 + 2]! * s01 + rgba[i11 + 2]! * s11;
      patch[outOffset + 3] = a00 * w00 + a10 * w10 + a01 * w01 + a11 * w11;
    }
  }
  return patch;
}

/**
 * Returns the highest shift-tolerant 4-channel (RGB + alpha) similarity across
 * integer shifts `[-maxShift..maxShift]`, in `[-1, 1]`. Combines joint 4-channel
 * zero-mean normalised cross-correlation (layout and contrast structure) with
 * per-channel RGBA RMSE fidelity so colour swaps and transparency differences
 * cannot score as matches.
 */
export function compareUpgradeVisualPatches(
  a: Float32Array | readonly number[],
  b: Float32Array | readonly number[],
  edge: number = UPGRADE_VISUAL_PATCH_EDGE,
  maxShift: number = UPGRADE_VISUAL_MAX_SHIFT,
): number {
  const expected = edge * edge * UPGRADE_VISUAL_PATCH_CHANNELS;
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

      let sumA0 = 0;
      let sumA1 = 0;
      let sumA2 = 0;
      let sumA3 = 0;
      let sumB0 = 0;
      let sumB1 = 0;
      let sumB2 = 0;
      let sumB3 = 0;
      let sqDiff = 0;
      for (let y = ys0; y < ys1; y += 1) {
        const rowA = y * edge;
        const rowB = (y + dy) * edge + dx;
        for (let x = xs0; x < xs1; x += 1) {
          const ia = (rowA + x) * UPGRADE_VISUAL_PATCH_CHANNELS;
          const ib = (rowB + x) * UPGRADE_VISUAL_PATCH_CHANNELS;
          const a0 = a[ia]!;
          const a1 = a[ia + 1]!;
          const a2 = a[ia + 2]!;
          const a3 = a[ia + 3]!;
          const b0 = b[ib]!;
          const b1 = b[ib + 1]!;
          const b2 = b[ib + 2]!;
          const b3 = b[ib + 3]!;
          sumA0 += a0;
          sumA1 += a1;
          sumA2 += a2;
          sumA3 += a3;
          sumB0 += b0;
          sumB1 += b1;
          sumB2 += b2;
          sumB3 += b3;
          const d0 = a0 - b0;
          const d1 = a1 - b1;
          const d2 = a2 - b2;
          const d3 = a3 - b3;
          sqDiff += d0 * d0 + d1 * d1 + d2 * d2 + d3 * d3;
        }
      }
      const mA0 = sumA0 / count;
      const mA1 = sumA1 / count;
      const mA2 = sumA2 / count;
      const mA3 = sumA3 / count;
      const mB0 = sumB0 / count;
      const mB1 = sumB1 / count;
      const mB2 = sumB2 / count;
      const mB3 = sumB3 / count;

      let numerator = 0;
      let varA = 0;
      let varB = 0;
      for (let y = ys0; y < ys1; y += 1) {
        const rowA = y * edge;
        const rowB = (y + dy) * edge + dx;
        for (let x = xs0; x < xs1; x += 1) {
          const ia = (rowA + x) * UPGRADE_VISUAL_PATCH_CHANNELS;
          const ib = (rowB + x) * UPGRADE_VISUAL_PATCH_CHANNELS;
          const da0 = a[ia]! - mA0;
          const da1 = a[ia + 1]! - mA1;
          const da2 = a[ia + 2]! - mA2;
          const da3 = a[ia + 3]! - mA3;
          const db0 = b[ib]! - mB0;
          const db1 = b[ib + 1]! - mB1;
          const db2 = b[ib + 2]! - mB2;
          const db3 = b[ib + 3]! - mB3;
          numerator += da0 * db0 + da1 * db1 + da2 * db2 + da3 * db3;
          varA += da0 * da0 + da1 * da1 + da2 * da2 + da3 * da3;
          varB += db0 * db0 + db1 * db1 + db2 * db2 + db3 * db3;
        }
      }

      const rmseSim = Math.max(0, 1 - Math.sqrt(sqDiff / (count * UPGRADE_VISUAL_PATCH_CHANNELS)) / 255);
      let structScore: number;
      if (varA < 1e-6 && varB < 1e-6) {
        structScore = rmseSim;
      } else if (varA < 1e-6 || varB < 1e-6) {
        structScore = 0;
      } else {
        structScore = numerator / Math.sqrt(varA * varB);
      }
      const score = structScore > 0 ? structScore * rmseSim : structScore;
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
  return compareUpgradeVisualPatches(a, b, edge) < UPGRADE_VISUAL_SIMILARITY_THRESHOLD;
}

/**
 * How far apart the colors may lie, in steps of 255. In 80 pairs of ADR 2174's walk the same product lay at most 9.8
 * apart, the same picture in another color at least 24.4, with a similarity of up to 0.958.
 */
export const UPGRADE_VISUAL_COLOR_LIMIT = 16;

/** The mean distance of two patches in color alone, so that a brighter or darker shot is not another color. */
export function visualPatchColorDistance(a: Float32Array | readonly number[], b: Float32Array | readonly number[]): number {
  let sum = 0;
  for (let i = 0; i < a.length; i += UPGRADE_VISUAL_PATCH_CHANNELS) {
    const red = a[i]! - b[i]!;
    const green = a[i + 1]! - b[i + 1]!;
    const blue = a[i + 2]! - b[i + 2]!;
    sum += Math.hypot(red - green, (red + green) / 2 - blue);
  }
  return a.length === 0 ? 0 : sum / (a.length / UPGRADE_VISUAL_PATCH_CHANNELS);
}

const look = (a: Float32Array, b: Float32Array): 'alike' | 'other-color' | 'different' =>
  patchesLookDifferent(a, b) ? 'different' : visualPatchColorDistance(a, b) > UPGRADE_VISUAL_COLOR_LIMIT ? 'other-color' : 'alike';

async function decodeThumbnailVisualPatch(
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
  return decodeVisualPatch(new Blob([thumbnail.bytes], { type: storedThumbnailMimeType(thumbnail) }), signal);
}

async function decodeVisualPatch(picture: Blob, signal?: AbortSignal): Promise<Float32Array | null> {
  signal?.throwIfAborted();
  const bitmap = await createImageBitmap(picture, {
    resizeWidth: UPGRADE_VISUAL_PATCH_EDGE,
    resizeHeight: UPGRADE_VISUAL_PATCH_EDGE,
    resizeQuality: 'high',
  });
  try {
    signal?.throwIfAborted();
    const context = new OffscreenCanvas(UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE).getContext('2d', { willReadFrequently: true });
    if (!context) return null;
    // Preserve alpha rather than flattening over white so transparent PNGs stay distinct from opaque white.
    context.clearRect(0, 0, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
    context.drawImage(bitmap, 0, 0, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
    const { data } = context.getImageData(0, 0, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
    return rgbaToVisualPatch(data, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE, UPGRADE_VISUAL_PATCH_EDGE);
  } finally {
    bitmap.close();
  }
}

/**
 * Compares each candidate pair's stored thumbnails on device and returns a map
 * from `existingId` to `true` when the two pictures fall below the similarity
 * threshold, `false` on an explicit visual pass, and omits pairs whose
 * comparison could not run (which callers treat as uncompared and unticked).
 * An edit changes how a photo looks, so an edited one that looks different is compared by its own file, where
 * `readOriginal` gives it; without it, a difference in color alone says nothing and the pair stays uncompared.
 */
export async function compareThumbnailsLookDifferent(
  pairs: readonly Pick<ImportUpgradeMatchPair, 'existingId' | 'incomingId'>[],
  documents: readonly LibraryDocumentRef[],
  signal?: AbortSignal,
  readOriginal?: (ref: LibraryDocumentRef) => Promise<Blob | null>,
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
    const existing = byId.get(pair.existingId);
    const existingThumb = existing?.thumbnail;
    const incomingThumb = byId.get(pair.incomingId)?.thumbnail;
    if (!existingThumb || !incomingThumb) continue;
    try {
      const [existingPatch, incomingPatch] = await Promise.all([
        decodeThumbnailVisualPatch(existingThumb, records.get(existingThumb), signal),
        decodeThumbnailVisualPatch(incomingThumb, records.get(incomingThumb), signal),
      ]);
      if (existingPatch && incomingPatch) {
        let found = look(existingPatch, incomingPatch);
        if (found !== 'alike' && photoHasKeptEdits(existing)) {
          const original = await readOriginal?.(existing).then(file => file && decodeVisualPatch(file, signal)).catch(() => null);
          signal?.throwIfAborted();
          if (original) found = look(original, incomingPatch);
          else if (found === 'other-color') continue;
        }
        results.set(pair.existingId, found !== 'alike');
      }
    } catch (error) {
      if (signal?.aborted) throw error;
    }
  }
  return results;
}
