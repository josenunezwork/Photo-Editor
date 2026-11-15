import type { SelectionBounds } from '@/model/Selection';

export interface RefinementPanelPoint { x: number; y: number }
export function clampRefinementPanel(point: RefinementPanelPoint, host: { width: number; height: number }, panel: { width: number; height: number }): RefinementPanelPoint {
  return { x: Math.max(8, Math.min(point.x, host.width - panel.width - 8)), y: Math.max(8, Math.min(point.y, host.height - panel.height - 8)) };
}

/** Chooses the corner with least overlap with the selection in screen coordinates. */
export function placeRefinementPanel(host: { width: number; height: number }, panel: { width: number; height: number }, bounds: SelectionBounds | null,
  viewport: { panX: number; panY: number; zoom: number }): RefinementPanelPoint {
  const candidates = [
    { x: 8, y: 8 }, { x: host.width - panel.width - 8, y: 8 },
    { x: 8, y: host.height - panel.height - 8 }, { x: host.width - panel.width - 8, y: host.height - panel.height - 8 },
  ].map((point) => clampRefinementPanel(point, host, panel));
  if (!bounds) return candidates[1];
  const left = viewport.panX + bounds.x * viewport.zoom, top = viewport.panY + bounds.y * viewport.zoom;
  const right = left + bounds.w * viewport.zoom, bottom = top + bounds.h * viewport.zoom;
  const overlap = (point: RefinementPanelPoint) => Math.max(0, Math.min(right, point.x + panel.width) - Math.max(left, point.x))
    * Math.max(0, Math.min(bottom, point.y + panel.height) - Math.max(top, point.y));
  return candidates.reduce((best, point) => overlap(point) < overlap(best) ? point : best, candidates[1]);
}
