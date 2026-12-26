import type { Point } from '@/model/types';
import type { VectorAnchor, VectorContent, VectorSubpath } from '@/model/VectorContent';

/**
 * Pure edit operations on committed vector geometry (IMP33).
 *
 * The Pen tool could always *draw* bezier paths and never revise them — the manual said so outright:
 * committed anchors were drawn "orientation only". This module is the missing half, and it is
 * deliberately pure: `VectorContent -> VectorContent`, no React, no store, no canvas. Everything
 * that can be wrong about an anchor edit is decidable here, in a node test, which matters because
 * the surface that drives it (pointer capture, canvas overlay) cannot be exercised headlessly.
 *
 * Coordinates are **layer-local source pixels**, the space `VectorAnchor` already uses. Mapping
 * to and from document space is the caller's job. The caller maps the CURRENT
 * pointer with a fixed grab offset rather than accumulating a delta.
 *
 * Two invariants every function here holds:
 *
 *  - **Nothing is mutated.** Inputs may be frozen; every return is structurally fresh.
 *  - **Nothing degenerate is produced.** `validateVectorContent` accepts any finite number, so it
 *    will happily persist a subpath with one anchor or a handle at 1e9. Refusing here is the only
 *    place that can distinguish "no edit" from "a technically valid but broken shape".
 */

/** Addresses one anchor inside the nested shape/subpath structure. */
export interface VectorAnchorRef {
  readonly shapeIndex: number;
  readonly subpathIndex: number;
  readonly anchorIndex: number;
}

/** Which part of an anchor a gesture grabbed. */
export type VectorHandleKind = 'anchor' | 'hIn' | 'hOut';

/** An open subpath needs 2 anchors to be a line; a closed one needs 3 to enclose anything. */
const MIN_OPEN_ANCHORS = 2;
const MIN_CLOSED_ANCHORS = 3;

/**
 * Beyond this many source pixels from the origin, a coordinate is treated as garbage rather than
 * geometry. This protects the edit boundary from malformed or accidental input even though
 * projective interaction now uses explicit null mapping failures.
 */
const MAX_REASONABLE_COORDINATE = 1e6;

export function isReasonablePoint(point: Point): boolean {
  return (
    Number.isFinite(point.x)
    && Number.isFinite(point.y)
    && Math.abs(point.x) <= MAX_REASONABLE_COORDINATE
    && Math.abs(point.y) <= MAX_REASONABLE_COORDINATE
  );
}

export function sameAnchorRef(a: VectorAnchorRef | null, b: VectorAnchorRef | null): boolean {
  if (!a || !b) return a === b;
  return (
    a.shapeIndex === b.shapeIndex
    && a.subpathIndex === b.subpathIndex
    && a.anchorIndex === b.anchorIndex
  );
}

export function anchorAt(content: VectorContent, ref: VectorAnchorRef): VectorAnchor | null {
  return content.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex]?.anchors[ref.anchorIndex] ?? null;
}

/** Replaces one anchor, rebuilding only the containing shape/subpath/array. */
export function withAnchor(
  content: VectorContent,
  ref: VectorAnchorRef,
  next: VectorAnchor,
): VectorContent {
  const shape = content.shapes[ref.shapeIndex];
  const subpath = shape?.path.subpaths[ref.subpathIndex];
  if (!shape || !subpath || !subpath.anchors[ref.anchorIndex]) return content;

  const anchors = subpath.anchors.map((anchor, index) => (index === ref.anchorIndex ? next : anchor));
  return withSubpath(content, ref, { ...subpath, anchors });
}

/** Replaces one subpath, rebuilding only what holds it. */
export function withSubpath(
  content: VectorContent,
  ref: VectorAnchorRef,
  next: VectorSubpath,
): VectorContent {
  const shape = content.shapes[ref.shapeIndex];
  if (!shape) return content;

  const subpaths = shape.path.subpaths.map((subpath, index) => (index === ref.subpathIndex ? next : subpath));
  const shapes = content.shapes.map((candidate, index) => (
    index === ref.shapeIndex ? { ...candidate, path: { ...candidate.path, subpaths } } : candidate
  ));
  return { shapes };
}

