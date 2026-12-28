import { registerPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createId, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { transparentPixelsRefusal } from '@/ui/canvas/lockRefusal';

import SelectionFillWorker from './selectionFill.worker?worker';
import { masksHideAll, masksHideAllAsync } from './masksHideAll';
import { readSeenUpTo, readSeenUpToAsync } from './seenPixels';
import {
  applySelectionFill,
  enlargedFillCoverage,
  outsideActiveLayer,
  prepareSelectionFill as prepare,
  prepareSelectionFillAsync as prepareAsync,
  runInteractiveSelectionFill,
  settleSelectionFillHistory as settleHistory,
  type PreparedSelectionFill,
  type PrepareSelectionFillOptions,
  type SelectionFillAsyncSource,
  type SelectionFillHistorySettlement,
  type SelectionFillSkip,
  type SelectionFillSource,
} from './selectionFill';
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

/** Async sister of {@link prepareSelectionFill} for interactive canvas fills. */
export const prepareSelectionFillAsync = async (
  layer: Layer, source: SelectionFillAsyncSource, selection: Selection, kind: SelectionFillKind, signal?: AbortSignal, isLive?: () => boolean,
): Promise<PreparedSelectionFill | SelectionFillSkip> => {
  const document = useEditorStore.getState().document;
  const liveDoc = () => useEditorStore.getState().document === document && isLive?.() !== false;
  const prepared = await prepareAsync(
    layer, source, selection, kind,
    document ? (rect) => (liveDoc() ? readSeenUpToAsync(document, layer.id, rect, signal) : Promise.resolve(null)) : undefined,
    document && layer.transparencyLocked ? { skip: { ...transparentPixelsRefusal(document, layer), tone: 'refused' } } : undefined,
    signal, liveDoc,
  );
  const { bounds, data, width } = selection;
  if ('skip' in prepared || prepared.seen || !document || !bounds || signal?.aborted || !liveDoc()) return prepared;
  const hidden = await masksHideAllAsync(document, layer.id, bounds, (x, y) => data[y * width + x]!, signal);
  return !signal?.aborted && liveDoc() && hidden ? outsideActiveLayer(layer.name) : prepared;
};

export const settleSelectionFillHistory = (
  opts: Omit<SelectionFillHistorySettlement, 'isCurrent' | 'registerPendingCommit'> & { readonly documentId: string },
): Promise<void> => settleHistory({
  ...opts,
  isCurrent: () => {
    const state = useEditorStore.getState();
    return state.document?.id === opts.documentId && state.resourceBridge === opts.bridge;
  },
  registerPendingCommit: registerPendingRasterCommit,
});

/** Stages a pre-fill layer backup without synchronous GPU readback when lazy/staged backups are available. */
export const stageSelectionFillBackup = (
  bridge: Pick<LayerResourceBridge, 'beginLazyLayerBackup' | 'stageLayerBackup' | 'copyLayer'>,
  layerId: string,
): string => {
  const id = createId('fill-backup');
  if (bridge.beginLazyLayerBackup?.(layerId, id)) return id;
  if (bridge.stageLayerBackup?.(layerId, id)) return id;
  bridge.copyLayer(layerId, id);
  return id;
};

/** The names in History of the marks that are drawn around a thing by hand. */
const HAND_DRAWN: ReadonlySet<string> = new Set(['Lasso select', 'Snap lasso to edge', 'Polygon lasso select', 'Quick mask paint']);
/** Whether the selection there is now was just drawn by hand. A rectangle, or what the app itself found, is meant as it is. */
export const isDrawnByHand = (): boolean => HAND_DRAWN.has(useEditorStore.getState().history.undoStack.at(-1)?.label ?? '');

export { applySelectionFill, enlargedFillCoverage, runInteractiveSelectionFill };
export { runSelectionFillWorker } from './selectionFillWorkerHost';
export { tellOfFill } from './fillVersions';
