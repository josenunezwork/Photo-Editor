import { pathFillPaints } from '@/lib/vector/vector';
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

/** Close radius in screen pixels: the same reach as Direct Selection's anchor grab. */
export const PEN_CLOSE_SCREEN_RADIUS_PX = 7;

/** The close radius in document pixels at `zoom`, so the target keeps its screen size. */
export function penCloseDistance(zoom: number): number {
  return PEN_CLOSE_SCREEN_RADIUS_PX / Math.max(zoom, 0.001);
}

/** True when `point` is on the first anchor of a draft that has something to close. */
export function penDraftCanClose(anchors: readonly PenDraftAnchorLike[], point: Point | null, zoom: number): boolean {
  const first = anchors[0];
  return anchors.length >= 2 && first !== undefined && point !== null && penAnchorsClose(first, point, penCloseDistance(zoom));
}

/** Half the drawn anchor square plus a pixel: a press this near the last anchor is on it. */
const PEN_RETAKE_SCREEN_RADIUS_PX = 4;

/**
 * True when `point` is on the anchor just placed. That press takes the anchor up again;
 * adding another there would leave two stacked anchors that look like one.
 */
export function penDraftRetakesLast(anchors: readonly PenDraftAnchorLike[], point: Point, zoom: number): boolean {
  const last = anchors[anchors.length - 1];
  return last !== undefined && penAnchorsClose(last, point, PEN_RETAKE_SCREEN_RADIUS_PX / Math.max(zoom, 0.001));
}

/** What a click on the first anchor would do, or null when the pointer is not on it. Two anchors enclose nothing. */
export function penCloseCue(anchors: readonly PenDraftAnchorLike[], point: Point | null, zoom: number): string | null {
  if (!penDraftCanClose(anchors, point, zoom)) return null;
  return anchors.length >= 3 ? 'Click to close' : 'Click to finish';
}

/**
 * Drag-from-anchor produces a smooth point: the outgoing handle follows the
 * pointer and the incoming handle is its mirror through the anchor, which is the
 * standard "drag to curve" behavior of every bezier pen.
 */
export function penAnchorWithSymmetricHandles(anchor: PenDraftAnchorLike, drag: Point): PenDraftAnchorLike {
  const dx = drag.x - anchor.x;
  const dy = drag.y - anchor.y;

  // A pointer that never left the anchor is a corner click, not a curve.
  if (Math.hypot(dx, dy) < 1) {
    return { x: anchor.x, y: anchor.y };
  }

  return {
    x: anchor.x,
    y: anchor.y,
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

/**
 * Whether a fill would show. The rasterizer fills an open path up to the straight line
 * between its ends, so the question is whether the path has an inside, not whether it is
 * closed: only a straight line has none.
 */
export function penPathFillShows(path: VectorPath): boolean {
  return pathFillPaints(path);
}

/**
 * The segment the next click would add, as a path: it leaves the last anchor along that
 * anchor's own handle, and closes onto the first anchor when the pointer is on it. A
 * straight line to the pointer would promise a corner the committed curve does not have.
 */
export function penNextSegment(anchors: readonly PenDraftAnchorLike[], cursor: Point | null, zoom: number): VectorPath | null {
  const last = anchors[anchors.length - 1];
  const first = anchors[0];
  if (!last || !first || !cursor) return null;

  const closes = anchors.length >= 3 && penDraftCanClose(anchors, cursor, zoom);
  return penDraftToVectorPath([last, closes ? first : { x: cursor.x, y: cursor.y }], false);
}

/** Status/announcement copy for the in-progress path. */
export function penDraftSummary(anchorCount: number, closed: boolean): string {
  const anchors = anchorCount.toString() + ' ' + (anchorCount === 1 ? 'anchor' : 'anchors');
  return closed ? anchors + ' · closed' : anchors + ' · open';
}
