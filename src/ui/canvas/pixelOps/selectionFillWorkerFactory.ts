import { useEditorStore } from '@/state/editorStore';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { transparentPixelsRefusal } from '@/ui/canvas/lockRefusal';

import SelectionFillWorker from './selectionFill.worker?worker';
import { masksHideAll } from './masksHideAll';
import { readSeenUpTo } from './seenPixels';
import { outsideActiveLayer, prepareSelectionFill as prepare, type PrepareSelectionFillOptions, type SelectionFillSource } from './selectionFill';
import type { SelectionFillKind } from './selectionFillWorkerProtocol';

/** Apart from the host so unit tests can run the host without a browser `Worker`. */
export const createSelectionFillWorker = (): Worker => new SelectionFillWorker();

/** `layer` belongs to the document in front: the caller checks that just before. */
export const prepareSelectionFill = (
  layer: Layer, source: SelectionFillSource, selection: Selection, kind: SelectionFillKind, options?: PrepareSelectionFillOptions,
) => {
  const document = useEditorStore.getState().document;
  const prepared = prepare(layer, source, selection, kind, document ? (rect) => readSeenUpTo(document, layer.id, rect) : undefined,
    document && layer.transparencyLocked ? { skip: { ...transparentPixelsRefusal(document, layer), tone: 'refused' } } : undefined, options);
  // A cut-out keeps its photo's pixels behind the mask: filled there, nothing on the photo would change. What is laid on
  // clear pixels (`seen`) is not in the layer yet, so its own picture cannot tell whether it will show.
  const { bounds, data, width } = selection;
  return 'skip' in prepared || prepared.seen || !document || !bounds || !masksHideAll(document, layer.id, bounds, (x, y) => data[y * width + x]!)
    ? prepared : outsideActiveLayer(layer.name);
};
export { applySelectionFill, enlargedFillCoverage } from './selectionFill';
export { runSelectionFillWorker } from './selectionFillWorkerHost';
