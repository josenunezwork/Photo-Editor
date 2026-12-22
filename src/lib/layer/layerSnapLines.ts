/**
 * Alignment while a layer is dragged: the lines its box can land on (the canvas
 * and the other layers, by edge and centre), the pull toward the nearest one,
 * and the lines to draw once it is there. Ruler guides are `lib/shell/guides`.
 */
import type { ContentBox } from '@/lib/layer/layerContentBounds';

export type SnapAxis = 'x' | 'y';

/** A line across one axis, and the stretch of the other axis (`from`..`to`) that its owner covers. */
export interface SnapLine {
  readonly axis: SnapAxis;
  readonly position: number;
  readonly from: number;
  readonly to: number;
  /** Set on the two lines through the middle of the canvas. */
  readonly canvasCenter?: true;
}

const EPSILON = 1e-6;
/** A layer keeps whole pixels, so an odd-sized one is centred to within half a pixel. */
const HALF_PIXEL = 0.5 + EPSILON;

const spanOf = (box: ContentBox, axis: SnapAxis) => (axis === 'x' ? { start: box.x, size: box.w } : { start: box.y, size: box.h });
const edgesOf = (box: ContentBox, axis: SnapAxis) => {
  const { start, size } = spanOf(box, axis);
  return [start, start + size / 2, start + size];
};

/** The canvas comes first, so it wins a tie with a layer that fills it. Lines off the canvas are left out. */
export function layerSnapLines(canvas: { readonly width: number; readonly height: number }, layers: readonly ContentBox[]): SnapLine[] {
  const frame = { x: 0, y: 0, w: canvas.width, h: canvas.height };
  return (['x', 'y'] as const).flatMap((axis) => {
    const limit = spanOf(frame, axis).size;
    return [frame, ...layers].flatMap((box) => {
      const across = spanOf(box, axis === 'x' ? 'y' : 'x');
      return edgesOf(box, axis).flatMap((position, index): SnapLine[] => (position < 0 || position > limit ? [] : [{
        axis, position, from: across.start, to: across.start + across.size,
        ...(box === frame && index === 1 ? { canvasCenter: true as const } : {}),
      }]));
    });
  });
}

/** The smallest shift along `axis` that puts an edge or the centre of `box` on a line, or null when none is near. */
export function nearestSnapShift(box: ContentBox, lines: readonly SnapLine[], axis: SnapAxis, reach: number): number | null {
  let best: number | null = null;
  for (const line of lines) {
    if (line.axis !== axis) continue;
    for (const edge of edgesOf(box, axis)) {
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
    if (!edgesOf(box, line.axis).some((edge) => Math.abs(edge - line.position) <= HALF_PIXEL)) continue;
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
