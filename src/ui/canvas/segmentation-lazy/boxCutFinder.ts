/**
 * The object finder behind Ask's Point as a second opinion for `cutOut`: told by a box where the thing lies, it keeps apart what the
 * free finder takes for one, a mug and the spoon beside it. Only where it lies on this device already: nothing here offers or
 * downloads it.
 */
import type { SamFinder } from '@/lib/automation/cutTool/samLooks';
import { promptObjectModelAllowed } from '@/lib/segmentation/promptObjectModelChoice';

import { askObjectSelectorDeclined } from './askObjectSelector';
import { promptSegmentationClient } from './promptSegmentationClient';

export async function boxCutFinder(): Promise<SamFinder | null> {
  if (!promptObjectModelAllowed() || askObjectSelectorDeclined() || !await promptSegmentationClient().isCached()) return null;
  return {
    byName: () => Promise.resolve(null),
    async inBox({ data, height, width }, box, signal) {
      const read = await promptSegmentationClient().inBox({ frame: { width, height, rgba: new Uint8Array(data.buffer, data.byteOffset, data.byteLength) }, box, signal });
      signal.throwIfAborted();
      if (!read.ok) return null;
      // `samLooks` reads the first and the third for the whole thing: those are the two likeliest.
      const [first, second, third] = read.value;
      return { outlines: [first!, third!, second!] };
    },
  };
}
