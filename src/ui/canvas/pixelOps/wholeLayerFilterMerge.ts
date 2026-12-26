import type { SelectionEditCoverage } from './coverage';

/** Writes `filtered` into `original` (RGBA, straight alpha) as far as the selection covers it. Returns `original`. */
export function mergeInsideSelection(
  original: Uint8ClampedArray,
  filtered: Uint8ClampedArray,
  width: number,
  coverage: SelectionEditCoverage,
): Uint8ClampedArray {
  const { rect, bytes } = coverage;
  for (let y = 0; y < rect.h; y += 1) {
    const start = ((rect.y + y) * width + rect.x) * 4;
    if (!bytes) {
      original.set(filtered.subarray(start, start + rect.w * 4), start);
      continue;
    }
    for (let x = 0; x < rect.w; x += 1) {
      const share = bytes[y * rect.w + x]! / 255;
      if (share === 0) continue;
      const at = start + x * 4;
      const before = original[at + 3]! * (1 - share), after = filtered[at + 3]! * share;
      const alpha = before + after;
      // Colour is weighted by alpha, so a see-through pixel's hidden colour cannot bleed into the blend.
      const mix = alpha > 0 ? after / alpha : share;
      for (let channel = 0; channel < 3; channel += 1) {
        original[at + channel] = original[at + channel]! * (1 - mix) + filtered[at + channel]! * mix;
      }
      original[at + 3] = alpha;
    }
  }
  return original;
}

/** Lock Transparent Pixels: restores every alpha byte from `original` and keeps `alpha === 0` pixels' RGBA untouched. */
export function enforceLockedTransparency(
  original: Uint8ClampedArray,
  output: Uint8ClampedArray,
  start = 0,
  end = output.length,
): void {
  for (let i = start; i < end; i += 4) {
    const a = original[i + 3]!;
    if (a === 0) {
      output[i] = original[i]!;
      output[i + 1] = original[i + 1]!;
      output[i + 2] = original[i + 2]!;
      output[i + 3] = 0;
    } else {
      output[i + 3] = a;
    }
  }
}
