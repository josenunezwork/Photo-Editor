import { useEditorStore } from '@/state/editorStore';
import type { Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { transparentPixelsRefusal } from '@/ui/canvas/lockRefusal';

import SelectionFillWorker from './selectionFill.worker?worker';
import { runGuidedOrClassicalSelectionFill } from './guidedSelectionFill';
import { readSeenUpTo } from './seenPixels';
import { prepareSelectionFill as prepare, type PreparedSelectionFill, type SelectionFillSource } from './selectionFill';
import { runSelectionFillWorker as runClassicalWorker, type SelectionFillOutcome, type SelectionFillRunOptions } from './selectionFillWorkerHost';
import type { SelectionFillKind } from './selectionFillWorkerProtocol';

/** Apart from the host so unit tests can run the host without a browser `Worker`. */
export const createSelectionFillWorker = (): Worker => new SelectionFillWorker();

/** `layer` belongs to the document in front: the caller checks that just before. */
export const prepareSelectionFill = (layer: Layer, source: SelectionFillSource, selection: Selection, kind: SelectionFillKind) => {
  const document = useEditorStore.getState().document;
  return prepare(layer, source, selection, kind, document ? (rect) => readSeenUpTo(document, layer.id, rect) : undefined,
    document && layer.transparencyLocked ? { skip: { ...transparentPixelsRefusal(document, layer), tone: 'refused' } } : undefined);
};

export function runSelectionFillWorker(
  createWorker: () => Worker,
  prepared: Pick<PreparedSelectionFill, 'kind' | 'region' | 'pixels' | 'state'>,
  options: SelectionFillRunOptions,
): Promise<SelectionFillOutcome> {
  if (createWorker !== createSelectionFillWorker) {
    return runClassicalWorker(createWorker, prepared, options);
  }
  return runGuidedOrClassicalSelectionFill(createWorker, prepared, options);
}

export { applySelectionFill } from './selectionFill';
