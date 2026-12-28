import type { Selection } from '@/model/Selection';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';
import { askForAskAreaFinder } from './area/askAreaFinderQuestion';
import { askAreaSelectorEnvironment, prefetchAskAreaSelector } from './area/askAreaSegmentation';

/**
 * Whether the object finder tells what stands under a click. Where it is missing, Ask's own question comes first, and
 * only a press on Download brings it; the click waits for both.
 */
export async function finderForTakingOut(signal: AbortSignal): Promise<boolean> {
  if (!askAreaSelectorEnvironment()) return false;
  const allowed = promptObjectModelAllowed();
  return await askForAskAreaFinder(signal) && !signal.aborted && await prefetchAskAreaSelector(!allowed);
}

/**
 * Without the finder a thing is guessed from color and edge. A guess that runs over more than half of the photo's width or
 * height took its neighbors along (a far walker, the shore and a dog's head), so it is not filled.
 */
export const guessRunsOn = ({ bounds, height, width }: Selection): boolean => bounds !== null && (bounds.w > width / 2 || bounds.h > height / 2);
