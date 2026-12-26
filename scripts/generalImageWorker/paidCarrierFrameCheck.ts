import { ImageServiceFailure } from './imageServiceFailure';

/** JPEG rounding a reply of one tone may show, and the step past which a photo's pixel is another tone than the reply's. */
const ONE_TONE_MAX_STEP = 8, OTHER_TONE_MIN_STEP = 24;

/** Whether a reply holds no picture: one flat tone all over, while most of the photo outside the asked area is another. */
export function isBlankReply(candidate: Uint8Array, photo: Uint8Array, mask: Uint8Array | null, pixels: number): boolean {
  const step = (data: Uint8Array, at: number) =>
    Math.max(Math.abs(data[at]! - candidate[0]!), Math.abs(data[at + 1]! - candidate[1]!), Math.abs(data[at + 2]! - candidate[2]!));
  let outside = 0, other = 0;
  for (let i = 0; i < pixels; i++) {
    if (step(candidate, i * 4) > ONE_TONE_MAX_STEP) return false;
    if (mask?.[i * 4 + 3]) continue;
    outside++;
    if (step(photo, i * 4) > OTHER_TONE_MIN_STEP) other++;
  }
  return other > outside / 2;
}

/** Reject missing source coverage and two-colour neutral checker patterns along any source-frame edge before alpha restoration. */
export function assertSourceFrame(candidate: Uint8Array, source: Uint8Array, width: number, height: number, geometry: Readonly<{ width: number; x: number; y: number }>): void {
  const pixel = (x: number, y: number) => ((y + geometry.y) * geometry.width + x + geometry.x) * 4;
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) {
    if (source[(y * width + x) * 4 + 3] === 255 && candidate[pixel(x, y) + 3] !== 255) throw new ImageServiceFailure('invalid', 'sent', 'The image result left transparent gaps inside the photograph.');
  }
  if (width >= 32 && height >= 32) {
    const uniformPair = (horizontal: boolean): boolean => {
      const length = horizontal ? width : height, extent = horizontal ? height : width;
      const first = pixel(0, 0);
      let sourceDifference = 0;
      for (let side = 0; side < 2; side++) for (let inset = 0; inset < 2; inset++) for (let i = 0; i < length; i++) {
        const across = side ? extent - 1 - inset : inset, x = horizontal ? i : across, y = horizontal ? across : i;
        const at = pixel(x, y), original = (y * width + x) * 4;
        for (let c = 0; c < 3; c++) {
          if (Math.abs(candidate[at + c]! - candidate[first + c]!) > 1) return false;
          sourceDifference += Math.abs(source[original + c]! - candidate[at + c]!);
        }
      }
      if (sourceDifference / (length * 12) <= 8) return false;
      // A bar ends at a full-width discontinuity; a plain backdrop ends first at the object's silhouette.
      for (let inset = 2; inset < Math.min(256, extent / 4); inset++) {
        for (let side = 0; side < 2; side++) {
          const across = side ? extent - 1 - inset : inset;
          let changed = 0;
          for (let i = 0; i < length; i++) {
            const at = horizontal ? pixel(i, across) : pixel(across, i);
            if (Math.max(Math.abs(candidate[at]! - candidate[first]!), Math.abs(candidate[at + 1]! - candidate[first + 1]!), Math.abs(candidate[at + 2]! - candidate[first + 2]!)) > 4) changed++;
          }
          if (changed) return changed > length * 0.8;
        }
      }
      return false;
    };
    if (uniformPair(true) || uniformPair(false)) throw new ImageServiceFailure('invalid', 'sent', 'The image result contains letterboxing inside the photograph.');
  }
  const checkerLine = (length: number, readCandidate: (i: number) => number, readSource: (i: number) => number): boolean => {
    let neutral = 0, transitions = 0, previous = -1, sourceDifference = 0;
    const levels = new Map<number, number>();
    for (let i = 0; i < length; i++) {
      const at = readCandidate(i), orig = readSource(i);
      const r = candidate[at]!, g = candidate[at + 1]!, b = candidate[at + 2]!;
      sourceDifference += Math.abs(source[orig]! - r) + Math.abs(source[orig + 1]! - g) + Math.abs(source[orig + 2]! - b);
      if (Math.max(r, g, b) - Math.min(r, g, b) > 3 || r < 100) { previous = -1; continue; }
      neutral++;
      const level = Math.round((r + g + b) / 3 / 4);
      levels.set(level, (levels.get(level) ?? 0) + 1);
      if (previous >= 0 && Math.abs(previous - level) >= 2) transitions++;
      previous = level;
    }
    // Never reject genuine two-tone neutral source texture (e.g. metal locker vents/seams) that matches the input frame.
    if (sourceDifference / (length * 3) <= 8) return false;
    const peaks = [...levels.entries()].sort((a, b) => b[1] - a[1]);
    return neutral > length * 0.85 && transitions >= 4 && transitions < length / 2
      && peaks.length >= 2 && peaks[0]![1] + peaks[1]![1] > length * 0.8 && Math.abs(peaks[0]![0] - peaks[1]![0]) >= 2;
  };
  // Check several inset lines too: a provider can bake an opaque checker inside its own white outer frame.
  const depth = Math.min(32, Math.max(1, Math.floor(Math.min(width, height) * 0.03)));
  for (let inset = 0; inset < depth; inset++) {
    if (checkerLine(width, x => pixel(x, inset), x => (inset * width + x) * 4)
      || checkerLine(width, x => pixel(x, height - 1 - inset), x => ((height - 1 - inset) * width + x) * 4)
      || checkerLine(height, y => pixel(inset, y), y => (y * width + inset) * 4)
      || checkerLine(height, y => pixel(width - 1 - inset, y), y => (y * width + width - 1 - inset) * 4)) {
      throw new ImageServiceFailure('invalid', 'sent', 'The image result contains a checkerboard border inside the photograph.');
    }
  }
}
