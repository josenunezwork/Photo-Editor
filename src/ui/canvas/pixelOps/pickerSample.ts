/**
 * Geometry for the Color Picker's bounded readbacks.
 *
 * The picker averages at most a 5x5 box, but it used to get those texels out of
 * a full readback — 256 MB of CPU + VRAM and a pipeline stall at 8k², and an
 * outright failure above ~11,585 px because the readback trips
 * `MAX_RGBA8_BUFFER_BYTES` on documents the app happily creates up to
 * 16,384 px. Both picker branches now read exactly one rect instead
 * (`Compositor.captureCompositeRectSample` with Sample Merged on,
 * `Compositor.readLayerRegionPixelsSrgb` with it off), so all this module has
 * to do is clamp the sample box to the surface being read and re-express the
 * sample centre in rect-local coordinates.
 *
 * It is deliberately generic over the surface's dimensions: the merged branch
 * passes the document's, and the layer branch passes the active layer's
 * canonical SOURCE size, because that — not the displayed size — is the space
 * `documentToSourcePoint` and the layer texture both live in.
 *
 * The clamp is deliberately identical to the one `samplePixels` performs
 * internally against a full readback, so the averaged texel set — and
 * therefore the picked colour — is unchanged at every position including the
 * four corners.
 */

/** A fully see-through sample has no colour to pick: its channels are whatever was left behind. */
export function pickableColor<T extends { readonly a: number }>(color: T): T | null {
  return color.a > 0 ? color : null;
}

export interface PickerSampleWindow {
  /** Surface-space rect to read back; always inside the sampled surface. */
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Sample centre expressed inside `rect`. */
  readonly x: number;
  readonly y: number;
}

/**
 * Returns the readback rect and rect-local centre for a picker sample, or
 * `null` when the point falls outside the sampled surface (`samplePixels`
 * returns `null` for that case too, so the caller behaves identically).
 *
 * `surfaceWidth`/`surfaceHeight` are the dimensions of the buffer the caller
 * will read: the document for a merged sample, the active layer's canonical
 * source size for a layer sample.
 */
export function pickerSampleWindow(
  surfaceWidth: number,
  surfaceHeight: number,
  x: number,
  y: number,
  sampleSize: number,
): PickerSampleWindow | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  if (!Number.isInteger(surfaceWidth) || !Number.isInteger(surfaceHeight) || surfaceWidth < 1 || surfaceHeight < 1) {
    return null;
  }

  const centerX = Math.floor(x);
  const centerY = Math.floor(y);

  if (centerX < 0 || centerY < 0 || centerX >= surfaceWidth || centerY >= surfaceHeight) {
    return null;
  }

  // Matches `samplePixels`: an even or zero size still samples at least 1 px.
  const radius = Math.floor(Math.max(1, sampleSize) / 2);
  const left = Math.max(0, centerX - radius);
  const top = Math.max(0, centerY - radius);
  const right = Math.min(surfaceWidth - 1, centerX + radius);
  const bottom = Math.min(surfaceHeight - 1, centerY + radius);

  return {
    rect: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
    x: centerX - left,
    y: centerY - top,
  };
}
