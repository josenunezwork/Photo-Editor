/**
 * The one look at a cut: not whether it is perfect, but what its faults do to the picture that was asked for. Which thing it is, whether it is
 * whole and whether it will do were three to seven questions before, and they were asked until one of them said yes: of 43 cuts looked at by
 * eye, a bitten ear cup and a stand without its foot came through that way, while a bag with a sliver of its neighbor was refused.
 */
import { cut, scaled, within } from '@/lib/automation/askChain/picture';
import { outlined, roomy } from '@/lib/automation/askChain/shown';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import { askTwice, type Nearly, type ToolPorts } from './contract';

export const FIT_PAGE = `A person wants something done with a photo, and for it a program cut one thing out. You say what the faults of that cut do to the picture the person will get.
The first picture is the photo there. The second is the same with a pink line along the cut. The third shows only what was cut out, on flat magenta: magenta is what was taken away.

First go once round the line, clockwise from the top, and into every opening, and compare the pictures at each step.
"missing": each part of the thing that is not in the third picture, with its place and how large it is beside the whole thing: a handle, foot, corner, lid, strap, cord, a bite in its edge, a hole in it. Look at every end of it: does each leg, arm and cord end where it ends in the photo?
"along": each thing in the third picture that is not the thing, with its place and size: another object or a strip of one, old ground in an opening, a slab of what it stands on, a shadow.
The program cuts out each thing by itself: when the person speaks of two bags and this is one of them, it is no fault that the other one is not here. What the photo itself ends is no fault, nor a part that something else hides there, and neither is an edge that is a pixel rough. What the thing holds, wears or has printed on it belongs to it.

Then think of the finished picture that the person asked for:
- On a new ground each part that is missing is gone for good, and all that came along stands there with the thing. A crumb that has the color of the new ground does not show there.
- In a new color, what came along gets that color too, and what is missing keeps the old one.
- When the thing is to go, only what the third picture shows of it goes. Each bite, notch or broken end in its outline there is a piece of the thing that stays behind in the photo, beside an empty place, and everybody sees it: that is "bad", never "gone with it". What came along goes with it: that does no harm when it is a shadow, a crumb, or something that is to go as well.
- When the thing only stays while something else is changed, the cut may be rough.

"use":
- "good": nobody finds a fault in the finished picture.
- "small": it does what the person asked, all of the thing is there, and only who looks close finds a sliver, a nick, a thin strip or a crumb at its edge.
- "bad": one sees it at a glance: a part is missing that the thing has in the photo, a bite out of it, another object or a hand along, a patch of old ground in an opening, or it is not the thing.

Answer with one JSON object and nothing else, in this order:
{"inside": "what the third picture shows, in a few words", "missing": "…", "along": "…", "does": "what these faults do to the picture the person asked for", "is": "it", "more" when another object is in it, "part" when a piece of it is not in it, or "other", "clear": true when any part of the thing is clear glass, clear plastic, gauze, lace, mesh or open wire, else false, "use": "good", "small" or "bad", "tell": "for the person: what is amiss and where, one short plain sentence without numbers, empty when it is good"}`;

export interface Fit { readonly use: 'good' | 'small' | 'bad'; readonly is: NonNullable<Nearly['is']>; readonly isClear: boolean; readonly why: string; readonly tell: string }
const text = (one: unknown, most: number): string => (typeof one === 'string' ? one.trim().slice(0, most) : '');
export function readFit(answer: string): Fit | null {
  let raw: unknown;
  try { raw = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { return null; }
  if (!isRecord(raw) || (raw.use !== 'good' && raw.use !== 'small' && raw.use !== 'bad')) return null;
  const is = raw.is === 'more' || raw.is === 'part' || raw.is === 'other' ? raw.is : 'it', use = is === 'other' ? 'bad' : raw.use;
  return { use, is, isClear: raw.clear === true, tell: use === 'good' ? '' : text(raw.tell, 200), why: [is === 'other' ? `inside it lies ${text(raw.inside, 120)}` : '', text(raw.missing, 260), text(raw.along, 260)].filter((one) => one && !/^(?:none|nothing|no|empty|-|…)\b[^,;]{0,12}$/iu.test(one)).join(' ') || text(raw.does, 260) };
}

/** The long side of each picture; the room round the thing; and the flat ground, which no product has. */
const EDGE = 900, ROOM = 0.15, MAGENTA = [214, 0, 170] as const;
/** What the look is shown and asked. `box`: where the thing was asked for: a part that was not found lies there. */
export function fitQuestion(photo: Pixels, box: Box, { left, pixels, top }: { readonly left: number; readonly top: number; readonly pixels: Pixels }, words: string, wish: string): { readonly page: string; readonly words: string; readonly pictures: readonly Pixels[] } {
  const { data, height, width } = pixels, both: Box = { left: Math.min(box.left, left), top: Math.min(box.top, top), right: Math.max(box.right, left + width), bottom: Math.max(box.bottom, top + height) }, area = within(roomy(both, photo, ROOM), photo), here = cut(photo, area), wide = here.width;
  const gray: Pixels = { width: wide, height: here.height, data: new Uint8ClampedArray(here.data.length) }, only: Pixels = { width: wide, height: here.height, data: here.data.slice() };
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) gray.data[((y + top - area.top) * wide + x + left - area.left) * 4 + 3] = data[(y * width + x) * 4 + 3]!;
  for (let p = 0; p < only.data.length; p += 4) { const a = gray.data[p + 3]! / 255; for (let c = 0; c < 3; c += 1) only.data[p + c] = here.data[p + c]! * a + MAGENTA[c]! * (1 - a); }
  const small = scaled(here, EDGE), cover = scaled(gray, EDGE).data;
  return { page: FIT_PAGE, words: `The person asked: “${wish}”\nThe thing that was to be cut out for it: ${words}.`, pictures: [small, outlined(small, Uint8Array.from({ length: small.width * small.height }, (_, p) => cover[p * 4 + 3]!)), scaled(only, EDGE)] };
}
export const fitOf = (photo: Pixels, box: Box, thing: Parameters<typeof fitQuestion>[2], words: string, wish: string, ports: ToolPorts, signal: AbortSignal): Promise<{ readonly read: Fit | null; readonly usd: number }> =>
  askTwice(ports, { for: 'mask', model: 'small', ...fitQuestion(photo, box, thing, words, wish) }, readFit, signal);
