import type { HandPorts } from '@/lib/hand/play';
import { createSelectionFillWorker, runSelectionFillWorker } from '@/ui/canvas/pixelOps/selectionFillWorkerFactory';

/** The fill, in the worker that fills selections. */
export const handCanvasPorts: HandPorts = {
  fill: async (pixels, state, width, height, signal) => {
    const result = await runSelectionFillWorker(createSelectionFillWorker, {
      kind: 'texture', region: { x: 0, y: 0, w: width, h: height }, pixels: new Uint8ClampedArray(pixels), state: new Uint8Array(state),
    }, { signal });
    return result.kind === 'ok' ? result.pixels : null;
  },
};
