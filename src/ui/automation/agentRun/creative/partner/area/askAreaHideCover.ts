/**
 * A Point mark follows colour, so on a number plate it takes the plate's paper and leaves out the letters, and a
 * letter that touches the plate's edge is not even enclosed. For a request that should hide the thing (pixelate,
 * censor, a blur that hides), the mark is widened to cover the picked region's whole extent: its bounding box,
 * filled, plus a margin of a tenth of the box's short side (at least 2 px), clipped to the photo. Brush marks,
 * editor selections and every other request keep the mark exactly as picked.
 */
const pointPicked = new WeakSet<Float32Array>();
const covered = new WeakMap<Float32Array, Float32Array>();

/** Records that `mask` came from a Point pick (and not from a brush stroke or a selection). */
export function noteAskAreaPointPick(mask: Float32Array): Float32Array {
  pointPicked.add(mask);
  return mask;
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
