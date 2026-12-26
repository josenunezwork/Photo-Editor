/**
 * Transient overlay marks for Steady tools: the <=160 ms outline glide when Lasso snaps onto an edge,
 * and the turn-and-stretch guide while holding still with Brush or Eraser.
 *
 * Start-up safe: imports only overlay primitives and types, never `src/lib/hand/`.
 */
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { drawHandle, strokeCased } from '@/ui/canvas/overlay/markPainters';
import { overlayPulse, overlayPulseLevel, overlayRepaint } from '@/ui/canvas/overlay/overlayMotion';
import type { OverlayPaintFrame } from '@/ui/canvas/overlay/overlayPaintFrame';

const LASSO_SNAP_PULSE_KEY = 'steady-lasso-snap';
/** Duration of the outline snap glide, capped at 160 ms and instant under reduced motion. */
export const STEADY_LASSO_MORPH_MS = 140;
const MORPH_SAMPLES = 220;

interface SteadyLassoMorph {
  readonly documentId: string;
  readonly from: readonly LocalPoint[];
  readonly to: readonly LocalPoint[];
}

export interface SteadyShapeGuide {
  readonly documentId: string;
  readonly kind: 'line' | 'arc' | 'circle' | 'curve';
  readonly points: readonly LocalPoint[];
  readonly anchor: LocalPoint;
  readonly handle: LocalPoint;
  readonly closed: boolean;
}

let activeMorph: SteadyLassoMorph | null = null;
let activeShapeGuide: SteadyShapeGuide | null = null;

function resampleClosed(points: readonly LocalPoint[], count: number): LocalPoint[] {
  if (points.length === 0) return [];
  if (points.length === 1) return Array.from({ length: count }, () => points[0]!);
  const cumulative = new Float64Array(points.length + 1);
  for (let i = 0; i < points.length; i += 1) {
    const a = points[i]!;
    const b = points[(i + 1) % points.length]!;
    cumulative[i + 1] = cumulative[i]! + Math.hypot(b.x - a.x, b.y - a.y);
  }
  const total = cumulative[points.length]!;
  if (!(total > 0)) return Array.from({ length: count }, () => points[0]!);
  const out: LocalPoint[] = [];
  for (let k = 0, seg = 0; k < count; k += 1) {
    const want = (total * k) / count;
    while (seg < points.length - 1 && cumulative[seg + 1]! < want) seg += 1;
    const a = points[seg]!;
    const b = points[(seg + 1) % points.length]!;
    const span = cumulative[seg + 1]! - cumulative[seg]!;
    const t = span > 0 ? (want - cumulative[seg]!) / span : 0;
    out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
  }
  return out;
}

/** Rotate `target` index so vertex 0 aligns closest to `source[0]`, preventing a twist during the morph. */
function alignLoop(source: readonly LocalPoint[], target: readonly LocalPoint[]): LocalPoint[] {
  const n = target.length;
  if (n === 0 || source.length === 0) return [...target];
  const s0 = source[0]!;
  let bestIndex = 0;
  let bestDist = Infinity;
  for (let i = 0; i < n; i += 1) {
    const d = (target[i]!.x - s0.x) ** 2 + (target[i]!.y - s0.y) ** 2;
    if (d < bestDist) {
      bestDist = d;
      bestIndex = i;
    }
  }
  const forward = target.map((_, k) => target[(bestIndex + k) % n]!);
  const backward = target.map((_, k) => target[(bestIndex - k + n) % n]!);
  let forwardErr = 0;
  let backwardErr = 0;
  const stride = Math.max(1, Math.floor(n / 24));
  for (let i = 0; i < n; i += stride) {
    const s = source[i]!;
    forwardErr += (forward[i]!.x - s.x) ** 2 + (forward[i]!.y - s.y) ** 2;
    backwardErr += (backward[i]!.x - s.x) ** 2 + (backward[i]!.y - s.y) ** 2;
  }
  return backwardErr < forwardErr ? backward : forward;
}

export function startSteadyLassoMorph(
  documentId: string,
  from: readonly LocalPoint[],
  to: readonly LocalPoint[],
): void {
  if (from.length < 3 || to.length < 3) return;
  const resampledFrom = resampleClosed(from, MORPH_SAMPLES);
  const resampledTo = alignLoop(resampledFrom, resampleClosed(to, MORPH_SAMPLES));
  activeMorph = { documentId, from: resampledFrom, to: resampledTo };
  overlayPulse(LASSO_SNAP_PULSE_KEY, STEADY_LASSO_MORPH_MS);
  overlayRepaint();
}

export function clearSteadyLassoMorph(): void {
  if (!activeMorph) return;
  activeMorph = null;
  overlayRepaint();
}

export function setSteadyShapeGuide(guide: SteadyShapeGuide | null): void {
  activeShapeGuide = guide;
  overlayRepaint();
}

export function clearSteadyShapeGuide(): void {
  if (!activeShapeGuide) return;
  activeShapeGuide = null;
  overlayRepaint();
}

export function drawSteadyOverlay({ context, document, canvasInk, toScreen }: OverlayPaintFrame): void {
  if (!document) return;

  if (activeMorph) {
    const level = overlayPulseLevel(LASSO_SNAP_PULSE_KEY);
    if (activeMorph.documentId !== document.id || level <= 0) {
      activeMorph = null;
    } else {
      const t = 1 - level;
      const eased = 1 - (1 - t) ** 3;
      const { from, to } = activeMorph;
      context.save();
      context.lineJoin = 'round';
      context.beginPath();
      for (let i = 0; i < from.length; i += 1) {
        const a = from[i]!;
        const b = to[i]!;
        const p = toScreen({ x: a.x + (b.x - a.x) * eased, y: a.y + (b.y - a.y) * eased });
        if (i === 0) context.moveTo(p.x, p.y);
        else context.lineTo(p.x, p.y);
      }
      context.closePath();
      strokeCased(context, canvasInk, { width: 1.5, alpha: 0.92 * Math.min(1, level * 2.5) });
      context.restore();
    }
  }

  if (activeShapeGuide) {
    if (activeShapeGuide.documentId !== document.id) {
      activeShapeGuide = null;
      return;
    }
    const { points, anchor, handle, closed } = activeShapeGuide;
    if (points.length >= 2) {
      context.save();
      context.lineJoin = 'round';
      context.beginPath();
      for (let i = 0; i < points.length; i += 1) {
        const p = toScreen(points[i]!);
        if (i === 0) context.moveTo(p.x, p.y);
        else context.lineTo(p.x, p.y);
      }
      if (closed) context.closePath();
      strokeCased(context, canvasInk, { width: 1.15, alpha: 0.72, dash: [4, 4] });
      drawHandle(context, 'round', toScreen(anchor), canvasInk, 'rest');
      drawHandle(context, 'round', toScreen(handle), canvasInk, 'active');
      context.restore();
    }
  }
}
