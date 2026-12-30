/**
 * A crop, measured and told to whoever looks: “was the wish met” says nothing of a head, a jar or a line of lettering that the new edge
 * goes through. It costs no question of its own, and is only said when the frame changed.
 */
import type { Pixels } from '@/lib/automation/askChain/types';
import type { Doubt } from '@/lib/automation/askLook/look';
import { partOf, type PartOf } from '@/lib/automation/askLook/partOf';

/** Shares of the photo that are gone at each side. */
export interface Lost { readonly left: number; readonly top: number; readonly right: number; readonly bottom: number }
/** Light and dark lie alike to this degree, and it is a part of that photo; from this share on a side counts as cropped. */
const SAME_PART = 0.88, COUNTS = 0.015;
const SIDES = [['top', 'at the top'], ['bottom', 'at the bottom'], ['left', 'at the left'], ['right', 'at the right']] as const;

/** What of the photo a part of it does not show; null when that is as good as nothing. */
export function lostOf({ by, left, top }: PartOf, photo: Pixels, now: Pixels): Lost | null {
  const lost = { left: left / photo.width, top: top / photo.height, right: 1 - (left + now.width * by) / photo.width, bottom: 1 - (top + now.height * by) / photo.height };
  return Object.values(lost).some((one) => one > COUNTS) ? lost : null;
}
/** The same for a finished picture that may be no crop at all. */
export function lostIn(photo: Pixels, now: Pixels): Lost | null {
  const part = partOf(photo, now);
  return part && part.alike >= SAME_PART ? lostOf(part, photo, now) : null;
}
const inWords = (lost: Lost): string => SIDES.flatMap(([side, words]) => (lost[side] > COUNTS ? [`${Math.round(lost[side] * 100).toString()} % ${words}`] : [])).join(', ');
export const cropSaid = (name: string, lost: Lost | null): string => (lost ? `A program measured: “${name}” is a crop. Of the photo it was made from this much is gone: ${inWords(lost)}. Go along each of those edges and compare with the photo: does the new edge go through a person's head, the thing for sale, or lettering that was whole in the photo? Then say so in "whole", with "ok" false and what is cut off, unless they asked for just that part. What the photo itself had cut already, and a table, a wall or a ground that is cut, is fine.` : '');

const TAKES_AWAY = /\b(?:remove|erase|delete|get rid of|take (?:(?!\bphotos?\b)[^.,;]){0,60}?(?:off|away|out))\b/iu;
/** A crop is what they want, or a fair way to it: they say so, name a shape or a size, or what is to go lies along the edge. */
const MAY_CROP = /\b(?:crop\w*|trim\w*|cut (?:off|out|away)|square|portrait|landscape|banner|close[ -]?ups?|zoom\w*|borders?|frames?|margins?|bars?|edges?|strips?|empty|space|back ?grounds?|\d+ ?(?:x|×|by|:) ?\d+)\b/iu;
/** Asked to take a thing or a title away, a program that cuts off the side where it stands has not done it. */
export const cropForRemoval = (wish: string, lost: Lost | null | undefined): Doubt | null => (lost && TAKES_AWAY.test(wish) && !MAY_CROP.test(wish) ? {
  place: null, isMissed: true, why: `The photo was cropped (${inWords(lost)}) where something was to be taken away.`,
  hint: 'Keep the whole photo in its own size and take the thing or the lettering away where it stands: `clear` with a box around it, for each line of lettering its own. If that is refused everywhere, let `answer` say so; a crop is only for who asks for one.',
} : null);
