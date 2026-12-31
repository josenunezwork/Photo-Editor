/**
 * What an eye named is looked at once more before it costs a round or the person reads of it: only that place, in the photo and in what came
 * back, enlarged side by side. An eye that sees a whole picture small names foam for a leftover; a true fault is seen here at once.
 */
import { cut, sized } from '@/lib/automation/askChain/picture';
import type { Box, Pixels } from '@/lib/automation/askChain/types';
import { isRecord } from '@/lib/guards';

import { onGreen } from './ruled';
import type { Said } from './talk';

export const CLOSE_PAGE = `You check what somebody says about places in one finished picture. They saw it small; often what they name is not there, or the given photo shows it just the same. For each place you get two pieces of the very same spot, enlarged: first as it was in the given photo, then as it is in what came back.
For each place say first what the second piece shows there, then decide. "there" is true only when you see it with your own eyes in the second piece, and the first piece does not show the same. A color that was asked for is no fault, nor is what lies in the photo itself: its grain, folds, shine, foam, a soft or uneven edge that the first piece has, too. Beside a new color an old one looks grayer or duller than it did, though nothing touched it: what is the very same as in the photo, pixel for pixel, has not changed its color, and the words say how much of a place is. "plain" is true when one sees it in the picture at its own size, without enlarging: the pieces say how much they are enlarged.
Answer with one JSON object alone: {"places": [{"place": 1, "shows": "what the second piece shows there, in a few words", "there": true or false, "plain": true or false, "stays": true or false}]}
"stays" is true only when the word about that place is that something which was to stay has another color now that is not the new one of the thing (brass that looks gray, say); false where it took the new color, for an old color that is left over, an edge, a hole, a trace and all else.`;

export interface ClosePlace { readonly before: Pixels | null; readonly now: Pixels; readonly box: Box; readonly why: string }
export interface CloseSeen { readonly isThere: boolean; readonly isPlain: boolean; readonly shows: string; /** The word is that something that stays has another color now: that can be measured (trueFaults.ts). */ readonly isOfStaying: boolean }
/** A piece is so large when it is shown, and holds so much of the picture at least; and it is never enlarged more. */
const SHOWN = 720, LEAST = 120, ROOM = 0.35, MOST_TIMES = 4;

function pieceOf({ box: { bottom, left, right, top }, now }: ClosePlace): Box {
  const { height, width } = now, side = (from: number, to: number, end: number): readonly [number, number] => { const half = Math.max(LEAST, (to - from) * (1 + ROOM * 2)) / 2, middle = (from + to) / 2; return [Math.max(0, Math.round(middle - half)), Math.min(end, Math.round(middle + half))]; }, [l, r] = side(left, right, width), [t, b] = side(top, bottom, height);
  return { left: l, top: t, right: Math.max(l + 1, r), bottom: Math.max(t + 1, b) };
}
function sameShare(before: Pixels, now: Pixels, { bottom, left, right, top }: Box): number {
  let same = 0, all = 0;
  for (let y = Math.max(0, Math.floor(top)); y < Math.min(now.height, bottom); y += 1) for (let x = Math.max(0, Math.floor(left)); x < Math.min(now.width, right); x += 1) { const p = (y * now.width + x) * 4; all += 1; if (now.data[p] === before.data[p] && now.data[p + 1] === before.data[p + 1] && now.data[p + 2] === before.data[p + 2]) same += 1; }
  return same / Math.max(1, all);
}
/** One question about all of them. */
export function closeAsk(wish: string, places: readonly ClosePlace[]): { readonly said: readonly Said[]; readonly read: (answer: string) => readonly (CloseSeen | null)[] } {
  const words = (text: string): Said => ({ is: 'words', text });
  return {
    said: [words(`The owner asked: ${JSON.stringify(wish)}`), ...places.flatMap((place, n): Said[] => {
      const box = pieceOf(place), wide = box.right - box.left, high = box.bottom - box.top, times = Math.min(MOST_TIMES, SHOWN / Math.max(wide, high)), show = (of: Pixels): Said => { const part = cut(onGreen(of), box); return { is: 'picture', pixels: sized(part, { width: Math.max(1, Math.round(wide * times)), height: Math.max(1, Math.round(high * times)) }) }; };
      const { before, now } = place, same = before && before.width === now.width && before.height === now.height ? before : null;
      return [...(same ? [words(`Place ${(n + 1).toString()}, the given photo, ${times.toFixed(1)} times enlarged:`), show(same)] : []), words(`Place ${(n + 1).toString()}, what came back, ${times.toFixed(1)} times enlarged:`), show(now), words(`${same ? `Of place ${(n + 1).toString()} ${Math.round(sameShare(same, now, place.box) * 100).toString()} % is the very same as in the photo, pixel for pixel. ` : ''}Said of place ${(n + 1).toString()}: ${JSON.stringify(place.why)}`)];
    })],
    read: (answer) => {
      let all: unknown = null;
      try { all = JSON.parse(answer.slice(answer.indexOf('{'), answer.lastIndexOf('}') + 1)); } catch { /* No answer: nothing is known of any. */ }
      const said = isRecord(all) && Array.isArray(all.places) ? (all.places as unknown[]).filter(isRecord) : [];
      return places.map((_, n) => { const one = said.find(({ place }) => place === n + 1); return one && typeof one.there === 'boolean' ? { isThere: one.there, isPlain: one.plain !== false, isOfStaying: one.stays === true, shows: typeof one.shows === 'string' ? one.shows : '' } : null; });
    },
  };
}
