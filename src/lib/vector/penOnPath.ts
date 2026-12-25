import { tryDocumentToSourcePoint, trySourceToDocumentPoint } from '@/lib/layer/layerTransform';
import type { PenDraftAnchorLike } from '@/lib/shell/penDraft';
import type { Layer } from '@/model/Layer';
import type { Point } from '@/model/types';
import type { VectorAnchor, VectorContent, VectorPath, VectorSubpath } from '@/model/VectorContent';

import { withSubpath, type VectorAnchorRef } from './vectorPathEdit';
import { hitTestProjectedVectorAnchors, projectVectorAnchors } from './vectorPathProjection';

/**
 * What a Pen press means on the path that is already there: go on from an open end, take a point away, or put one in
 * the outline without changing its shape. Hover and press ask the same question, so the cursor tells the truth.
 */
export type PenOnPath =
  | { readonly kind: 'continue'; readonly ref: VectorAnchorRef }
  | { readonly kind: 'remove'; readonly ref: VectorAnchorRef }
  | { readonly kind: 'add'; readonly ref: VectorAnchorRef; readonly t: number };

/** A drawn path that the Pen has taken up again at one of its open ends. */
export interface PenContinuation {
  readonly layerId: string;
  readonly content: VectorContent;
  readonly ref: VectorAnchorRef;
  /** Taken up at its first point: the draft runs backwards, so the pointer is always at the last one. */
  readonly reversed: boolean;
  readonly startCount: number;
  /** The stored point behind each untouched draft anchor, so going on with a path never moves what was drawn. */
  readonly sources: WeakMap<object, VectorAnchor>;
}

type Cubic = readonly [Point, Point, Point, Point];
const SAMPLES = 24;

