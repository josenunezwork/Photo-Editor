import type { HandStroke } from './contract';
import { snapToLine } from './snapLine';
import { snapToEdge, type HandPhoto, type HandPoint } from './snapPath';
import { curveThrough, rectAround, type HandRect } from './shape';

/** Below this the photo does not show the place clearly, and the rough line is the better guess. */
export const LEAST_SURE = 0.35;
/** How far off a program's points may be, in pixels of the picture it saw. A thin line and the edge of a large thing are known again from further away. */
export const REACH = 10;
const REACH_FOR_LINE = 28, REACH_FOR_EDGE = 32;

export interface FeltLine {
  readonly line: readonly (HandPoint & { readonly press: number })[];
  /** How far the line moved on average, in pixels of the photo. */
  readonly moved: number;
  /** 0 to 1: how clearly the photo shows an edge or a line there. */
  readonly sure: number;
  /** Width of the thin line that was found, 0 for an edge. */
  readonly wide: number;
}

/** A smaller copy of a part of the photo: the size the program saw when it placed its points. */
function shrunk(photo: HandPhoto, rect: HandRect, k: number): HandPhoto {
  const w = Math.max(1, Math.round(rect.w / k)), h = Math.max(1, Math.round(rect.h / k)), data = new Uint8ClampedArray(w * h * 4);
  for (let y = 0; y < h; y += 1) for (let x = 0; x < w; x += 1) {
    const x0 = rect.x + Math.floor(x * rect.w / w), x1 = Math.max(x0 + 1, rect.x + Math.floor((x + 1) * rect.w / w));
    const y0 = rect.y + Math.floor(y * rect.h / h), y1 = Math.max(y0 + 1, rect.y + Math.floor((y + 1) * rect.h / h));
    let r = 0, g = 0, b = 0, n = 0;
    for (let v = y0; v < y1; v += 1) for (let u = x0; u < x1; u += 1) { const p = (v * photo.width + u) * 4; r += photo.data[p]!; g += photo.data[p + 1]!; b += photo.data[p + 2]!; n += 1; }
    data.set([r / n, g / n, b / n, 255], (y * w + x) * 4);
  }
  return { width: w, height: h, data };
}

/**
 * The exact edge or thin line near a rough path. `scale` is photo pixels for each pixel of the picture the points were
 * placed in: they are matched at that size first, where they are nearly right, and then once more at full size.
 */
export function feelFor(photo: HandPhoto, { hold, area, path, corners }: Pick<HandStroke, 'hold' | 'area' | 'path' | 'corners'>, scale: number): FeltLine {
  const rough = corners || path.length < 3 ? [...path] : curveThrough(path, area, Math.max(2, 2 * scale));
  if (hold === 'none' || rough.length < 2) return { line: rough, moved: 0, sure: 1, wide: 0 };
  const snap = (from: HandPhoto, line: readonly HandPoint[], reach: number, widest: number, every?: number) => (hold === 'edge'
    ? { ...snapToEdge(from, line, { closed: area, reach }), widths: [0] }
    : snapToLine(from, line, { closed: area, reach, widest, every, close: from === photo && scale > 1.6 }));
  // On a small thing the other side is near: there an edge may lie no further off than a third of its size.
  const span = (of: 'x' | 'y') => rough.reduce((most, p) => Math.max(most, p[of]), -Infinity) - rough.reduce((least, p) => Math.min(least, p[of]), Infinity);
  const size = (area ? Math.min(span('x'), span('y')) : Math.max(span('x'), span('y'))) / scale, twice = scale > 1.6 || hold === 'edge';
  const far = hold === 'line' ? REACH_FOR_LINE : Math.round(Math.min(REACH_FOR_EDGE, Math.max(REACH, size / 3)));
  let line: readonly HandPoint[] = rough, widest = 24;
  if (twice) {
    const rect = rectAround(rough, (far + 40) * scale, photo);
    if (!rect) return { line: rough, moved: 0, sure: 0, wide: 0 };
    const small = shrunk(photo, rect, Math.max(1, scale)), kx = rect.w / small.width, ky = rect.h / small.height;
    const first = snap(small, line.map((p) => ({ x: (p.x - rect.x) / kx, y: (p.y - rect.y) / ky })), far, 24);
    if (first.sure < LEAST_SURE) return { line: rough, moved: 0, sure: first.sure, wide: 0 };
    line = first.points.map((p) => ({ x: rect.x + p.x * kx, y: rect.y + p.y * ky }));
    widest = Math.min(24, 1.5 * Math.max(...first.widths) + 2);
  }
  const last = snap(photo, line, twice ? Math.ceil(Math.max(1, scale) * 1.5) + 2 : far, Math.ceil(widest * scale), Math.max(2, Math.round(scale)));
  if (last.sure < LEAST_SURE) return { line: twice ? line.map((p) => ({ ...p, press: 1 })) : rough, moved: 0, sure: last.sure, wide: 0 };
  const away = (p: HandPoint) => Math.sqrt(rough.reduce((best, q) => Math.min(best, (p.x - q.x) ** 2 + (p.y - q.y) ** 2), Infinity));
  const some = last.points.filter((_, i) => i % 8 === 0);
  return {
    line: last.points.map((p) => ({ ...p, press: 1 })), sure: last.sure, moved: some.reduce((sum, p) => sum + away(p), 0) / Math.max(1, some.length),
    wide: [...last.widths].sort((a, b) => a - b)[last.widths.length >> 1] ?? 0,
  };
}
