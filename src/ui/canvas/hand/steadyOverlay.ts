/** Transient overlay marks for Steady tools: <=140 ms Lasso edge-snap glide (instant under reduced motion) and held shape guide. */
import type { LocalPoint } from '@/ui/canvas/geometry/rectTransform';
import { drawHandle, strokeCased } from '@/ui/canvas/overlay/markPainters';
import { overlayPulse, overlayPulseLevel, overlayRepaint } from '@/ui/canvas/overlay/overlayMotion';
import type { OverlayPaintFrame } from '@/ui/canvas/overlay/overlayPaintFrame';

const LASSO_SNAP_PULSE_KEY = 'steady-lasso-snap';
export const STEADY_LASSO_MORPH_MS = 140;

export interface SteadyShapeGuide {
  readonly documentId: string; readonly kind: 'line' | 'arc' | 'circle';
  readonly points: readonly LocalPoint[]; readonly anchor: LocalPoint; readonly handle: LocalPoint; readonly closed: boolean;
}

let activeMorph: { readonly documentId: string; readonly from: readonly LocalPoint[]; readonly to: readonly LocalPoint[] } | null = null;
let activeShapeGuide: SteadyShapeGuide | null = null;

function atFrac(pts: readonly LocalPoint[], t: number): LocalPoint {
  const f = ((t % 1) + 1) % 1 * pts.length, i = Math.floor(f), a = pts[i % pts.length]!, b = pts[(i + 1) % pts.length]!, u = f - i;
  return { x: a.x + (b.x - a.x) * u, y: a.y + (b.y - a.y) * u };
}
export function startSteadyLassoMorph(documentId: string, from: readonly LocalPoint[], to: readonly LocalPoint[]): void {
  if (from.length < 3 || to.length < 3) return;
  activeMorph = { documentId, from, to }; overlayPulse(LASSO_SNAP_PULSE_KEY, STEADY_LASSO_MORPH_MS); overlayRepaint();
}
export function clearSteadyLassoMorph(): void { if (activeMorph) { activeMorph = null; overlayRepaint(); } }
export function setSteadyShapeGuide(guide: SteadyShapeGuide | null): void { activeShapeGuide = guide; overlayRepaint(); }
export function clearSteadyShapeGuide(): void { if (activeShapeGuide) { activeShapeGuide = null; overlayRepaint(); } }

export function drawSteadyOverlay({ context, document, canvasInk, toScreen }: OverlayPaintFrame): void {
  if (!document) return;
  if (activeMorph) {
    const level = overlayPulseLevel(LASSO_SNAP_PULSE_KEY);
    if (activeMorph.documentId !== document.id || level <= 0) activeMorph = null;
    else {
      const eased = 1 - level ** 3, { from, to } = activeMorph, steps = Math.min(200, Math.max(from.length, to.length));
      context.save(); context.lineJoin = 'round'; context.beginPath();
      for (let i = 0; i < steps; i += 1) {
        const a = atFrac(from, i / steps), b = atFrac(to, i / steps), p = toScreen({ x: a.x + (b.x - a.x) * eased, y: a.y + (b.y - a.y) * eased });
        if (i === 0) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y);
      }
      context.closePath(); strokeCased(context, canvasInk, { width: 1.5, alpha: 0.92 * Math.min(1, level * 2.5) }); context.restore();
    }
  }
  if (activeShapeGuide) {
    if (activeShapeGuide.documentId !== document.id) { activeShapeGuide = null; return; }
    const { points, anchor, handle, closed } = activeShapeGuide;
    if (points.length >= 2) {
      context.save(); context.lineJoin = 'round'; context.beginPath();
      points.forEach((pt, i) => { const p = toScreen(pt); if (i === 0) context.moveTo(p.x, p.y); else context.lineTo(p.x, p.y); });
      if (closed) context.closePath();
      strokeCased(context, canvasInk, { width: 1.15, alpha: 0.72, dash: [4, 4] });
      drawHandle(context, 'round', toScreen(anchor), canvasInk, 'rest');
      drawHandle(context, 'round', toScreen(handle), canvasInk, 'active');
      context.restore();
    }
  }
}
