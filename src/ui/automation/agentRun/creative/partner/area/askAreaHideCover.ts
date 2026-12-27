/**
 * A Point mark follows colour, so on a number plate it takes the plate's paper and leaves out the letters, and a
 * letter that touches the plate's edge is not even enclosed. For a request that should hide the thing (pixelate,
 * censor, a blur that hides), the mark is widened to cover the picked region's whole extent: its bounding box,
 * filled, plus a margin of a tenth of the box's short side (at least 2 px), clipped to the photo. Brush marks,
 * editor selections and every other request keep the mark exactly as picked.
 */
import { useSyncExternalStore } from 'react';

const pointPicked = new WeakSet<Float32Array>();
/** Where the person clicked to make a Point pick, in the photo's pixels: Recolor takes the garment at each place. */
const pickPoints = new WeakMap<Float32Array, readonly Readonly<{ x: number; y: number }>[]>();
const covered = new WeakMap<Float32Array, Float32Array>();
/** Point picks whose latest request edited the cover rather than the pick, so the canvas shows what was edited. */
const editedAsCover = new WeakSet<Float32Array>();
const editedListeners = new Set<() => void>();
let editedVersion = 0;

/** Records that `mask` came from a Point pick (and not from a brush stroke or a selection). */
export function noteAskAreaPointPick(mask: Float32Array, points: readonly Readonly<{ x: number; y: number }>[] = []): Float32Array {
  pointPicked.add(mask);
  pickPoints.set(mask, points);
  return mask;
}

export function askAreaPickPoints(mask: Float32Array | null | undefined): readonly Readonly<{ x: number; y: number }>[] {
  return (mask && pickPoints.get(mask)) ?? [];
}

export function isAskAreaPointPick(mask: Float32Array | null | undefined): boolean {
  return mask != null && pointPicked.has(mask);
}

/**
 * The picked region's filled bounding box plus its margin, as a coverage mask the same size as `mask`; the
 * original coverage is kept where it is higher. The same input returns the same array, so a cached region for
 * this mark is reused across requests. Null when the mask covers nothing.
 */
export function askAreaHideCoverMask(mask: Float32Array, width: number, height: number): Float32Array | null {
  if (width < 1 || height < 1 || mask.length !== width * height) return null;
  const cached = covered.get(mask);
  if (cached) return cached;
  let left = width, top = height, right = -1, bottom = -1;
  for (let y = 0; y < height; y += 1) {
    const row = y * width;
    for (let x = 0; x < width; x += 1) {
      if (mask[row + x]! < 0.5) continue;
      if (x < left) left = x;
      if (x > right) right = x;
      if (y < top) top = y;
      if (y > bottom) bottom = y;
    }
  }
  if (right < 0) return null;
  const margin = Math.max(2, Math.round(Math.min(right - left + 1, bottom - top + 1) * 0.1));
  const x0 = Math.max(0, left - margin), x1 = Math.min(width - 1, right + margin);
  const y0 = Math.max(0, top - margin), y1 = Math.min(height - 1, bottom + margin);
  const out = mask.slice();
  for (let y = y0; y <= y1; y += 1) out.fill(1, y * width + x0, y * width + x1 + 1);
  covered.set(mask, out);
  return out;
}

/**
 * Records which coverage the latest request on Point pick `mask` edits: its hide cover (`cover` true) or the pick
 * itself. The canvas outline and wash follow it, so after a hide request they show the area that changed.
 */
export function noteAskAreaPointEdit(mask: Float32Array, cover: boolean): void {
  if (editedAsCover.has(mask) === cover) return;
  if (cover) editedAsCover.add(mask); else editedAsCover.delete(mask);
  editedVersion += 1;
  for (const listener of editedListeners) listener();
}

function subscribeEdited(listener: () => void): () => void {
  editedListeners.add(listener);
  return () => editedListeners.delete(listener);
}

/** The coverage the canvas shows for an Ask area: the hide cover once a request edited it, otherwise `mask`. */
export function useAskAreaShownMask(mask: Float32Array | null, width: number, height: number): Float32Array | null {
  useSyncExternalStore(subscribeEdited, () => editedVersion);
  if (!mask || !editedAsCover.has(mask)) return mask;
  return askAreaHideCoverMask(mask, width, height) ?? mask;
}
