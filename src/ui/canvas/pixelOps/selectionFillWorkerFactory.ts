import { registerPendingRasterCommit, useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { createId, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { transparentPixelsRefusal } from '@/ui/canvas/lockRefusal';

import SelectionFillWorker from './selectionFill.worker?worker';
import { masksHideAll, masksHideAllAsync } from './masksHideAll';
import { readSeenUpTo, readSeenUpToAsync } from './seenPixels';
import {
  applySelectionFill,
  outsideActiveLayer,
  prepareSelectionFill as prepare,
  prepareSelectionFillAsync as prepareAsync,
  runInteractiveSelectionFill,
  settleSelectionFillHistory as settleHistory,
  type PreparedSelectionFill,
  type SelectionFillAsyncSource,
  type SelectionFillHistorySettlement,
  type SelectionFillSkip,
  type SelectionFillSource,
} from './selectionFill';
import type { SelectionFillKind } from './selectionFillWorkerProtocol';

/** Apart from the host so unit tests can run the host without a browser `Worker`. */
export const createSelectionFillWorker = (): Worker => new SelectionFillWorker();

const maskChecked = (
  document: ReturnType<typeof useEditorStore.getState>['document'],
  layer: Layer,
  selection: Selection,
  prepared: PreparedSelectionFill | SelectionFillSkip,
): PreparedSelectionFill | SelectionFillSkip => {
  // A cut-out keeps its photo's pixels behind the mask: filled there, nothing on the photo would change. What is laid on
  // clear pixels (`seen`) is not in the layer yet, so its own picture cannot tell whether it will show.
  const { bounds, data, width } = selection;
  return 'skip' in prepared || prepared.seen || !document || !bounds || !masksHideAll(document, layer.id, bounds, (x, y) => data[y * width + x]!)
    ? prepared : outsideActiveLayer(layer.name);
};

/** `layer` belongs to the document in front: the caller checks that just before. */
export const prepareSelectionFill = (layer: Layer, source: SelectionFillSource, selection: Selection, kind: SelectionFillKind) => {
  const document = useEditorStore.getState().document;
  const prepared = prepare(layer, source, selection, kind, document ? (rect) => readSeenUpTo(document, layer.id, rect) : undefined,
    document && layer.transparencyLocked ? { skip: { ...transparentPixelsRefusal(document, layer), tone: 'refused' } } : undefined);
  return maskChecked(document, layer, selection, prepared);
};

/** Async sister of {@link prepareSelectionFill} for interactive canvas fills. */
export const prepareSelectionFillAsync = async (
  layer: Layer, source: SelectionFillAsyncSource, selection: Selection, kind: SelectionFillKind, signal?: AbortSignal, isLive?: () => boolean,
): Promise<PreparedSelectionFill | SelectionFillSkip> => {
  const document = useEditorStore.getState().document;
  const liveDoc = () => useEditorStore.getState().document === document && isLive?.() !== false;
  const prepared = await prepareAsync(
    layer,
    source,
    selection,
    kind,
    document ? (rect) => (liveDoc() ? readSeenUpToAsync(document, layer.id, rect, signal) : Promise.resolve(null)) : undefined,
    document && layer.transparencyLocked ? { skip: { ...transparentPixelsRefusal(document, layer), tone: 'refused' } } : undefined,
    signal,
    liveDoc,
  );
  if ('skip' in prepared || prepared.seen || !document || !selection.bounds || signal?.aborted || !liveDoc()) return prepared;
  const { bounds, data, width } = selection;
  const hidden = await masksHideAllAsync(document, layer.id, bounds, (x, y) => data[y * width + x]!, signal);
  if (signal?.aborted || !liveDoc()) return prepared;
  return hidden ? outsideActiveLayer(layer.name) : prepared;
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
  if (bridge.beginLazyLayerBackup) bridge.beginLazyLayerBackup(layerId, id);
  else if (bridge.stageLayerBackup) bridge.stageLayerBackup(layerId, id);
  else bridge.copyLayer(layerId, id);
  return id;
};

export { applySelectionFill, runInteractiveSelectionFill };
export { runSelectionFillWorker } from './selectionFillWorkerHost';
