import { multiplyHomography } from '@/lib/align/featureMatch';
import { alignPhotoPair, IDENTITY_HOMOGRAPHY, maxCornerDisplacement, warpRgbaHomography } from '@/lib/align/photoAlign';
import type { Homography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

/** The longer side of the pictures the steps are read from. */
export const PAIR_READ_EDGE = 256;
/** Side of the squares in which the drawing of both pictures is compared, in pixels of the small picture. */
const SQUARE = 9;

export interface PairLaidOver {
  readonly width: number;
  readonly height: number;
  /** Both pictures small, pixel on pixel; the after is clear where it shows nothing of the before. */
  readonly before: RgbaImage;
  readonly after: RgbaImage;
  /** 0..1 a pixel: how far the same things are drawn in both. 0.5 where neither shows any drawing. */
  readonly sameDrawing: Float32Array;
  /** The after shows less than the whole photo, or shows it turned. */
  readonly cropped: boolean;
  readonly turnedDegrees: number;
}

/** Averages over whole pixels, which also takes the blocks out of a JPEG. */
export function shrinkTo(image: RgbaImage, width: number, height: number): RgbaImage {
  const { data, width: w, height: h } = image, out = new Uint8ClampedArray(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    const top = Math.floor(y * h / height), bottom = Math.max(top + 1, Math.floor((y + 1) * h / height));
    for (let x = 0; x < width; x += 1) {
      const left = Math.floor(x * w / width), right = Math.max(left + 1, Math.floor((x + 1) * w / width));
      let r = 0, g = 0, b = 0, seen = 0;
      const all = (bottom - top) * (right - left);
      for (let v = top; v < bottom; v += 1) for (let p = (v * w + left) * 4, end = (v * w + right) * 4; p < end; p += 4) {
        if (data[p + 3]! < 250) continue;
        r += data[p]!; g += data[p + 1]!; b += data[p + 2]!; seen += 1;
      }
      // Half a pixel of the edge of a turned picture is no color of it.
      if (seen < all) continue;
      const at = (y * width + x) * 4;
      out[at] = r / seen; out[at + 1] = g / seen; out[at + 2] = b / seen; out[at + 3] = 255;
    }
  }
  return { width, height, data: out };
}

const lumaOf = ({ data }: RgbaImage): Float32Array => Float32Array.from({ length: data.length / 4 }, (_, i) =>
  0.299 * data[i * 4]! + 0.587 * data[i * 4 + 1]! + 0.114 * data[i * 4 + 2]!);

/** Sums over every square round a pixel, by running totals. */
function squareSums(values: Float32Array, width: number, height: number): Float32Array {
  const totals = new Float64Array((width + 1) * (height + 1)), out = new Float32Array(values.length), reach = SQUARE >> 1;
  for (let y = 0; y < height; y += 1) {
    let row = 0;
    for (let x = 0; x < width; x += 1) {
      row += values[y * width + x]!;
      totals[(y + 1) * (width + 1) + x + 1] = totals[y * (width + 1) + x + 1]! + row;
    }
  }
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const l = Math.max(0, x - reach), r = Math.min(width, x + reach + 1), t = Math.max(0, y - reach) * (width + 1), b = Math.min(height, y + reach + 1) * (width + 1);
    out[y * width + x] = totals[b + r]! - totals[b + l]! - totals[t + r]! + totals[t + l]!;
  }
  return out;
}

const smooth = (from: number, to: number, value: number): number => {
  const t = Math.min(1, Math.max(0, (value - from) / (to - from)));
  return t * t * (3 - 2 * t);
};

/** An edit of light and color keeps the drawing in every small square; a thing taken away or put there does not. */
function readSameDrawing(before: RgbaImage, after: RgbaImage): Float32Array {
  const { width, height } = before, a = lumaOf(before), b = lumaOf(after), size = a.length;
  const seen = Float32Array.from({ length: size }, (_, i) => (after.data[i * 4 + 3] ? 1 : 0));
  const sums = (value: (i: number) => number) => squareSums(Float32Array.from({ length: size }, (_, i) => (seen[i] ? value(i) : 0)), width, height);
  const n = squareSums(seen, width, height), sa = sums(i => a[i]!), sb = sums(i => b[i]!);
  const saa = sums(i => a[i]! ** 2), sbb = sums(i => b[i]! ** 2), sab = sums(i => a[i]! * b[i]!);
  return Float32Array.from({ length: size }, (_, i) => {
    const count = n[i]!;
    if (!seen[i] || count < 20) return 0;
    const va = Math.max(0, saa[i]! / count - (sa[i]! / count) ** 2), vb = Math.max(0, sbb[i]! / count - (sb[i]! / count) ** 2);
    const drawn = smooth(1.5, 5, Math.sqrt(Math.max(va, vb)));
    const like = (sab[i]! / count - sa[i]! * sb[i]! / count ** 2) / Math.sqrt(Math.max(va, 0.5) * Math.max(vb, 0.5));
    return 0.5 + drawn * (smooth(0.35, 0.8, like) - 0.5);
  });
}

/** Share of what is drawn at all that is drawn the same in both. */
function agreement(same: Float32Array): number {
  let good = 0, all = 0;
  for (const value of same) {
    const said = Math.abs(value - 0.5) * 2;
    all += said;
    if (value > 0.5) good += said;
  }
  return all > 0 ? good / all : 0;
}

/**
 * Lays the after over the before, whatever its size, crop or turn. Both come at most some 700 pixels long. Null when they do
 * not show the same photo.
 */
export function layPairOver(before: RgbaImage, after: RgbaImage): PairLaidOver | null {
  const scale = Math.min(1, PAIR_READ_EDGE / Math.max(before.width, before.height));
  const width = Math.max(8, Math.round(before.width * scale)), height = Math.max(8, Math.round(before.height * scale));
  const small = shrinkTo(before, width, height);
  const lay = (way: Homography | null) => {
    const laid = way ? shrinkTo(warpRgbaHomography(after, before.width, before.height, way), width, height) : shrinkTo(after, width, height);
    const sameDrawing = readSameDrawing(small, laid);
    return { laid, sameDrawing, agrees: agreement(sameDrawing) };
  };
  const shapes = (after.width / after.height) / (before.width / before.height);
  const plain = Math.abs(shapes - 1) < 0.02 ? lay(null) : null;
  const whole = { width, height, before: small, cropped: false, turnedDegrees: 0 };
  if (plain && plain.agrees > 0.93) return { ...whole, after: plain.laid, sameDrawing: plain.sameDrawing };
  const found = alignPhotoPair(before, after, { maxLongEdge: 700, minOverlap: 0.3 });
  const turned = found.aligned ? lay(found.backwardH) : null;
  if (turned && turned.agrees > 0.3 && turned.agrees > (plain?.agrees ?? 0) + 0.02) {
    const [a, , , c] = found.backwardH;
    const stretched: Homography = [before.width / after.width, 0, 0, 0, before.height / after.height, 0, 0, 0, 1];
    const moved = maxCornerDisplacement(found.isIdentity ? IDENTITY_HOMOGRAPHY : multiplyHomography(stretched, found.backwardH), before.width, before.height);
    return {
      ...whole, after: turned.laid, sameDrawing: turned.sameDrawing,
      cropped: moved > Math.max(before.width, before.height) * 0.01, turnedDegrees: Math.round(Math.atan2(c, a) * 180 / Math.PI * 10) / 10,
    };
  }
  return plain && plain.agrees > 0.3 ? { ...whole, after: plain.laid, sameDrawing: plain.sameDrawing } : null;
}
