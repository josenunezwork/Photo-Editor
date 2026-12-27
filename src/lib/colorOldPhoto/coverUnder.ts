import { fadeOver, type HandCover } from '@/lib/hand/shape';
import { LINEAR } from '@/lib/hand/patch';
import type { HandPhoto } from '@/lib/hand/snapPath';

/** How far a thing reaches under what lies on it, as a share of the photo's longer side. */
const REACH = 0.024;
/** The finder draws a wall's outline further away from loose hair. */
const GROUND_REACH = 0.045;
/** A gap between two colored things goes to the lower one where its light is this near to that thing's own. */
const LIKE = 0.07;

const lightAt = ({ data }: HandPhoto, p: number): number => Math.cbrt(LINEAR[data[p]!]! * 0.2126 + LINEAR[data[p + 1]!]! * 0.7152 + LINEAR[data[p + 2]!]! * 0.0722);

export const coverArea = ({ data }: HandCover): number => { let sum = 0; for (const v of data) sum += v; return sum; };

/** A wall, a sky or a floor: it goes on to two sides of the photo or more. */
export const fillsGround = ({ rect: { x, y, w, h } }: HandCover, photo: Pick<HandPhoto, 'width' | 'height'>): boolean =>
  Number(x <= 2) + Number(y <= 2) + Number(x + w >= photo.width - 2) + Number(y + h >= photo.height - 2) >= 2;

/** The larger a thing, the lower its layer: a wall lies under the person before it, whichever was colored first. */
export const largestFirst = <T extends { readonly area: number }>(things: readonly T[]): T[] => [...things].sort((a, b) => b.area - a.area);

/**
 * The cover of a thing with what the things on top of it leave open. Two soft edges side by side never add up to one,
 * and the finder leaves a narrow strip between hair and a wall: both showed as a gray rim around a colored person.
 */
export function coverUnder(photo: HandPhoto, cover: HandCover, above: readonly HandCover[]): HandCover {
  const isGround = fillsGround(cover, photo), reach = Math.max(4, Math.round(Math.max(photo.width, photo.height) * (isGround ? GROUND_REACH : REACH))), { rect } = cover;
  const near = above.filter(({ rect: r }) => r.x < rect.x + rect.w + reach && r.y < rect.y + rect.h + reach && r.x + r.w > rect.x - reach && r.y + r.h > rect.y - reach);
  if (!near.length) return cover;
  const x0 = Math.max(0, rect.x - reach), y0 = Math.max(0, rect.y - reach);
  const w = Math.min(photo.width, rect.x + rect.w + reach) - x0, h = Math.min(photo.height, rect.y + rect.h + reach) - y0;
  const own = new Float32Array(w * h), top = new Float32Array(w * h), light = new Float32Array(w * h);
  for (let y = 0; y < rect.h; y += 1) own.set(cover.data.subarray(y * rect.w, (y + 1) * rect.w), (y + rect.y - y0) * w + rect.x - x0);
  for (const { rect: r, data } of near) {
    for (let y = Math.max(y0, r.y); y < Math.min(y0 + h, r.y + r.h); y += 1) for (let x = Math.max(x0, r.x); x < Math.min(x0 + w, r.x + r.w); x += 1) {
      const i = (y - y0) * w + x - x0, v = data[(y - r.y) * r.w + x - r.x]!;
      if (v > top[i]!) top[i] = v;
    }
  }
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) light[y * w + x] = lightAt(photo, ((y + y0) * photo.width + x + x0) * 4) * own[y * w + x]!;
  // `fadeOver` spreads about half of `soft` to each side.
  const ownNear = fadeOver(own, w, h, reach * 1.8), topNear = fadeOver(top, w, h, reach * 1.8), ownLight = fadeOver(light, w, h, reach * 1.8, true);
  // Only a wall, a sky or a floor goes on between the things before it; beside an arm and a dress there is no more dress.
  for (let i = 0; i < own.length; i += 1) {
    if (own[i]! >= 0.996 || ownNear[i]! < 0.004) continue;
    const under = Math.min(1, top[i]! * 5) * Math.min(1, ownNear[i]! * 25);
    let between = 0;
    if (isGround && topNear[i]! > 0.004) {
      const p = ((Math.floor(i / w) + y0) * photo.width + i % w + x0) * 4, off = Math.abs(lightAt(photo, p) - ownLight[i]! / ownNear[i]!);
      between = Math.min(1, Math.max(0, 2 - off / LIKE)) * Math.min(1, Math.max(0, ownNear[i]! - 0.08) * 8) * Math.min(1, topNear[i]! * 8);
    }
    own[i] = Math.max(own[i]!, under, between);
  }
  return { rect: { x: x0, y: y0, w, h }, data: own };
}
