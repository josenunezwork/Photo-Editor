/** The whole thing under one click with Quick Selection. Loaded at the first such click; all of it on this device. */
import type { Compositor } from '@/engine/Compositor';
import { subjectAlphaSelection } from '@/lib/selection/subjectSelection';
import type { Document } from '@/model/Document';
import type { Selection } from '@/model/Selection';

import { runThingUnderClickWorker } from './subjectCutoutWorkerClient';

/** Longest side of the photo the thing is looked for in; its edge is then drawn at the photo's own size. */
const LOOK_EDGE = 1500;

/** What stands under a document pixel as a selection, or null where nothing stands apart there. `drawn` is told after each look at the photo, which uses the canvas's own GPU. */
export async function findThingAtClick(compositor: Compositor, document: Document, { x, y }: { readonly x: number; readonly y: number }, drawn: () => void, signal: AbortSignal): Promise<Selection | null> {
  const { height, width } = document, photo: Document = { ...document, selection: null };
  if (x < 0 || y < 0 || x >= width || y >= height) return null;
  const sample = async (edge: number) => {
    if (signal.aborted) return null;
    const read = await compositor.captureCompositeSampleAsync(photo, edge, signal);
    drawn();
    return signal.aborted ? null : read;
  };
  const found = await runThingUnderClickWorker(x / width, y / height, false, width, height, {
    preview: () => sample(LOOK_EDGE), full: () => sample(Math.max(width, height)),
    refine: async (seed, grid) => {
      const fitted = signal.aborted ? null : await compositor.refineSubjectCutoutGpu(photo, seed, grid, signal);
      drawn();
      return fitted;
    },
  }, signal);
  if (signal.aborted || !found) return null;
  const thing = subjectAlphaSelection(width, height, found.thing);
  return thing.bounds ? thing : null;
}
