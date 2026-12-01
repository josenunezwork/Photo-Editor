import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

import type { DocumentGeometryOperation } from './documentGeometry';

type DocumentReorientation = Exclude<DocumentGeometryOperation['kind'], 'resize-canvas' | 'crop' | 'scale-image'>;

export function reorientPoint(point: Point, kind: DocumentReorientation, width: number, height: number): Point {
  switch (kind) {
    case 'flip-horizontal': return { x: width - point.x, y: point.y };
    case 'flip-vertical': return { x: point.x, y: height - point.y };
    case 'rotate-90-cw': return { x: height - point.y, y: point.x };
    case 'rotate-90-ccw': return { x: point.y, y: width - point.x };
    case 'rotate-180': return { x: width - point.x, y: height - point.y };
  }
}

export function mapLayerMaskOffset(layer: Layer, map: (offset: Point) => Point): Layer {
  const properties = layer.maskProperties;
  const offset = properties?.offset;
  if (!layer.hasMask || !offset || (offset.x === 0 && offset.y === 0)) return layer;
  const mapped = map(offset);
  if (mapped.x === offset.x && mapped.y === offset.y) return layer;
  return { ...layer, maskProperties: { ...properties, offset: mapped } };
}

export function reorientLayerMask(before: Layer, after: Layer, kind: DocumentReorientation): Layer {
  if (!before.hasMask) return after;
  // A mask offset is a displacement, so it only takes the linear part of the document map.
  const map = (point: Point) => reorientPoint(point, kind, 0, 0);
  const mapped = mapLayerMaskOffset(after, map);
  if (before.type === 'raster') return mapped;
  // For a document-grid mask, the retained layer pose is itself relative to the document grid.
  const offset = map(before.offset);
  const reflected = kind === 'flip-horizontal' || kind === 'flip-vertical';
  const rotation = reflected && before.rotation !== 0 ? -before.rotation : before.rotation;
  return { ...mapped, offset, rotation };
}
