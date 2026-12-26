import { layerContentCorners } from '@/lib/layer/layerContentBounds';
import { layerSetFrame, layerSetTarget } from '@/lib/layer/layerSetTransform';
import { readyShapesRuntime } from '@/lib/vector/readyShapeRuntime';
import { hitTestProjectedVectorAnchors, projectVectorAnchors } from '@/lib/vector/vectorPathProjection';
import { hitCornerGrip, rectCornerGrips } from '@/lib/vector/rectCorners';
import type { VectorAnchorRef, VectorHandleKind } from '@/lib/vector/vectorPathEdit';
import type { Document as EditorDocument } from '@/model/Document';
import { activeLayerOf } from '@/model/Layer';
import type { ToolId } from '@/model/toolRegistry';
import { cropOutputRect } from '@/tools/cropGeometry';
import type { CanvasInteraction } from '@/ui/canvas/hooks/interactionTypes';
import { activeUnlockedRasterLayer } from '@/ui/canvas/hooks/toolPressBlock';
import {
  hitCropTarget,
  hitTransformHandle,
  TRANSFORM_HIT_RADIUS,
  transformRotateHandles,
  rectHasArea,
  type LocalPoint,
  type RectDragKind,
  type TransformHandleKind,
} from '@/ui/canvas/geometry/rectTransform';

/** The handle a press would take hold of right now, which the overlay draws larger and tinted. */
export type HoveredHandle =
  | { readonly kind: Exclude<TransformHandleKind, 'body'>; readonly index: number }
  | { readonly kind: 'crop'; readonly grip: RectDragKind }
  | { readonly kind: 'vector'; readonly ref: VectorAnchorRef; readonly part: VectorHandleKind | 'radius' };

/** Direct Selection's reach in screen px; the press uses the same one. */
export const VECTOR_GRAB_RADIUS_SCREEN_PX = 7;

/**
 * The same hit tests the press and the cursor use, so the handle that lights up is the one that moves. A press anywhere
 * outside the box turns it, but a turn mark lights up only under the pointer; away from it the cursor says it turns.
 */
export function hoveredHandle({ activeTool, document, interaction, point, selectedLayerIds, zoom }: {
  readonly activeTool: ToolId;
  readonly document: EditorDocument;
  readonly interaction: CanvasInteraction | null;
  /** The pointer in document space. */
  readonly point: LocalPoint;
  /** The Layers panel selection: several rows share one Transform frame. */
  readonly selectedLayerIds?: readonly string[];
  readonly zoom: number;
}): HoveredHandle | null {
  if (activeTool === 'crop') {
    if (interaction?.type !== 'crop' || interaction.drag || interaction.drawHorizon) return null;
    const rect = cropOutputRect(interaction.rect, document, interaction.angle ?? 0, interaction.constrain !== false);
    const grip = rectHasArea(rect) ? hitCropTarget(rect, point, zoom) : null;
    return grip && grip !== 'move' ? { kind: 'crop', grip } : null;
  }
  if (interaction) return null;
  if (activeTool === 'shape') {
    if ((selectedLayerIds?.length ?? 0) > 1) return null;
    const layer = activeUnlockedRasterLayer(document);
    if (!layer?.vector || !layer.vector.shapes.some((shape) => shape.ready)) return null;
    const grips = readyShapesRuntime()?.grips(layer, layer.vector, zoom) ?? [];
    const grip = hitCornerGrip(grips, point, VECTOR_GRAB_RADIUS_SCREEN_PX / zoom);
    return grip && { kind: 'vector', ref: grip.ref, part: 'radius' };
  }
  if (activeTool === 'directSelect') {
    const layer = activeLayerOf(document);
    const reach = VECTOR_GRAB_RADIUS_SCREEN_PX / zoom;
    const grip = layer?.vector ? hitCornerGrip(rectCornerGrips(layer, layer.vector, zoom), point, reach) : null;
    if (grip) return { kind: 'vector', ref: grip.ref, part: 'radius' };
    const hit = layer?.vector
      ? hitTestProjectedVectorAnchors(projectVectorAnchors(layer, layer.vector), point, reach)
      : null;
    return hit && { kind: 'vector', ref: hit.ref, part: hit.kind };
  }
  if (activeTool !== 'transform') return null;
  const set = layerSetTarget(document, document.activeLayerId, selectedLayerIds);
  const layer = set ? null : activeUnlockedRasterLayer(document);
  const corners = set ? layerSetFrame(set) : layer && layerContentCorners(layer);
  const hit = corners && hitTransformHandle(corners, point, zoom);
  if (!hit || hit.kind === 'body') return null;
  if (hit.kind === 'rotate') {
    const mark = transformRotateHandles(corners, zoom)[hit.index]!;
    if (Math.hypot(point.x - mark.x, point.y - mark.y) * zoom > TRANSFORM_HIT_RADIUS.rotate) return null;
  }
  return { kind: hit.kind, index: hit.index };
}

/** Equal for the same handle, so the overlay repaints when the pointer changes handle and not on every move. */
export function hoveredHandleKey(hovered: HoveredHandle | null): string {
  return hovered ? JSON.stringify(hovered) : '';
}
