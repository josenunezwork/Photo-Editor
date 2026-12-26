import type { Compositor } from '@/engine/Compositor';
import type { CableFind, CablePoint } from '@/lib/cables/types';
import { prepareSourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { Document as EditorDocument } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { layerSourceSize } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { Point } from '@/model/types';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';

/** Hit-test reach in screen pixels so a thin 2px cable is easy to click at fit zoom. */
const HIT_REACH_PX = 9;

const layerPixelsPerScreen = (layer: Layer, zoom: number) => layerSourceSize(layer).w / Math.max(1, layer.size.w) / Math.max(0.05, zoom);

/** SVG polyline path in document coordinates for a cable find, wherever its layer is placed or rotated. */
export function cableSvgPath(points: readonly CablePoint[], layer: Layer): string {
  if (points.length < 2) return '';
  const toDocument = prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 };
  const parts: string[] = [];
  for (const pt of points) {
    if (!toDocument(pt.x, pt.y, at)) continue;
    parts.push(`${at.x.toFixed(2)} ${at.y.toFixed(2)}`);
  }
  return parts.length >= 2 ? `M${parts.join('L')}` : '';
}

function distToSegment(p: Point, a: CablePoint, b: CablePoint): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 > 0 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** Index of the cable nearest to a document point within clickable reach, or -1 for none. */
export function cableAt(finds: readonly CableFind[], point: Point, layer: Layer, zoom: number): number {
  const at = tryDocumentToSourcePoint(layer, point);
  if (!at) return -1;
  const baseReach = HIT_REACH_PX * layerPixelsPerScreen(layer, zoom);
  let nearest = -1;
  let best = Infinity;
  finds.forEach((find, index) => {
    const reach = Math.max(baseReach, find.width * 0.65 + 4);
    let minD = Infinity;
    for (let i = 1; i < find.points.length; i += 1) {
      const d = distToSegment(at, find.points[i - 1]!, find.points[i]!);
      if (d < minD) minD = d;
    }
    if (minD <= reach && minD < best) {
      best = minD;
      nearest = index;
    }
  });
  return nearest;
}

/** Whether a cable lies mostly inside the canvas and, when there is a selection, overlaps the selection. */
export function cableIsInReach(
  find: CableFind,
  layer: Layer,
  canvas: { readonly width: number; readonly height: number },
  selection: Selection | null,
): boolean {
  const toDocument = prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 };
  let inside = 0;
  for (const pt of find.points) {
    if (!toDocument(pt.x, pt.y, at)) continue;
    if (at.x < 0 || at.y < 0 || at.x >= canvas.width || at.y >= canvas.height) continue;
    if (selectionValue(selection, at.x, at.y) >= 0.5) inside += 1;
  }
  return find.points.length > 0 && inside >= Math.max(2, Math.floor(find.points.length * 0.25));
}

/** Whether at least one point of a hand-drawn stroke falls inside an active selection. */
export function strokeTouchesSelection(
  points: readonly CablePoint[],
  layer: Layer,
  selection: Selection | null,
): boolean {
  if (!selection?.bounds) return true;
  const toDocument = prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 };
  for (const pt of points) {
    if (!toDocument(pt.x, pt.y, at)) continue;
    if (selectionValue(selection, at.x, at.y) >= 0.5) return true;
  }
  return false;
}

/** Filters cables to those inside the canvas/selection and not hidden under an active layer mask (shared by FindCables and Ask). */
export function filterVisibleCables(
  finds: readonly CableFind[],
  compositor: Compositor,
  layer: Layer,
  document: EditorDocument,
): readonly CableFind[] {
  const inReach = finds.filter((find) => cableIsInReach(find, layer, document, document.selection ?? null));
  const sample = layer.hasMask && layer.maskEnabled ? compositor.captureEffectiveMaskSample(layer, 1024) : null;
  if (!sample) return inReach;
  const { w, h } = layerSourceSize(layer);
  return inReach.filter((find) => {
    let visible = 0;
    for (const pt of find.points) {
      const u = Math.min(sample.width - 1, Math.max(0, Math.floor((pt.x / w) * sample.width)));
      const v = Math.min(sample.height - 1, Math.max(0, Math.floor((pt.y / h) * sample.height)));
      if (sample.data[(v * sample.width + u) * 4]! >= 128) visible += 1;
    }
    return visible >= Math.max(2, Math.floor(find.points.length * 0.25));
  });
}

/** Representative midpoint of a cable in layer coordinates (used for keyboard pan-into-view). */
export function cableMidpoint(find: CableFind): CablePoint {
  return find.points[find.points.length >> 1] ?? find.points[0] ?? { x: 0, y: 0 };
}
