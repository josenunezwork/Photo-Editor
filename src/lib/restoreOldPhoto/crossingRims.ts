import type { Point } from '@/model/types';

import type { FoundLine } from './findLines';
import { readRim } from './liftRim';
import { visitLineBand, type LineHoleShape } from './lineHole';
import { cutOut, layPatches, patchesWhereChanged, type Patch, type Rect } from './patches';
import type { RestoreImage } from './restoreTypes';

/** Sentinel meaning two or more crossing lines own a mask pixel. */
const MANY = 0xffff;

/** Pre-measured non-fold crossing line whose dark rim (if liftable) was lifted in Pass 1 before any bridging. */
export interface PreparedCrossingLine {
  readonly rect: Rect;
  readonly own: number;
  readonly whole: readonly Point[];
  readonly shape: LineHoleShape;
  readonly isRimLifted: boolean;
}

export interface MeasuredCrossingLine {
  readonly rect: Rect;
  readonly own: number;
  readonly whole: readonly Point[];
  readonly shape: LineHoleShape;
}

export type WhitePixelWalker = (photo: RestoreImage, line: FoundLine, reach: number, round: boolean, visit: (x: number, y: number) => void) => void;
export type ScratchMeasurer = (line: FoundLine, isOtherFor: (rect: Rect) => (u: number, v: number) => boolean) => MeasuredCrossingLine;

export interface CrossingRimsResult {
  readonly lines: ReadonlyMap<number, PreparedCrossingLine>;
  readonly rimPatches: Patch[];
}

/** Bounding rectangle around `points` padded by `room`, clipped to `photo`. */
export function boxOf({ width, height }: RestoreImage, points: readonly Point[], room: number): Rect {
  const xs = points.map((p) => p.x), ys = points.map((p) => p.y);
  const x = Math.max(0, Math.floor(Math.min(...xs)) - room), y = Math.max(0, Math.floor(Math.min(...ys)) - room);
  return { x, y, width: Math.max(1, Math.min(width, Math.ceil(Math.max(...xs)) + room) - x), height: Math.max(1, Math.min(height, Math.ceil(Math.max(...ys)) + room) - y) };
}

/** Samples points along a polyline at intervals of at most `step` pixels, keeping the final point. */
export const sampleWay = (points: readonly Point[], step: number): Point[] => points.flatMap((p, i) => {
  const q = points[i + 1] ?? p, n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / step));
  return Array.from({ length: n }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }));
});

/**
 * Indices of lines whose paths (including potential `wideEnd` tip extensions) come within `reach` of at least one other line.
 * Sampling at `reach / 2` guarantees every crossing is caught while leaving single and distant lines empty (byte-identical).
 */
export function findCrossingSet(lines: readonly FoundLine[], reach: number, tipExtend = 0): Set<number> {
  const crossing = new Set<number>(), step = Math.max(1, reach / 2), r2 = reach * reach;
  if (lines.length < 2) return crossing;
  const tip = (a: Point, b: Point): Point => { const s = tipExtend / (Math.hypot(a.x - b.x, a.y - b.y) || 1); return { x: a.x + (a.x - b.x) * s, y: a.y + (a.y - b.y) * s }; };
  const pts = lines.map(({ points, isFold }) => sampleWay(!isFold && tipExtend > 0 && points.length > 1 ? [tip(points[0]!, points[1]!), ...points, tip(points.at(-1)!, points.at(-2)!)] : points, step));
  for (let i = 0; i < pts.length; i += 1) for (let j = i + 1; j < pts.length; j += 1) {
    if (pts[i]!.some((a) => pts[j]!.some((b) => (a.x - b.x) ** 2 + (a.y - b.y) ** 2 <= r2))) { crossing.add(i); crossing.add(j); }
  }
  return crossing;
}

/**
 * Coalesces Pass 1 and Pass 2 patches sharing the same tile origin and refreshes pixel RGB from final `photo`
 * so each changed tile is stored/transferred at most once and replays byte-identically onto a transparent layer.
 */
export function coalescePatches(photo: RestoreImage, patches: readonly Patch[]): Patch[] {
  const byTile = new Map<string, Patch>();
  for (const p of patches) {
    const k = `${p.x},${p.y},${p.width},${p.height}`, prev = byTile.get(k);
    if (prev) layPatches(prev, [p], prev);
    else byTile.set(k, p);
  }
  for (const { x, y, width, data } of byTile.values()) for (let i = 0; i < data.length; i += 4) {
    if (data[i]! | data[i + 1]! | data[i + 2]! | data[i + 3]!) {
      const p = i >> 2, from = ((y + Math.floor(p / width)) * photo.width + x + (p % width)) * 4;
      for (let c = 0; c < 3; c += 1) data[i + c] = photo.data[from + c]!;
    }
  }
  return [...byTile.values()];
}

