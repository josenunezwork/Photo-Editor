import { maskCompositeGeometry } from '@/lib/layer/maskProperties';
import type { SelectionSourceChannel } from '@/lib/selection/maskSelection';
import { prepareMaskSelection } from '@/lib/selection/maskSelectionWorker';
import { activeLayerOf, findLayerById } from '@/model/Layer';
import type { SelectionCombineMode } from '@/model/Selection';
import { attachSelectionBlockSummary } from '@/model/selectionBlockSummary';
import type { EditorState } from './editorStore';

type LayerSelectionResult = Awaited<ReturnType<EditorState['alphaToSelection']>>;

const MASK_SELECTION_LABELS: Record<SelectionCombineMode, string> = {
  replace: 'Mask to selection',
  add: 'Add mask to selection',
  subtract: 'Subtract mask from selection',
  intersect: 'Intersect mask with selection',
};

/** What the store lends the capture: its state, the stroke registry, and the names of the History steps. */
interface LayerSelectionCapturePorts {
  readonly get: () => EditorState;
  readonly subscribe: (listener: (state: EditorState) => void) => () => void;
  readonly assertDocumentMutationAllowed: () => void;
  readonly flushPendingRasterCommit: () => void;
  readonly hasPendingRasterCommit: () => boolean;
  readonly alphaSelectionLabels: Record<SelectionCombineMode, string>;
}

/** A selection made from a layer's pixels: its transparency, its brightness or its mask. One runs at a time. */
export function createLayerSelectionCapture({
  get, subscribe, assertDocumentMutationAllowed, flushPendingRasterCommit, hasPendingRasterCommit, alphaSelectionLabels,
}: LayerSelectionCapturePorts) {
  let pendingLayerSelection: AbortController | null = null;

  const selectFromLayer = async (
    channel: SelectionSourceChannel,
    layerId?: string | null,
    mode?: SelectionCombineMode,
    callerSignal?: AbortSignal,
  ): Promise<LayerSelectionResult> => {
    if (callerSignal?.aborted) return 'superseded';
    try { flushPendingRasterCommit(); } catch { return 'unavailable'; }
    const before = get();
    const { document, history, resourceBridge: bridge } = before;

    if (!document) {
      return 'no-document';
    }

    const layer = layerId == null ? activeLayerOf(document) : findLayerById(document.layers, layerId);

    if (!layer || (channel === 'mask' ? !layer.hasMask : layer.type !== 'raster')) {
      return 'no-layer';
    }

    if (!bridge || (channel === 'mask'
      ? !bridge.readEffectiveMaskPixelsAsync && !bridge.readMaskPixels
      : !bridge.readLayerSelectionPixelsAsync)) {
      return 'unavailable';
    }
    if (bridge.isDocumentEditActive?.()) return 'superseded';

    pendingLayerSelection?.abort();
    const controller = new AbortController();
    pendingLayerSelection = controller;
    const signal = callerSignal ? AbortSignal.any([callerSignal, controller.signal]) : controller.signal;
    const isCurrent = (state: EditorState) => state.document === document && state.history === history
      && state.resourceBridge === bridge && state.documentReplacementEpoch === before.documentReplacementEpoch
      && state.hubOpen === before.hubOpen && state.quickMaskActive === before.quickMaskActive
      && state.effectDraft === before.effectDraft && state.opacityDraft === before.opacityDraft
      && state.automationDocumentIsolationActive === before.automationDocumentIsolationActive;
    // A round trip through a different document or bridge also invalidates this capture.
    const unsubscribe = subscribe(state => {
      if (!isCurrent(state)) controller.abort();
    });

    try {
      assertDocumentMutationAllowed();
      const pixels = channel === 'mask'
        ? (bridge.readEffectiveMaskPixelsAsync
          ? await bridge.readEffectiveMaskPixelsAsync(layer, signal)
          : bridge.readMaskPixels?.(layer))
        : await bridge.readLayerSelectionPixelsAsync?.(layer, channel === 'alpha', signal);
      if (signal.aborted) return 'superseded';
      if (!pixels) return 'unavailable';

      const geometry = channel === 'mask' ? maskCompositeGeometry(layer) : layer;
      const { offset, rotation, size, sourceSize, quad } = geometry;
      const prepared = await prepareMaskSelection({
        pixels, channel, geometry: { offset, rotation, size, sourceSize, quad },
        width: document.width, height: document.height, current: document.selection, mode,
      }, signal);
      if (signal.aborted || !isCurrent(get()) || hasPendingRasterCommit() || bridge.isDocumentEditActive?.()) {
        return 'superseded';
      }
      if (!prepared) return 'unavailable';
      if (prepared === 'empty') return 'empty';

      const { selection, summary } = prepared;
      if (selection && summary) attachSelectionBlockSummary(selection, summary);
      unsubscribe();
      const label = channel === 'mask' ? MASK_SELECTION_LABELS[mode ?? 'replace']
        : channel === 'luminosity' ? 'Select luminosity'
          : alphaSelectionLabels[mode ?? 'replace'];
      get().setSelectionDirect(selection, label);
      return 'applied';
    } catch {
      return signal.aborted ? 'superseded' : 'unavailable';
    } finally {
      unsubscribe();
      if (pendingLayerSelection === controller) pendingLayerSelection = null;
    }
  };

  return { selectFromLayer, abortPendingLayerSelection: () => { pendingLayerSelection?.abort(); } };
}
