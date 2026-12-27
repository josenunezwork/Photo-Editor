import type { HandPatch } from './patch';
import type { HandPoint } from './snapPath';

/** A stroke is cut along squares of so many pixels, and of more where that would make more than so many of them side by side. */
const CELL = 6, CELLS = 250;
/** So many points of a path are enough to tell how far along it a place lies. */
const POINTS = 96;

const LITTLE_ENDIAN = new Uint8Array(new Uint32Array([1]).buffer)[0] === 1;
const ALPHA_MASK = LITTLE_ENDIAN ? 0xff000000 : 0x000000ff;

/**
 * The pieces in which a hand lays a stroke down, from the first point of its path to the last, null where it changes
 * nothing. Every pixel of the patch is in one of them, as strong as in the patch: all of them together are the stroke.
 * Each is cut when it is asked for, so that a large stroke holds nothing up.
 */
export function* piecesOf({ rect, data }: HandPatch, path: readonly HandPoint[], count: number): Generator<HandPatch | null, void> {
  const every = Math.max(1, Math.ceil(path.length / POINTS)), points = path.filter((_, i) => i % every === 0 || i === path.length - 1);
  const segCount = Math.max(0, points.length - 1);
  const segAx = new Float64Array(segCount), segAy = new Float64Array(segCount);
  const segDx = new Float64Array(segCount), segDy = new Float64Array(segCount);
  const segInvL2 = new Float64Array(segCount), segFar = new Float64Array(segCount), segLen = new Float64Array(segCount);
  let totalFar = 0;
  for (let i = 0; i < segCount; i += 1) {
    const a = points[i]!, b = points[i + 1]!, dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy, len = Math.sqrt(l2);
    segAx[i] = a.x; segAy[i] = a.y; segDx[i] = dx; segDy[i] = dy;
    segInvL2[i] = l2 > 0 ? 1 / l2 : 0; segFar[i] = totalFar; segLen[i] = len;
    totalFar += len;
  }
  const invTotal = count / (totalFar || 1);
  const rw = rect.w, rh = rect.h, rx = rect.x, ry = rect.y;
  const size = Math.max(CELL, Math.ceil(Math.max(rw, rh) / CELLS)), across = Math.ceil(rw / size), down = Math.ceil(rh / size);
  const u32 = (data.byteOffset & 3) === 0 && (data.byteLength & 3) === 0 ? new Uint32Array(data.buffer, data.byteOffset, data.byteLength >>> 2) : null;
  const pieceOf = new Int16Array(across * down).fill(-1);
  const minX = new Int32Array(count).fill(across), maxX = new Int32Array(count).fill(-1);
  const minY = new Int32Array(count).fill(down), maxY = new Int32Array(count).fill(-1);

  for (let cy = 0; cy < down; cy += 1) {
    const y0 = cy * size, y1 = Math.min(rh, y0 + size), py = ry + (cy + 0.5) * size, rowOff = cy * across;
    for (let cx = 0; cx < across; cx += 1) {
      const x0 = cx * size, x1 = Math.min(rw, x0 + size);
      let hit = false;
      if (u32) {
        for (let y = y0; y < y1 && !hit; y += 1) {
          const base = y * rw;
          for (let x = x0; x < x1; x += 1) if ((u32[base + x]! & ALPHA_MASK) !== 0) { hit = true; break; }
        }
      } else {
        for (let y = y0; y < y1 && !hit; y += 1) {
          let p = (y * rw + x0) * 4 + 3;
          for (let x = x0; x < x1; x += 1, p += 4) if (data[p]! !== 0) { hit = true; break; }
        }
      }
      if (!hit) continue;
      const px = rx + (cx + 0.5) * size;
      let best = 0, least = Infinity;
      for (let i = 0; i < segCount; i += 1) {
        const vx = px - segAx[i]!, vy = py - segAy[i]!, dx = segDx[i]!, dy = segDy[i]!, inv = segInvL2[i]!;
        let part = inv > 0 ? (vx * dx + vy * dy) * inv : 0;
        if (part < 0) part = 0; else if (part > 1) part = 1;
        const ex = dx * part - vx, ey = dy * part - vy, away = ex * ex + ey * ey;
        if (away < least) { least = away; best = segFar[i]! + part * segLen[i]!; }
      }
      const p = Math.min(count - 1, Math.floor(best * invTotal));
      pieceOf[rowOff + cx] = p;
      if (cx < minX[p]!) minX[p] = cx;
      if (cx > maxX[p]!) maxX[p] = cx;
      if (cy < minY[p]!) minY[p] = cy;
      maxY[p] = cy;
    }
  }

  for (let piece = 0; piece < count; piece += 1) {
    const x1 = maxX[piece]!;
    if (x1 < 0) { yield null; continue; }
    const x0 = minX[piece]!, y0 = minY[piece]!, y1 = maxY[piece]!;
    const left = x0 * size, top = y0 * size, w = Math.min(rw, (x1 + 1) * size) - left, h = Math.min(rh, (y1 + 1) * size) - top;
    const out = new Uint8ClampedArray(w * h * 4);
    for (let cy = y0; cy <= y1; cy += 1) {
      const py0 = cy * size, py1 = Math.min(rh, py0 + size), cellRow = cy * across;
      let cx = x0;
      while (cx <= x1) {
        if (pieceOf[cellRow + cx] !== piece) { cx += 1; continue; }
        const runStart = cx;
        while (cx <= x1 && pieceOf[cellRow + cx] === piece) cx += 1;
        const srcX = runStart * size, runPixels = Math.min(rw, cx * size) - srcX, runBytes = runPixels * 4, dstX = srcX - left;
        for (let y = py0; y < py1; y += 1) {
          const from = (y * rw + srcX) * 4;
          out.set(data.subarray(from, from + runBytes), ((y - top) * w + dstX) * 4);
        }
      }
    }
    yield { rect: { x: rx + left, y: ry + top, w, h }, data: out };
  }
}
