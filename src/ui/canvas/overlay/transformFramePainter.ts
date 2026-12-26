/** Canvas-2D painter for the frame round what is in hand: its outline, its handles and the mark it turns about. */
import { readyShapesRuntime } from '@/lib/vector/readyShapeRuntime';
import { sameAnchorRef } from '@/lib/vector/vectorPathEdit';
import { findLayerById } from '@/model/Layer';
import {
  quadCentroid,
  transformEdgeMidpoints,
  transformRotateHandles,
  transformSideHasMark,
  type LocalPoint,
  type TransformCorners,
} from '@/ui/canvas/geometry/rectTransform';
import type { TransformInteraction } from '@/ui/canvas/hooks/interactionTypes';
import { TRANSFORM_MARKS, type FrameMarks } from '@/ui/canvas/madeFrame';
import { crispLine, drawHandle, drawTargetMark, strokeCased, type HandleState } from '@/ui/canvas/overlay/markPainters';
import type { OverlayPaintFrame } from '@/ui/canvas/overlay/overlayPaintFrame';
import { paintReshapedLayer } from '@/ui/canvas/vectorEditFill';

type FrameDrag = Pick<TransformInteraction, 'mode' | 'handleIndex'> & Partial<Pick<TransformInteraction, 'before' | 'layerId' | 'shapeGrip'>>;

// Draws the general transform quad: a rotated box and a perspective quad are
// the same four document-space corners (ADR 0012). Square handles mark the
// corners (perspective), diamonds the edge midpoints (skew), circles rotate.
// The handle being dragged fills with the outline's ink; the rotate circles step aside while a side or corner moves.
export function drawTransformQuad({ context, viewport, canvasInk, toScreen, hovered }: OverlayPaintFrame, quadCorners: TransformCorners, drag: FrameDrag | null = null, marks: FrameMarks = TRANSFORM_MARKS): void {
  const gripDrag = drag?.mode === 'shape-grip' && drag.shapeGrip && drag.before && drag.layerId ? drag : null;
  const gripLayer = gripDrag ? findLayerById(gripDrag.before!.layers, gripDrag.layerId!) : null;
  if (gripDrag?.shapeGrip && gripLayer && gripDrag.shapeGrip.previewContent !== gripDrag.shapeGrip.startContent) {
    paintReshapedLayer(context, toScreen, { content: gripDrag.shapeGrip.previewContent, document: gripDrag.before!, layer: gripLayer, zoom: viewport.zoom });
  }
  const stateOf = (kind: 'corner' | 'edge' | 'rotate', index: number): HandleState => (
    drag?.mode === kind && drag.handleIndex === index ? 'active'
      : !drag && hovered?.kind === kind && hovered.index === index ? 'hover' : 'rest'
  );
  const [a, b, c, d] = quadCorners.map(toScreen) as [LocalPoint, LocalPoint, LocalPoint, LocalPoint];
  const angle = Math.atan2(b.y - a.y, b.x - a.x);
  // An upright box sits on whole pixels, which keeps its hairline one row wide; a tilted one is smoothed anyway.
  const upright = a.y === b.y && b.x === c.x && c.y === d.y && d.x === a.x;
  const at = (value: number) => (upright ? crispLine(value, canvasInk) : value);
  context.beginPath();
  context.moveTo(at(a.x), at(a.y));
  for (const corner of [b, c, d]) context.lineTo(at(corner.x), at(corner.y));
  context.closePath();
  strokeCased(context, canvasInk);

  transformEdgeMidpoints(quadCorners).map(toScreen).forEach((midpoint, index) => {
    if (!marks.sides.includes(index) || (marks.corners && !transformSideHasMark(quadCorners, index, viewport.zoom))) return;
    drawHandle(context, 'side', midpoint, canvasInk, stateOf('edge', index), upright ? 0 : angle);
  });
  if (marks.corners) [a, b, c, d].forEach((corner, index) => {
    drawHandle(context, 'corner', corner, canvasInk, stateOf('corner', index), upright ? 0 : angle);
  });

  if (drag?.mode === 'rotate') drawTargetMark(context, toScreen(quadCentroid(quadCorners)), canvasInk, 5);
  if (marks.middle && !drag) drawTargetMark(context, toScreen(quadCentroid(quadCorners)), canvasInk, 5);
  if (gripDrag?.shapeGrip && gripLayer) {
    const liveGrips = readyShapesRuntime()?.grips(gripLayer, gripDrag.shapeGrip.previewContent, viewport.zoom) ?? marks.shapeGrips ?? [];
    for (const grip of liveGrips) {
      drawHandle(context, 'round', toScreen(grip.documentPoint), canvasInk, sameAnchorRef(grip.ref, gripDrag.shapeGrip.ref) ? 'active' : 'rest');
    }
    return;
  }
  if (drag && drag.mode !== 'rotate') return;
  transformRotateHandles(quadCorners, viewport.zoom).map(toScreen).forEach((handle, index) => {
    // At the ends of a line two of them share one spot.
    if (!marks.corners && index % 2 === 1) return;
    drawHandle(context, 'round', handle, canvasInk, stateOf('rotate', index));
  });
  if (!drag && marks.shapeGrips && marks.shapeGrips.length > 0) {
    for (const grip of marks.shapeGrips) {
      const over = hovered?.kind === 'vector' && hovered.part === 'radius' && sameAnchorRef(grip.ref, hovered.ref);
      drawHandle(context, 'round', toScreen(grip.documentPoint), canvasInk, over ? 'hover' : 'rest');
    }
  }
}
