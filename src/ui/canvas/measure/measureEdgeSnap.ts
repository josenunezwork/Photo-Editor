import type { ReadbackPixels } from '@/engine/Compositor';
import { nextTransientRenderRevision } from '@/lib/layer/layerBlendPreview';
import { photoLayerRevisions } from '@/lib/selection/photoModelKey';
import type { SmallPhotoSource } from '@/lib/shell/smallPhotoPictures';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { isSizeLineShape } from '@/model/sizeLineIdentity';

export type SnapPoint = { readonly x: number; readonly y: number };
export interface MeasurePhotoSource {
  readonly renderer: SmallPhotoSource['renderer'] & {
    captureCompositeSampleAsync?(doc: Document, maxEdge?: number, signal?: AbortSignal, beforeResolve?: () => boolean, averaged?: boolean): Promise<ReadbackPixels | null>;
  };
  readonly caughtUp?: (signal: AbortSignal) => Promise<void>;
}

const EDGE_FLOOR = 36, RAY_EDGE_FLOOR = 24, MAX_TURN = (13 * Math.PI) / 180, MAX_EDGE = 1280;
interface EdgeMap { readonly key: string; readonly w: number; readonly h: number; readonly layers: readonly Layer[]; readonly sw: number; readonly sh: number; readonly luma: Float32Array }

let cached: EdgeMap | null = null;
let inflight: string | null = null;
export function clearMeasureEdgeCache(): void { cached = null; inflight = null; }
const rgbaLuma = (d: ArrayLike<number>, i: number) => 0.2126 * d[i]! + 0.7152 * d[i + 1]! + 0.0722 * d[i + 2]!;

/** Photo layers without Measure Size lines, plus a cache key so drags do zero per-move GPU work. */
function barePhoto(doc: Document, source: MeasurePhotoSource) {
  const skip = new Set<string>(), groups = new Set<string>();
  for (const l of doc.layers) if (isSizeLineShape(l)) { skip.add(l.id); if (l.parentId) groups.add(l.parentId); }
  const layers = skip.size === 0 ? doc.layers : doc.layers.filter((l) => !skip.has(l.id) && !groups.has(l.id) && !(l.parentId && groups.has(l.parentId)));
  if (layers.length === 0) return null;
  const bare = layers === doc.layers ? doc : { ...doc, layers, revision: nextTransientRenderRevision(0) };
  return { bare, layers, key: `${doc.id}:${doc.width}:${doc.height}:${photoLayerRevisions(bare, source.renderer)}:${layers.length}` };
}

const hitMap = (key: string, layers: readonly Layer[]) =>
  cached && cached.key === key && cached.layers.length === layers.length && cached.layers.every((l, i) => l === layers[i]) ? cached : null;

function storeMap(key: string, doc: Document, layers: readonly Layer[], px: ReadbackPixels | null | undefined): EdgeMap | null {
  if (!px || px.width < 3 || px.height < 3) return null;
  const luma = new Float32Array(px.width * px.height);
  for (let i = 0; i < luma.length; i += 1) luma[i] = rgbaLuma(px.data, i * 4);
  return (cached = { key, w: doc.width, h: doc.height, layers, sw: px.width, sh: px.height, luma });
}

export async function warmMeasureEdgeMap(doc: Document, source: MeasurePhotoSource | null | undefined, signal: AbortSignal): Promise<void> {
  const info = source && !signal.aborted ? barePhoto(doc, source) : null;
  if (!info || hitMap(info.key, info.layers) || inflight === info.key) return;
  inflight = info.key;
  try {
    await source!.caughtUp?.(signal);
    if (signal.aborted) return;
    const px = source!.renderer.captureCompositeSampleAsync
      ? await source!.renderer.captureCompositeSampleAsync(info.bare, MAX_EDGE, signal, undefined, true)
      : source!.renderer.captureCompositeSample?.(info.bare, MAX_EDGE, true);
    if (!signal.aborted) storeMap(info.key, doc, info.layers, px);
  } catch { /* GPU unavailable */ } finally { if (inflight === info.key) inflight = null; }
}

