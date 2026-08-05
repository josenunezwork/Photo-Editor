import type { Point } from '@/model/types';
import type { VectorAnchor, VectorPath } from '@/model/VectorContent';

/**
 * Pure geometry for one in-progress Pen gesture. The canvas hook owns the session
 * state; everything that can be reasoned about without React or a pointer lives
 * here so it is unit-testable in the Node vitest env.
 *
 * Draft anchors are document-space during the gesture and become layer-local at
 * commit — a freshly created vector layer is document-sized with an identity
 * transform, exactly like `addTextLayer`.
 */

/** Click radius, in document pixels, that reads as "back on the first anchor". */
export const PEN_CLOSE_DISTANCE = 4;

export interface PenDraftAnchorLike {
  x: number;
  y: number;
  hIn?: Point | null;
  hOut?: Point | null;
}

export function penAnchorsClose(anchor: PenDraftAnchorLike, point: Point, distance: number = PEN_CLOSE_DISTANCE): boolean {
  return Math.hypot(anchor.x - point.x, anchor.y - point.y) <= distance;
}

/**
 * Drag-from-anchor produces a smooth point: the outgoing handle follows the
 * pointer and the incoming handle is its mirror through the anchor, which is the
 * standard "drag to curve" behavior of every bezier pen.
 */
export function penAnchorWithSymmetricHandles<T extends PenDraftAnchorLike>(anchor: T, drag: Point): T {
  const dx = drag.x - anchor.x;
  const dy = drag.y - anchor.y;

  // A pointer that never left the anchor is a corner click, not a curve.
  if (Math.hypot(dx, dy) < 1) {
    const { hIn: _hIn, hOut: _hOut, ...corner } = anchor;
    return { ...(corner as T) };
  }

  return {
    ...anchor,
    hIn: { x: anchor.x - dx, y: anchor.y - dy },
    hOut: { x: anchor.x + dx, y: anchor.y + dy },
  };
}

function toVectorAnchor(anchor: PenDraftAnchorLike): VectorAnchor {
  return {
    x: anchor.x,
    y: anchor.y,
    ...(anchor.hIn ? { hIn: { x: anchor.hIn.x, y: anchor.hIn.y } } : {}),
    ...(anchor.hOut ? { hOut: { x: anchor.hOut.x, y: anchor.hOut.y } } : {}),
  };
}

/**
 * A pen draft becomes a path only once it has two anchors (one anchor is a dot
 * with no geometry). Returns `null` when there is nothing worth committing.
 */
export function penDraftToVectorPath(anchors: readonly PenDraftAnchorLike[], closed: boolean): VectorPath | null {
  if (anchors.length < 2) {
    return null;
  }

  return {
    subpaths: [{
      closed: closed && anchors.length >= 3,
      anchors: anchors.map(toVectorAnchor),
    }],
  };
}

/** Status/announcement copy for the in-progress path. */
export function penDraftSummary(anchorCount: number, closed: boolean): string {
  const anchors = anchorCount.toString() + ' ' + (anchorCount === 1 ? 'anchor' : 'anchors');
  return closed ? anchors + ' · closed' : anchors + ' · open';
}
