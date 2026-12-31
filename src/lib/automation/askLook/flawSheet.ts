/** The most doubtful places of a finished picture on one sheet, the photo beside the result at 100 percent, instead of the whole of both again. */
import { cut } from '@/lib/automation/askChain/picture';
import { CHANGES_EDGE, type Box, type Pixels } from '@/lib/automation/askChain/types';
import { sheet } from '@/lib/automation/askSet/sheets';

import type { Flaw } from './flaws';

/** Places on a sheet, two in a row, and the side of what is shown of each. */
const MOST = 6, SIDE = 356;
/** No hint fainter than this is worth a look. */
const LEAST = 0.4;

export interface CloseUps { readonly pixels: Pixels; /** What each number shows, in its order; `box` is what is seen of the picture. */ readonly places: readonly { readonly number: number; readonly box: Box; readonly flaws: readonly Flaw[] }[] }

const around = ([x, y]: Flaw['at'], { height, width }: Pixels): Box => { const w = Math.min(SIDE, width), h = Math.min(SIDE, height), left = Math.min(width - w, Math.max(0, Math.round(x - w / 2))), top = Math.min(height - h, Math.max(0, Math.round(y - h / 2))); return { left, top, right: left + w, bottom: top + h }; };

/** Null where nothing is doubtful: then there is nothing to look at. Flaws that are seen in one close-up share it. */
export function flawSheet(before: Pixels, after: Pixels, flaws: readonly Flaw[]): CloseUps | null {
  const places: { readonly box: Box; readonly flaws: Flaw[] }[] = [];
  for (const flaw of [...flaws].sort((one, other) => other.sure - one.sure)) {
    if (flaw.sure < LEAST) break;
    const [x, y] = flaw.at, room = SIDE / 6, seen = places.find(({ box }) => x > box.left + room && x < box.right - room && y > box.top + room && y < box.bottom - room);
    if (seen) seen.flaws.push(flaw); else if (places.length < MOST) places.push({ box: around(flaw.at, after), flaws: [flaw] });
  }
  if (!places.length) return null;
  const pixels = sheet(places.flatMap(({ box }, n) => [before, after].map((of) => ({ picture: cut(of, box), number: n + 1 }))), places.length > 1 ? 4 : 2, SIDE);
  if (Math.max(pixels.width, pixels.height) > CHANGES_EDGE) throw new Error('A sheet of close-ups is larger than what a question takes.');
  return { pixels, places: places.map((one, n) => ({ number: n + 1, ...one })) };
}
