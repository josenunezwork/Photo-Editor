import type { SpeckArea, SpeckFind } from '@/lib/specks/findSpecks';
import { prepareSourceToDocumentPoint, tryDocumentToSourcePoint } from '@/lib/layer/layerTransform';
import type { Layer } from '@/model/Layer';
import { layerSourceSize } from '@/model/Layer';
import type { Selection } from '@/model/Selection';
import type { Point } from '@/model/types';
import { selectionValue } from '@/ui/canvas/pixelOps/coverage';

/** A ring is never smaller than this on screen, or one round a fine speck could not be seen or pressed at fit. */
const LEAST_RING_PX = 9;
const REACH_PX = 4;
/** Points along each rounded end of a ring. */
const ARC_STEPS = 12;

/** Layer pixels per screen pixel: how much a mark has to grow to be `LEAST_RING_PX` on screen. */
const layerPixels = (layer: Layer, zoom: number) => layerSourceSize(layer).w / Math.max(1, layer.size.w) / zoom;

const ringSize = (find: SpeckFind, layer: Layer, zoom: number) => {
  const least = LEAST_RING_PX * layerPixels(layer, zoom);
  return { along: Math.max(find.halfLength, least), across: Math.max(find.halfWidth, least) };
};

/** The rounded outline round a mark, in document points, wherever its layer was moved or turned to. */
export function speckRingPath(find: SpeckFind, layer: Layer, zoom: number): string {
  const { along, across } = ringSize(find, layer, zoom);
  const round = Math.min(along, across), cos = Math.cos(find.angle), sin = Math.sin(find.angle);
  const toDocument = prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 };
  const points: string[] = [];
  for (let step = 0; step < ARC_STEPS * 4; step += 1) {
    const turn = ((step + 0.5) / (ARC_STEPS * 4)) * 2 * Math.PI;
    const a = Math.cos(turn) * round + Math.sign(Math.cos(turn)) * (along - round);
    const b = Math.sin(turn) * round + Math.sign(Math.sin(turn)) * (across - round);
    if (!toDocument(find.x + a * cos - b * sin, find.y + a * sin + b * cos, at)) return '';
    points.push(`${at.x.toFixed(2)} ${at.y.toFixed(2)}`);
  }
  return `M${points.join('L')}Z`;
}

/** The find whose ring is under a document point, the nearest one where two overlap; -1 for none. */
export function speckAt(finds: readonly SpeckFind[], point: Point, layer: Layer, zoom: number): number {
  const at = tryDocumentToSourcePoint(layer, point);
  if (!at) return -1;
  const reach = REACH_PX * layerPixels(layer, zoom);
  let nearest = -1, best = Infinity;
  finds.forEach((find, index) => {
    const { along, across } = ringSize(find, layer, zoom);
    const dx = at.x - find.x, dy = at.y - find.y, cos = Math.cos(find.angle), sin = Math.sin(find.angle);
    const a = Math.abs(dx * cos + dy * sin) / (along + reach), b = Math.abs(dy * cos - dx * sin) / (across + reach);
    if (a > 1 || b > 1 || a + b >= best) return;
    best = a + b;
    nearest = index;
  });
  return nearest;
}

/** Whether everything cleaning would change lies on the canvas and, where there is a selection, inside it. */
export function speckIsInReach(find: SpeckFind, layer: Layer, canvas: { readonly width: number; readonly height: number }, selection: Selection | null): boolean {
  const toDocument = prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 };
  for (let y = 0; y < find.height; y += 1) for (let x = 0; x < find.width; x += 1) {
    if (!find.mask[y * find.width + x]) continue;
    if (!toDocument(find.left + x + 0.5, find.top + y + 0.5, at)) return false;
    if (at.x < 0 || at.y < 0 || at.x >= canvas.width || at.y >= canvas.height || selectionValue(selection, at.x, at.y) < 0.5) return false;
  }
  return true;
}

/** Whether a place left out as texture is one the person asked about: some of it lies in the selection. */
export function areaIsInReach(area: SpeckArea, layer: Layer, selection: Selection | null): boolean {
  const toDocument = prepareSourceToDocumentPoint(layer);
  const at = { x: 0, y: 0 }, across = 12;
  for (let v = 0; v < across; v += 1) for (let u = 0; u < across; u += 1) {
    if (toDocument(area.left + (u + 0.5) * area.width / across, area.top + (v + 0.5) * area.height / across, at) && selectionValue(selection, at.x, at.y) >= 0.5) return true;
  }
  return false;
}
