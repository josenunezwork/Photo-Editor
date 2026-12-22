import type { GradientLine } from '@/tools/paint/gradient';
import type { GradientShape } from '@/model/ToolValueTypes';

import type { LocalPoint } from './rectTransform';

/** How far beside the line a color stop sits, so it never covers the line's own ends. */
const STOP_OUTSET_PX = 18;
/** Pulled this far from where stops sit, a stop comes off the gradient. */
export const STOP_REMOVE_DISTANCE_PX = 32;

const clamp01 = (value: number): number => Math.min(1, Math.max(0, value));

/**
 * Where a stop at `offset` (0..1 of the ramp as painted) sits, for a line already in screen pixels.
 * Conical ramps run around the start, so their stops ride a circle halfway along the line.
 */
export function gradientStopPoint(line: GradientLine, shape: GradientShape, offset: number): LocalPoint {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const length = Math.hypot(dx, dy) || 1;
  if (shape === 'conical') {
    const angle = Math.atan2(dy, dx) + offset * Math.PI * 2;
    return { x: line.start.x + Math.cos(angle) * length / 2, y: line.start.y + Math.sin(angle) * length / 2 };
  }
  return {
    x: line.start.x + dx * offset - (dy / length) * STOP_OUTSET_PX,
    y: line.start.y + dy * offset + (dx / length) * STOP_OUTSET_PX,
  };
}

/** The inverse: the ramp offset nearest a screen point, and how far that point is from where stops sit. */
export function gradientOffsetAt(line: GradientLine, shape: GradientShape, point: LocalPoint): { offset: number; distance: number } {
  const dx = line.end.x - line.start.x;
  const dy = line.end.y - line.start.y;
  const px = point.x - line.start.x;
  const py = point.y - line.start.y;
  const squared = dx * dx + dy * dy || 1;
  let offset: number;
  if (shape === 'conical') {
    const turn = (Math.atan2(py, px) - Math.atan2(dy, dx)) / (Math.PI * 2);
    offset = turn - Math.floor(turn);
  } else {
    offset = clamp01((px * dx + py * dy) / squared);
  }
  const rest = gradientStopPoint(line, shape, offset);
  return { offset, distance: Math.hypot(point.x - rest.x, point.y - rest.y) };
}
