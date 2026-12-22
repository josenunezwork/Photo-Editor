import { anchorAt, sameAnchorRef, type VectorAnchorRef, withAnchor } from '@/lib/vector/vectorPathEdit';
import type { VectorContent } from '@/model/VectorContent';

/** Human-readable state for the Inspector, mirroring `penDraftSummary`'s role for drafts. */
export function vectorSelectionSummary(
  content: VectorContent,
  ref: VectorAnchorRef | null
): string {
  const anchors = content.shapes.flatMap((shape, shapeIndex) => (
    shape.path.subpaths.flatMap((subpath, subpathIndex) => (
      subpath.anchors.map((anchor, anchorIndex) => ({ anchor, anchorIndex, shapeIndex, subpathIndex }))
    ))
  ));
  const anchorTotal = anchors.length;
  // A stale ref reads exactly like no selection; `reconcileAnchorRef` is what clears it.
  const noneSelected = anchorTotal === 1 ? '1 anchor · none selected' : `${anchorTotal.toString()} anchors · none selected`;

  if (!ref) return noneSelected;

  const position = anchors.findIndex((candidate) => sameAnchorRef(candidate, ref));
  const anchor = position === -1 ? null : anchors[position]?.anchor;
  if (!anchor) return noneSelected;

  const kind = anchor.hIn || anchor.hOut ? 'smooth' : 'corner';
  return `Anchor ${(position + 1).toString()} of ${anchorTotal.toString()} · ${kind}`;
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
