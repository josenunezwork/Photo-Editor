import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { bakedFilterSourceRefusal } from '@/lib/layer/bakedFilterTarget';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import type { ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { useEditorStore } from '@/state/editorStore';
import { TOOL_CANVAS } from '@/ui/canvas/toolCanvas';

/** What a refused press on the canvas says, and the one step that lets the next press work. */
export interface PaintRefusal {
  readonly message: string;
  readonly action: ToastAction;
}

export const paintRefusalCopy = {
  liveContentNewLayer: (name: string, kind: 'text' | 'shape') => `“${name}” is a ${kind} layer. Paint on a new layer above it, or rasterize it.`,
  liveContentRasterize: (name: string, kind: 'text' | 'shape') => `“${name}” is a ${kind} layer. Rasterize it to use this tool.`,
  redrawnLayer: (name: string, kind: 'text layer' | 'shape layer' | 'Smart Object') => `“${name}” is a ${kind}, so pixels changed on it are lost at its next edit. Choose the photo’s layer, or rasterize this one.`,
  newLayer: 'New Layer',
  rasterize: 'Rasterize',
  maskSelected: 'This tool works on the layer’s pixels, and its mask is selected.',
  editPixels: 'Edit Pixels',
  showLayer: 'Show Layer',
} as const;

/** Runs against the live store: the notice can outlive the document or layer it was about. */
export function onLiveLayer(documentId: string, layerId: string, run: (state: ReturnType<typeof useEditorStore.getState>) => void): () => void {
  return () => {
    const live = useEditorStore.getState();
    if (live.document?.id === documentId && live.document.activeLayerId === layerId) run(live);
  };
}

/** A text or shape layer redraws its pixels from its content, so paint on it would not last. */
export function liveContentRefusal(document: Document, layer: Layer, tool: ToolId): PaintRefusal {
  const kind = layer.text ? 'text' : 'shape';
  if (TOOL_CANVAS[tool].paintsOnEmptyLayer) {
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

/**
 * Refuses a command that writes pixels where the layer would draw them anew from its words, shape or contents, and says so.
 * Null where the pixels stay.
 */
export function refuseRedrawnLayer(notify: ShowNotification, document: Document, layer: Layer): string | null {
  if (!bakedFilterSourceRefusal(layer)) return null;
  const message = paintRefusalCopy.redrawnLayer(layer.name, layer.text ? 'text layer' : layer.vector ? 'shape layer' : 'Smart Object');
  notify(message, 'refused', {
    label: paintRefusalCopy.rasterize,
    run: onLiveLayer(document.id, layer.id, (live) => (layer.text ? live.rasterizeTextLayer(layer.id)
      : layer.vector ? live.rasterizeVectorLayer(layer.id) : live.rasterizeSmartObject(layer.id))),
  });
  return message;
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
