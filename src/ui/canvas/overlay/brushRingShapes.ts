import { changedBrushValue, type BrushRingMetrics, type BrushInHand } from '@/lib/shell/brushCursorRing';
import type { BrushTip } from '@/tools/paint/brushTip';
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { inkAlpha } from '@/ui/canvas/overlay/canvasInk';
import { overlayPulse, overlayPulseLevel } from '@/ui/canvas/overlay/overlayMotion';
import { MOTION_MS } from '@/ui/primitives/motion';

import { brushRingCopy } from './brushRingCopy';

/** What a brush tool shows at the pointer besides its ring. Replaced, never mutated: the overlay compares it by identity. */
export interface BrushRingState {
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

export const BRUSH_RING_LIGHT = '#ececf0';

// ── The ring's answer to a new size or hardness ───────────────────────────

const ANSWER_PULSE = 'brush-ring';
const ANSWER_HOLD_MS = 700;

/** The brush as last seen, and the answer its latest change is owed. Kept in a ref, because every change re-runs the overlay effect. */
export interface BrushRingAnswer {
  brush: BrushInHand | null;
  adjusting: BrushRingState['adjusting'];
  /** `performance.now()` at the change: the only clock under reduce motion, where a pulse is over at once. */
  at: number;
}

export function newBrushRingAnswer(): BrushRingAnswer {
  return { brush: null, adjusting: null, at: 0 };
}

/** Notes the brush in hand, and starts the ring's answer when its size or hardness just changed. `quiet` during a stroke or a resize drag. */
export function noteBrushInHand(answer: BrushRingAnswer, now: BrushInHand | null, quiet: boolean): void {
  const changed = changedBrushValue(answer.brush, now);
  if (answer.brush?.tool !== now?.tool || (changed && quiet)) answer.adjusting = null;
  answer.brush = now;
  if (!now || !changed || quiet) return;
  answer.adjusting = {
    label: changed === 'size' ? brushRingCopy.size(now.size) : brushRingCopy.hardness(now.hardness ?? 0),
    hardness: now.hardness ?? 100,
    linear: now.tool === 'heal',
  };
  answer.at = performance.now();
  overlayPulse(ANSWER_PULSE, ANSWER_HOLD_MS + MOTION_MS.exit);
}

/** How strongly the answer shows this frame: 1 while it holds, falling to 0 as it leaves. Reduce motion holds it, then drops it. */
export function brushRingAnswerLevel(answer: BrushRingAnswer, now: number, still: boolean): number {
  if (!answer.adjusting) return 0;
  if (still) return now - answer.at < ANSWER_HOLD_MS ? 1 : 0;
  return Math.min(1, overlayPulseLevel(ANSWER_PULSE) * (ANSWER_HOLD_MS + MOTION_MS.exit) / MOTION_MS.exit);
}

/** The dab's fill: the paint itself for a tool that lays it, a neutral light for the rest. Weaker than a real dab, so the photo stays readable. */
export function brushFalloffInk(paint: string | null, strength = 1): (alpha: number) => string {
  return (alpha) => inkAlpha(paint ?? BRUSH_RING_LIGHT, alpha * strength * (paint ? 0.7 : 0.6));
}

/**
 * A point off the ring's lower right, `gap` pixels outside it, for its value plate or its sign. With no room there
 * it slides in along the same diagonal, so a ring larger than the canvas still says its value.
 */
export function brushRingCorner(center: LocalPoint, radius: number, gap: number, limit: { readonly right: number; readonly bottom: number }): LocalPoint {
  const reach = Math.max(0, Math.min((radius + gap) * Math.SQRT1_2, limit.right - center.x, limit.bottom - center.y));
  return { x: center.x + reach, y: center.y + reach };
}

const SIGN_ARM = 3;

/** `+` or `-` at the ring's lower right, where the cursors carry their badges, in the ring's own two inks. */
export function drawBrushSign(context: CanvasRenderingContext2D, at: LocalPoint, sign: 'plus' | 'minus'): void {
  const x = Math.round(at.x);
  const y = Math.round(at.y);
  context.setLineDash([]);
  context.beginPath();
  context.moveTo(x - SIGN_ARM, y);
  context.lineTo(x + SIGN_ARM, y);
  if (sign === 'plus') {
    context.moveTo(x, y - SIGN_ARM);
    context.lineTo(x, y + SIGN_ARM);
  }
  const cap = context.lineCap;
  context.lineCap = 'square';
  context.strokeStyle = 'rgba(0,0,0,0.7)';
  context.lineWidth = 4;
  context.stroke();
  context.strokeStyle = inkAlpha(BRUSH_RING_LIGHT, 0.95);
  context.lineWidth = 2;
  context.stroke();
  context.lineCap = cap;
  context.lineWidth = 1;
}

// ── The ring ──────────────────────────────────────────────────────────────

/**
 * Opacity of one dab at `distance` (0 centre, 1 rim), for the preview fill only.
 * `linear` is the Healing Brush's ramp; the rest use the stamp's curve from
 * `tools/paint/brush.ts`, which brushRingShapes.test.ts holds this to.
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
function traceBrush(context: CanvasRenderingContext2D, center: LocalPoint, { outerRadius, ellipse }: BrushRingMetrics, grow: number): void {
  context.beginPath();
  if (ellipse) context.ellipse(center.x, center.y, ellipse.radiusX + grow, ellipse.radiusY + grow, ellipse.angle, 0, Math.PI * 2);
  else context.arc(center.x, center.y, outerRadius + grow, 0, Math.PI * 2);
}

const tipPictures = new WeakMap<BrushTip, { readonly color: string; readonly picture: HTMLCanvasElement }>();

/** An image tip in one color, drawn once and kept until the tip or the color changes. */
function tipPicture(tip: BrushTip, color: string): HTMLCanvasElement | null {
  const kept = tipPictures.get(tip);
  if (kept?.color === color) return kept.picture;
  const picture = document.createElement('canvas');
  picture.width = tip.width;
  picture.height = tip.height;
  const context = picture.getContext('2d');
  if (!context) return null;
  const image = context.createImageData(tip.width, tip.height);
  tip.mask.forEach((amount, index) => { image.data[index * 4 + 3] = Math.round(amount * 255); });
  context.putImageData(image, 0, 0);
  context.globalCompositeOperation = 'source-in';
  context.fillStyle = color;
  context.fillRect(0, 0, tip.width, tip.height);
  tipPictures.set(tip, { color, picture });
  return picture;
}

/** The image tip itself, at the size and turn it stamps. */
export function drawBrushTip(context: CanvasRenderingContext2D, center: LocalPoint, radius: number, tip: BrushTip, degrees: number, color: string, alpha: number): void {
  const picture = tipPicture(tip, color);
  if (!picture) return;
  const scale = 2 * radius / Math.max(tip.width, tip.height);
  context.save();
  context.globalAlpha *= alpha;
  context.translate(center.x, center.y);
  context.rotate(degrees * Math.PI / 180);
  context.drawImage(picture, -tip.width * scale / 2, -tip.height * scale / 2, tip.width * scale, tip.height * scale);
  context.restore();
}

export function drawBrushFalloff(
  context: CanvasRenderingContext2D,
  center: LocalPoint,
  metrics: BrushRingMetrics,
  adjusting: Pick<NonNullable<BrushRingState['adjusting']>, 'hardness' | 'linear'>,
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
  metrics: BrushRingMetrics,
  light: (alpha: number) => string,
): void {
  if (metrics.outerRadius < BRUSH_RING_MIN_RADIUS) return;
  const outline = (ring: BrushRingMetrics, grow: number, stroke: string) => {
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