function ensureMap(doc: Document, source: MeasurePhotoSource | null | undefined): EdgeMap | null {
  const info = source ? barePhoto(doc, source) : null;
  if (!info) return null;
  const hit = hitMap(info.key, info.layers);
  if (hit) return hit;
  // Never stall the page on a 24 MP photo with a synchronous GPU readback when async PBO readback exists.
  if (source!.renderer.captureCompositeSampleAsync) {
    if (inflight !== info.key) void warmMeasureEdgeMap(doc, source, new AbortController().signal);
    return null;
  }
  try { return storeMap(info.key, doc, info.layers, source!.renderer.captureCompositeSample?.(info.bare, MAX_EDGE, true)); } catch { return null; }
}

function sobel(luma: ArrayLike<number>, stride: number, x: number, y: number) {
  const at = (dx: number, dy: number) => luma[(y + dy) * stride + x + dx]!;
  const gx = at(1, -1) + 2 * at(1, 0) + at(1, 1) - at(-1, -1) - 2 * at(-1, 0) - at(-1, 1);
  const gy = at(-1, 1) + 2 * at(0, 1) + at(1, 1) - at(-1, -1) - 2 * at(0, -1) - at(1, -1);
  return { gx, gy, strength: Math.hypot(gx, gy) / 4 };
}

function strongestInLuma(luma: ArrayLike<number>, stride: number, ox: number, oy: number, w: number, h: number, cx: number, cy: number): SnapPoint | null {
  const reach = Math.max(w, h);
  let bx = -1, by = -1, best = 0;
  for (let y = 1; y < h - 1; y += 1) for (let x = 1; x < w - 1; x += 1) {
    const { strength } = sobel(luma, stride, ox + x, oy + y);
    const score = strength >= EDGE_FLOOR ? strength * (1 - (0.55 * Math.hypot(x - cx, y - cy)) / reach) : 0;
    if (score > best) { best = score; bx = x; by = y; }
  }
  return bx >= 0 ? { x: bx, y: by } : null;
}

export function strongestEdgeNear(data: ArrayLike<number>, w: number, h: number, cx: number, cy: number): SnapPoint | null {
  const luma = new Float32Array(w * h);
  for (let i = 0; i < luma.length; i += 1) luma[i] = rgbaLuma(data, i * 4);
  return strongestInLuma(luma, w, 0, 0, w, h, cx, cy);
}

/** Follows a straight receding edge from `start` toward `end` using median slope of perpendicular Sobel hits. */
export function followEdgeInLuma(luma: ArrayLike<number>, w: number, h: number, start: SnapPoint, end: SnapPoint, radius: number): SnapPoint | null {
  const dx = end.x - start.x, dy = end.y - start.y, len = Math.hypot(dx, dy);
  if (len < 20) return null;
  const ux = dx / len, uy = dy / len, px = -uy, py = ux;
  const corr = Math.max(4, Math.min(20, Math.ceil(radius))), samples = Math.min(16, Math.max(10, Math.round(len / 18)));
  const pos: { s: number; d: number }[] = [], neg: typeof pos = [];
  for (let i = 1; i <= samples; i += 1) {
    const s = (0.1 + (0.82 * i) / (samples + 1)) * len, bx = start.x + ux * s, by = start.y + uy * s;
    let bp = 0, dp = 0, bn = 0, dn = 0;
    for (let o = -corr; o <= corr; o += 1) {
      const sx = Math.round(bx + px * o), sy = Math.round(by + py * o);
      if (sx < 1 || sx >= w - 1 || sy < 1 || sy >= h - 1) continue;
      const { gx, gy, strength } = sobel(luma, w, sx, sy);
      const align = strength >= RAY_EDGE_FLOOR ? (gx * px + gy * py) / (Math.hypot(gx, gy) || 1) : 0;
      const sc = Math.abs(align) >= 0.88 ? strength * (1 - (0.35 * Math.abs(o)) / corr) : 0;
      if (align > 0 && sc > bp) { bp = sc; dp = o; } else if (align < 0 && sc > bn) { bn = sc; dn = o; }
    }
    if (bp > 0) pos.push({ s, d: dp });
    if (bn > 0) neg.push({ s, d: dn });
  }
  const chosen = pos.length >= neg.length ? pos : neg;
  if (chosen.length < Math.max(5, Math.ceil(samples * 0.5))) return null;
  const slope = chosen.map(({ d, s }) => d / s).sort((a, b) => a - b)[Math.floor(chosen.length / 2)]!;
  if (Math.abs(Math.atan(slope)) > MAX_TURN || chosen.filter(({ d, s }) => Math.abs(d - slope * s) <= 2.5).length < Math.max(5, Math.ceil(samples * 0.45))) return null;
  const rx = ux + px * slope, ry = uy + py * slope, rl = Math.hypot(rx, ry) || 1, ex = rx / rl, ey = ry / rl, along = dx * ex + dy * ey;
  return along >= 8 ? { x: start.x + ex * along, y: start.y + ey * along } : null;
}

