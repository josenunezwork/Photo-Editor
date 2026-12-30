import { boxOf, within } from './picture';
import type { Box } from './types';

/** Boxes around what `is` marks, those that lie near each other as one, the largest first. */
export function places(is: Uint8Array, width: number, most: number): Box[] {
  const height = is.length / width, cell = Math.max(8, Math.round(Math.max(width, height) / 48)), w = Math.ceil(width / cell), h = Math.ceil(height / cell), on = new Uint8Array(w * h);
  for (let p = 0; p < is.length; p += 1) if (is[p]) on[Math.floor(Math.floor(p / width) / cell) * w + Math.floor(p % width / cell)] = 1;
  const found: { box: Box; cells: number }[] = [];
  for (let start = 0; start < on.length; start += 1) {
    if (on[start] !== 1) continue;
    const front = [start], mine = new Uint8Array(on.length);
    let cells = 0;
    on[start] = 2;
    while (front.length) {
      const p = front.pop()!, x = p % w, y = (p - x) / w;
      mine[p] = 1; cells += 1;
      for (let v = Math.max(0, y - 2); v <= Math.min(h - 1, y + 2); v += 1) for (let u = Math.max(0, x - 2); u <= Math.min(w - 1, x + 2); u += 1) if (on[v * w + u] === 1) { on[v * w + u] = 2; front.push(v * w + u); }
    }
    const { bottom, left, right, top } = boxOf(mine, w, 1)!;
    found.push({ box: within({ left: left * cell, top: top * cell, right: right * cell, bottom: bottom * cell }, { width, height }), cells });
  }
  return found.sort((a, b) => b.cells - a.cells).slice(0, most).map(({ box }) => box);
}
