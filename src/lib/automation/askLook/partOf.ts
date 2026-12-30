/** Where a finished picture lies in the photo it was cropped from: so it is compared with what was there, and a fault in it is told to the step that made it, whose places are the photo's. */
import { cut, scaled, sized } from '@/lib/automation/askChain/picture';
import type { Box, Pixels, Size } from '@/lib/automation/askChain/types';

export interface PartOf { readonly left: number; readonly top: number; /** Pixels of the photo for one of the picture. */ readonly by: number; /** How far light and dark lie alike there, 1 for the same picture. */ readonly alike: number }

/** The photo is looked at so small, and at least so much of its longer side is in the picture. */
const SMALL = 72, LEAST = 0.2;
/** Light and dark lie alike to this degree: brighter, or with words on it, it is still that part. */
const ALIKE = 0.86;
const lights = ({ data, height, width }: Pixels): Float32Array => Float32Array.from({ length: width * height }, (_, p) => data[p * 4]! * 0.3 + data[p * 4 + 1]! * 0.59 + data[p * 4 + 2]! * 0.11);

/** Null when it is no part of it, has things from elsewhere in it, or is as large as all of it: that is no crop. */
export function partOf(photo: Pixels, now: Pixels): PartOf | null {
  if (photo.width === now.width && photo.height === now.height) return null;
  const small = scaled(photo, SMALL), whole = lights(small), long = Math.max(photo.width, photo.height), to = SMALL / long;
  let best = { alike: 0, left: 0, top: 0, wide: 0 };
  const most = Math.min(small.width, small.height * now.width / now.height), least = SMALL * LEAST * Math.min(1, now.width / now.height);
  for (const wide of new Set([Math.min(most, now.width * to), ...Array.from({ length: 40 }, (_, n) => most * 0.96 ** n)])) {
    if (wide < least) continue;
    const seen = scaled(now, Math.max(1, Math.round(Math.max(wide, wide * now.height / now.width)))), { height, width } = seen, part = lights(seen), count = width * height, mean = part.reduce((sum, one) => sum + one, 0) / count, own = Math.sqrt(part.reduce((sum, one) => sum + (one - mean) ** 2, 0));
    if (width > small.width || height > small.height || count < 60 || own < count ** 0.5 * 4) continue;
    for (let top = 0; top <= small.height - height; top += 1) for (let left = 0; left <= small.width - width; left += 1) {
      let sum = 0, squares = 0, both = 0;
      for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) { const one = whole[(y + top) * small.width + x + left]!; sum += one; squares += one * one; both += one * (part[y * width + x]! - mean); }
      const alike = both / own / Math.sqrt(Math.max(1, squares - sum * sum / count));
      if (alike > best.alike) best = { alike, left, top, wide: width };
    }
  }
  return best.alike < ALIKE ? null : nearer(photo, now, { alike: best.alike, left: best.left / to, top: best.top / to, by: best.wide / to / now.width });
}

/** Copies of both, each twice as large as the one before; and the points of the picture that are held against the photo in one. */
const COPIES = [144, 288, 576, 1152, 2304], POINTS = 48;
/** The same place to the pixel, step by step in larger copies. */
function nearer(photo: Pixels, now: Pixels, start: PartOf): PartOf {
  const long = Math.max(photo.width, photo.height);
  let best = start;
  for (const edge of COPIES) {
    const small = scaled(photo, edge), to = small.width / photo.width, whole = lights(small), seen = scaled(now, Math.max(16, Math.max(now.width, now.height) * best.by * to)), part = lights(seen), x = now.width / seen.width, y = now.height / seen.height;
    const at: { readonly u: number; readonly v: number; readonly light: number }[] = [];
    for (let n = 0; n < POINTS; n += 1) for (let k = 0; k < POINTS; k += 1) { const u = Math.floor((n + 0.5) / POINTS * seen.width), v = Math.floor((k + 0.5) / POINTS * seen.height); at.push({ u: (u + 0.5) * x, v: (v + 0.5) * y, light: part[v * seen.width + u]! }); }
    const mean = at.reduce((sum, { light }) => sum + light, 0) / at.length, own = Math.sqrt(at.reduce((sum, { light }) => sum + (light - mean) ** 2, 0)) || 1;
    const score = (one: Omit<PartOf, 'alike'>): PartOf => {
      let sum = 0, squares = 0, both = 0;
      for (const { light, u, v } of at) {
        const px = Math.min(small.width - 1.001, Math.max(0, (u * one.by + one.left) * to - 0.5)), py = Math.min(small.height - 1.001, Math.max(0, (v * one.by + one.top) * to - 0.5)), l = Math.floor(px), t = Math.floor(py), dx = px - l, dy = py - t, p = t * small.width + l;
        const is = (whole[p]! * (1 - dx) + whole[p + 1]! * dx) * (1 - dy) + (whole[p + small.width]! * (1 - dx) + whole[p + small.width + 1]! * dx) * dy;
        sum += is; squares += is * is; both += is * (light - mean);
      }
      return { ...one, alike: both / own / Math.sqrt(Math.max(1, squares - sum * sum / at.length)) };
    };
    best = score(best);
    for (let step = 2; step >= 0.25; step /= 2) for (let tries = 0; tries < 12; tries += 1) {
      const move = step / to, grow = move / Math.max(now.width, now.height), middle = (by: number): Omit<PartOf, 'alike'> => ({ left: best.left + now.width / 2 * (best.by - by), top: best.top + now.height / 2 * (best.by - by), by });
      const next = [{ ...best, left: best.left - move }, { ...best, left: best.left + move }, { ...best, top: best.top - move }, { ...best, top: best.top + move }, middle(best.by - grow), middle(best.by + grow)].map(score).reduce((most, one) => (one.alike > most.alike ? one : most));
      if (next.alike <= best.alike) break;
      best = next;
    }
    if (edge >= long) break;
  }
  // One pixel for one: it was cropped and not made larger or smaller.
  return Math.abs(best.by - 1) * Math.max(now.width, now.height) < 1.5 ? { alike: best.alike, by: 1, left: Math.round(best.left + now.width / 2 * (best.by - 1)), top: Math.round(best.top + now.height / 2 * (best.by - 1)) } : best;
}
/** That part of the photo as it was given, as large as the picture. */
export function partAsGiven(photo: Pixels, { by, left, top }: PartOf, { height, width }: Size): Pixels {
  const part = cut(photo, { left: Math.round(left), top: Math.round(top), right: Math.round(left + width * by), bottom: Math.round(top + height * by) });
  return part.width === width && part.height === height ? part : sized(part, { width, height });
}
/** A place of the picture, in the photo. */
export const inPhoto = ({ bottom, left, right, top }: Box, { by, left: x, top: y }: PartOf): Box => ({ left: left * by + x, top: top * by + y, right: right * by + x, bottom: bottom * by + y });
