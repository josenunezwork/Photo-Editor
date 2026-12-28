/** A mask is RGBA8 on the card and nearly always (v, v, v, 255) in every pixel: the recovery copy keeps v alone, exactly. */

/** Pixels scanned between clock checks (about 1 ms of work). */
const SCAN_CHUNK_PIXELS = 1 << 20;

/** Writes the gray value of `rgba[start..end)` (pixels) into `target`; false at the first pixel that is not (v, v, v, 255). */
function writeExactGray(rgba: Uint8Array, target: Uint8Array, start: number, end: number): boolean {
  for (let pixel = start, at = start * 4; pixel < end; pixel += 1, at += 4) {
    const value = rgba[at]!;
    if (rgba[at + 1] !== value || rgba[at + 2] !== value || rgba[at + 3] !== 255) return false;
    target[pixel] = value;
  }
  return true;
}

/** The gray values of `rgba` when every pixel is exactly (v, v, v, 255); otherwise null. */
export function exactGray(rgba: Uint8Array): Uint8Array | null {
  const gray = new Uint8Array(rgba.length / 4);
  return writeExactGray(rgba, gray, 0, gray.length) ? gray : null;
}

/** As {@link exactGray}, yielding to the event loop every few milliseconds. */
export async function exactGrayAsync(rgba: Uint8Array, signal?: AbortSignal): Promise<Uint8Array | null> {
  const gray = new Uint8Array(rgba.length / 4);
  let sliceStart = performance.now();
  for (let start = 0; start < gray.length; start += SCAN_CHUNK_PIXELS) {
    const end = Math.min(gray.length, start + SCAN_CHUNK_PIXELS);
    if (!writeExactGray(rgba, gray, start, end)) return null;
    if (end < gray.length && performance.now() - sliceStart >= 3.5) {
      await new Promise<void>(resolve => setTimeout(resolve, 0));
      if (signal?.aborted) throw new Error('Raw texture capture aborted.');
      sliceStart = performance.now();
    }
  }
  return gray;
}

/** Gray values -> the RGBA8 pixels they stand for (the inverse of {@link exactGray}). */
export function expandGrayToRgba(gray: Uint8Array): Uint8Array {
  const rgba = new Uint8Array(gray.length * 4);
  for (let pixel = 0, at = 0; pixel < gray.length; pixel += 1, at += 4) {
    rgba[at] = rgba[at + 1] = rgba[at + 2] = gray[pixel]!;
    rgba[at + 3] = 255;
  }
  return rgba;
}