const mix = (a: Point, b: Point, t: number): Point => ({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
const at = ([a, b, c, d]: Cubic, t: number): Point => {
  const bc = mix(b, c, t);
  return mix(mix(mix(a, b, t), bc, t), mix(bc, mix(c, d, t), t), t);
};
const pointOf = ({ x, y }: Point): Point => ({ x, y });
/** The curve from one anchor to the next; without handles it is the straight line at even speed. */
function segmentCurve(from: VectorAnchor, to: VectorAnchor): Cubic {
  return from.hOut || to.hIn ? [from, from.hOut ?? from, to.hIn ?? to, to] : [from, mix(from, to, 1 / 3), mix(from, to, 2 / 3), to];
}

function nearestOnOutline(layer: Layer, content: VectorContent, point: Point, tolerance: number): Extract<PenOnPath, { kind: 'add' }> | null {
  let best = tolerance;
  let found: Extract<PenOnPath, { kind: 'add' }> | null = null;
  const distance = (curve: Cubic, t: number) => {
    const shown = trySourceToDocumentPoint(layer, at(curve, t));
    return shown ? Math.hypot(shown.x - point.x, shown.y - point.y) : Infinity;
  };
  content.shapes.forEach((shape, shapeIndex) => shape.path.subpaths.forEach(({ anchors, closed }, subpathIndex) => {
    anchors.forEach((from, anchorIndex) => {
      const to = anchors[anchorIndex + 1] ?? (closed ? anchors[0] : undefined);
      if (!to || to === from) return;
      const curve = segmentCurve(from, to);
      let nearest = 0, reach = Infinity;
      for (let step = 0; step <= SAMPLES; step += 1) {
        const gap = distance(curve, step / SAMPLES);
        if (gap < reach) { reach = gap; nearest = step / SAMPLES; }
      }
      let low = Math.max(0, nearest - 1 / SAMPLES), high = Math.min(1, nearest + 1 / SAMPLES);
      for (let step = 0; step < 24; step += 1) {
        const third = (high - low) / 3;
        if (distance(curve, low + third) < distance(curve, high - third)) high -= third; else low += third;
      }
      const t = (low + high) / 2;
      const gap = distance(curve, t);
      if (gap <= best && t > 0.001 && t < 0.999) { best = gap; found = { kind: 'add', ref: { shapeIndex, subpathIndex, anchorIndex }, t }; }
    });
  }));
  return found;
}

/** `anchorReach` and `lineReach` are in document pixels. Null away from the path. */
export function penOnPath(layer: Layer, point: Point, anchorReach: number, lineReach: number): PenOnPath | null {
  if (!layer.vector) return null;
  const anchors = projectVectorAnchors(layer, layer.vector).map((anchor) => ({ ...anchor, hIn: null, hOut: null }));
  const hit = hitTestProjectedVectorAnchors(anchors, point, anchorReach);
  if (!hit) return nearestOnOutline(layer, layer.vector, point, lineReach);
  const { ref } = hit;
  const subpath = layer.vector.shapes[ref.shapeIndex]!.path.subpaths[ref.subpathIndex]!;
  const isOpenEnd = !subpath.closed && (ref.anchorIndex === 0 || ref.anchorIndex === subpath.anchors.length - 1);
  return { kind: isOpenEnd ? 'continue' : 'remove', ref };
}

/** Puts a point in the outline after `ref`; the outline keeps its exact shape. */
export function insertVectorAnchor(content: VectorContent, ref: VectorAnchorRef, t: number): VectorContent {
  const subpath = content.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex];
  const from = subpath?.anchors[ref.anchorIndex];
  const nextIndex = subpath && ref.anchorIndex + 1 < subpath.anchors.length ? ref.anchorIndex + 1 : 0;
  const to = subpath?.anchors[nextIndex];
  if (!subpath || !from || !to || from === to || !(t > 0 && t < 1)) return content;
  const curve = segmentCurve(from, to);
  const [a, b, c, d] = curve;
  const ab = mix(a, b, t), bc = mix(b, c, t), cd = mix(c, d, t);
  const curved = Boolean(from.hOut || to.hIn);
  const added: VectorAnchor = { ...at(curve, t), ...(curved ? { hIn: mix(ab, bc, t), hOut: mix(bc, cd, t) } : {}) };
  const anchors = subpath.anchors.map((anchor, index) => index === ref.anchorIndex && from.hOut ? { ...anchor, hOut: ab }
    : index === nextIndex && to.hIn ? { ...anchor, hIn: cd } : anchor);
  anchors.splice(ref.anchorIndex + 1, 0, added);
  return withSubpath(content, ref, { ...subpath, anchors });
}

const turnedRound = (anchor: PenDraftAnchorLike): VectorAnchor => ({
  x: anchor.x, y: anchor.y, ...(anchor.hOut ? { hIn: pointOf(anchor.hOut) } : {}), ...(anchor.hIn ? { hOut: pointOf(anchor.hIn) } : {}),
});

function mapped(anchor: PenDraftAnchorLike, map: (point: Point) => Point | null): VectorAnchor | null {
  const place = map(anchor), hIn = anchor.hIn ? map(anchor.hIn) : undefined, hOut = anchor.hOut ? map(anchor.hOut) : undefined;
  return place && hIn !== null && hOut !== null
    ? { ...pointOf(place), ...(hIn ? { hIn: pointOf(hIn) } : {}), ...(hOut ? { hOut: pointOf(hOut) } : {}) } : null;
}

/** The draft that goes on from the open end `ref`, in document pixels, or null when a point has no place on the canvas. */
export function continuedPenDraft(layer: Layer, ref: VectorAnchorRef): { anchors: VectorAnchor[]; continues: PenContinuation } | null {
  const content = layer.vector;
  const subpath = content?.shapes[ref.shapeIndex]?.path.subpaths[ref.subpathIndex];
  if (!content || !subpath || subpath.closed) return null;
  const reversed = ref.anchorIndex === 0 && subpath.anchors.length > 1;
  const sources = new WeakMap<object, VectorAnchor>();
  const anchors: VectorAnchor[] = [];
  for (const source of subpath.anchors) {
    const shown = mapped(source, (point) => trySourceToDocumentPoint(layer, point));
    if (!shown) return null;
    const anchor = reversed ? turnedRound(shown) : shown;
    sources.set(anchor, source);
    anchors.push(anchor);
  }
  if (reversed) anchors.reverse();
  return { anchors, continues: { layerId: layer.id, content, ref, reversed, startCount: anchors.length, sources } };
}

/** The layer's shapes with the finished draft in place of the path it went on from; null when that path is no longer there. */
export function continuedVectorContent(layer: Layer | null, continues: PenContinuation, path: VectorPath | null, drafted: readonly PenDraftAnchorLike[]): VectorContent | null {
  const content = layer?.vector;
  const before = content?.shapes[continues.ref.shapeIndex]?.path.subpaths[continues.ref.subpathIndex];
  const closed = path?.subpaths[0]?.closed ?? false;
  if (!layer || layer.locked || !content || !before || before.closed) return null;
  const isSame = content === continues.content;
  const anchors: VectorAnchor[] = [];
  for (const anchor of drafted) {
    const source = isSame ? continues.sources.get(anchor) : undefined;
    const placed = source ?? mapped(continues.reversed ? turnedRound(anchor) : anchor, (point) => tryDocumentToSourcePoint(layer, point));
    if (!placed) return null;
    anchors.push(placed);
  }
  if (continues.reversed) anchors.reverse();
  const next: VectorSubpath = { ...before, anchors, closed };
  const unchanged = !closed && anchors.length === before.anchors.length && anchors.every((anchor, index) => anchor === before.anchors[index]);
  return unchanged ? content : withSubpath(content, continues.ref, next);
}
