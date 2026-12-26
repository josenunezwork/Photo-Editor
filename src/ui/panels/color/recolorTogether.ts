import { tileRectsForDirtyRect } from '@/engine/gl/rasterTileRects';
import { admitPredictedDocumentByteGrowth } from '@/lib/document/documentByteAdmission';
import { estimateDocumentRetainedBytes } from '@/lib/document/documentTabs';
import type { ShapeLayerGrowth } from '@/lib/vector/shapeSourcePlan';
import { renderVectorToPixels, vectorPaintBounds } from '@/lib/vector/vector';
import type { Document } from '@/model/Document';
import { createId, type Layer } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';
import { createTextSourceHistory } from '@/state/textSourceHistory';
import { createVectorSourceHistory } from '@/state/vectorSourceHistory';

/** One layer's pixels in both colors. A text looks itself up in the document on the canvas, so each run is told which that is. */
interface LayerPixels {
  readonly redo: (shown: Document) => void;
  readonly undo: (shown: Document) => void;
  readonly retire: () => void;
  readonly bytes: number;
  readonly backupIds: readonly string[];
}

/** One that cannot go back must not keep the others in the wrong color. */
function putBack(steps: readonly LayerPixels[], way: 'redo' | 'undo', shown: Document): void {
  for (const step of steps) {
    try { step[way](shown); } catch { continue; }
  }
}

/** Every layer or none: when one is refused the document stays as it was, so the pixels already changed go back to it. */
function runAll(steps: readonly LayerPixels[], way: 'redo' | 'undo', shown: Document): void {
  const done: LayerPixels[] = [];
  try {
    for (const step of steps) {
      step[way](shown);
      done.unshift(step);
    }
  } catch (error) {
    putBack(done, way === 'redo' ? 'undo' : 'redo', shown);
    throw error;
  }
}

/**
 * Several texts and shapes changed in one History step, with the pixels of each. The store's own text and shape edits
 * make one step per layer. `growth` is for a shape among them that needs a wider layer. False, with nothing changed,
 * when there is no memory for it.
 */
export function recolorTogether(
  label: string,
  before: Document,
  colored: ReadonlyMap<string, Layer>,
  growth?: ShapeLayerGrowth | ReadonlyMap<string, ShapeLayerGrowth> | null,
): boolean {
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
  const growthOf = (layerId: string): ShapeLayerGrowth | null => (
    !growth ? null : 'layer' in growth ? (growth.layer.id === layerId ? growth : null) : growth.get(layerId) ?? null
  );
  const pixelsOf = (layer: Layer, next: Layer): LayerPixels | null => {
    if (next.vector) {
      const source = shapes.prepare({ layer, previousLayer: layer, next: next.vector, growth: growthOf(layer.id) });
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
    return { redo: shown => source.redo(shown, after), undo: shown => source.undo(before, shown), retire: source.retire,
      bytes: source.memoryBytes ?? 0, backupIds: source.usesGpuBackup ? [beforeId] : [] };
  };

  const done: LayerPixels[] = [];
  const takeBack = () => {
    const changed = done.splice(0).reverse();
    putBack(changed, 'undo', before);
    for (const { backupIds, retire } of changed) {
      retire();
      for (const id of backupIds) resourceBridge.disposeBackup(id);
    }
  };
  try {
    for (const layer of before.layers) {
      const next = colored.get(layer.id);
      if (!next) continue;
      const pixels = pixelsOf(layer, next);
      if (!pixels) { takeBack(); return false; }
      pixels.redo(before);
      done.push(pixels);
      kept += pixels.bytes;
    }
    if (store.getState().document !== before || store.getState().history !== history) { takeBack(); return false; }
    const steps = [...done];
    const lastFirst = [...done].reverse();
    const witness = store.getState().commitCompletedDocumentResourceCommand(label, before, after,
      () => runAll(steps, 'redo', before), () => runAll(lastFirst, 'undo', after),
      steps.flatMap(step => step.backupIds), steps.reduce((sum, step) => sum + step.bytes, 0),
      { onRetire: () => { for (const { retire } of steps) retire(); } });
    if (!witness) takeBack();
    return witness !== null;
  } catch {
    // Once the document has the new colors, its pixels stay with it.
    if (store.getState().document === before) takeBack();
    return store.getState().document !== before;
  }
}
