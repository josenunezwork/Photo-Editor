/** Mends, unasked, what a finder leaves where thing and ground look alike. */
import { maskOf } from './maskOf';
import type { Picture } from './pictures';
import type { Named } from './setting';

/** Whether it lies where it did in that photo, with that photo's own pixels. `deep`: read only so far inside of its rim, where no old ground was taken out of a color. */
export function liesInPhoto(photo: Picture, { data, height, left: x0, top: y0, width }: Picture, deep = 0): boolean {
  const left = x0 - (photo.left || 0), top = y0 - (photo.top || 0);
  const isFull = (x: number, y: number): boolean => x >= 0 && y >= 0 && x < width && y < height && data[(y * width + x) * 4 + 3] === 255;
  let many = 0, own = 0;
  for (let y = 0; y < height; y += 5) for (let x = y % 7; x < width; x += 7) { const p = (y * width + x) * 4, q = ((y + top) * photo.width + x + left) * 4; if (!isFull(x, y) || (deep && !(isFull(x - deep, y) && isFull(x + deep, y) && isFull(x, y - deep) && isFull(x, y + deep))) || x + left < 0 || y + top < 0 || x + left >= photo.width || y + top >= photo.height) continue; many += 1; own += Number(Math.abs(data[p]! - photo.data[q]!) + Math.abs(data[p + 1]! - photo.data[q + 1]!) + Math.abs(data[p + 2]! - photo.data[q + 2]!) < 6); }
  return many >= 20 && own >= many * 0.98;
}

/** So far the rim of a cut may lie off, and be mended unasked. */
const OWN = 5;
/** What `cutOut` gave, its rim drawn anew along one line where the photo shows hardly any edge, as of a white mug on white: a finder leaves a haze of the old ground there. The same thing when there is no such stretch, or when its pixels are not that photo's own. */
export function withoutHaze<Thing extends Named>(photo: Picture, thing: Thing): Thing {
  if (!liesInPhoto(photo, thing)) return thing;
  const found = maskOf(photo, thing), made = found.evenFaint(OWN);
  if (made === found) return thing;
  // In the frame it came in, for the app knows it by that.
  const { data, height, width } = thing, clean = made.cut(thing.name, true), out = data.slice(), dx = thing.left - clean.left, dy = thing.top - clean.top;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const p = (y * width + x) * 4, u = x + dx, v = y + dy, q = (v * clean.width + u) * 4, is = u >= 0 && v >= 0 && u < clean.width && v < clean.height ? clean.data[q + 3]! : 0;
    if (is === data[p + 3]) continue;
    if (is) out.set(clean.data.subarray(q, q + 3), p);
    out[p + 3] = is;
  }
  return { ...thing, data: out };
}
