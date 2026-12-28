import { multiplyHomography } from '@/lib/align/featureMatch';
import { alignPreparedPair, IDENTITY_HOMOGRAPHY, maxCornerDisplacement, prepareAlignPhoto, warpRgbaHomography } from '@/lib/align/photoAlign';
import type { Homography } from '@/lib/homography';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';

/** The longer side of the pictures the steps are read from. */
export const PAIR_READ_EDGE = 240;
/** How far the squares reach in which the drawing of both pictures is compared, and the wide ones for calm grounds, in pixels of the small picture. */
const REACH = 4, WIDE = 16;
/** Below this share of like drawing, parts of the photo are another picture. */
const PARTS_REPLACED = 0.96;

export interface PairLaidOver {
  readonly width: number;
  readonly height: number;
  /** Both pictures small, pixel on pixel; the after is clear where it shows nothing of the before. */
  readonly before: RgbaImage;
  readonly after: RgbaImage;
  /** 0..1 a pixel: how far the same things are drawn in both. 0.5 where neither shows any drawing. */
  readonly sameDrawing: Float32Array;
  /** Some of what is drawn is another thing, so a calm ground may be another one too. */
  readonly partsReplaced: boolean;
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
function squareSums(values: Float32Array, width: number, height: number, reach: number): Float32Array {
  const totals = new Float64Array((width + 1) * (height + 1)), out = new Float32Array(values.length);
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

/** An edit of light and color keeps the drawing in every small square; a thing taken away or put there does not. `agrees`: the share of what is drawn that is drawn the same.
 * `isSamePhoto`: also where a busy background gave way to a plain one, and only the thing before it is left to tell. */
function readSameDrawing(before: RgbaImage, after: RgbaImage): { readonly same: Float32Array; readonly agrees: number; readonly isSamePhoto: boolean } {
  const { width, height } = before, a = lumaOf(before), b = lumaOf(after), size = a.length;
  const seen = Float32Array.from({ length: size }, (_, i) => (after.data[i * 4 + 3] ? 1 : 0));
  const spreads = (reach: number) => {
    const sums = (value: (i: number) => number) => squareSums(Float32Array.from({ length: size }, (_, i) => (seen[i] ? value(i) : 0)), width, height, reach);
    const n = sums(() => 1), sa = sums(i => a[i]!), sb = sums(i => b[i]!), saa = sums(i => a[i]! ** 2), sbb = sums(i => b[i]! ** 2);
    const spread = (squares: Float32Array, plain: Float32Array, i: number) => Math.max(0, squares[i]! / n[i]! - (plain[i]! / n[i]!) ** 2);
    return { sums, n, sa, sb, was: (i: number) => spread(saa, sa, i), is: (i: number) => spread(sbb, sb, i) };
  };
  const near = spreads(REACH), wide = spreads(WIDE), sab = near.sums(i => a[i]! * b[i]!);
  const isHighClip = (i: number): boolean => Math.max(after.data[i * 4]!, after.data[i * 4 + 1]!, after.data[i * 4 + 2]!) >= 252;
  const isLowClip = (i: number): boolean => Math.min(after.data[i * 4]!, after.data[i * 4 + 1]!, after.data[i * 4 + 2]!) <= 3;
  let good = 0, all = 0, kept = 0, shown = 0;
  const paint: number[] = [];
  const same = Float32Array.from({ length: size }, (_, i) => {
    const count = near.n[i]!;
    if (!seen[i] || count < 20) return 0;
    const was = near.was(i), is = near.is(i), drawn = smooth(1.5, 5, Math.sqrt(Math.max(was, is)));
    const clipped = isHighClip(i) || isLowClip(i);
    // No light on a real ground is as even as paint: where the before has some shade and the after none, it was painted over.
    if (drawn < 0.3 && !clipped && wide.is(i) < 0.3 && wide.was(i) > 0.8) { paint.push(i); return 0; }
    // Clipped highlights or crushed shadows flatten local drawing without anything being replaced.
    if (clipped && is < 0.5) return 0.5;
    const like = (sab[i]! / count - near.sa[i]! * near.sb[i]! / count ** 2) / Math.sqrt(Math.max(was, 0.5) * Math.max(is, 0.5));
    const alike = smooth(0.35, 0.8, like);
    good += drawn * alike; all += drawn;
    const inAfter = smooth(1.5, 5, Math.sqrt(is));
    kept += inAfter * alike; shown += inAfter;
    return 0.5 + drawn * (alike - 0.5);
  });
  // The paint reaches up to the thing, where the wide square sees the thing too.
  const spreadPaint = (seeds: number[], keepSure: boolean) => {
    for (let from = seeds.pop(); from !== undefined; from = seeds.pop()) {
      const x = from % width;
      for (const next of [x > 0 ? from - 1 : -1, x + 1 < width ? from + 1 : -1, from - width, from + width]) {
        if (next < 0 || next >= size || !(same[next]! > 0) || (keepSure && same[next]! > 0.75) || Math.sqrt(near.is(next)) > 1.5) continue;
        const apart = Math.max(...[0, 1, 2].map(c => Math.abs(after.data[next * 4 + c]! - after.data[from * 4 + c]!)));
        if (apart <= 1) { same[next] = 0; seeds.push(next); }
      }
    }
  };
  spreadPaint(paint, false);
  const agrees = all > 0 ? good / all : 0, isSamePhoto = agrees > 0.3 || kept > size * 0.03 && kept > shown * 0.6;
  if (agrees > PARTS_REPLACED) return { same, agrees, isSamePhoto };
  // Once parts are replaced, flat pure-white or pure-black areas that break tone order (or join an already-replaced place) are new ground, not clipped highlights.
  const sureNotHigh: number[] = [], sureNotLow: number[] = [];
  for (let i = 0; i < size; i += 1) {
    if (!seen[i] || same[i]! <= 0.75) continue;
    if (!isHighClip(i)) sureNotHigh.push(a[i]!);
    if (!isLowClip(i)) sureNotLow.push(a[i]!);
  }
  sureNotHigh.sort((u, v) => u - v);
  sureNotLow.sort((u, v) => u - v);
  const highFloor = sureNotHigh.length >= 20 ? sureNotHigh[Math.floor(sureNotHigh.length * 0.9)]! - 5 : 0;
  const lowCeil = sureNotLow.length >= 20 ? sureNotLow[Math.floor(sureNotLow.length * 0.1)]! + 5 : 255;
  const flat: number[] = [];
  for (let i = 0; i < size; i += 1) {
    if (!seen[i]) continue;
    if (same[i]! < 0.15 && Math.sqrt(near.is(i)) <= 1.5) { flat.push(i); continue; }
    if (same[i]! > 0 && same[i]! <= 0.75 && wide.is(i) < 0.3 && wide.was(i) > 0.8) {
      const breaksClip = (isHighClip(i) && a[i]! < highFloor) || (isLowClip(i) && a[i]! > lowCeil);
      if (breaksClip) { same[i] = 0; flat.push(i); }
    }
  }
  spreadPaint(flat, true);
  // Along the rim of a thing a square still sees the thing, though its middle lies on another ground; calm places near the new ground are left out too.
  const replaced = same.map((share, i) => (seen[i] && share < 0.15 ? 1 : 0));
  const other = squareSums(replaced, width, height, REACH + 1), nearOther = squareSums(replaced, width, height, REACH * 2);
  return { same: same.map((share, i) => (other[i]! > 0 || (nearOther[i]! > 0 && share <= 0.75) ? 0 : share)), agrees, isSamePhoto };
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
    const { same: sameDrawing, ...read } = readSameDrawing(small, laid);
    return { laid, sameDrawing, ...read };
  };
  const shapes = (after.width / after.height) / (before.width / before.height);
  const plain = Math.abs(shapes - 1) < 0.02 ? lay(null) : null;
  const whole = { width, height, before: small, cropped: false, turnedDegrees: 0 };
  const partsReplaced = (agrees: number) => agrees <= PARTS_REPLACED;
  if (plain && plain.agrees > 0.93) return { ...whole, after: plain.laid, sameDrawing: plain.sameDrawing, partsReplaced: partsReplaced(plain.agrees) };
  const found = alignPreparedPair(prepareAlignPhoto(before, 500, 500), prepareAlignPhoto(after, 500, 500), { minOverlap: 0.3 });
  const turned = found.aligned ? lay(found.backwardH) : null;
  if (turned?.isSamePhoto && turned.agrees > (plain?.agrees ?? 0) + 0.02) {
    const [a, , , c] = found.backwardH;
    const stretched: Homography = [before.width / after.width, 0, 0, 0, before.height / after.height, 0, 0, 0, 1];
    const moved = maxCornerDisplacement(found.isIdentity ? IDENTITY_HOMOGRAPHY : multiplyHomography(stretched, found.backwardH), before.width, before.height);
    return {
      ...whole, after: turned.laid, sameDrawing: turned.sameDrawing, partsReplaced: partsReplaced(turned.agrees),
      cropped: moved > Math.max(before.width, before.height) * 0.01, turnedDegrees: Math.round(Math.atan2(c, a) * 180 / Math.PI * 10) / 10,
    };
  }
  return plain?.isSamePhoto ? { ...whole, after: plain.laid, sameDrawing: plain.sameDrawing, partsReplaced: partsReplaced(plain.agrees) } : null;
}