/**
 * Pass 1 for crossing scratches: allocates one `Uint16Array` owner mask over the padded crossing bounding box
 * (reused from rough-white measurement to tight-core rim lifting), checks rim liftability before mutating `photo`
 * (so liftable rims never lift across unliftable rims or fold cracks), and lifts all liftable rims before Pass 2.
 */
export function prepareCrossingLines(
  photo: RestoreImage,
  lines: readonly FoundLine[],
  crossing: ReadonlySet<number>,
  waiting: Uint16Array,
  room: number,
  measure: ScratchMeasurer,
  walkWhite: WhitePixelWalker,
  onProgress?: (share: number) => void,
): CrossingRimsResult | null {
  const { x: mx, y: my, width: mw, height: mh } = boxOf(photo, [...crossing].flatMap((i) => lines[i]!.points), room);
  const mask = new Uint16Array(mw * mh);
  const at = (gx: number, gy: number): number => (gx >= mx && gy >= my && gx < mx + mw && gy < my + mh ? (gy - my) * mw + gx - mx : -1);
  const mark = (gx: number, gy: number, id: number): void => { const p = at(gx, gy); if (p >= 0) mask[p] = mask[p] === 0 || mask[p] === id ? id : MANY; };
  const otherOf = (id: number, { x, y }: Rect) => (u: number, v: number): boolean => { const p = at(x + u, y + v); return p >= 0 && mask[p]! !== 0 && mask[p]! !== id; };
  const markLine = (index: number): void => walkWhite(photo, lines[index]!, lines[index]!.halfWidth + 1.5, true, (gx, gy) => mark(gx, gy, index + 1));
  const markWait = (x: number, y: number, id: number): void => { const gp = y * photo.width + x; if (waiting[gp]! < id) waiting[gp] = id; };

  crossing.forEach(markLine);
  const ids = [...crossing].filter((i) => !lines[i]!.isFold);
  const measured = ids.map((index, k) => {
    const { rect, own, whole, shape } = measure(lines[index]!, (r) => otherOf(index + 1, r));
    onProgress?.(0.25 * ((k + 1) / ids.length));
    return { index, rect, own, whole, shape };
  });
  if (!measured.some((item) => item.shape.white !== null)) return null;

  // Reuse the same scoped mask buffer for exact tight white cores and crossing fold cracks.
  mask.fill(0);
  crossing.forEach((index) => { if (lines[index]!.isFold) markLine(index); });
  for (const { index, rect: { x, y }, shape } of measured) {
    const id = index + 1;
    if (shape.white) visitLineBand({ ...shape, middle: shape.white.middle }, [shape.white.half, shape.white.half], (u, v, share) => { if (share >= 0.5) mark(x + u, y + v, id); });
    visitLineBand(shape, shape.reach, (u, v, share) => { if (!shape.white && share >= 0.99) mark(x + u, y + v, id); markWait(x + u, y + v, id); });
  }

  // Phase A: read rim liftability on the unmutated photo, then block unliftable outer bands before mutating any pixels.
  const rims = measured.map(({ index, rect, shape }) => (shape.white ? readRim(cutOut(photo, rect), shape, otherOf(index + 1, rect)) : null));
  measured.forEach(({ index, rect: { x, y }, shape }, k) => {
    if (shape.white && !rims[k]) visitLineBand(shape, shape.outer, (u, v) => { mark(x + u, y + v, index + 1); markWait(x + u, y + v, index + 1); });
  });

  // Phase B: lift all liftable rims in sequence; multiplicative rim lifting around DIRT is commutative in armpits.
  const rimPatches: Patch[] = [], prepared = new Map<number, PreparedCrossingLine>();
  measured.forEach((item, k) => {
    const apply = rims[k]!, { index, rect } = item;
    if (apply) {
      const before = cutOut(photo, rect), lifted = apply(before, otherOf(index + 1, rect));
      if (lifted !== before) {
        const patches = patchesWhereChanged(before, lifted, rect.x, rect.y);
        layPatches(photo, patches);
        rimPatches.push(...patches);
      }
    }
    onProgress?.(0.25 + 0.15 * ((k + 1) / measured.length));
    prepared.set(index, { ...item, isRimLifted: apply !== null });
  });
  return { lines: prepared, rimPatches };
}
