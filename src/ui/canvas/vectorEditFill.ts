import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import { layerHasVisibleAncestry } from '@/lib/layer/layerTransform';
import { projectVectorPolylines } from '@/lib/vector/vectorPathProjection';
import { pathFillPaints } from '@/lib/vector/vector';
import { findLayerById, type Layer } from '@/model/Layer';
import type { Document as EditorDocument } from '@/model/Document';
import { VECTOR_STROKE_DEFAULT_CAP, VECTOR_STROKE_DEFAULT_JOIN, type VectorContent, type VectorShape } from '@/model/VectorContent';

import type { LocalPoint } from './geometry/rectTransform';
import type { CanvasInteraction } from './hooks/interactionTypes';
import { paintDraftShape } from './overlay/draftShapePainter';

/** How strongly the new fill shows when the finished one has to stay under it. */
const GHOST_ALPHA = 0.4;

function plainPaint({ fill, stroke }: VectorShape): boolean {
  return !(fill.enabled && fill.gradient) && (!stroke.enabled || stroke.width <= 0
    || ((stroke.align ?? 'center') === 'center' && (stroke.cap ?? VECTOR_STROKE_DEFAULT_CAP) === 'round'
      && (stroke.join ?? VECTOR_STROKE_DEFAULT_JOIN) === 'round' && !stroke.dash));
}

const layerScale = (layer: Layer) => layer.size.w / Math.max(1, layer.sourceSize.w);

/** Whether the overlay can draw this layer exactly as the photo shows it, with nothing on top that it would cover. */
function drawsExactly(document: EditorDocument, layer: Layer): boolean {
  if (!layer.vector || layer.parentId || layer.quad || layer.hasMask || layer.clipToBelow || layer.blendIf || layer.blendMode !== 'normal'
    || layer.effects.length > 0 || layer.styles.length > 0 || !layer.vector.shapes.every(plainPaint)
    || Math.abs(layer.size.h / Math.max(1, layer.sourceSize.h) - layerScale(layer)) > 1e-3) return false;
  const box = layerContentBounds(layer);
  return document.layers.slice(document.layers.indexOf(layer) + 1).every((above) => {
    if (above.type === 'group' || !layerHasVisibleAncestry(document, above)) return true;
    if (above.type === 'adjustment' || above.clipToBelow) return false;
    const over = layerContentBounds(above);
    return over.x >= box.x + box.w || over.y >= box.y + box.h || over.x + over.w <= box.x || over.y + over.h <= box.y;
  });
}

const withoutLayer = new WeakMap<EditorDocument, Map<string, EditorDocument | null>>();

/** The photo without the shape whose point is being dragged, or null when the finished shape has to stay on show. */
function documentWithoutEditedShape(document: EditorDocument, layerId: string): EditorDocument | null {
  const known = withoutLayer.get(document) ?? new Map<string, EditorDocument | null>();
  withoutLayer.set(document, known);
  const cached = known.get(layerId);
  if (cached !== undefined) return cached;
  const layer = findLayerById(document.layers, layerId);
  const next = layer && drawsExactly(document, layer)
    ? { ...document, layers: document.layers.map((entry) => (entry === layer ? { ...entry, visible: false } : entry)) } : null;
  known.set(layerId, next);
  return next;
}

const reshaping = (interaction: CanvasInteraction | null): { readonly layerId: string } | null => (
  interaction?.type === 'vectorEdit' && interaction.previewContent !== interaction.startContent
    ? interaction
    : interaction?.type === 'transform' && interaction.shapeGrip && interaction.shapeGrip.previewContent !== interaction.shapeGrip.startContent
      ? interaction
      : null
);

/** The layer a drag of its points is redrawing right now. */
export const reshapedLayerId = (interaction: CanvasInteraction | null): string | null => reshaping(interaction)?.layerId ?? null;

/** What the compositor shows during such a drag; the overlay draws the shape itself (`paintReshapedLayer`). */
export function documentForReshape(document: EditorDocument, interaction: CanvasInteraction | null): EditorDocument {
  const edit = reshaping(interaction);
  return (edit && documentWithoutEditedShape(document, edit.layerId)) ?? document;
}

/** The shape in its own paint, following the dragged point. Redrawing the layer's full-size pixels each frame would not keep up. */
export function paintReshapedLayer(
  context: CanvasRenderingContext2D, toScreen: (point: LocalPoint) => LocalPoint,
  { content, document, layer, zoom }: { content: VectorContent; document: EditorDocument; layer: Layer; zoom: number },
): void {
  if (!layerHasVisibleAncestry(document, layer)) return;
  const alpha = documentWithoutEditedShape(document, layer.id) ? layer.opacity : GHOST_ALPHA;
  for (const shape of content.shapes) {
    const { fill, path, stroke } = shape;
    const lines = projectVectorPolylines(layer, { shapes: [shape] });
    const view = { zoom, size: document };
    context.save();
    if (fill.enabled && pathFillPaints(path)) {
      context.globalAlpha = alpha * fill.alpha;
      paintDraftShape(context, toScreen, lines, { fill: fill.color, stroke: null }, view);
    }
    if (stroke.enabled) {
      context.globalAlpha = alpha * stroke.alpha;
      paintDraftShape(context, toScreen, lines, { fill: null, stroke: { color: stroke.color, width: stroke.width * layerScale(layer), heads: stroke.heads } }, view);
    }
    context.restore();
  }
}
