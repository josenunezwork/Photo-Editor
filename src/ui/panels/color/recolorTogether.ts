import { tileRectsForDirtyRect } from '@/engine/gl/rasterTileRects';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import { renderVectorToPixels, vectorPaintBounds } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createTextSourceHistory } from '@/state/textSourceHistory';
import { createVectorSourceHistory } from '@/state/vectorSourceHistory';

interface LayerPixels { readonly redo: () => void; readonly undo: () => void; readonly retire: () => void; readonly bytes: number; readonly backupIds: readonly string[] }

const inTurn = (steps: readonly (() => void)[]) => () => { for (const step of steps) step(); };

/**
 * Several texts and shapes changed in one History step, with the pixels of each. The store's own text and shape edits
 * make one step per layer. False, with nothing changed, when there is no memory for it.
 */
export function recolorTogether(label: string, before: Document, colored: ReadonlyMap<string, Layer>): boolean {
  const store = useEditorStore;
  const { history, resourceBridge } = store.getState();
  const after: Document = { ...before, layers: before.layers.map(layer => colored.get(layer.id) ?? layer) };
  if (!resourceBridge) return store.getState().commitDocumentChange(label, before, after) !== null;
  // What the layers done so far keep; History counts it only once all of them are.
  let kept = 0;
  const admit = (keptBytes: number, workingBytes: number) => {
    const { document, history: now } = store.getState();
    return document !== null && admitPredictedDocumentByteGrowth({
      beforeDocument: document, predictedAfterRetainedBytes: estimateDocumentRetainedBytes(document) + workingBytes,
      historyBytes: now.estimatedMemoryBytes, additionalCommandHistoryBytes: kept + keptBytes, history: now, afterKeepsLiveSelection: true,
    }).admitted;
  };
  const shapes = createVectorSourceHistory({
    drawing: { render: (...region) => renderVectorToPixels(...region), paintBounds: vectorPaintBounds, tileRects: tileRectsForDirtyRect },
    getBridge: () => store.getState().resourceBridge,
    admit: (_layer, keptBytes, workingBytes) => admit(keptBytes, workingBytes),
    refusal: () => 'There is not enough memory for these shapes.',
    onCleanupFailure: () => undefined,
  });
  const pixelsOf = (layer: Layer, next: Layer): LayerPixels | null => {
    if (next.vector) {
      const source = shapes.prepare({ layer, previousLayer: layer, next: next.vector });
      return source && source !== 'refused' ? { redo: () => source.redo(before, after), undo: source.undo, retire: source.retire,
        bytes: source.memoryBytes, backupIds: source.backupIds ?? [] } : null;
    }
    const beforeId = createId('text-before');
    const source = createTextSourceHistory({
      layer, plannedLayer: next, beforeId, getState: store.getState, onCleanupFailure: () => undefined,
      // Only a store without a canvas draws this way, and that one has left above.
      renderCurrent: () => undefined,
      admit,
    });
    // Taken back before the new colors are in, a text is still found by its old ones.
    return { redo: () => source.redo(before, after), undo: () => source.undo(before, store.getState().document === before ? before : after), retire: source.retire,
      bytes: source.memoryBytes ?? 0, backupIds: source.usesGpuBackup ? [beforeId] : [] };
  };

  const done: LayerPixels[] = [];
  const takeBack = () => {
    for (const pixels of done.splice(0).reverse()) {
      try { pixels.undo(); } finally {
        pixels.retire();
        for (const id of pixels.backupIds) resourceBridge.disposeBackup(id);
      }
    }
  };
  try {
    for (const layer of before.layers) {
      const next = colored.get(layer.id);
      if (!next) continue;
      const pixels = pixelsOf(layer, next);
      if (!pixels) { takeBack(); return false; }
      pixels.redo();
      done.push(pixels);
      kept += pixels.bytes;
    }
    if (store.getState().document !== before || store.getState().history !== history) { takeBack(); return false; }
    const steps = [...done];
    const witness = store.getState().commitCompletedDocumentResourceCommand(label, before, after,
      inTurn(steps.map(step => step.redo)), inTurn(steps.map(step => step.undo).reverse()),
      steps.flatMap(step => step.backupIds), steps.reduce((sum, step) => sum + step.bytes, 0),
      { onRetire: inTurn(steps.map(step => step.retire)) });
    if (!witness) takeBack();
    return witness !== null;
  } catch {
    // Once the document has the new colors, its pixels stay with it.
    if (store.getState().document === before) takeBack();
    return store.getState().document !== before;
  }
}
