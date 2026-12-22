import type { BrushCursorMetrics } from '@/lib/shell/brushCursor';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';

/** What a brush tool shows at the pointer besides its ring. Replaced, never mutated: the overlay compares it by identity. */
export interface BrushHud {
  /** A size or hardness drag in progress: the ring fills with the dab's softness and the value sits beside it. */
  readonly adjusting: { readonly label: string; readonly hardness: number; readonly linear: boolean } | null;
  /** Where a smoothed stroke has reached, in document pixels, while it catches up with the pointer. */
  readonly trail: LocalPoint | null;
}

/** Below this on-screen radius two ring lines are a blob over the pixel being painted; the crosshair says it better. */
export const BRUSH_RING_MIN_RADIUS = 2;
/** Up to this radius the canvas shows the open-centred crosshair, which the system one would cover. */
export const TINY_BRUSH_RADIUS = 5;

const FALLOFF_STEPS = 16;
const TRAIL_MIN_GAP = 3;

/**
 * Opacity of one dab at `distance` (0 centre, 1 rim), for the preview fill only.
 * `linear` is the Healing Brush's ramp; the rest use the stamp's curve from
 * `tools/paint/brush.ts`, which brushRing.test.ts holds this to.
 */
export function brushFalloff(distance: number, hardness: number, linear = false): number {
  const hard = Math.min(1, Math.max(0, hardness / 100));
  if (distance >= 1) return 0;
  if (linear) return distance <= hard ? 1 : (1 - distance) / (1 - hard);
  const exponent = 1 - hard < 4e-7 ? 1e6 : 0.4 / (1 - hard);
  const f = distance ** exponent;
  return f < 0.5 ? 1 - 2 * f * f : 2 * (1 - f) * (1 - f);
}

/** The stamp's outline, `grow` pixels outside its edge: a circle, or the turned oval of a non-square image tip. */
function traceBrush(context: CanvasRenderingContext2D, center: LocalPoint, { outerRadius, ellipse }: BrushCursorMetrics, grow: number): void {
  context.beginPath();
  if (ellipse) context.ellipse(center.x, center.y, ellipse.radiusX + grow, ellipse.radiusY + grow, ellipse.angle, 0, Math.PI * 2);
  else context.arc(center.x, center.y, outerRadius + grow, 0, Math.PI * 2);
}

export function drawBrushFalloff(
  context: CanvasRenderingContext2D,
  center: LocalPoint,
  metrics: BrushCursorMetrics,
  adjusting: NonNullable<BrushHud['adjusting']>,
  ink: (alpha: number) => string,
): void {
  const fill = context.createRadialGradient(center.x, center.y, 0, center.x, center.y, metrics.outerRadius);
  for (let step = 0; step <= FALLOFF_STEPS; step += 1) {
    const distance = step / FALLOFF_STEPS;
    fill.addColorStop(distance, ink(0.5 * brushFalloff(distance, adjusting.hardness, adjusting.linear)));
  }
  context.fillStyle = fill;
  traceBrush(context, center, metrics, 0);
  context.fill();
}

/**
 * The size ring and its dashed hard core. Every line is a light one beside a dark
 * one, so both read on a white backdrop, a black one, and anything between.
 */
export function drawBrushRing(
  context: CanvasRenderingContext2D,
  center: LocalPoint,
  metrics: BrushCursorMetrics,
  light: (alpha: number) => string,
): void {
  if (metrics.outerRadius < BRUSH_RING_MIN_RADIUS) return;
  const outline = (ring: BrushCursorMetrics, grow: number, stroke: string) => {
    context.strokeStyle = stroke;
    traceBrush(context, center, ring, grow);
    context.stroke();
  };
  context.lineWidth = 1;
  context.setLineDash([]);
  outline(metrics, 1, 'rgba(0,0,0,0.7)');
  outline(metrics, 0, light(0.95));
  if (metrics.innerRadius !== null && metrics.innerRadius >= BRUSH_RING_MIN_RADIUS) {
    const core = { innerRadius: null, outerRadius: metrics.innerRadius };
    // Dark dashes fill the gaps between the light ones.
    context.setLineDash([3, 3]);
    context.lineDashOffset = 3;
    outline(core, 0, 'rgba(0,0,0,0.5)');
    context.lineDashOffset = 0;
    outline(core, 0, light(0.7));
    context.setLineDash([]);
  }
}

/** The leash from the pointer back to where a smoothed stroke has reached. */
export function drawBrushTrail(
  context: CanvasRenderingContext2D,
  pointer: LocalPoint,
  trail: LocalPoint,
  light: (alpha: number) => string,
): void {
  if (Math.hypot(pointer.x - trail.x, pointer.y - trail.y) < TRAIL_MIN_GAP) return;
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(pointer.x, pointer.y);
  context.lineTo(trail.x, trail.y);
  context.strokeStyle = 'rgba(0,0,0,0.5)';
  context.lineWidth = 3;
  context.stroke();
  context.strokeStyle = light(0.95);
  context.lineWidth = 1;
  context.stroke();
}
