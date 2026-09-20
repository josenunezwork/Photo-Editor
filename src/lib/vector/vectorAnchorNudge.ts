import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorContent } from '@/model/VectorContent';

import { anchorAt, moveVectorAnchor, type VectorAnchorRef } from './vectorPathEdit';

/** Moves one selected source anchor by a document-space delta, retaining source geometry. */
export function nudgeVectorAnchorInDocument(
  content: VectorContent,
  layer: Layer,
  ref: VectorAnchorRef,
  delta: Point,
): VectorContent | null {
  const anchor = anchorAt(content, ref);
  if (!anchor) return null;

  const documentPoint = trySourceToDocumentPoint(layer, anchor);
  if (!documentPoint) return null;

  const target = tryDocumentToSourcePoint(layer, {
    x: documentPoint.x + delta.x,
    y: documentPoint.y + delta.y,
  });
  if (!target) return null;

  return moveVectorAnchor(content, ref, target);
}
