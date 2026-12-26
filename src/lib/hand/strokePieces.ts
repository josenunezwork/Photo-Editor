import type { HandPatch } from './patch';
import type { HandPoint } from './snapPath';

/** A stroke is cut along squares of so many pixels, and of more where that would make more than so many of them side by side. */
const CELL = 6, CELLS = 250;
/** So many points of a path are enough to tell how far along it a place lies. */
const POINTS = 96;

/**
 * The pieces in which a hand lays a stroke down, from the first point of its path to the last, null where it changes
 * nothing. Every pixel of the patch is in one of them, as strong as in the patch: all of them together are the stroke.
 * Each is cut when it is asked for, so that a large stroke holds nothing up.
 */
export function* piecesOf({ rect, data }: HandPatch, path: readonly HandPoint[], count: number): Generator<HandPatch | null, void> {
  const every = Math.max(1, Math.ceil(path.length / POINTS)), points = path.filter((_, i) => i % every === 0 || i === path.length - 1), far = [0];
  for (let i = 1; i < points.length; i += 1) far.push(far[i - 1]! + Math.hypot(points[i]!.x - points[i - 1]!.x, points[i]!.y - points[i - 1]!.y));
  const size = Math.max(CELL, Math.ceil(Math.max(rect.w, rect.h) / CELLS)), across = Math.ceil(rect.w / size), down = Math.ceil(rect.h / size);
  const changes = (cx: number, cy: number): boolean => {
    for (let y = cy * size; y < Math.min(rect.h, (cy + 1) * size); y += 1) for (let x = cx * size; x < Math.min(rect.w, (cx + 1) * size); x += 1) if (data[(y * rect.w + x) * 4 + 3]) return true;
    return false;
  };
  const along = (cx: number, cy: number): number => {
    const x = rect.x + (cx + 0.5) * size, y = rect.y + (cy + 0.5) * size;
    let best = 0, least = Infinity;
    for (let i = 1; i < points.length; i += 1) {
      const a = points[i - 1]!, dx = points[i]!.x - a.x, dy = points[i]!.y - a.y, long = far[i]! - far[i - 1]!;
      const part = long ? Math.min(1, Math.max(0, ((x - a.x) * dx + (y - a.y) * dy) / long ** 2)) : 0, away = (a.x + dx * part - x) ** 2 + (a.y + dy * part - y) ** 2;
      if (away < least) { least = away; best = far[i - 1]! + part * long; }
    }
    return Math.min(count - 1, Math.floor(best / (far.at(-1)! || 1) * count));
  };
  const pieceOf = Int16Array.from({ length: across * down }, (_, i) => { const cx = i % across, cy = Math.floor(i / across); return changes(cx, cy) ? along(cx, cy) : -1; });
  for (let piece = 0; piece < count; piece += 1) {
    let x0 = across, y0 = down, x1 = -1, y1 = -1;
    pieceOf.forEach((of, i) => { if (of === piece) { const cx = i % across, cy = Math.floor(i / across); x0 = Math.min(x0, cx); x1 = Math.max(x1, cx); y0 = Math.min(y0, cy); y1 = cy; } });
    if (x1 < 0) { yield null; continue; }
    const left = x0 * size, top = y0 * size, w = Math.min(rect.w, (x1 + 1) * size) - left, h = Math.min(rect.h, (y1 + 1) * size) - top, out = new Uint8ClampedArray(w * h * 4);
    for (let y = top; y < top + h; y += 1) for (let cx = x0; cx <= x1; cx += 1) {
      if (pieceOf[Math.floor(y / size) * across + cx] !== piece) continue;
      const from = (y * rect.w + cx * size) * 4;
      out.set(data.subarray(from, from + Math.min(size, rect.w - cx * size) * 4), ((y - top) * w + cx * size - left) * 4);
    }
    yield { rect: { x: rect.x + left, y: rect.y + top, w, h }, data: out };
  }
}
