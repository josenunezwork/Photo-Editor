import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';
import { layerHasLockedAncestry, layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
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
  newLayer: 'New Layer',
  rasterize: 'Rasterize',
  maskSelected: 'This tool works on the layer’s pixels, and its mask is selected.',
  editPixels: 'Edit Pixels',
  showLayer: 'Show Layer',
  emptyLayer: (name: string) => {
    const trimmed = name.trim();
    return trimmed
      ? `“${trimmed}” is empty. This tool only changes pixels already on the layer.`
      : 'This layer is empty. This tool only changes pixels already on the layer.';
  },
  selectPhotoLayer: (name: string) => {
    const trimmed = name.trim();
    return trimmed && trimmed.length <= 22 ? `Select “${trimmed}”` : 'Select Photo Layer';
  },
} as const;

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

/** Nearest visible, unlocked pixel layer (preferring layers below) that can receive pixel-altering strokes. */
function nearestEditablePixelLayer(
  document: Document,
  layer: Layer,
  isLayerEmpty?: (candidate: Layer) => boolean,
): Layer | null {
  const index = document.layers.findIndex((item) => item.id === layer.id);
  const below = index > 0 ? document.layers.slice(0, index).reverse() : [];
  const above = index >= 0 ? document.layers.slice(index + 1) : document.layers;
  for (const candidate of [...below, ...above]) {
    if (
      candidate.id === layer.id
      || candidate.type !== 'raster'
      || candidate.text
      || candidate.vector
      || candidate.smartObject
      || !layerHasVisibleAncestry(document, candidate)
      || layerHasLockedAncestry(document, candidate)
      || isLayerEmpty?.(candidate)
    ) continue;
    return candidate;
  }
  return null;
}

/**
 * Shown once per layer after a stroke that only alters existing pixels changed nothing on an empty layer.
 * Offers to select the nearest editable pixel layer below (or above) so the next drag works immediately.
 */
export function emptyLayerRefusal(
  document: Document,
  layer: Layer,
  isLayerEmpty?: (candidate: Layer) => boolean,
): { readonly message: string; readonly action?: ToastAction } {
  const target = nearestEditablePixelLayer(document, layer, isLayerEmpty);
  return {
    message: paintRefusalCopy.emptyLayer(layer.name),
    ...(target ? {
      action: {
        label: paintRefusalCopy.selectPhotoLayer(target.name),
        run: onLiveLayer(document.id, layer.id, (live) => {
          if (live.document?.layers.some((item) => item.id === target.id)) live.setActiveLayer(target.id);
        }),
      },
    } : {}),
  };
}