/**
 * Moves an anchor to `to`, carrying its handles by the same translation.
 *
 * Handles are stored in absolute layer space, not as offsets, so moving only the anchor would
 * silently reshape both adjacent curve segments — the classic "why did my curve explode" bug.
 */
export function moveVectorAnchor(
  content: VectorContent,
  ref: VectorAnchorRef,
  to: Point,
): VectorContent {
  const anchor = anchorAt(content, ref);
  if (!anchor || !isReasonablePoint(to)) return content;

  const dx = to.x - anchor.x;
  const dy = to.y - anchor.y;
  if (dx === 0 && dy === 0) return content;

  const shift = (handle: Point): Point => ({ x: handle.x + dx, y: handle.y + dy });

  return withAnchor(content, ref, {
    ...anchor,
    x: to.x,
    y: to.y,
    ...(anchor.hIn ? { hIn: shift(anchor.hIn) } : {}),
    ...(anchor.hOut ? { hOut: shift(anchor.hOut) } : {}),
  });
}

/** Whether both handles lie on one line through the anchor, within about half a degree. A handle on the anchor has no direction to disagree. */
function handlesLineUp(anchor: VectorAnchor, a: Point, b: Point | null | undefined): boolean {
  if (!b) return true;
  const ax = a.x - anchor.x, ay = a.y - anchor.y, bx = b.x - anchor.x, by = b.y - anchor.y;
  const lengths = Math.hypot(ax, ay) * Math.hypot(bx, by);
  return lengths < 1e-6 || (ax * bx + ay * by < 0 && Math.abs(ax * by - ay * bx) <= lengths * 0.01);
}

/**
 * Moves one handle.
 *
 * Without `breakTangent` the opposite handle mirrors through the anchor, keeping the curve smooth —
 * the default every bezier editor uses. With it, only the dragged handle moves, which is how you
 * make a corner that still has curvature on each side.
 *
 * A point whose handles were already broken apart stays broken: straightening it again would undo a corner the person made.
 *
 * The mirror preserves the opposite handle's own LENGTH rather than making it symmetric: shortening
 * one side of a smooth point should not silently rescale the other. Only the direction is mirrored.
 */
export function moveVectorHandle(
  content: VectorContent,
  ref: VectorAnchorRef,
  kind: 'hIn' | 'hOut',
  to: Point,
  breakTangent: boolean,
): VectorContent {
  const anchor = anchorAt(content, ref);
  if (!anchor || !isReasonablePoint(to)) return content;

  const opposite = kind === 'hIn' ? 'hOut' : 'hIn';
  const next: VectorAnchor = { ...anchor, [kind]: { x: to.x, y: to.y } };

  if (breakTangent) return withAnchor(content, ref, next);

  const other = anchor[opposite];
  if (!other || !handlesLineUp(anchor, other, anchor[kind])) return withAnchor(content, ref, next);

  const dx = to.x - anchor.x;
  const dy = to.y - anchor.y;
  const length = Math.hypot(dx, dy);
  if (length < 1e-6) return withAnchor(content, ref, next);

  const otherLength = Math.hypot(other.x - anchor.x, other.y - anchor.y);
  next[opposite] = {
    x: anchor.x - (dx / length) * otherLength,
    y: anchor.y - (dy / length) * otherLength,
  };
  return withAnchor(content, ref, next);
}

/** Why {@link deleteVectorAnchor} refused: shared by the Properties button and the canvas Delete key. */
export const DELETE_VECTOR_ANCHOR_BLOCKED = 'A path needs at least 2 points (3 if closed)';

/**
 * Removes an anchor.
 *
 * Returns `null` when the removal would leave geometry that is not drawable — a closed subpath
 * below three anchors or an open one below two — and for a ref that names no anchor. It never
 * removes a subpath or a shape. The caller decides what `null` means (delete the subpath, delete
 * the shape, or refuse); this function will not persist
 * a degenerate result, because `validateVectorContent` would accept it and the layer would render
 * as nothing with no explanation.
 */
