import type { AdjustmentNode } from '@/model/AdjustmentNode';
import type { Point, Size } from '@/model/types';

// A background fill's mask holds the product and the shadow under it as one share, and the two need opposite care: the
// product keeps its own colour, the shadow only darkens the new one. This small map tells the fill which is which.

/** `floorShadow` is the strength on a coarse grid; `floorShadowPlace` takes a point of the document, 0 to 1 from its top left, to that grid. */
export type FloorShadowParams = Readonly<{ floorShadow: string; floorShadowPlace: number[] }>;

export interface FloorShadowGrid { readonly width: number; readonly height: number; readonly strength: Uint8Array; readonly place: readonly number[] }

const CELLS = 128, LONGEST = 512;

/**
 * The strongest shadow in and beside each cell, so that no shadow is taken for product where the mask follows it more
 * finely than the grid. Null where there is none.
 */
export function floorShadowParams(width: number, height: number, shadow: Uint8Array): FloorShadowParams | null {
  const cell = Math.max(2, Math.round(Math.min(width, height) / CELLS), Math.ceil(Math.max(width, height) / (LONGEST - 4)));
  const columns = Math.ceil(width / cell), rows = Math.ceil(height / cell), most = new Uint8Array(columns * rows);
  let left = columns, right = -1, top = rows, bottom = -1;
  for (let y = 0; y < height; y += 1) for (let x = 0; x < width; x += 1) {
    const value = shadow[y * width + x]!;
    if (value === 0) continue;
    const gx = Math.floor(x / cell), gy = Math.floor(y / cell), g = gy * columns + gx;
    if (value > most[g]!) most[g] = value;
    if (gx < left) left = gx;
    if (gx > right) right = gx;
    if (gy < top) top = gy;
    bottom = gy;
  }
  if (right < 0) return null;
  // One cell for the growth and one left empty, which is what is read beyond the grid.
  left -= 2; top -= 2;
  const w = right - left + 3, h = bottom - top + 3, strength = new Uint8Array(w * h);
  for (let gy = 1; gy < h - 1; gy += 1) for (let gx = 1; gx < w - 1; gx += 1) {
    let value = 0;
    for (let y = Math.max(0, top + gy - 1); y <= Math.min(rows - 1, top + gy + 1); y += 1) {
      for (let x = Math.max(0, left + gx - 1); x <= Math.min(columns - 1, left + gx + 1); x += 1) value = Math.max(value, most[y * columns + x]!);
    }
    strength[gy * w + gx] = value;
  }
  let binary = '';
  for (let i = 0; i < strength.length; i += 8192) binary += String.fromCharCode(...strength.subarray(i, i + 8192));
  return {
    floorShadow: `${[w, h].join('x')}:${btoa(binary)}`,
    floorShadowPlace: [width / cell / w, 0, -left / w, 0, height / cell / h, -top / h],
  };
}

/** Null for a fill without a map, and for one whose size, data or place is not sound: such a fill draws as if it had none. */
export function readFloorShadow(params: AdjustmentNode['params']): FloorShadowGrid | null {
  const { floorShadow: text, floorShadowPlace: place } = params;
  if (typeof text !== 'string' || !Array.isArray(place) || place.length !== 6 || !place.every(Number.isFinite)) return null;
  const size = /^(\d{1,3})x(\d{1,3}):/.exec(text);
  if (!size) return null;
  const width = Number(size[1]), height = Number(size[2]);
  if (width < 1 || height < 1 || width > LONGEST || height > LONGEST) return null;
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
