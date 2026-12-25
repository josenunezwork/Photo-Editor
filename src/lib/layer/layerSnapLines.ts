/**
 * Alignment while a layer is dragged: the lines its box can land on (the canvas
 * and the other layers, by edge and centre), the places that leave equal spaces
 * between it and its neighbours, the pull toward the nearest one, and the marks
 * to draw once it is there.
 */
import type { ContentBox } from '@/lib/layer/layerContentBounds';
import type { Guide } from '@/model/Guide';

export type SnapAxis = 'x' | 'y';

/** A line across one axis, and the stretch of the other axis (`from`..`to`) that its owner covers. */
export interface SnapLine {
  readonly axis: SnapAxis;
  readonly position: number;
  readonly from: number;
  readonly to: number;
  /** Set on the two lines through the middle of the canvas. */
  readonly canvasCenter?: true;
  /** Set on the middle of a shape that words are dragged over: it takes their middle only, never one of their sides. */
  readonly middleOnly?: true;
}

const EPSILON = 1e-6;
/** A layer keeps whole pixels, so an odd-sized one is centred to within half a pixel. */
const HALF_PIXEL = 0.5 + EPSILON;

const spanOf = (box: ContentBox, axis: SnapAxis) => (axis === 'x' ? { start: box.x, size: box.w } : { start: box.y, size: box.h });
const edgesOf = (box: ContentBox, axis: SnapAxis) => {
  const { start, size } = spanOf(box, axis);
  return [start, start + size / 2, start + size];
};

/** What of `box` can land on `line`. */
const landingEdges = (box: ContentBox, line: SnapLine) => (line.middleOnly ? edgesOf(box, line.axis).slice(1, 2) : edgesOf(box, line.axis));

/**
 * The canvas comes first, so it wins a tie with a layer that fills it. Lines off the canvas are left out. `middles` are
 * the boxes among `layers` whose middle lines are `middleOnly`.
 */
export function layerSnapLines(
  canvas: { readonly width: number; readonly height: number }, layers: readonly ContentBox[], middles?: ReadonlySet<ContentBox>,
): SnapLine[] {
  const frame = { x: 0, y: 0, w: canvas.width, h: canvas.height };
  return (['x', 'y'] as const).flatMap((axis) => {
    const limit = spanOf(frame, axis).size;
    return [frame, ...layers].flatMap((box) => {
      const across = spanOf(box, axis === 'x' ? 'y' : 'x');
      return edgesOf(box, axis).flatMap((position, index): SnapLine[] => (position < 0 || position > limit ? [] : [{
        axis, position, from: across.start, to: across.start + across.size,
        ...(box === frame && index === 1 ? { canvasCenter: true as const } : {}),
        ...(index === 1 && middles?.has(box) ? { middleOnly: true as const } : {}),
      }]));
    });
  });
}

/** Ruler guides as lines. A guide has no owner's side to join, so its line is as long as the box that lands on it. */
export function guideSnapLines(guides: readonly Guide[]): SnapLine[] {
  return guides.map(({ orientation, position }) => ({ axis: orientation === 'vertical' ? 'x' : 'y', position, from: Infinity, to: -Infinity }));
}

/** The smallest shift along `axis` that puts an edge or the centre of `box` on a line, or null when none is near. */
export function nearestSnapShift(box: ContentBox, lines: readonly SnapLine[], axis: SnapAxis, reach: number): number | null {
  let best: number | null = null;
  for (const line of lines) {
    if (line.axis !== axis) continue;
    for (const edge of landingEdges(box, line)) {
      const shift = line.position - edge;
      if (Math.abs(shift) <= reach + EPSILON && (best === null || Math.abs(shift) < Math.abs(best) - EPSILON)) best = shift;
    }
  }
  return best;
}

/** The lines `box` now sits on, one per position, each long enough to join everything that shares it. */
export function heldSnapLines(box: ContentBox, lines: readonly SnapLine[]): SnapLine[] {
  const held: SnapLine[] = [];
  for (const line of lines) {
    if (!landingEdges(box, line).some((edge) => Math.abs(edge - line.position) <= HALF_PIXEL)) continue;
    const across = spanOf(box, line.axis === 'x' ? 'y' : 'x');
    const same = held.findIndex((other) => other.axis === line.axis && Math.abs(other.position - line.position) <= EPSILON);
    const prior = held[same];
    const next: SnapLine = {
      ...line, ...prior,
      from: Math.min(line.from, across.start, prior?.from ?? Infinity),
      to: Math.max(line.to, across.start + across.size, prior?.to ?? -Infinity),
    };
    if (prior) held[same] = next;
    else held.push(next);
  }
  return held;
}

