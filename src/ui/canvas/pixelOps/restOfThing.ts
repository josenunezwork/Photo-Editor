import { holesOf } from '@/lib/fill/contentAwareFill';
import { viewOf, type HoleView } from '@/lib/fill/holeView';
import { FOUND_CELLS, hideStanding, holeCells, leftStanding, pictureForFinder, placesToAsk } from '@/lib/fill/leftStanding';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import { promptSegmentationClient } from '@/ui/canvas/segmentation-lazy/promptSegmentationClient';
import { takeCells, takeShadow } from '@/lib/fill/widerHole';
import type { PreparedSelectionFill } from './selectionFill';

/** Where the rest of a thing stands: the cells of `view`, a part of the layer's own pixels. */
export interface RestOfThing { readonly view: HoleView; readonly cells: Uint8Array }

/** The finder reads the photo in this size. */
const SIDE = 512;
/** A finder that hangs is left after this, in milliseconds. It needs half a second, and some seconds the first time. */
const WAIT = 20_000;
/** So many of the finder's answers have to agree before the rest of a thing is taken out unasked; then the thinnest rim counts. */
const SURE = 3;
/** What is taken out goes so many cells further than what is hidden: the dark line where a thing stands on the ground spoils the fill. */
const EDGE = 1;
let named = 0;

/**
 * What a mark left out of the thing in it, by the object finder: that is hidden from the fill, in `state`. Null when
 * nothing was left out, undefined when nobody looked: the finder is not on this device, or it was too slow.
 * With `isRough`, for a mark drawn by hand, what surely belongs to the thing becomes a part of the hole, with the shadow
 * it lays there: `taken`.
 */
export async function hideRestOfThing({ region, pixels, state }: Pick<PreparedSelectionFill, 'region' | 'pixels' | 'state'>, signal: AbortSignal, isRough = false): Promise<RestOfThing | 'taken' | null | undefined> {
  if (!promptObjectModelAllowed()) return undefined;
  const finder = promptSegmentationClient(), image = { width: region.w, height: region.h, data: pixels }, hole = holesOf(state, null, region.w).get(0);
  if (!hole || !await finder.isCached()) return undefined;
  const view = viewOf(region.w, region.h, hole), cells = holeCells(image, state, view), points = placesToAsk(cells), sampleKey = `rest-of-thing:${String(named += 1)}`;
  const late = AbortSignal.any([signal, AbortSignal.timeout(WAIT)]), output = { width: FOUND_CELLS, height: FOUND_CELLS };
  const read = await finder.encode({ sampleKey, frame: { width: SIDE, height: SIDE, rgba: pictureForFinder(image, view, SIDE) }, transfer: true, mayDownload: false, signal: late });
  if (!read.ok) return undefined;
  const answers = await Promise.all((['click', 'part'] as const).flatMap((mode) => points.map((point) => finder.decode({ sampleKey, points: [point], mode, output, signal: late }))));
  if (late.aborted) return undefined;
  const things = answers.flatMap((answer) => (answer.ok ? [answer.value.alpha] : [])), sure = isRough ? leftStanding(cells, things, SURE, 1, EDGE) : null;
  if (sure) { takeCells(image, state, view, sure, FOUND_CELLS); takeShadow(image, state); return 'taken'; }
  const rest = leftStanding(cells, things);
  if (!rest) return null;
  hideStanding(image, state, view, rest);
  if (isRough) takeShadow(image, state);
  return { view: { ...view, x: view.x + region.x, y: view.y + region.y }, cells: rest };
}
