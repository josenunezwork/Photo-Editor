interface PlainBackdropSample {
  readonly w: number;
  readonly h: number;
  /** Maps a sample cell to its source pixel index. */
  readonly sourceIndex: Uint32Array;
  readonly stands: (cell: number) => boolean;
}

/**
 * Samples the photo at most 384 px on a side and reports whether its frame border is one plain backdrop
 * (85% of border cells within a few levels of the border's median colour); null on a busy scene.
 */
export function samplePlainBackdrop(rgba: Uint8Array, width: number, height: number): PlainBackdropSample | null {
  const scale = Math.min(1, 384 / Math.max(width, height));
  const w = Math.max(1, Math.round(width * scale)), h = Math.max(1, Math.round(height * scale));
  if (w < 8 || h < 8) return null;
  const sourceIndex = new Uint32Array(w * h);
  for (let y = 0; y < h; y += 1) {
    const sy = Math.min(height - 1, Math.floor((y + 0.5) * height / h));
    for (let x = 0; x < w; x += 1) {
      sourceIndex[y * w + x] = sy * width + Math.min(width - 1, Math.floor((x + 0.5) * width / w));
    }
  }
  const border: number[] = [];
  for (let x = 0; x < w; x += 1) border.push(x, (h - 1) * w + x);
  for (let y = 1; y < h - 1; y += 1) border.push(y * w, y * w + w - 1);
  const median = [0, 1, 2].map((c) => {
    const values = border.map((i) => rgba[sourceIndex[i]! * 4 + c]!).sort((a, b) => a - b);
    return values[Math.floor(values.length / 2)]!;
  });
  const TOLERANCE = 28;
  const stands = (cell: number): boolean => {
    const o = sourceIndex[cell]! * 4;
    return Math.max(
      Math.abs(rgba[o]! - median[0]!),
      Math.abs(rgba[o + 1]! - median[1]!),
      Math.abs(rgba[o + 2]! - median[2]!),
    ) > TOLERANCE;
  };
  let plainBorder = 0;
  for (const i of border) if (!stands(i)) plainBorder += 1;
  return plainBorder >= border.length * 0.85 ? { w, h, sourceIndex, stands } : null;
}

/**
 * On a plain backdrop, returns the share of the product-coloured blob touching the mask that the mask
 * actually covers. A click can make the solver keep only a vivid label of a pale product; the pale rest
 * still stands out from the backdrop and joins the same blob, so the share drops well below one.
 * Returns null on a busy scene, where the flood would cover the scene.
 */
export function guidedMaskSubjectShare(
  rgba: Uint8Array,
  width: number,
  height: number,
  alpha: Uint8Array,
): number | null {
  const sample = samplePlainBackdrop(rgba, width, height);
  if (!sample) return null;
  const { w, h, sourceIndex, stands } = sample;
  const seen = new Uint8Array(w * h);
  const stack: number[] = [];
  let maskArea = 0;
  for (let i = 0; i < w * h; i += 1) {
    if (alpha[sourceIndex[i]!]! >= 128) { maskArea += 1; seen[i] = 1; stack.push(i); }
  }
  if (maskArea === 0) return null;
  let blobArea = maskArea;
  while (stack.length > 0) {
    const i = stack.pop()!;
    const x = i % w, y = (i - x) / w;
    const next = [x > 0 ? i - 1 : -1, x < w - 1 ? i + 1 : -1, y > 0 ? i - w : -1, y < h - 1 ? i + w : -1];
    for (const n of next) {
      if (n < 0 || seen[n] || !stands(n)) continue;
      seen[n] = 1;
      blobArea += 1;
      stack.push(n);
    }
  }
  return maskArea / blobArea;
}
