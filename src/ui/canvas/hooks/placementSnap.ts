/** Where a Shape or Text-box drag lands: whole pixels, pulled to the canvas, the other layers and the ruler guides. */
import { heldSnapLines, type SnapLine } from '@/lib/layer/layerSnapLines';
import { DEFAULT_GUIDE_SNAP_THRESHOLD_PX } from '@/lib/shell/guides';
import type { Document as EditorDocument } from '@/model/Document';
import type { RectShape } from '@/model/Selection';
import type { VectorShapeKind } from '@/model/VectorContent';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { moveSnapLines } from './gestureGeometry';

/** An edge of the page also says which way is off the page. */
type PlacementSnapLine = SnapLine & { readonly off?: -1 | 1 };

/** Read once, at the press: nothing else moves while the box is being drawn. */
export function placementSnapLines(
  document: EditorDocument, { showGuides, snapToGuides }: { readonly showGuides: boolean; readonly snapToGuides: boolean },
): readonly PlacementSnapLine[] {
  if (!snapToGuides) return [];
  const guides = showGuides ? document.guides : [];
  return [
    ...moveSnapLines(document, {}).map((line): PlacementSnapLine => (line.position === 0 ? { ...line, off: -1 }
      : line.position === (line.axis === 'x' ? document.width : document.height) ? { ...line, off: 1 } : line)),
    ...guides.map((guide): SnapLine => (guide.orientation === 'vertical'
      ? { axis: 'x', position: guide.position, from: 0, to: document.height }
      : { axis: 'y', position: guide.position, from: 0, to: document.width })),
  ];
}

/** The document point a corner takes for the pointer at `point`. Whole pixels keep straight edges sharp. */
export function snapPlacementPoint(point: LocalPoint, lines: readonly PlacementSnapLine[], zoom: number): LocalPoint {
  const reach = DEFAULT_GUIDE_SNAP_THRESHOLD_PX / Math.max(zoom, 0.001);
  const along = (axis: 'x' | 'y') => {
    let best: number | null = null;
    for (const line of lines) {
      const shift = line.position - point[axis];
      // Off the page nothing drawn is seen, so there the page's own edge is meant from twice as far.
      const far = line.off && shift * line.off < 0 ? reach * 2 : reach;
      if (line.axis === axis && Math.abs(shift) <= far && (best === null || Math.abs(shift) < Math.abs(best))) best = shift;
    }
    return Math.round(point[axis] + (best ?? 0));
  };
  return { x: along('x'), y: along('y') };
}

/** Whether a dragged box touches the photo at all. A line's width and height carry its direction. */
export function reachesPhoto({ x, y, w, h }: RectShape, photo: { readonly width: number; readonly height: number }): boolean {
  return Math.min(x, x + w) <= photo.width && Math.max(x, x + w) >= 0 && Math.min(y, y + h) <= photo.height && Math.max(y, y + h) >= 0;
}

/**
 * The lines to draw while the box sits on them. A Line has no box, so only the end being dragged counts. A middle
 * that lines up only because an edge does says nothing more, and its line would cross the paint.
 */
export function heldPlacementLines(kind: VectorShapeKind | 'text', rect: RectShape, lines: readonly SnapLine[]): SnapLine[] {
  if (kind === 'line') return heldSnapLines({ x: rect.x + rect.w, y: rect.y + rect.h, w: 0, h: 0 }, lines);
  const held = heldSnapLines(rect, lines);
  const onEdge = ({ axis, position }: SnapLine) => {
    const [start, size] = axis === 'x' ? [rect.x, rect.w] : [rect.y, rect.h];
    return Math.abs(position - start) <= 0.5 || Math.abs(position - start - size) <= 0.5;
  };
  return held.filter((line) => onEdge(line) || !held.some((other) => other.axis === line.axis && onEdge(other)));
}
