import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { translateLayerQuad } from './layerQuad';

export interface MaskProperties {
  inverted?: boolean;
  feather?: number;
  density?: number;
  /** Document-space displacement from the layer's retained geometry. */
  offset?: { x: number; y: number };
}

/** Whether the layer's mask changes anything at all: switched on, and not at density 0. */
export function layerMaskInEffect(layer: Layer): boolean {
  return layer.hasMask && layer.maskEnabled && (layer.maskProperties?.density ?? 1) > 0;
}

/**
 * Whether the mask fully keeps the layer to the area it was made from: at a lower density it lets the rest through,
 * and inverted it shows only the rest. Its pixels are not read here, so a mask painted all white still counts.
 */
export function layerMaskConfinesToArea(layer: Layer): boolean {
  return layerMaskInEffect(layer) && (layer.maskProperties?.density ?? 1) === 1 && !layer.maskProperties?.inverted;
}

export function maskGeometry(layer: Layer): Layer {
  const offset = layer.maskProperties?.offset;
  if (!offset || (offset.x === 0 && offset.y === 0)) return layer;
  return { ...layer, offset: { x: layer.offset.x + offset.x, y: layer.offset.y + offset.y },
    ...(layer.quad ? { quad: translateLayerQuad(layer.quad, offset.x, offset.y) } : {}) };
}

/** Optional native-project fields default independently so older masks still load. */
export function normalizeMaskProperties(value: unknown): MaskProperties | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined;
  const record = value as Record<string, unknown>;
  const finite = (value: unknown, fallback: number): number => typeof value === 'number' && Number.isFinite(value) ? value : fallback;
  const offset = record.offset && typeof record.offset === 'object' ? record.offset as Record<string, unknown> : null;
  return {
    inverted: record.inverted === true,
    feather: Math.max(0, Math.min(1000, finite(record.feather, 0))),
    density: Math.max(0, Math.min(1, finite(record.density, 1))),
    ...(offset ? { offset: { x: finite(offset.x, 0), y: finite(offset.y, 0) } } : {}),
  };
}

/** Group and adjustment masks composite on the document grid, regardless of their move handles. */
export function maskCompositeGeometry(layer: Layer): Layer {
  return layer.type === 'raster' ? layer : { ...layer, offset: { x: 0, y: 0 }, rotation: 0,
    size: { ...layer.sourceSize }, quad: undefined };
}

/** Rubylith keeps hidden image detail visible underneath the red coverage tint. */
export function documentForMaskOverlay(document: Document, layerId: string | null): Document {
  const layer = document.layers.find(layer => layer.id === layerId && layer.hasMask && layer.maskEnabled);
  return layer ? { ...document, layers: document.layers.map(candidate => candidate === layer ? { ...candidate, maskEnabled: false } : candidate) } : document;
}
