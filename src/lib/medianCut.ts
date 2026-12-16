/**
 * Median-cut colour quantization — the classic adaptive-palette algorithm
 * (Heckbert, "Color Image Quantization for Frame Buffer Display", SIGGRAPH 1982),
 * the method GIF encoders use to pick an N-colour palette.
 *
 * Colours are bucketed into a 15-bit (5-bit/channel) histogram, then the RGB
 * colour cube is recursively split: the box with the widest channel range is
 * sorted on that channel and cut at the count-weighted median, until N boxes
 * remain. Each box's count-weighted average becomes a palette entry, and every
 * pixel is mapped to its box's colour — yielding a posterized, retro look driven
 * by the image's actual colour distribution rather than per-channel levels.
 * Pure, deterministic, no GPU.
 */

export interface QuantizeImage {
  width: number;
  height: number;
  data: Uint8ClampedArray;
}

export interface QuantizeOptions {
  /** Target palette size (clamped 2..256). Default 16. */
  colors?: number;
}

interface Bucket {
  key: number; // 15-bit packed quantized colour
  r: number; // count-weighted average channels (0..255)
  g: number;
  b: number;
  count: number;
}

interface Box {
  buckets: Bucket[];
  count: number;
}

const KEY_SPACE = 32768;

function buildBuckets(data: Uint8ClampedArray, count: number): Bucket[] {
  // Flat typed-array histogram; the first-seen key list reproduces the old Map's
  // insertion order so box order (and therefore the palette) is unchanged.
  const sumR = new Float64Array(KEY_SPACE);
  const sumG = new Float64Array(KEY_SPACE);
  const sumB = new Float64Array(KEY_SPACE);
  const counts = new Uint32Array(KEY_SPACE);
  const order = new Uint16Array(KEY_SPACE);
  let distinct = 0;
  for (let i = 0, o = 0; i < count; i += 1, o += 4) {
    if (data[o + 3] === 0) continue; // skip fully transparent
    const r = data[o];
    const g = data[o + 1];
    const b = data[o + 2];
    const key = ((r >> 3) << 10) | ((g >> 3) << 5) | (b >> 3);
    if (counts[key] === 0) {
      order[distinct] = key;
      distinct += 1;
    }
    counts[key] += 1;
    sumR[key] += r;
    sumG[key] += g;
    sumB[key] += b;
  }
  const buckets: Bucket[] = [];
  for (let i = 0; i < distinct; i += 1) {
    const key = order[i];
    const c = counts[key];
    buckets.push({ key, r: sumR[key] / c, g: sumG[key] / c, b: sumB[key] / c, count: c });
  }
  return buckets;
}

function boxOf(buckets: Bucket[]): Box {
  let count = 0;
  for (const b of buckets) count += b.count;
  return { buckets, count };
}

/** Longest channel range of a box: returns [channel, range]. */
function widestChannel(box: Box): [number, number] {
  let minR = Infinity;
  let maxR = -Infinity;
  let minG = Infinity;
  let maxG = -Infinity;
  let minB = Infinity;
  let maxB = -Infinity;
  for (const e of box.buckets) {
    if (e.r < minR) minR = e.r;
    if (e.r > maxR) maxR = e.r;
    if (e.g < minG) minG = e.g;
    if (e.g > maxG) maxG = e.g;
    if (e.b < minB) minB = e.b;
    if (e.b > maxB) maxB = e.b;
  }
  const rangeR = maxR - minR;
  const rangeG = maxG - minG;
  const rangeB = maxB - minB;
  if (rangeR >= rangeG && rangeR >= rangeB) return [0, rangeR];
  if (rangeG >= rangeB) return [1, rangeG];
  return [2, rangeB];
}

/**
 * Quantize an image to an adaptive palette. Returns the quantized image and the
 * palette. Input is not mutated; alpha is preserved.
 */
