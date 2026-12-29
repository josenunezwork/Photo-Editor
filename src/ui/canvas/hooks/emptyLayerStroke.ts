import type { Compositor } from '@/engine/Compositor';
import { layerHasLockedAncestry, layerHasVisibleAncestry, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { operationNotificationPolicy, type ShowNotification } from '@/lib/platform/notifications';
import type { Document } from '@/model/Document';
import { findLayerById, layerSourceSize, type Layer } from '@/model/Layer';
import type { PointShape } from '@/model/Selection';
import { useEditorStore, type LayerResourceBridge } from '@/state/editorStore';
import { mirrorPoints } from '@/tools/paint/symmetry';
import type { ToastAction } from '@/ui/canvas/CanvasActionsContext';

import { onLiveLayer } from './paintRefusal';
import { dabReachesSelection, type Watch } from './useSelectionLimitNotice';

export const emptyLayerCopy = {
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

/**
 * True when `layer` is confirmed to hold zero visible pixels. Returns false on
 * a cut-out piece, a non-raster layer, a lost graphics context, or any read the
 * graphics card could not complete — never blaming an empty layer without proof.
 */
export function isRasterLayerEmpty(
  layer: Layer,
  bridge: LayerResourceBridge | null,
  compositor: Pick<Compositor, 'isContextLost' | 'layerPixelBoundsAreKnown'> | null,
): boolean {
  if (layer.type !== 'raster' || layer.text || layer.vector || layer.smartObject) return false;
  if (compositor?.isContextLost?.() === true) return false;
  if (bridge?.readLayerPixelBounds) {
    const bounds = bridge.readLayerPixelBounds(layer);
    if (bounds !== null) return false;
    return compositor?.layerPixelBoundsAreKnown ? compositor.layerPixelBoundsAreKnown(layer) : true;
  }
  const histogram = bridge?.captureHistogram?.(layer);
  return histogram !== null && histogram !== undefined && histogram.sampleCount === 0;
}

/** True when a round dab in document pixels overlaps the layer's source rectangle. */
function pointReachesLayer(layer: Layer, point: PointShape, radius: number): boolean {
  const local = tryDocumentToSourcePoint(layer, point);
  if (!local || !Number.isFinite(local.x) || !Number.isFinite(local.y)) return false;
  const { w, h } = layerSourceSize(layer);
  const rx = Math.max(1, radius * (w / Math.max(1, layer.size.w)));
  const ry = Math.max(1, radius * (h / Math.max(1, layer.size.h)));
  return local.x > -rx && local.y > -ry && local.x < w + rx && local.y < h + ry;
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
    message: emptyLayerCopy.emptyLayer(layer.name),
    ...(target ? {
      action: {
        label: emptyLayerCopy.selectPhotoLayer(target.name),
        run: onLiveLayer(document.id, layer.id, (live) => {
          if (live.document?.layers.some((item) => item.id === target.id)) live.setActiveLayer(target.id);
        }),
      },
    } : {}),
  };
}

/** True when the stroke went over the layer and, with a selection, over some selected pixel. */
function strokeCouldPaint({ document, points, radius, stroke }: Watch, layer: Layer): boolean {
  const { selection } = document;
  const axis = { cx: document.width / 2, cy: document.height / 2 };
  let overLayer = false;
  let reachedSelection = selection === null;
  let from = points[0]!;
  for (const to of points) {
    const steps = Math.max(1, Math.ceil(Math.hypot(to.x - from.x, to.y - from.y) / Math.max(1, radius / 2)));
    for (let step = 1; step <= steps; step += 1) {
      const x = from.x + (to.x - from.x) * step / steps;
      const y = from.y + (to.y - from.y) * step / steps;
      const dabs = [{ x, y }, ...mirrorPoints({ x, y }, stroke.symmetryMode ?? 'off', axis, stroke.radialSymmetry)];
      overLayer ||= dabs.some((dab) => pointReachesLayer(layer, dab, radius));
      reachedSelection ||= selection !== null && dabs.some((dab) => dabReachesSelection(selection, dab, radius));
      if (overLayer && reachedSelection) return true;
    }
    from = to;
  }
  return false;
}

/** `${documentId}:${layerId}` of the layers already told about, until a stroke lands on them. */
const toldLayers = new Set<string>();

/** Says why a finished stroke that changed nothing did so when its layer is empty, once per layer. */
export function judgeStroke(ended: Watch, compositor: Compositor | null, showToast: ShowNotification): void {
  const { document, history, resourceBridge } = useEditorStore.getState();
  const layerId = ended.document.activeLayerId;
  if (!document || !layerId || document.id !== ended.document.id) return;
  const key = `${document.id}:${layerId}`;
  if (history !== ended.history) {
    toldLayers.delete(key);
    return;
  }
  const layer = findLayerById(document.layers, layerId);
  const onMask = ended.target?.kind === 'mask' && ended.target.layerId === layerId && layer?.hasMask;
  if (onMask || document.activeLayerId !== layerId || toldLayers.has(key)) return;
  const isEmpty = (candidate: Layer) => isRasterLayerEmpty(candidate, resourceBridge, compositor);
  if (!layer || !strokeCouldPaint(ended, layer) || !isEmpty(layer)) return;
  toldLayers.add(key);
  const notice = emptyLayerRefusal(document, layer, isEmpty);
  showToast(notice.message, 'info', notice.action, undefined, {
    ...operationNotificationPolicy(document.id, 'info'),
    replaceKey: 'empty-layer-stroke',
    untilNextEdit: true,
  });
}
