import type { SelectionBounds } from '@/model/Selection';

export interface RefinementPanelPoint { x: number; y: number }
export interface RefinementPanelRect { x: number; y: number; w: number; h: number }
export interface RefinementPanelInsets {
  top?: number;
  right?: number;
  bottom?: number;
  left?: number;
}
export interface RefinementPanelPlacementOptions extends RefinementPanelInsets {
  /** Canvas chrome rects (selection HUD, bottom view bar, etc.) in host coordinates to avoid. */
  obstacles?: readonly RefinementPanelRect[];
}

/** Reserves room for the canvas bottom bar (36 px bar + 12 px inset + 8 px gap) even without DOM measurements. */
export const REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET = 56;
const DEFAULT_MARGIN = 8;
const OBSTACLE_PAD = 8;

export function clampRefinementPanel(
  point: RefinementPanelPoint,
  host: { width: number; height: number },
  panel: { width: number; height: number },
  insets?: RefinementPanelInsets,
): RefinementPanelPoint {
  const left = insets?.left ?? DEFAULT_MARGIN;
  const right = insets?.right ?? DEFAULT_MARGIN;
  const top = insets?.top ?? DEFAULT_MARGIN;
  const bottom = insets?.bottom ?? DEFAULT_MARGIN;
  const maxX = Math.max(left, host.width - panel.width - right);
  const maxY = Math.max(top, host.height - panel.height - bottom);
  return {
    x: Math.max(left, Math.min(point.x, maxX)),
    y: Math.max(top, Math.min(point.y, maxY)),
  };
}

function rectIntersectionArea(a: RefinementPanelRect, b: RefinementPanelRect): number {
  const w = Math.max(0, Math.min(a.x + a.w, b.x + b.w) - Math.max(a.x, b.x));
  const h = Math.max(0, Math.min(a.y + a.h, b.y + b.h) - Math.max(a.y, b.y));
  return w * h;
}

/**
 * Chooses the corner clear of canvas chrome (selection HUD, bottom view bar, rulers)
 * with least overlap with the selection in screen coordinates. Prefers top-right when
 * corners tie or when every corner intersects a full-canvas selection.
 */
export function placeRefinementPanel(
  host: { width: number; height: number },
  panel: { width: number; height: number },
  bounds: SelectionBounds | null,
  viewport: { panX: number; panY: number; zoom: number },
  options?: RefinementPanelPlacementOptions,
): RefinementPanelPoint {
  const leftInset = options?.left ?? DEFAULT_MARGIN;
  const rightInset = options?.right ?? DEFAULT_MARGIN;
  const topInset = options?.top ?? DEFAULT_MARGIN;
  const bottomInset = options?.bottom ?? REFINEMENT_PANEL_DEFAULT_BOTTOM_INSET;
  const safeInsets: RefinementPanelInsets = { left: leftInset, right: rightInset, top: topInset, bottom: bottomInset };
  const clamp = (point: RefinementPanelPoint) => clampRefinementPanel(point, host, panel, safeInsets);

  // Preference order: top-right, top-left, bottom-right, bottom-left.
  const candidates = [
    { point: clamp({ x: host.width - panel.width - rightInset, y: topInset }), top: true },
    { point: clamp({ x: leftInset, y: topInset }), top: true },
    { point: clamp({ x: host.width - panel.width - rightInset, y: host.height - panel.height - bottomInset }), top: false },
    { point: clamp({ x: leftInset, y: host.height - panel.height - bottomInset }), top: false },
  ];

  const obstacles = (options?.obstacles ?? []).map((rect) => ({
    x: rect.x - OBSTACLE_PAD,
    y: rect.y - OBSTACLE_PAD,
    w: rect.w + OBSTACLE_PAD * 2,
    h: rect.h + OBSTACLE_PAD * 2,
  }));
  const selectionRect: RefinementPanelRect | null = bounds
    ? {
        x: viewport.panX + bounds.x * viewport.zoom,
        y: viewport.panY + bounds.y * viewport.zoom,
        w: bounds.w * viewport.zoom,
        h: bounds.h * viewport.zoom,
      }
    : null;

  const scored = candidates.map((candidate) => {
    const box: RefinementPanelRect = { x: candidate.point.x, y: candidate.point.y, w: panel.width, h: panel.height };
    const obstacleOverlap = obstacles.reduce((sum, rect) => sum + rectIntersectionArea(box, rect), 0);
    const selectionOverlap = selectionRect ? rectIntersectionArea(box, selectionRect) : 0;
    return { ...candidate, obstacleOverlap, selectionOverlap };
  });

  const best = scored.reduce((winner, candidate) => {
    if (candidate.obstacleOverlap !== winner.obstacleOverlap) {
      return candidate.obstacleOverlap < winner.obstacleOverlap ? candidate : winner;
    }
    if (!selectionRect) return winner;
    if (candidate.selectionOverlap === 0 && winner.selectionOverlap > 0) return candidate;
    if (winner.selectionOverlap === 0 && candidate.selectionOverlap > 0) return winner;
    // Prefer top corners unless a bottom corner cuts selection overlap by more than half.
    if (!candidate.top && winner.top) {
      return candidate.selectionOverlap < winner.selectionOverlap * 0.5 ? candidate : winner;
    }
    if (candidate.top && !winner.top) {
      return winner.selectionOverlap < candidate.selectionOverlap * 0.5 ? winner : candidate;
    }
    return candidate.selectionOverlap < winner.selectionOverlap ? candidate : winner;
  }, scored[0]!);

  return best.point;
}