export function medianCut(img: QuantizeImage, options: QuantizeOptions = {}): { image: QuantizeImage; palette: Array<[number, number, number]> } {
  const { width, height, data } = img;
  const n = width * height;
  const { palette, boxes } = buildPalette(data, n, options);
  const out: QuantizeImage = { width, height, data: new Uint8ClampedArray(data) };
  if (boxes.length === 0) return { image: out, palette: [] };

  // Per-key palette LUTs (every opaque pixel's key belongs to exactly one box).
  const lutR = new Uint8Array(KEY_SPACE);
  const lutG = new Uint8Array(KEY_SPACE);
  const lutB = new Uint8Array(KEY_SPACE);
  boxes.forEach((box, paletteIndex) => {
    const [r, g, b] = palette[paletteIndex];
    for (const e of box.buckets) {
      lutR[e.key] = r;
      lutG[e.key] = g;
      lutB[e.key] = b;
    }
  });

  // Map pixels through the palette (transparent pixels keep their original RGB).
  const od = out.data;
  for (let i = 0, o = 0; i < n; i += 1, o += 4) {
    if (data[o + 3] === 0) continue;
    const key = ((data[o] >> 3) << 10) | ((data[o + 1] >> 3) << 5) | (data[o + 2] >> 3);
    od[o] = lutR[key];
    od[o + 1] = lutG[key];
    od[o + 2] = lutB[key];
  }

  return { image: out, palette };
}

/** Palette only: same palette as medianCut(...).palette without the output image or remap. */
export function medianCutPalette(img: QuantizeImage, options: QuantizeOptions = {}): Array<[number, number, number]> {
  return buildPalette(img.data, img.width * img.height, options).palette;
}

function buildPalette(
  data: Uint8ClampedArray,
  n: number,
  options: QuantizeOptions,
): { palette: Array<[number, number, number]>; boxes: Box[] } {
  const colors = Math.max(2, Math.min(256, Math.floor(options.colors ?? 16)));
  const buckets = buildBuckets(data, n);
  if (buckets.length === 0) return { palette: [], boxes: [] };

  // Recursive median-cut: split the widest box until we reach `colors` boxes.
  const boxes: Box[] = [boxOf(buckets)];
  while (boxes.length < colors) {
    // Choose the splittable box (>1 bucket) with the widest channel range.
    let target = -1;
    let bestRange = -1;
    for (let i = 0; i < boxes.length; i += 1) {
      if (boxes[i].buckets.length < 2) continue;
      const [, range] = widestChannel(boxes[i]);
      if (range > bestRange) {
        bestRange = range;
        target = i;
      }
    }
    if (target < 0) break; // nothing left to split

    const box = boxes[target];
    const [channel] = widestChannel(box);
    const sorted = box.buckets
      .slice()
      .sort((p, q) => (channel === 0 ? p.r - q.r : channel === 1 ? p.g - q.g : p.b - q.b));

    // Split at the count-weighted median.
    const half = box.count / 2;
    let acc = 0;
    let splitIndex = 0;
    for (let i = 0; i < sorted.length; i += 1) {
      acc += sorted[i].count;
      if (acc >= half) {
        splitIndex = i + 1;
        break;
      }
    }
    // Guarantee both halves are non-empty.
    if (splitIndex <= 0) splitIndex = 1;
    if (splitIndex >= sorted.length) splitIndex = sorted.length - 1;

    const left = boxOf(sorted.slice(0, splitIndex));
    const right = boxOf(sorted.slice(splitIndex));
    boxes.splice(target, 1, left, right);
  }

  // Palette = count-weighted average per box.
  const palette: Array<[number, number, number]> = [];
  for (const box of boxes) {
    let sr = 0;
    let sg = 0;
    let sb = 0;
    let c = 0;
    for (const e of box.buckets) {
      sr += e.r * e.count;
      sg += e.g * e.count;
      sb += e.b * e.count;
      c += e.count;
    }
    const safe = c > 0 ? c : 1;
    palette.push([Math.round(sr / safe), Math.round(sg / safe), Math.round(sb / safe)]);
  }
  return { palette, boxes };
}
