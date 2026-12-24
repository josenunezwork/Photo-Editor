import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import { prepareSourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import { selectionValue } from './coverage';

const MAX_REGION_PIXELS = 1_000_000;

/**
 * The layer pixels under a selection and how much of each is selected. All four corners are mapped, since on a turned
 * or distorted layer two of them do not span the rest; the pixels this takes in beyond the selection have no coverage.
 */
export function redEyeSelectionRegion(
  layer: Layer,
  selection: Selection,
): { rect: { x: number; y: number; w: number; h: number }; coverage: Float32Array } | null {
  if (layer.type !== 'raster' || !selection.bounds) return null;
  const { x, y, w: across, h: down } = selection.bounds;
  const size = layerSourceSize(layer);
  const corners = [{ x, y }, { x: x + across, y }, { x, y: y + down }, { x: x + across, y: y + down }].map((corner) => tryDocumentToSourcePoint(layer, corner));
  if (!corners.every((corner) => corner !== null)) return null;
  const x0 = Math.max(0, Math.floor(Math.min(...corners.map((corner) => corner.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map((corner) => corner.y))));
  const w = Math.min(size.w, Math.ceil(Math.max(...corners.map((corner) => corner.x)))) - x0;
  const h = Math.min(size.h, Math.ceil(Math.max(...corners.map((corner) => corner.y)))) - y0;
  if (w <= 0 || h <= 0 || w * h > MAX_REGION_PIXELS) return null;
  const coverage = new Float32Array(w * h);
  const toDocument = prepareSourceToDocumentPoint(layer);
  const point = { x: 0, y: 0 };
  let selected = false;
  for (let row = 0; row < h; row += 1) for (let column = 0; column < w; column += 1) {
    if (!toDocument(x0 + column + 0.5, y0 + row + 0.5, point)) continue;
    const amount = Math.min(1, Math.max(0, selectionValue(selection, point.x, point.y)));
    coverage[row * w + column] = amount;
    selected ||= amount > 0;
  }
  return selected ? { rect: { x: x0, y: y0, w, h }, coverage } : null;
}
