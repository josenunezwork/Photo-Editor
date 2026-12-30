/** What lies on a thing and is to stay as it is while the thing gets a new color: a patch, a label, a cord. */
import { checkedPicture, type Picture } from './pictures';
import type { Named } from './setting';

export interface RecolorOptions { readonly keep?: Named | readonly Named[] }

export function keptParts({ keep }: RecolorOptions): readonly Named[] {
  const all = keep === undefined ? [] : Array.isArray(keep) ? keep as readonly Named[] : [keep as Named];
  if (all.some((one) => typeof one !== 'object' || one === null || !('data' in one))) throw new Error('recolor(photo, thing, color, {keep: [patch]}): `keep` takes what cutOut or traced gave of that photo.');
  return all;
}
/** Calls `at` with each pixel of `of` on which a kept part lies, and how much of it that covers, 0 to 1. */
function eachKept(of: Picture, parts: readonly Named[], at: (index: number, cover: number) => void): void {
  for (const { data, height, left, top, width } of parts.map((one) => checkedPicture(one))) for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const u = x + left - of.left, v = y + top - of.top, cover = data[(y * width + x) * 4 + 3]! / 255;
    if (cover > 0 && u >= 0 && v >= 0 && u < of.width && v < of.height) at((v * of.width + u) * 4, cover);
  }
}
/** The thing without them: their color does not count for its own. */
export function withoutParts(thing: Named, parts: readonly Named[]): Named {
  const data = thing.data.slice();
  eachKept(thing, parts, (at, cover) => { data[at + 3] = data[at + 3]! * (1 - cover); });
  return { ...thing, data };
}
/** They lie there again as they were in `before`. */
export function partsBack(made: Named, before: Picture, parts: readonly Named[]): Named {
  const data = made.data.slice();
  eachKept(made, parts, (at, cover) => { for (let c = 0; c < 4; c += 1) data[at + c] = data[at + c]! + (before.data[at + c]! - data[at + c]!) * cover; });
  return { ...made, data };
}
