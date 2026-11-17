import { decodeGeneralImagePixels } from './pixels';
import type { GeneralImageInspectionRect, GeneralImagePixels } from './types';

const CELL = 4; const DELTA = 12; const PAD = 16; const MIN_CROP = 128; const MAX_CROP = 512;
const VISITED = 0xffff_ffff;
const iou = (left: GeneralImageInspectionRect, right: GeneralImageInspectionRect) => {
  const overlap = Math.max(0, Math.min(left.x + left.width, right.x + right.width) - Math.max(left.x, right.x)) * Math.max(0, Math.min(left.y + left.height, right.y + right.height) - Math.max(left.y, right.y));
  return overlap / (left.width * left.height + right.width * right.height - overlap);
};
const fit = (start: number, end: number, limit: number): readonly [number, number] => {
  const size = Math.min(limit, MAX_CROP, Math.max(MIN_CROP, end - start + 2 * PAD));
  return [Math.max(0, Math.min(limit - size, Math.round((start + end) / 2 - size / 2))), size];
};

export function generalImageCandidateChangeRectsFromBytes(
  width: number,
  height: number,
  before: Uint8Array,
  after: Uint8Array,
  support: Uint8Array | null,
  k: number,
): readonly GeneralImageInspectionRect[] {
  if (k <= 0 || width < 1 || height < 1 || before.length !== width * height * 4 || after.length !== before.length || (support && support.length !== before.length)) return [];
  const columns = Math.ceil(width / CELL); const rows = Math.ceil(height / CELL);
  const counts = new Uint32Array(columns * rows);
  for (let y = 0; y < height; y += 1) {
    const cellRow = Math.floor(y / CELL) * columns;
    const rowOffset = y * width * 4;
    for (let x = 0, i = rowOffset; x < width; x += 1, i += 4) {
      if ((before[i + 3] === 0 && after[i + 3] === 0) || (support && support[i + 3] === 0)) continue;
      const d0 = Math.abs(before[i]! - after[i]!);
      const d1 = Math.abs(before[i + 1]! - after[i + 1]!);
      const d2 = Math.abs(before[i + 2]! - after[i + 2]!);
      const d3 = Math.abs(before[i + 3]! - after[i + 3]!);
      const delta = Math.max(d0, d1, d2, d3);
      if (delta > DELTA) counts[cellRow + (x >>> 2)] += 1;
    }
  }
  const clusters: { score: number; rect: GeneralImageInspectionRect }[] = [];
  const stack: number[] = [];
  for (let seed = 0; seed < counts.length; seed += 1) {
    if (counts[seed] === 0 || counts[seed] === VISITED) continue;
    let changed = counts[seed]!; let perimeter = 0; let left = columns, top = rows, right = 0, bottom = 0;
    counts[seed] = VISITED; stack.push(seed);
    while (stack.length) {
      const cell = stack.pop()!; const column = cell % columns; const row = (cell - column) / columns;
      left = Math.min(left, column); right = Math.max(right, column); top = Math.min(top, row); bottom = Math.max(bottom, row);
      for (const [dx, dy] of [[-1, 0], [1, 0], [0, -1], [0, 1]] as const) {
        const nx = column + dx, ny = row + dy;
        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows || counts[ny * columns + nx] === 0) perimeter += 1;
      }
      for (let dy = -1; dy <= 1; dy += 1) for (let dx = -1; dx <= 1; dx += 1) {
        const nx = column + dx, ny = row + dy, next = ny * columns + nx;
        if (nx < 0 || ny < 0 || nx >= columns || ny >= rows || counts[next] === 0 || counts[next] === VISITED) continue;
        changed += counts[next]!; counts[next] = VISITED; stack.push(next);
      }
    }
    const [x, cropWidth] = fit(left * CELL, Math.min(width, (right + 1) * CELL), width); const [y, cropHeight] = fit(top * CELL, Math.min(height, (bottom + 1) * CELL), height);
    clusters.push({ score: changed * perimeter, rect: { x, y, width: cropWidth, height: cropHeight } });
  }
  const rects: GeneralImageInspectionRect[] = [];
  // Stable sort keeps raster order among equal scores, so the result is deterministic.
  for (const { rect } of clusters.sort((a, b) => b.score - a.score)) {
    if (rects.length >= k) break;
    if (!rects.some(previous => iou(previous, rect) > 0.5)) rects.push(rect);
  }
  return rects;
}

/**
 * Native crop rects around where a candidate visibly differs from its source: 4 px cells holding a pixel whose largest channel
 * delta exceeds 12 (pixels transparent in both images and, with a permission mask, pixels outside it are ignored) form
 * 8-connected clusters ranked by changed pixels times cell perimeter, so compact large edits and long thin seams both rank.
 * Each cluster is padded and sized into the automatic crop limits; near-duplicates (IoU above 0.5) collapse into the stronger one.
 */
export function generalImageCandidateChangeRects(source: GeneralImagePixels, candidate: GeneralImagePixels, mask: GeneralImagePixels | null, k: number): readonly GeneralImageInspectionRect[] {
  if (k <= 0 || source.width !== candidate.width || source.height !== candidate.height || mask && (mask.width !== source.width || mask.height !== source.height)) return [];
  const before = decodeGeneralImagePixels(source); const after = decodeGeneralImagePixels(candidate); const support = mask ? decodeGeneralImagePixels(mask) : null;
  if (!before || !after || mask && !support) return [];
  return generalImageCandidateChangeRectsFromBytes(source.width, source.height, before, after, support, k);
}
