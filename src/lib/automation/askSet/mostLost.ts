/** Whether a cut lost most of its thing: on a plain ground, what differs from the ground right around the cut is the thing, and a cut that covers little of it is the print on a cover or one part of the product. */
import { scaled } from '@/lib/automation/askChain/picture';
import type { Pixels } from '@/lib/automation/askChain/types';

const EDGE = 200, FRAME = 0.04;
/** So far off the ground, in any channel or in hue alone, and it is no ground and no shadow. */
const OTHER = 34, HUE = 24;
/** A ground of which more than so much of the frame is off is not plain, and tells nothing. */
const UNEVEN = 0.12;
/** Less of its thing than this, and most of it is lost. */
const LEAST = 0.5;

type Row = readonly number[];
/** Weights of 1, x, y, x², y², xy that fit `value` best at the places `at`. */
function fitted(at: readonly Row[], value: readonly number[]): number[] {
  const n = 6, a = Array.from({ length: n }, (_, i) => Array.from({ length: n + 1 }, (_unused, j) => (i === j ? 1e-6 : 0)));
  for (const [k, row] of at.entries()) for (let i = 0; i < n; i += 1) { for (let j = 0; j < n; j += 1) a[i]![j]! += row[i]! * row[j]!; a[i]![n]! += row[i]! * value[k]!; }
  for (let i = 0; i < n; i += 1) {
    let top = i;
    for (let j = i + 1; j < n; j += 1) if (Math.abs(a[j]![i]!) > Math.abs(a[top]![i]!)) top = j;
    [a[i], a[top]] = [a[top]!, a[i]!];
    for (let j = 0; j < n; j += 1) { if (j === i) continue; const by = a[j]![i]! / a[i]![i]!; for (let k = i; k <= n; k += 1) a[j]![k]! -= by * a[i]![k]!; }
  }
  return a.map((row, i) => row[n]! / row[i]!);
}
const placed = (x: number, y: number): Row => [1, x, y, x * x, y * y, x * y];

/** The share of its thing that `cover` has, 0 to 1; null where the ground is not plain enough to say. */
export function shareOfThing(photo: Pixels, cover: Uint8Array): number | null {
  const small = scaled(photo, EDGE), { data, height, width } = small, isCut = new Uint8Array(width * height);
  for (let p = 0; p < isCut.length; p += 1) isCut[p] = cover[Math.min(photo.height - 1, Math.floor((Math.floor(p / width) + 0.5) * photo.height / height)) * photo.width + Math.min(photo.width - 1, Math.floor((p % width + 0.5) * photo.width / width))]! >= 128 ? 1 : 0;
  const rim = Math.max(2, Math.round(Math.max(width, height) * FRAME)), frame: number[] = [];
  for (let p = 0; p < isCut.length; p += 1) { const x = p % width, y = (p - x) / width; if (!isCut[p] && (x < rim || y < rim || x >= width - rim || y >= height - rim)) frame.push(p); }
  if (frame.length < 60) return null;
  const at = (p: number): Row => placed((p % width) / width, Math.floor(p / width) / height);
  let ground: number[][] = [], some = frame;
  const isOff = (p: number): boolean => {
    const row = at(p), wanted = ground.map((w) => Math.max(8, Math.min(255, w.reduce((sum, v, i) => sum + v * row[i]!, 0)))), by = wanted.map((v, c) => data[p * 4 + c]! - v), light = wanted.reduce((sum, v, c) => sum + data[p * 4 + c]! / v, 0) / 3;
    const hue = Math.max(...wanted.map((v, c) => Math.abs(data[p * 4 + c]! - v * light)));
    // Darker in the same hue is a shadow.
    return hue > HUE || Math.max(...by) > OTHER || (Math.max(...by) < -OTHER && light < 0.45);
  };
  for (let n = 0; n < 3; n += 1) { ground = [0, 1, 2].map((c) => fitted(some.map(at), some.map((p) => data[p * 4 + c]!))); some = frame.filter((p) => !isOff(p)); if (some.length < frame.length * (1 - UNEVEN)) return null; }
  // Only what hangs together with the cut: another thing beside it is none of it.
  const seen = Uint8Array.from(isCut), front = Array.from(isCut.keys()).filter((p) => isCut[p]), inside = front.length;
  for (let n = 0; n < front.length; n += 1) { const p = front[n]!, x = p % width; for (const q of [x > 0 ? p - 1 : -1, x < width - 1 ? p + 1 : -1, p - width, p + width]) if (q >= 0 && q < seen.length && !seen[q] && isOff(q)) { seen[q] = 1; front.push(q); } }
  return front.length ? inside / front.length : null;
}
export const isMostLost = (photo: Pixels, cover: Uint8Array): boolean => (shareOfThing(photo, cover) ?? 1) < LEAST;
