/**
 * Target boxes for the collateral gate: the boxes a request or its prompt cites, clipped to the frame, plus the distance
 * transform the gate bands are built from.
 */
import type { GeneralImageInspectionRect } from '@/lib/automation/generalImage/types';

/** Valid, frame-clipped integer boxes; anything malformed is dropped (read defensively). */
export function selectiveTargetBoxes(rects: unknown, width: number, height: number): GeneralImageInspectionRect[] {
  if (!Array.isArray(rects)) return [];
  const boxes: GeneralImageInspectionRect[] = [];
  for (const rect of rects.slice(0, 8)) {
    if (!rect || typeof rect !== 'object') continue;
    const { x, y, width: w, height: h } = rect as Record<string, unknown>;
    if (![x, y, w, h].every(value => typeof value === 'number' && Number.isFinite(value)) || (w as number) <= 0 || (h as number) <= 0) continue;
    const x0 = Math.max(0, Math.floor(x as number)), y0 = Math.max(0, Math.floor(y as number));
    const x1 = Math.min(width, Math.ceil((x as number) + (w as number))), y1 = Math.min(height, Math.ceil((y as number) + (h as number)));
    if (x1 > x0 && y1 > y0) boxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  }
  return boxes;
}

/** Felzenszwalb-Huttenlocher squared Euclidean distance to the nearest site (Infinity when there is none). */
export function squaredDistanceTransform(sites: Uint8Array, width: number, height: number): Float64Array {
  const INF = 1e20, out = new Float64Array(width * height), n = Math.max(width, height);
  const f = new Float64Array(n), d = new Float64Array(n), z = new Float64Array(n + 1), v = new Int32Array(n);
  const pass = (length: number) => {
    let k = 0; v[0] = 0; z[0] = -INF; z[1] = INF;
    for (let q = 1; q < length; q++) {
      let s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!);
      while (s <= z[k]!) { k--; s = ((f[q]! + q * q) - (f[v[k]!]! + v[k]! * v[k]!)) / (2 * q - 2 * v[k]!); }
      k++; v[k] = q; z[k] = s; z[k + 1] = INF;
    }
    k = 0;
    for (let q = 0; q < length; q++) { while (z[k + 1]! < q) k++; d[q] = (q - v[k]!) * (q - v[k]!) + f[v[k]!]!; }
  };
  for (let x = 0; x < width; x++) {
    for (let y = 0; y < height; y++) f[y] = sites[y * width + x] ? 0 : INF;
    pass(height);
    for (let y = 0; y < height; y++) out[y * width + x] = d[y]!;
  }
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) f[x] = out[y * width + x]!;
    pass(width);
    for (let x = 0; x < width; x++) out[y * width + x] = d[x]! >= INF / 2 ? Infinity : d[x]!;
  }
  return out;
}

const PROMPT_RANGE_BOX = /(?<![A-Za-z])x\s*[=≈~]?\s*(\d+)\s*[–-]\s*(\d+)\s*,?\s*(?:and\s*)?y\s*[=≈~]?\s*(\d+)\s*[–-]\s*(\d+)/g;
const PROMPT_TUPLE_BOX = /\(\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*(\d+)\s*\)/g;
const MAX_PROMPT_BOXES = 6;
const MAX_PROMPT_BOX_UNION = 0.4;
/**
 * Source-pixel boxes cited in a prompt as `x=A-B, y=C-D` or `x A-B, y C-D` (inclusive ranges) or `(x,y,w,h)`. The set is
 * accepted only whole: 1-6 distinct boxes, each inside the frame, whose union covers at most 40% of it; otherwise none.
 */
export function parsePromptTargetBoxes(prompt: unknown, width: number, height: number): GeneralImageInspectionRect[] {
  if (typeof prompt !== 'string' || !Number.isSafeInteger(width) || !Number.isSafeInteger(height) || width <= 0 || height <= 0) return [];
  const boxes: GeneralImageInspectionRect[] = [];
  let valid = true;
  const add = (x0: number, y0: number, x1: number, y1: number) => {
    if (!(x0 >= 0 && y0 >= 0 && x1 > x0 && y1 > y0 && x1 <= width && y1 <= height)) { valid = false; return; }
    if (!boxes.some(b => b.x === x0 && b.y === y0 && b.width === x1 - x0 && b.height === y1 - y0)) boxes.push({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });
  };
  for (const m of prompt.matchAll(PROMPT_RANGE_BOX)) {
    const [a, b, c, d] = m.slice(1).map(Number) as [number, number, number, number];
    // An inclusive end may name the frame edge itself (x=0-1300 on a 1300-px frame).
    add(Math.min(a, b), Math.min(c, d), Math.min(width, Math.max(a, b) + 1), Math.min(height, Math.max(c, d) + 1));
    if (Math.max(a, b) > width || Math.max(c, d) > height) valid = false;
  }
  for (const m of prompt.matchAll(PROMPT_TUPLE_BOX)) { const [x, y, w, h] = m.slice(1).map(Number) as [number, number, number, number]; add(x, y, x + w, y + h); }
  if (!valid || boxes.length < 1 || boxes.length > MAX_PROMPT_BOXES) return [];
  const union = new Uint8Array(width * height);
  let area = 0;
  for (const box of boxes) for (let y = box.y; y < box.y + box.height; y++) for (let x = box.x; x < box.x + box.width; x++) if (!union[y * width + x]) { union[y * width + x] = 1; area++; }
  return area <= MAX_PROMPT_BOX_UNION * width * height ? boxes : [];
}

/** Reads cited boxes from request.targetRects, else a finding-scoped repair footprint's boxes; never throws. */
export function requestTargetRects(request: unknown): readonly GeneralImageInspectionRect[] | null {
  try {
    const value = request as { targetRects?: unknown; repairInput?: { footprint?: { kind?: unknown; boxes?: unknown } } } | null;
    if (Array.isArray(value?.targetRects) && value.targetRects.length) return value.targetRects as GeneralImageInspectionRect[];
    const footprint = value?.repairInput?.footprint;
    if (footprint && footprint.kind === 'finding-scoped' && Array.isArray(footprint.boxes) && footprint.boxes.length) return footprint.boxes as GeneralImageInspectionRect[];
  } catch { /* defensive read */ }
  return null;
}
