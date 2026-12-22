/** Where a Shape or Text-box drag lands: whole pixels, pulled to the canvas, the other layers and the ruler guides. */
import { heldSnapLines, type SnapLine } from '@/lib/layer/layerSnapLines';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX } from '@/lib/shell/guides';
import type { Document as EditorDocument } from '@/model/Document';
import type { RectShape } from '@/model/Selection';
import type { VectorShapeKind } from '@/model/VectorContent';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { moveSnapLines } from './gestureGeometry';

/** Read once, at the press: nothing else moves while the box is being drawn. */
export function placementSnapLines(
  document: EditorDocument, { showGuides, snapToGuides }: { readonly showGuides: boolean; readonly snapToGuides: boolean },
): readonly SnapLine[] {
  if (!snapToGuides) return [];
  const guides = showGuides ? document.guides : [];
  return [
    ...moveSnapLines(document, {}),
    ...guides.map((guide): SnapLine => (guide.orientation === 'vertical'
      ? { axis: 'x', position: guide.position, from: 0, to: document.height }
      : { axis: 'y', position: guide.position, from: 0, to: document.width })),
  ];
}

/** The document point a corner takes for the pointer at `point`. Whole pixels keep straight edges sharp. */
export function snapPlacementPoint(point: LocalPoint, lines: readonly SnapLine[], zoom: number): LocalPoint {
  const reach = DEFAULT_GUIDE_SNAP_THRESHOLD_PX / Math.max(zoom, 0.001);
  const along = (axis: 'x' | 'y') => {
    let best: number | null = null;
    for (const line of lines) {
      const shift = line.position - point[axis];
      if (line.axis === axis && Math.abs(shift) <= reach && (best === null || Math.abs(shift) < Math.abs(best))) best = shift;
    }
    return Math.round(point[axis] + (best ?? 0));
  };
  return { x: along('x'), y: along('y') };
}

/** The lines to draw while the box sits on them. A Line has no box, so only the end being dragged counts. */
export function heldPlacementLines(kind: VectorShapeKind | 'text', rect: RectShape, lines: readonly SnapLine[]): SnapLine[] {
  return heldSnapLines(kind === 'line' ? { x: rect.x + rect.w, y: rect.y + rect.h, w: 0, h: 0 } : rect, lines);
}
