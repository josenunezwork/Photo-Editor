/** Mends, unasked, what a finder leaves where thing and ground look alike. */
import { maskOf } from './maskOf';
import type { Picture } from './pictures';
import type { Named } from './setting';

/** So far the rim of a cut may lie off, and be mended unasked. */
const OWN = 5;
/** What `cutOut` gave, its rim drawn anew along one line where the photo shows hardly any edge, as of a white mug on white: a finder leaves a haze of the old ground there. The same thing when there is no such stretch, or when its pixels are not that photo's own. */
export function withoutHaze<Thing extends Named>(photo: Picture, thing: Thing): Thing {
  const { data, height, width } = thing, left = thing.left - (photo.left || 0), top = thing.top - (photo.top || 0);
  let many = 0, own = 0;
  for (let y = 0; y < height; y += 5) for (let x = y % 7; x < width; x += 7) { const p = (y * width + x) * 4, q = ((y + top) * photo.width + x + left) * 4; if (data[p + 3] !== 255 || x + left < 0 || y + top < 0 || x + left >= photo.width || y + top >= photo.height) continue; many += 1; own += Number(Math.abs(data[p]! - photo.data[q]!) + Math.abs(data[p + 1]! - photo.data[q + 1]!) + Math.abs(data[p + 2]! - photo.data[q + 2]!) < 6); }
  if (many < 20 || own < many * 0.98) return thing;
  const found = maskOf(photo, thing), made = found.evenFaint(OWN);
  return made === found ? thing : { ...thing, ...made.cut(thing.name), cutOff: thing.cutOff };
}
