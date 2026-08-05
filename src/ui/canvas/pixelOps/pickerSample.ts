/**
 * Geometry for the Color Picker's composite readback.
 *
 * The picker averages at most a 5x5 box, but it used to get those texels out of
 * a full-document `readCompositePixelsSrgb` — 256 MB of CPU + VRAM and a
 * pipeline stall at 8k², and an outright failure above ~11,585 px because the
 * readback trips `MAX_RGBA8_BUFFER_BYTES` on documents the app happily creates
 * up to 16,384 px. `Compositor.captureCompositeRectSample` reads exactly one
 * rect instead, so all this module has to do is clamp the sample box to the
 * document and re-express the sample centre in rect-local coordinates.
 *
 * The clamp is deliberately identical to the one `samplePixels` performs
 * internally against the full composite, so the averaged texel set — and
 * therefore the picked colour — is unchanged at every position including the
 * four document corners.
 */

export interface PickerSampleWindow {
  /** Document-space rect to read back; always inside the document. */
  readonly rect: { readonly x: number; readonly y: number; readonly width: number; readonly height: number };
  /** Sample centre expressed inside `rect`. */
  readonly x: number;
  readonly y: number;
}

/**
 * Returns the readback rect and rect-local centre for a picker sample, or
 * `null` when the point falls outside the document (`samplePixels` returns
 * `null` for that case too, so the caller behaves identically).
 */
export function pickerSampleWindow(
  documentWidth: number,
  documentHeight: number,
  x: number,
  y: number,
  sampleSize: number,
): PickerSampleWindow | null {
  if (!Number.isFinite(x) || !Number.isFinite(y)) {
    return null;
  }

  if (!Number.isInteger(documentWidth) || !Number.isInteger(documentHeight) || documentWidth < 1 || documentHeight < 1) {
    return null;
  }

  const centerX = Math.floor(x);
  const centerY = Math.floor(y);

  if (centerX < 0 || centerY < 0 || centerX >= documentWidth || centerY >= documentHeight) {
    return null;
  }

  // Matches `samplePixels`: an even or zero size still samples at least 1 px.
  const radius = Math.floor(Math.max(1, sampleSize) / 2);
  const left = Math.max(0, centerX - radius);
  const top = Math.max(0, centerY - radius);
  const right = Math.min(documentWidth - 1, centerX + radius);
  const bottom = Math.min(documentHeight - 1, centerY + radius);

  return {
    rect: { x: left, y: top, width: right - left + 1, height: bottom - top + 1 },
    x: centerX - left,
    y: centerY - top,
  };
}
