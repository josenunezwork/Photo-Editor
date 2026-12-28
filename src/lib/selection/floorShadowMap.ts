import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Point, Size } from '@/model/types';

// A background fill's mask holds the product and the shadow under it as one share, and the two need opposite care: the
// product keeps its own colour, the shadow only darkens the new one. This small map tells the fill which is which.

/** What a background fill is told beside its color. `strands`: the cut-out has loose hair. `floorShadow` is the strength on a coarse grid; `floorShadowPlace` takes a point of the document, 0 to 1 from its top left, to that grid. */
export type FloorShadowParams = Readonly<{ floorShadow?: string; floorShadowPlace?: number[]; strands?: true }>;

export interface FloorShadowGrid { readonly width: number; readonly height: number; readonly strength: Uint8Array; readonly place: readonly number[] }

export const FLOOR_SHADOW_LONGEST = 512;

/** Null for a fill without a map, and for one whose size, data or place is not sound: such a fill draws as if it had none. */
export function readFloorShadow(params: AdjustmentNode['params']): FloorShadowGrid | null {
  const { floorShadow: text, floorShadowPlace: place } = params;
  if (typeof text !== 'string' || !Array.isArray(place) || place.length !== 6 || !place.every(Number.isFinite)) return null;
  const size = /^(\d{1,3})x(\d{1,3}):/.exec(text);
  if (!size) return null;
  const width = Number(size[1]), height = Number(size[2]);
  if (width < 1 || height < 1 || width > FLOOR_SHADOW_LONGEST || height > FLOOR_SHADOW_LONGEST) return null;
  let binary: string;
  try { binary = atob(text.slice(size[0].length)); } catch { return null; }
  if (binary.length !== width * height) return null;
  return { width, height, strength: Uint8Array.from(binary, c => c.charCodeAt(0)), place: [...place] };
}

/** Keeps each map on its shadow when the document is cropped, turned, flipped or resized. `move` takes a point of the old document to the new one. */
export function moveFloorShadow(effects: AdjustmentNode[], move: (point: Point) => Point, from: Size, to: Size): AdjustmentNode[] {
  if (!effects.some(effect => Array.isArray(effect.params.floorShadowPlace))) return effects;
  const at = (x: number, y: number): Point => { const p = move({ x, y }); return { x: p.x / to.w, y: p.y / to.h }; };
  const o = at(0, 0), right = at(from.w, 0), down = at(0, from.h);
  const xx = right.x - o.x, xy = right.y - o.y, yx = down.x - o.x, yy = down.y - o.y, det = xx * yy - xy * yx;
  return effects.map(effect => {
    const place = effect.params.floorShadowPlace;
    if (!Array.isArray(place)) return effect;
    const row = (a: number, b: number, c: number): number[] => {
      const u = (a * yy - b * xy) / det, v = (b * xx - a * yx) / det;
      return [u, v, c - u * o.x - v * o.y];
    };
    const [a = NaN, b = NaN, c = NaN, d = NaN, e = NaN, f = NaN] = place as number[];
    return { ...effect, params: { ...effect.params, floorShadowPlace: [...row(a, b, c), ...row(d, e, f)] } };
  });
}
