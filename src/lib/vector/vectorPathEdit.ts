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
 * to and from document space is the caller's job, and is where the quad sentinel lives — see
 * `documentToLayerPoint`'s `OFF_QUAD_COORDINATE`, which is why the caller must map the CURRENT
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

export interface VectorHitResult {
  readonly ref: VectorAnchorRef;
  readonly kind: VectorHandleKind;
}

/** An open subpath needs 2 anchors to be a line; a closed one needs 3 to enclose anything. */
const MIN_OPEN_ANCHORS = 2;
const MIN_CLOSED_ANCHORS = 3;

/**
 * Beyond this many source pixels from the origin, a coordinate is treated as garbage rather than
 * geometry. `documentToLayerPoint` returns ±1e9 when the perspective inverse fails, and
 * `validateVectorContent` accepts it as a finite number — so without this guard one un-invertible
 * frame silently relocates a shape to the far edge of the coordinate space with no error anywhere.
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
function withAnchor(
  content: VectorContent,
  ref: VectorAnchorRef,
  next: VectorAnchor,
): VectorContent {
  const shape = content.shapes[ref.shapeIndex];
  const subpath = shape?.path.subpaths[ref.subpathIndex];
  if (!shape || !subpath || !subpath.anchors[ref.anchorIndex]) return content;

  const anchors = subpath.anchors.map((anchor, index) => (index === ref.anchorIndex ? next : anchor));
  return replaceSubpath(content, ref, { ...subpath, anchors });
}

function replaceSubpath(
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

function distance(a: Point, b: Point): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

/**
 * Nearest anchor or handle within `tolerance`.
 *
 * **Nearest wins**, which is what every bezier editor does: clicking an anchor selects the anchor
 * even when its handles are nearby, and clicking a handle dot grabs that handle.
 *
 * The one refinement is the tie-break. When a handle sits at effectively the same distance as its
 * anchor — a very short handle, or one dragged onto its own anchor — the handle wins, because it is
 * drawn on top and is therefore the thing the user can see and meant to grab.
 */
export function hitTestVectorAnchors(
  content: VectorContent,
  point: Point,
  tolerance: number,
): VectorHitResult | null {
  let best: { result: VectorHitResult; distance: number; isHandle: boolean } | null = null;

  content.shapes.forEach((shape, shapeIndex) => {
    shape.path.subpaths.forEach((subpath, subpathIndex) => {
      subpath.anchors.forEach((anchor, anchorIndex) => {
        const ref = { shapeIndex, subpathIndex, anchorIndex };
        const candidates: { kind: VectorHandleKind; at: Point | null | undefined }[] = [
          { kind: 'hIn', at: anchor.hIn },
          { kind: 'hOut', at: anchor.hOut },
          { kind: 'anchor', at: { x: anchor.x, y: anchor.y } },
        ];

        for (const candidate of candidates) {
          if (!candidate.at) continue;
          const gap = distance(candidate.at, point);
          if (gap > tolerance) continue;

          const isHandle = candidate.kind !== 'anchor';
          if (
            !best
            || gap < best.distance - 0.001
            || (isHandle && !best.isHandle && gap <= best.distance + 0.001)
          ) {
            best = { result: { ref, kind: candidate.kind }, distance: gap, isHandle };
          }
        }
      });
    });
  });

  return best ? (best as { result: VectorHitResult }).result : null;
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

  const shift = (handle: { x: number; y: number } | null | undefined) => (
    handle ? { x: handle.x + dx, y: handle.y + dy } : handle
  );

  return withAnchor(content, ref, {
    ...anchor,
    x: to.x,
    y: to.y,
    ...(anchor.hIn ? { hIn: shift(anchor.hIn) as Point } : {}),
    ...(anchor.hOut ? { hOut: shift(anchor.hOut) as Point } : {}),
  });
}

