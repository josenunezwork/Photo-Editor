/**
 * The convex outline of everything a vector layer paints, stroke included, in
 * source pixels. Bounds are taken from it after the layer's own transform, so a
 * turned circle measures as a circle and not as the turned box around it.
 */
import type { Point } from '@/model/types';
import {
  VECTOR_STROKE_DEFAULT_ALIGN,
  VECTOR_STROKE_DEFAULT_CAP,
  VECTOR_STROKE_DEFAULT_JOIN,
  VECTOR_STROKE_DEFAULT_MITER_LIMIT,
  type VectorContent,
  type VectorShape,
  type VectorStroke,
} from '@/model/VectorContent';

import { headedLines } from './lineHeads';
import { flattenVectorPath, pathEnclosesArea } from './vector';

/** Samples of a round join or cap. A multiple of four, so the axis-aligned extremes are exact. */
const ROUND_STEPS = 32;
const ROUND = Array.from({ length: ROUND_STEPS }, (_, step): Point => {
  const angle = (step / ROUND_STEPS) * Math.PI * 2;
  return { x: Math.cos(angle), y: Math.sin(angle) };
});

/** How far a shape's stroke paints outside its path. Mirrors `paintShape`: a path with no inside strokes centred. */
export function vectorStrokeReach(shape: VectorShape): number {
  const { stroke, path } = shape;
  if (!stroke.enabled || stroke.alpha <= 0 || !(stroke.width > 0)) return 0;
  const align = stroke.align ?? VECTOR_STROKE_DEFAULT_ALIGN;
  if (align === 'center' || !pathEnclosesArea(path)) return stroke.width / 2;
  return align === 'outside' ? stroke.width : 0;
}

function addRound(out: Point[], at: Point, reach: number): void {
  for (const { x, y } of ROUND) out.push({ x: at.x + x * reach, y: at.y + y * reach });
}

function strokedPoints(points: readonly Point[], closed: boolean, stroke: VectorStroke, reach: number): Point[] {
  const out: Point[] = [];
  const cap = stroke.cap ?? VECTOR_STROKE_DEFAULT_CAP;
  const join = stroke.join ?? VECTOR_STROKE_DEFAULT_JOIN;
  const miterLimit = stroke.miterLimit ?? VECTOR_STROKE_DEFAULT_MITER_LIMIT;
  const segments = points.flatMap((from, index) => {
    if (!closed && index === points.length - 1) return [];
    const to = points[(index + 1) % points.length]!;
    const length = Math.hypot(to.x - from.x, to.y - from.y);
    return length > 1e-9 ? [{ from, to, x: (to.x - from.x) / length, y: (to.y - from.y) / length }] : [];
  });
  for (const { from, to, x, y } of segments) {
    for (const at of [from, to]) {
      out.push({ x: at.x - y * reach, y: at.y + x * reach }, { x: at.x + y * reach, y: at.y - x * reach });
    }
  }
  segments.forEach((segment, index) => {
    const next = segments[index + 1] ?? (closed ? segments[0] : undefined);
    if (!next) return;
    if (join === 'round') { addRound(out, segment.to, reach); return; }
    if (join !== 'miter') return;
    // The miter tip lies along the difference of the two directions, at reach / cos(half the turn).
    const cosHalf = Math.sqrt(Math.max(0, (1 + segment.x * next.x + segment.y * next.y) / 2));
    const lean = Math.hypot(segment.x - next.x, segment.y - next.y);
    if (lean < 1e-9 || cosHalf < 1e-9 || 1 / cosHalf > miterLimit) return;
    const tip = reach / cosHalf / lean;
    out.push({ x: segment.to.x + (segment.x - next.x) * tip, y: segment.to.y + (segment.y - next.y) * tip });
  });
  const first = segments[0], last = segments.at(-1);
  if (!closed && first && last && cap !== 'butt') {
    for (const { at, x, y } of [{ at: first.from, x: -first.x, y: -first.y }, { at: last.to, x: last.x, y: last.y }]) {
      if (cap === 'round') { addRound(out, at, reach); continue; }
      const end = { x: at.x + x * reach, y: at.y + y * reach };
      out.push({ x: end.x - y * reach, y: end.y + x * reach }, { x: end.x + y * reach, y: end.y - x * reach });
    }
  }
  return out;
}

/** Andrew's monotone chain. */
export function convexHull(points: readonly Point[]): Point[] {
  const sorted = points.filter(({ x, y }) => Number.isFinite(x) && Number.isFinite(y)).sort((a, b) => a.x - b.x || a.y - b.y);
  if (sorted.length < 3) return sorted;
  const half = (ordered: readonly Point[]) => {
    const chain: Point[] = [];
    for (const point of ordered) {
      while (chain.length > 1) {
        const a = chain.at(-2)!, b = chain.at(-1)!;
        if ((b.x - a.x) * (point.y - a.y) - (b.y - a.y) * (point.x - a.x) > 0) break;
        chain.pop();
      }
      chain.push(point);
    }
    return chain.slice(0, -1);
  };
  return [...half(sorted), ...half(sorted.reverse())];
}

const hulls = new WeakMap<VectorContent, readonly Point[]>();

/** Empty only when the layer has no points. A layer whose fills and strokes are all off is outlined by its paths. */
export function vectorPaintHull(content: VectorContent): readonly Point[] {
  const known = hulls.get(content);
  if (known) return known;
  const painted: Point[] = [];
  const paths: Point[] = [];
  for (const shape of content.shapes) {
    const reach = vectorStrokeReach(shape);
    const fills = shape.fill.enabled && shape.fill.alpha > 0;
    const strokes = shape.stroke.enabled && shape.stroke.alpha > 0 && shape.stroke.width > 0;
    const lines = flattenVectorPath(shape.path);
    const headed = strokes ? headedLines(lines, shape.stroke) : null;
    if (headed) {
      if (fills) painted.push(...lines.flatMap(({ points }) => points));
      painted.push(...headed.heads.flat(), ...headed.shafts.flatMap((points) => strokedPoints(points, false, shape.stroke, reach)));
      continue;
    }
    for (const { points, closed } of lines) {
      paths.push(...points);
      if (fills || strokes) painted.push(...points);
      if (reach > 0) painted.push(...strokedPoints(points, closed, shape.stroke, reach));
    }
  }
  const hull = convexHull(painted.length > 0 ? painted : paths);
  hulls.set(content, hull);
  return hull;
}