// ── Equal spaces ────────────────────────────────────────────────────────────

/** One of two or more equal spaces: it runs `from`..`to` along `axis`, drawn at `at` on the other axis. */
export interface SnapGap {
  readonly axis: SnapAxis;
  readonly from: number;
  readonly to: number;
  readonly at: number;
}

interface GapPlace { readonly start: number; readonly gaps: readonly SnapGap[] }

/** Every place along `axis` where `box` would sit evenly: between its two neighbours, or as far from one as that one is from the next. */
function evenPlaces(box: ContentBox, others: readonly ContentBox[], axis: SnapAxis, reach: number): GapPlace[] {
  const across = axis === 'x' ? 'y' : 'x';
  const along = (item: ContentBox) => { const { start, size } = spanOf(item, axis); return { start, end: start + size }; };
  const shared = (a: ContentBox, b: ContentBox) => {
    const p = spanOf(a, across), q = spanOf(b, across);
    return { from: Math.max(p.start, q.start), to: Math.min(p.start + p.size, q.start + q.size) };
  };
  const beside = (item: ContentBox) => others.filter((other) => { const { from, to } = shared(item, other); return other !== item && to > from; });
  const before = (item: ContentBox, limit: number) => beside(item).filter((other) => along(other).end <= limit)
    .sort((a, b) => along(b).end - along(a).end)[0];
  const after = (item: ContentBox, limit: number) => beside(item).filter((other) => along(other).start >= limit)
    .sort((a, b) => along(a).start - along(b).start)[0];
  const gap = (from: number, to: number, a: ContentBox, b: ContentBox): SnapGap => {
    const side = shared(a, b);
    // Off the middle, where layers of one height already show their shared center line.
    return { axis, from, to, at: side.from + (side.to - side.from) / 4 };
  };
  const { start, end } = along(box);
  const size = end - start;
  const left = before(box, start + reach), right = after(box, end - reach);
  const places: GapPlace[] = [];
  if (left && right) {
    const room = (along(right).start - along(left).end - size) / 2;
    const at = along(left).end + room;
    if (room >= 1) places.push({ start: at, gaps: [gap(along(left).end, at, left, box), gap(at + size, along(right).start, box, right)] });
  }
  const beyondLeft = left && before(left, along(left).start);
  if (left && beyondLeft) {
    const room = along(left).start - along(beyondLeft).end;
    const at = along(left).end + room;
    if (room >= 1) places.push({ start: at, gaps: [gap(along(beyondLeft).end, along(left).start, beyondLeft, left), gap(along(left).end, at, left, box)] });
  }
  const beyondRight = right && after(right, along(right).end);
  if (right && beyondRight) {
    const room = along(beyondRight).start - along(right).end;
    const at = along(right).start - room - size;
    if (room >= 1) places.push({ start: at, gaps: [gap(at + size, along(right).start, box, right), gap(along(right).end, along(beyondRight).start, right, beyondRight)] });
  }
  return places;
}

/** The nearest pull along `axis`: a line, or an even space when that is nearer still. Null when nothing is in reach. */
export function nearestPull(box: ContentBox, lines: readonly SnapLine[], others: readonly ContentBox[], axis: SnapAxis, reach: number): number | null {
  let best = nearestSnapShift(box, lines, axis, reach);
  const { start } = spanOf(box, axis);
  for (const place of evenPlaces(box, others, axis, reach)) {
    const shift = place.start - start;
    if (Math.abs(shift) <= reach + EPSILON && (best === null || Math.abs(shift) < Math.abs(best) - EPSILON)) best = shift;
  }
  return best;
}

/** The equal spaces `box` now makes, to within the half pixel a whole-pixel layer can be off. */
export function heldSnapGaps(box: ContentBox, others: readonly ContentBox[]): SnapGap[] {
  return (['x', 'y'] as const).flatMap((axis) => {
    const { start } = spanOf(box, axis);
    const seen = new Set<string>();
    return evenPlaces(box, others, axis, HALF_PIXEL).filter((place) => Math.abs(place.start - start) <= HALF_PIXEL)
      .flatMap(({ gaps }) => gaps).filter(({ from, to }) => {
        const key = Math.round(from) + ':' + Math.round(to);
        return seen.has(key) ? false : Boolean(seen.add(key));
      });
  });
}
