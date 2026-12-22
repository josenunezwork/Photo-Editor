import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';

/** What a refused press on the canvas says, and the one step that lets the next press work. */
export interface PaintRefusal {
  readonly message: string;
  readonly action: ToastAction;
}

export const paintRefusalCopy = {
  liveContentNewLayer: (name: string, kind: 'text' | 'shape') => `“${name}” is a ${kind} layer. Paint on a new layer above it, or rasterize it.`,
  liveContentRasterize: (name: string, kind: 'text' | 'shape') => `“${name}” is a ${kind} layer. Rasterize it to use this tool.`,
  newLayer: 'New Layer',
  rasterize: 'Rasterize',
  maskSelected: 'This tool works on the layer’s pixels, and its mask is selected.',
  editPixels: 'Edit Pixels',
  showLayer: 'Show Layer',
} as const;

/** Tools whose result makes sense on an empty layer over the picture; the rest only change pixels already there. */
const PAINTS_ON_EMPTY_LAYER: ReadonlySet<ToolId> = new Set(['brush', 'pencil', 'bucket', 'gradient', 'clone', 'heal']);

/** Runs against the live store: the notice can outlive the document or layer it was about. */
function onLiveLayer(documentId: string, layerId: string, run: (state: ReturnType<typeof useEditorStore.getState>) => void): () => void {
  return () => {
    const live = useEditorStore.getState();
    if (live.document?.id === documentId && live.document.activeLayerId === layerId) run(live);
  };
}

/** A text or shape layer redraws its pixels from its content, so paint on it would not last. */
export function liveContentRefusal(document: Document, layer: Layer, tool: ToolId): PaintRefusal {
  const kind = layer.text ? 'text' : 'shape';
  if (PAINTS_ON_EMPTY_LAYER.has(tool)) {
    return {
      message: paintRefusalCopy.liveContentNewLayer(layer.name, kind),
      action: {
        label: paintRefusalCopy.newLayer,
        run: onLiveLayer(document.id, layer.id, (live) => {
          live.addLayer();
          // A new layer is empty: Clone and Healing can only copy to it from the layers below.
          if (tool === 'clone' || tool === 'heal') live.updateToolOptions({ cloneSampleMerged: true });
        }),
      },
    };
  }
  return {
    message: paintRefusalCopy.liveContentRasterize(layer.name, kind),
    action: {
      label: paintRefusalCopy.rasterize,
      run: onLiveLayer(document.id, layer.id, (live) => (layer.text ? live.rasterizeTextLayer(layer.id) : live.rasterizeVectorLayer(layer.id))),
    },
  };
}

export function maskSelectedRefusal(document: Document, layer: Layer): PaintRefusal {
  return {
    message: paintRefusalCopy.maskSelected,
    action: {
      label: paintRefusalCopy.editPixels,
      run: onLiveLayer(document.id, layer.id, (live) => live.setActiveEditTarget({ kind: 'layer', layerId: layer.id })),
    },
  };
}

/** Offered only when the layer's own eye is what hides it; a hidden group or 0% opacity needs a look in Layers. */
export function showLayerAction(document: Document, layer: Layer): ToastAction | undefined {
  if (layer.visible) return undefined;
  const shown = { ...layer, visible: true };
  if (!layerHasVisibleAncestry({ ...document, layers: document.layers.map((item) => (item.id === layer.id ? shown : item)) }, shown)) return undefined;
  return { label: paintRefusalCopy.showLayer, run: onLiveLayer(document.id, layer.id, (live) => live.setLayerVisibility(layer.id, true)) };
}
