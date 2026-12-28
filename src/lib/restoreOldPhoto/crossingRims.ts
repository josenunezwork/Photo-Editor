import type { Point } from '@/model/types';

import type { FoundLine } from './findLines';
import { readRim } from './liftRim';
import { visitLineBand, type LineHoleShape } from './lineHole';
import { cutOut, layPatches, patchesWhereChanged, type Patch, type Rect } from './patches';
import type { RestoreImage } from './restoreTypes';

/** Sentinel meaning two or more crossing lines own a mask pixel. */
const MANY = 0xffff;
/** The share of a line's own light from which on a pixel belongs to it. */
const AS_LIGHT = 0.7;

/** Pre-measured non-fold crossing line whose dark rim (if liftable) was lifted in Pass 1 before any bridging. */
export interface PreparedCrossingLine {
  readonly rect: Rect;
  readonly own: number;
  readonly whole: readonly Point[];
  readonly shape: LineHoleShape;
  isRimLifted: boolean;
}

export type ScratchMeasurer = (line: FoundLine, isOtherFor: (rect: Rect) => (u: number, v: number) => boolean) => Omit<PreparedCrossingLine, 'isRimLifted'>;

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
const sampleWay = (points: readonly Point[], step: number): Point[] => points.flatMap((p, i) => {
  const q = points[i + 1] ?? p, n = Math.max(1, Math.ceil(Math.hypot(q.x - p.x, q.y - p.y) / step));
  return Array.from({ length: n }, (_, k) => ({ x: p.x + ((q.x - p.x) * k) / n, y: p.y + ((q.y - p.y) * k) / n }));
});

/** Visits pixels within `reach` of `line` whose weakest channel is at least `AS_LIGHT` of the line's median white. */
export function visitWhitePixels({ width, height, data }: RestoreImage, { points }: FoundLine, reach: number, visit: (x: number, y: number) => void): void {
  const whiteAt = (at: number): number => Math.min(data[at * 4]!, data[at * 4 + 1]!, data[at * 4 + 2]!);
  const way = sampleWay(points, Math.max(1, reach / 2)).map(({ x, y }) => ({ x: Math.max(0, Math.min(width - 1, Math.floor(x))), y: Math.max(0, Math.min(height - 1, Math.floor(y))) }));
  const own = way.map(({ x, y }) => whiteAt(y * width + x)).sort((a, b) => a - b)[way.length >> 1]! * AS_LIGHT;
  for (const p of way) for (let y = Math.max(0, Math.floor(p.y - reach)); y <= Math.min(height - 1, p.y + reach); y += 1) {
    for (let x = Math.max(0, Math.floor(p.x - reach)); x <= Math.min(width - 1, p.x + reach); x += 1) if (whiteAt(y * width + x) >= own) visit(x, y);
  }
}

/**
 * Indices of lines whose paths (including potential `wideEnd` tip extensions) come within `reach` of at least one other line.
 * Sampling at `reach / 2` guarantees every crossing is caught while leaving single and distant lines empty (byte-identical).
 */
export function findCrossingSet(lines: readonly FoundLine[], reach: number, tipExtend = 0): Set<number> {
  const crossing = new Set<number>();
  if (lines.length < 2) return crossing;
  const tip = (a: Point, b: Point): Point => { const s = tipExtend / (Math.hypot(a.x - b.x, a.y - b.y) || 1); return { x: a.x + (a.x - b.x) * s, y: a.y + (a.y - b.y) * s }; };
  const pts = lines.map(({ points, isFold }) => sampleWay(!isFold && tipExtend > 0 && points.length > 1 ? [tip(points[0]!, points[1]!), ...points, tip(points.at(-1)!, points.at(-2)!)] : points, Math.max(1, reach / 2)));
  pts.forEach((pa, i) => {
    for (let j = i + 1; j < pts.length; j += 1) if (pa.some((a) => pts[j]!.some((b) => Math.hypot(a.x - b.x, a.y - b.y) <= reach))) { crossing.add(i); crossing.add(j); }
  });
  return crossing;
}

/**
 * Coalesces Pass 1 and Pass 2 patches sharing the same tile origin and refreshes pixel RGB from final `photo`
 * so each changed tile is stored/transferred at most once and replays byte-identically onto a transparent layer.
 */
