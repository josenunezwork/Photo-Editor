import { FLOOR_SHADOW_LONGEST, type FloorShadowParams } from './floorShadowMap';

const CELLS = 128;

/**
 * The strongest shadow in and beside each cell, so that no shadow is taken for product where the mask follows it more
 * finely than the grid. Null where there is none. Apart from the map's reader: only the on-demand cutout makes one.
 */
export function floorShadowParams(width: number, height: number, shadow: Uint8Array): Required<Omit<FloorShadowParams, 'strands'>> | null {
  const cell = Math.max(2, Math.round(Math.min(width, height) / CELLS), Math.ceil(Math.max(width, height) / (FLOOR_SHADOW_LONGEST - 4)));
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