/**
 * Moves one handle.
 *
 * Without `breakTangent` the opposite handle mirrors through the anchor, keeping the curve smooth —
 * the default every bezier editor uses. With it, only the dragged handle moves, which is how you
 * make a corner that still has curvature on each side.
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
  if (!other) return withAnchor(content, ref, next);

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

/**
 * Corner ⇄ smooth.
 *
 * Corner → smooth derives a tangent from the neighbouring anchors and gives each side a handle one
 * third of the way toward its neighbour, which is the conventional choice and matches what a drag
 * would have produced. Smooth → corner drops both handles.
 */
export function convertVectorAnchor(content: VectorContent, ref: VectorAnchorRef): VectorContent {
  const subpath = content.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex];
  const anchor = anchorAt(content, ref);
  if (!subpath || !anchor) return content;

  if (anchor.hIn || anchor.hOut) {
    return withAnchor(content, ref, { x: anchor.x, y: anchor.y });
  }

  const count = subpath.anchors.length;
  const previous = subpath.closed
    ? subpath.anchors[(ref.anchorIndex - 1 + count) % count]
    : subpath.anchors[ref.anchorIndex - 1];
  const next = subpath.closed
    ? subpath.anchors[(ref.anchorIndex + 1) % count]
    : subpath.anchors[ref.anchorIndex + 1];

  // An endpoint of an open subpath has only one neighbour. Falling back to that same neighbour for
  // BOTH directions makes `after - before` zero, so the tangent vanishes and the conversion
  // silently does nothing — which reads to the user as a broken control. Use the anchor itself as
  // the missing end instead, giving a tangent that points along the one real segment.
  const before = previous ?? anchor;
  const after = next ?? anchor;
  if (!before || !after) return content;

  const dx = (after.x - before.x) / 3;
  const dy = (after.y - before.y) / 3;
  if (Math.hypot(dx, dy) < 1e-6) return content;

  return withAnchor(content, ref, {
    x: anchor.x,
    y: anchor.y,
    hIn: { x: anchor.x - dx, y: anchor.y - dy },
    hOut: { x: anchor.x + dx, y: anchor.y + dy },
  });
}

/**
 * Removes an anchor.
 *
 * Returns `null` when the removal would leave geometry that is not drawable — a closed subpath
 * below three anchors, an open one below two, or a shape with no subpaths left. The caller decides
 * what that means (delete the subpath, delete the shape, or refuse); this function will not persist
 * a degenerate result, because `validateVectorContent` would accept it and the layer would render
 * as nothing with no explanation.
 */
export function deleteVectorAnchor(content: VectorContent, ref: VectorAnchorRef): VectorContent | null {
  const subpath = content.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex];
  if (!subpath || !subpath.anchors[ref.anchorIndex]) return null;

  const minimum = subpath.closed ? MIN_CLOSED_ANCHORS : MIN_OPEN_ANCHORS;
  if (subpath.anchors.length <= minimum) return null;

  const anchors = subpath.anchors.filter((_, index) => index !== ref.anchorIndex);
  return replaceSubpath(content, ref, { ...subpath, anchors });
}

/** Human-readable state for the Inspector, mirroring `penDraftSummary`'s role for drafts. */
export function vectorSelectionSummary(
  content: VectorContent,
  ref: VectorAnchorRef | null,
): string {
  const anchorTotal = content.shapes.reduce(
    (total, shape) => total + shape.path.subpaths.reduce((sum, subpath) => sum + subpath.anchors.length, 0),
    0,
  );

  if (!ref) {
    return anchorTotal === 1 ? '1 anchor · none selected' : `${anchorTotal.toString()} anchors · none selected`;
  }

  const anchor = anchorAt(content, ref);
  if (!anchor) return `${anchorTotal.toString()} anchors · none selected`;

  const kind = anchor.hIn || anchor.hOut ? 'smooth' : 'corner';
  return `Anchor ${(ref.anchorIndex + 1).toString()} of ${anchorTotal.toString()} · ${kind}`;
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
