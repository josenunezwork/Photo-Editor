import type { VectorAnchorRef } from '@/lib/vector/vectorPathEdit';

export const MULTI_SHAPE_VECTOR_SCOPE =
  'Fill and stroke controls edit the first shape. Anchor controls edit every shape.';

export function vectorAnchorRowLabel(ref: VectorAnchorRef, index: number, multiShape: boolean): string {
  if (!multiShape) return 'Anchor ' + (index + 1).toString();
  return 'Shape ' + (ref.shapeIndex + 1).toString()
    + ' · Subpath ' + (ref.subpathIndex + 1).toString()
    + ' · Anchor ' + (ref.anchorIndex + 1).toString();
}

export function vectorAnchorSelectLabel(
  ref: VectorAnchorRef,
  index: number,
  total: number,
  multiShape: boolean,
): string {
  if (!multiShape) return 'Select anchor ' + (index + 1).toString() + ' of ' + total.toString();
  return 'Select shape ' + (ref.shapeIndex + 1).toString()
    + ', subpath ' + (ref.subpathIndex + 1).toString()
    + ', anchor ' + (ref.anchorIndex + 1).toString()
    + ' (' + (index + 1).toString() + ' of ' + total.toString() + ')';
}
