import type { LayerAlignBounds } from '@/lib/layer/layerAlign';
import { layerContentBounds } from '@/lib/layer/layerContentBounds';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';

/**
 * Runs an align, anchor or centre rule for a layer. A text or shape layer is
 * placed by its words or shape, because its own frame is as large as the
 * document and would never move. The shift is always whole pixels.
 */
export function contentPlacedOffset<Kind>(
  layer: Layer, place: (layer: Layer, bounds: LayerAlignBounds, kind: Kind) => Point, bounds: LayerAlignBounds, kind: Kind,
): Point {
  if (!layer.text && !layer.vector) return place(layer, bounds, kind);
  const { x, y, w, h } = layerContentBounds(layer);
  const { quad: _quad, ...upright } = layer;
  // Placed from zero inside bounds measured from the artwork, so the rule's answer is the shift itself.
  const shift = place({ ...upright, offset: { x: 0, y: 0 }, size: { w, h }, rotation: 0 }, { ...bounds, x: bounds.x - x, y: bounds.y - y }, kind);
  return { x: layer.offset.x + shift.x, y: layer.offset.y + shift.y };
}
