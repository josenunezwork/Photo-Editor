/** The last step of a cut: where it and the colors of its ground do not say the same, it is mended, or somebody looks once, or it says so. */
import { cut, scaled } from '@/lib/automation/askChain/picture';
import type { Pixels, Size } from '@/lib/automation/askChain/types';

import { lookAtCut, placesOf, type CutEye } from './cutEye';
import type { Finish, Finisher, Kept } from './cutOut';
import { mendCut } from './mendCut';
import { spotsOf } from './spots';

/** The long side of the copy in which the spots are looked for. */
const COPY = 1000;

export async function settled(made: Kept, how: Finish, eye: CutEye | null, finish: Finisher, signal: AbortSignal): Promise<Kept> {
  const { area } = how.one, part = cut(how.photo, area), small = scaled(part, COPY), before = coverOf(made, area, part), spots = spotsOf(small, small.width === part.width ? before : shrunk(before, part, small)), fill = spots.all.filter(({ kind }) => kind === 'bite').map(({ cells }) => cells);
  const filled = fill.length ? mendCut(part, before, small, { fill, open: [] }) : before, places = placesOf(spots);
  if (!fill.length && !places.length) return made;
  // A cut that is of no use, or that somebody has to look at in any case, is not worth a look of its own.
  const isWorthIt = eye && places.length > 0 && made.use === 'yes', said = isWorthIt ? await lookAtCut(small, shrunk(filled, part, small), how.thing, places, eye, signal) : null;
  signal.throwIfAborted();
  const open = places.filter((_, n) => said?.isGround[n]).map(({ cells }) => cells), unclear = places.filter((_, n) => typeof said?.isGround[n] !== 'boolean').length, cover = open.length ? mendCut(part, filled, small, { fill: [], open }) : filled;
  return finish({ ...how, cover, unclear }) ?? made;
}

/** What the cut covers, in the part it was found in. */
function coverOf({ left, pixels, top }: Kept, area: Finish['asked'], { height, width }: Size): Uint8Array {
  const out = new Uint8Array(width * height);
  for (let y = 0; y < pixels.height; y += 1) for (let x = 0, to = (y + top - area.top) * width + left - area.left; x < pixels.width; x += 1) out[to + x] = pixels.data[(y * pixels.width + x) * 4 + 3]!;
  return out;
}
function shrunk(cover: Uint8Array, from: Size, to: Size): Uint8Array {
  const gray: Pixels = { width: from.width, height: from.height, data: new Uint8ClampedArray(cover.length * 4) };
  cover.forEach((value, p) => { gray.data[p * 4 + 3] = value; });
  const { data } = scaled(gray, Math.max(to.width, to.height));
  return Uint8Array.from({ length: to.width * to.height }, (_, p) => data[p * 4 + 3]!);
}
