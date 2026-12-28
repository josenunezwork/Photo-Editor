import type { PixelBuffer } from './exportFormats';

/** Blocks whose color is off by more than this many code values, as a root mean square, show it: red letters turn brown. */
const SHOWS = 15;
/** Above ~5 MP, a localized text banner or red sign still spoils the same number of blocks regardless of surrounding photo area. */
const ENOUGH_SPOILED_BLOCKS = 40;

/**
 * True where color at half size, which every WebP below 100 % and most JPEGs have, would show: letters and signs in strong
 * color, hardly ever a photo. Looks at one block of eight by eight pixels in four; one in five hundred (or over forty blocks
 * on a large photo) is enough.
 */
export function losesColorAtHalfSize({ data, width, height }: PixelBuffer): boolean {
  let blocks = 0, spoiled = 0;
  for (let top = 0; top + 8 <= height; top += 16) {
    for (let left = 0; left + 8 <= width; left += 16) {
      let lost = 0;
      for (let y = top; y < top + 8; y += 2) {
        for (let x = left; x < left + 8; x += 2) {
          const a = (y * width + x) * 4, b = a + 4, c = a + width * 4, d = c + 4;
          // Blue and red of YCbCr for the four pixels that would share one color.
          for (const [r, g, bl] of WEIGHTS) {
            const p = data[a]! * r + data[a + 1]! * g + data[a + 2]! * bl, q = data[b]! * r + data[b + 1]! * g + data[b + 2]! * bl;
            const s = data[c]! * r + data[c + 1]! * g + data[c + 2]! * bl, t = data[d]! * r + data[d + 1]! * g + data[d + 2]! * bl;
            const mean = (p + q + s + t) / 4;
            lost += (p - mean) ** 2 + (q - mean) ** 2 + (s - mean) ** 2 + (t - mean) ** 2;
          }
        }
      }
      blocks += 1;
      if (lost > SHOWS * SHOWS * 64) {
        spoiled += 1;
        if (spoiled > ENOUGH_SPOILED_BLOCKS) return true;
      }
    }
  }
  return spoiled * 500 > blocks;
}
const WEIGHTS = [[-0.1687, -0.3313, 0.5], [0.5, -0.4187, -0.0813]] as const;
