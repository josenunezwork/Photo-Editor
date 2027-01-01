/**
 * Openings of a cut in which a piece of it hangs free: the hands of a clock whose white dial was taken for the white wall behind it, the picture of a print whose paper was.
 * Nothing hangs in an opening by itself. Either the opening is a pale part of the thing, or what holds the piece was not found.
 */
import type { Box, Size } from '@/lib/automation/askChain/types';

import { boxIn, chosenOf, outsideOf, partsOf, runsOf } from './runs';

/** How much has to hang free to count, as a share of the opening and as one of the thing: less is a fleck. */
const OF_OPENING = 0.004, OF_THING = 0.001;

export function openingsWithLoosePieces(cover: Uint8Array, { height, width }: Size): Box[] {
  const thing = runsOf(cover, width, height, 128), pieces = partsOf(thing, 1), ground = outsideOf(thing), openings = partsOf(ground, 0), isSeen = new Uint8Array(pieces.parts.length + 1), hanging = new Float64Array(openings.parts.length + 1);
  for (let y = 0; y < height; y += 1) for (let n = thing.first[y]!; n < thing.last[y]!; n += 1) {
    const id = pieces.ids[n]!, x = thing.at[n * 2]!;
    if (isSeen[id]) continue;
    isSeen[id] = 1;
    // Right above the highest pixel of a piece lies what is all round it.
    if (y > 0) for (let over = ground.first[y - 1]!; over < ground.last[y - 1]!; over += 1) if (ground.at[over * 2]! <= x && x < ground.at[over * 2 + 1]!) hanging[openings.ids[over]!]! += pieces.parts[id - 1]!.pixels;
  }
  const all = pieces.parts.reduce((sum, { pixels }) => sum + pixels, 0);
  return openings.parts.filter(({ id, pixels, touchesFrame }) => !touchesFrame && hanging[id]! >= pixels * OF_OPENING && hanging[id]! >= all * OF_THING).flatMap(({ id }) => boxIn(chosenOf(ground, openings, (one) => one.id === id)) ?? []);
}
