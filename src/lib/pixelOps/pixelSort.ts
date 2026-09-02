/**
 * Pixel sorting — the glitch-art technique popularised by Kim Asendorf.
 *
 * Each row (or column) is scanned for contiguous spans of pixels whose luminance
 * falls inside a threshold band; the pixels in each span are then sorted by
 * luminance. Pixels outside the band act as anchors, so bright/dark structure is
 * preserved while mid-tones "melt" into smooth luminance streaks — the signature
 * pixel-sort look. Whole pixels (RGBA together) move, so colour and alpha travel
 * with their luminance. Pure, deterministic, no GPU.
 */

export interface PixelSortImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface PixelSortOptions {
  /** Sort within rows ('horizontal') or columns ('vertical'). Default 'horizontal'. */
  direction?: 'horizontal' | 'vertical';
  /** Lower luma bound (0..255) of the sortable band. Default 60. */
  low?: number;
  /** Upper luma bound (0..255) of the sortable band. Default 200. */
  high?: number;
  /** Sort ascending (dark→bright) or descending. Default true. */
  ascending?: boolean;
}

function luma(r: number, g: number, b: number): number {
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}

/** Sort the sortable spans along one line (a list of pixel offsets) in place. */
function sortLine(
  data: Uint8ClampedArray,
  offsets: Int32Array,
  low: number,
  high: number,
  ascending: boolean,
): void {
  const inBand = (o: number): boolean => {
    const y = luma(data[o * 4], data[o * 4 + 1], data[o * 4 + 2]);
    return y >= low && y <= high;
  };

  let i = 0;
  const len = offsets.length;
  while (i < len) {
    while (i < len && !inBand(offsets[i])) i += 1;
    const start = i;
    while (i < len && inBand(offsets[i])) i += 1;
    const spanLen = i - start;
    if (spanLen > 1) {
      // Gather the span's pixels with their luma, sort, write back into the
      // same offset positions in sorted order.
      const pixels = new Array<[number, number, number, number, number]>(spanLen);
      for (let k = 0; k < spanLen; k += 1) {
        const o = offsets[start + k];
        const r = data[o * 4];
        const g = data[o * 4 + 1];
        const b = data[o * 4 + 2];
        const a = data[o * 4 + 3];
        pixels[k] = [luma(r, g, b), r, g, b, a];
      }
      pixels.sort((p, q) => (ascending ? p[0] - q[0] : q[0] - p[0]));
      for (let k = 0; k < spanLen; k += 1) {
        const o = offsets[start + k];
        const p = pixels[k];
        data[o * 4] = p[1];
        data[o * 4 + 1] = p[2];
        data[o * 4 + 2] = p[3];
        data[o * 4 + 3] = p[4];
      }
    }
  }
}

/**
 * Apply pixel sorting. Returns a new image; the input is not mutated.
 */
export function pixelSort(img: PixelSortImage, options: PixelSortOptions = {}): PixelSortImage {
  const { width, height, data } = img;
  const out: PixelSortImage = { width, height, data: new Uint8ClampedArray(data) };
  if (width < 1 || height < 1) return out;

  const direction = options.direction ?? 'horizontal';
  let low = options.low ?? 60;
  let high = options.high ?? 200;
  if (low > high) [low, high] = [high, low];
  const ascending = options.ascending ?? true;

  if (direction === 'horizontal') {
    const offsets = new Int32Array(width);
    for (let y = 0; y < height; y += 1) {
      const base = y * width;
      for (let x = 0; x < width; x += 1) offsets[x] = base + x;
      sortLine(out.data, offsets, low, high, ascending);
    }
  } else {
    const offsets = new Int32Array(height);
    for (let x = 0; x < width; x += 1) {
      for (let y = 0; y < height; y += 1) offsets[y] = y * width + x;
      sortLine(out.data, offsets, low, high, ascending);
    }
  }

  return out;
}
