import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { PointShape } from '@/model/Selection';
import type { PointMap } from '@/lib/document/canvasPointMoves';

export interface CloneSource {
  readonly documentId: string;
  readonly point: Readonly<PointShape>;
}

export function cloneSourcePoint(source: CloneSource | null, documentId: string | undefined) {
  return source && source.documentId === documentId ? source.point : null;
}

export function clonePaintLayerIsEligible(layer: Layer | null, editingMask: boolean): layer is Layer {
  return layer?.type === 'raster' && !layer.locked && !layer.text && !layer.vector && !layer.smartObject && !editingMask;
}

/** The toolbar and the paint gesture use the same bounds in the selected sample space. */
export function cloneSourceBufferPoint(
  point: Readonly<PointShape>,
  document: { width: number; height: number },
  layer: Layer,
  sampleMerged: boolean,
): Readonly<PointShape> | null {
  const size = sampleMerged ? { w: document.width, h: document.height } : layerSourceSize(layer);
  const local = sampleMerged ? point : documentToSourcePoint(layer, point);
  return local.x >= 0 && local.y >= 0 && local.x < size.w && local.y < size.h ? local : null;
}

/**
 * The source after steps that moved every point of the photo, such as a crop or a turn: it stays on the thing the person
 * chose. The offset of an Aligned stroke is a distance, so it turns and scales with the photo but does not shift.
 */
export function moveCloneSource(
  source: CloneSource,
  alignedOffset: Readonly<PointShape> | null,
  steps: readonly PointMap[],
): { readonly source: CloneSource; readonly alignedOffset: PointShape | null } {
  const moved = (point: Readonly<PointShape>) => steps.reduce<PointShape>((at, step) => step(at), { ...point });
  const origin = moved({ x: 0, y: 0 });
  const end = alignedOffset && moved(alignedOffset);
  return {
    source: { ...source, point: moved(source.point) },
    alignedOffset: end && { x: end.x - origin.x, y: end.y - origin.y },
  };
}