export function deleteVectorAnchor(content: VectorContent, ref: VectorAnchorRef): VectorContent | null {
  const subpath = content.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex];
  if (!subpath || !subpath.anchors[ref.anchorIndex]) return null;

  const minimum = subpath.closed ? MIN_CLOSED_ANCHORS : MIN_OPEN_ANCHORS;
  if (subpath.anchors.length <= minimum) return null;

  const anchors = subpath.anchors.filter((_, index) => index !== ref.anchorIndex);
  return withSubpath(content, ref, { ...subpath, anchors });
}

/**
 * Translates an entire shape by the offset that moves the grabbed anchor to `to`,
 * carrying every anchor and handle in that shape together (e.g. moving a single line or number).
 */
export function moveVectorShapeToAnchor(
  content: VectorContent,
  ref: VectorAnchorRef,
  to: Point,
): VectorContent {
  const anchor = anchorAt(content, ref);
  const shape = content.shapes[ref.shapeIndex];
  if (!anchor || !shape || !isReasonablePoint(to)) return content;

  const dx = to.x - anchor.x;
  const dy = to.y - anchor.y;
  if (dx === 0 && dy === 0) return content;

  const shift = (p: Point): Point => ({ x: p.x + dx, y: p.y + dy });
  for (const subpath of shape.path.subpaths) {
    for (const a of subpath.anchors) {
      if (!isReasonablePoint(shift(a))) return content;
      if (a.hIn && !isReasonablePoint(shift(a.hIn))) return content;
      if (a.hOut && !isReasonablePoint(shift(a.hOut))) return content;
    }
  }

  const shiftedSubpaths = shape.path.subpaths.map((subpath) => ({
    ...subpath,
    anchors: subpath.anchors.map((a) => ({
      ...a,
      x: a.x + dx,
      y: a.y + dy,
      ...(a.hIn ? { hIn: shift(a.hIn) } : {}),
      ...(a.hOut ? { hOut: shift(a.hOut) } : {}),
    })),
  }));
  const shapes = content.shapes.map((candidate, index) => (
    index === ref.shapeIndex ? { ...candidate, path: { ...candidate.path, subpaths: shiftedSubpaths } } : candidate
  ));
  return { shapes };
}

/**
 * Removes the selected shape (when multiple shapes exist, e.g. one contour or one multi-digit number)
 * or the selected subpath (when one shape holds multiple subpaths). Returns `null` when it is the
 * sole remaining subpath on the layer so a vector layer is never left empty.
 */
export function deleteVectorShapeOrSubpath(content: VectorContent, ref: VectorAnchorRef): VectorContent | null {
  const shape = content.shapes[ref.shapeIndex];
  if (!shape || !shape.path.subpaths[ref.subpathIndex]?.anchors[ref.anchorIndex]) return null;

  if (content.shapes.length > 1) {
    return { shapes: content.shapes.filter((_, index) => index !== ref.shapeIndex) };
  }
  if (shape.path.subpaths.length > 1) {
    const subpaths = shape.path.subpaths.filter((_, index) => index !== ref.subpathIndex);
    return {
      shapes: content.shapes.map((candidate, index) => (
        index === ref.shapeIndex ? { ...candidate, path: { ...candidate.path, subpaths } } : candidate
      )),
    };
  }
  return null;
}

/**
 * Clamps a ref back into range after the content changed underneath it.
 *
 * Indices are positional, so any structural edit can leave a selection pointing at an anchor that
 * moved or no longer exists. Returning `null` rather than a stale ref is what stops the next
 * gesture from editing a different anchor than the one highlighted.
 */
export function reconcileAnchorRef(
  content: VectorContent,
  ref: VectorAnchorRef | null,
): VectorAnchorRef | null {
  if (!ref) return null;
  return anchorAt(content, ref) ? ref : null;
}
