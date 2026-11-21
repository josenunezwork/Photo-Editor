import { documentToSourcePoint } from '@/lib/layer/layerTransform';
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { PointShape } from '@/model/Selection';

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