function snapInMap(map: EdgeMap, pt: SnapPoint, radius: number): SnapPoint {
  const sx = map.sw / map.w, sy = map.sh / map.h, mx = pt.x * sx, my = pt.y * sy;
  const r = Math.max(3, Math.min(24, Math.ceil(radius * Math.max(sx, sy))));
  const x = Math.max(0, Math.floor(mx) - r), y = Math.max(0, Math.floor(my) - r);
  const w = Math.min(map.sw, Math.floor(mx) + r + 1) - x, h = Math.min(map.sh, Math.floor(my) + r + 1) - y;
  const edge = w >= 3 && h >= 3 ? strongestInLuma(map.luma, map.sw, x, y, w, h, mx - x, my - y) : null;
  return edge ? { x: (x + edge.x + 0.5) / sx, y: (y + edge.y + 0.5) / sy } : pt;
}

export const snapToEdge = (doc: Document, pt: SnapPoint, r: number, src?: MeasurePhotoSource | null): SnapPoint => {
  const map = ensureMap(doc, src);
  return map ? snapInMap(map, pt, r) : pt;
};

export function snapToExistingCorner(pt: SnapPoint, corners: readonly SnapPoint[], r: number): SnapPoint | null {
  let near: SnapPoint | null = null, best = r;
  for (const c of corners) { const d = Math.hypot(c.x - pt.x, c.y - pt.y); if (d <= best) { best = d; near = c; } }
  return near;
}

export function snapMeasuredEndpoint(doc: Document, start: SnapPoint, pt: SnapPoint, r: number, corners: readonly SnapPoint[] = [], src?: MeasurePhotoSource | null) {
  const corner = snapToExistingCorner(pt, corners, r * 1.4);
  if (corner && Math.hypot(corner.x - start.x, corner.y - start.y) >= 4) return { point: corner, edgeGuided: false };
  const map = ensureMap(doc, src);
  if (!map) return { point: pt, edgeGuided: false };
  const snapped = snapInMap(map, pt, r), sx = map.sw / map.w, sy = map.sh / map.h;
  const sm = { x: start.x * sx - 0.5, y: start.y * sy - 0.5 }, em = { x: snapped.x * sx - 0.5, y: snapped.y * sy - 0.5 };
  const g = Math.hypot(em.x - sm.x, em.y - sm.y) >= 20 ? followEdgeInLuma(map.luma, map.sw, map.sh, sm, em, Math.max(4, Math.min(18, Math.ceil(r * 1.2 * Math.max(sx, sy))))) : null;
  return g ? { point: { x: (g.x + 0.5) / sx, y: (g.y + 0.5) / sy }, edgeGuided: true } : { point: snapped, edgeGuided: false };
}
