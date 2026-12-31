/** Of a box around something that stays only the thing in it: a box holds ground, too, and that may lie in the shadow of what goes. */
import { coverInBox, edgeShare } from './inBox';
import { outlinesOf } from './maskLines';
import { Mask } from './maskOf';
import type { Picture } from './pictures';

/** The thing is taken where so much of its rim lies on edges of the photo; a smaller box than that, in pixels, stays as it was drawn. */
const STANDS = 0.7, LEAST = 8;
/** What stays by a box: its place for the app, an outline where one is sure, else the box; and which pixels of the photo are surely of it. */
export interface Staying { readonly place: number[]; readonly cover: Uint8Array | null }
export async function stayingIn(photo: Picture, drawn: readonly number[]): Promise<Staying> {
  const [left, top, right, bottom] = drawn as readonly [number, number, number, number], box = { left: Math.max(0, Math.round(left)), top: Math.max(0, Math.round(top)), right: Math.min(photo.width, Math.round(right)), bottom: Math.min(photo.height, Math.round(bottom)) }, asDrawn = { place: [...drawn], cover: null };
  if (box.right - box.left < LEAST || box.bottom - box.top < LEAST) return asDrawn;
  const cover = await coverInBox(photo, box), lines = cover && edgeShare(photo, cover, box) >= STANDS ? outlinesOf(new Mask(photo, cover), true) : null;
  // A ring, or a thing in pieces, is not told by one outline.
  return lines?.length === 1 ? { place: lines[0]!.flat(), cover } : asDrawn;
}
/** `made` with every pixel of what stays as it is in `photo`: an outline goes round it in some corners less than the thing has. */
export function staysLaid(photo: Picture, made: Picture, all: readonly Staying[]): Picture {
  for (const { cover } of all) if (cover) for (let p = 0; p < cover.length; p += 1) if (cover[p]! > 127) made.data.set(photo.data.subarray(p * 4, p * 4 + 4), p * 4);
  return made;
}