export function coalescePatches(photo: RestoreImage, patches: readonly Patch[]): Patch[] {
  const tiles = new Map<string, Patch>();
  for (const p of patches) {
    const k = `${p.x},${p.y},${p.width},${p.height}`, prev = tiles.get(k);
    if (prev) layPatches(prev, [p], prev); else tiles.set(k, p);
  }
  for (const { x, y, width, data } of tiles.values()) for (let i = 0; i < data.length; i += 4) if (data[i]! | data[i + 1]! | data[i + 2]! | data[i + 3]!) {
    const p = i >> 2, from = ((y + Math.floor(p / width)) * photo.width + x + (p % width)) * 4;
    for (let c = 0; c < 3; c += 1) data[i + c] = photo.data[from + c]!;
  }
  return [...tiles.values()];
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
  onProgress?: (share: number) => void,
): CrossingRimsResult | null {
  const { x: mx, y: my, width: mw, height: mh } = boxOf(photo, [...crossing].flatMap((i) => lines[i]!.points), room), mask = new Uint16Array(mw * mh);
  const at = (x: number, y: number): number => (x >= mx && y >= my && x < mx + mw && y < my + mh ? (y - my) * mw + x - mx : -1);
  const mark = (x: number, y: number, id: number): void => { const p = at(x, y); if (p >= 0) mask[p] = mask[p] && mask[p] !== id ? MANY : id; };
  const wait = (x: number, y: number, id: number): void => { const p = y * photo.width + x; if (waiting[p]! < id) waiting[p] = id; };
  const other = (id: number, { x, y }: Rect) => (u: number, v: number): boolean => { const p = at(x + u, y + v); return p >= 0 && mask[p]! > 0 && mask[p] !== id; };
  const markLine = (i: number): void => visitWhitePixels(photo, lines[i]!, lines[i]!.halfWidth + 1.5, (x, y) => mark(x, y, i + 1));

  crossing.forEach(markLine);
  const items = [...crossing].filter((i) => !lines[i]!.isFold).map((i, k, all) => {
    const { rect, own, whole, shape } = measure(lines[i]!, (r) => other(i + 1, r));
    onProgress?.(0.25 * ((k + 1) / all.length));
    return { i, id: i + 1, rect, own, whole, shape, isRimLifted: false };
  });
  if (!items.some(({ shape }) => shape.white)) return null;

  // Reuse the same scoped mask buffer for exact tight white cores and crossing fold cracks.
  mask.fill(0);
  crossing.forEach((i) => { if (lines[i]!.isFold) markLine(i); });
  for (const { id, rect: { x, y }, shape } of items) {
    if (shape.white) visitLineBand({ ...shape, middle: shape.white.middle }, [shape.white.half, shape.white.half], (u, v, s) => { if (s >= 0.5) mark(x + u, y + v, id); });
    visitLineBand(shape, shape.reach, (u, v, s) => { if (!shape.white && s >= 0.99) mark(x + u, y + v, id); wait(x + u, y + v, id); });
  }

  // Phase A: check rim liftability before mutating `photo`; block unliftable outer bands so liftable rims skip them.
  const rims = items.map(({ id, rect, shape }) => (shape.white ? readRim(cutOut(photo, rect), shape, other(id, rect)) : null));
  items.forEach(({ id, rect: { x, y }, shape }, k) => {
    if (shape.white && !rims[k]) visitLineBand(shape, shape.outer, (u, v) => { mark(x + u, y + v, id); wait(x + u, y + v, id); });
  });

  // Phase B: lift all liftable rims before Pass 2 bridging.
  const rimPatches: Patch[] = [], prepared = new Map<number, PreparedCrossingLine>();
  items.forEach((item, k) => {
    const apply = rims[k]!, { i, id, rect } = item;
    if (apply) {
      const before = cutOut(photo, rect), lifted = apply(before, other(id, rect));
      if (lifted !== before) {
        const patches = patchesWhereChanged(before, lifted, rect.x, rect.y);
        layPatches(photo, patches);
        rimPatches.push(...patches);
      }
    }
    onProgress?.(0.25 + 0.15 * ((k + 1) / items.length));
    item.isRimLifted = Boolean(apply);
    prepared.set(i, item);
  });
  return { lines: prepared, rimPatches };
}
