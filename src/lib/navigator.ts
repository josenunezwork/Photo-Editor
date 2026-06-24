// Navigator (minimap) geometry. Pure functions mapping between three spaces:
// document pixels, on-screen canvas pixels (via the viewport pan/zoom), and the
// minimap's own pixel box. Keeping the math here makes the bidirectional mapping
// (draw the viewport rectangle / recenter on click) unit-testable without a DOM.
//
// Screen↔document convention matches the compositor/CanvasView:
//   screen = doc * zoom + pan      doc = (screen - pan) / zoom

import type { Viewport } from '@/state/editorStore';

export interface NavigatorThumb {
  /** Thumbnail placement inside the minimap box, in minimap pixels. */
  x: number;
  y: number;
  w: number;
  h: number;
  /** minimap pixels per document pixel. */
  scale: number;
}

export interface NavigatorRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Fit the document into the minimap box, preserving aspect ratio and centering it. */
export function navigatorThumb(documentWidth: number, documentHeight: number, minimapWidth: number, minimapHeight: number): NavigatorThumb {
  if (documentWidth <= 0 || documentHeight <= 0 || minimapWidth <= 0 || minimapHeight <= 0) {
    return { x: 0, y: 0, w: 0, h: 0, scale: 0 };
  }

  const scale = Math.min(minimapWidth / documentWidth, minimapHeight / documentHeight);
  const w = documentWidth * scale;
  const h = documentHeight * scale;
  return { x: (minimapWidth - w) / 2, y: (minimapHeight - h) / 2, w, h, scale };
}

function clampSpan(start: number, length: number, min: number, max: number): { start: number; length: number } {
  const end = Math.min(max, start + length);
  const clampedStart = Math.max(min, start);
  return { start: clampedStart, length: Math.max(0, end - clampedStart) };
}

/**
 * The currently-visible document region, expressed as a rectangle in minimap
 * pixels and clamped to the thumbnail bounds (the visible region can extend past
 * the document when zoomed out).
 */
export function navigatorViewRect(
  thumb: NavigatorThumb,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
): NavigatorRect {
  if (thumb.scale <= 0 || viewport.zoom <= 0) {
    return { x: thumb.x, y: thumb.y, w: thumb.w, h: thumb.h };
  }

  const visibleLeftDoc = -viewport.panX / viewport.zoom;
  const visibleTopDoc = -viewport.panY / viewport.zoom;
  const visibleWidthDoc = canvasWidth / viewport.zoom;
  const visibleHeightDoc = canvasHeight / viewport.zoom;

  const rawX = thumb.x + visibleLeftDoc * thumb.scale;
  const rawY = thumb.y + visibleTopDoc * thumb.scale;
  const horizontal = clampSpan(rawX, visibleWidthDoc * thumb.scale, thumb.x, thumb.x + thumb.w);
  const vertical = clampSpan(rawY, visibleHeightDoc * thumb.scale, thumb.y, thumb.y + thumb.h);

  return { x: horizontal.start, y: vertical.start, w: horizontal.length, h: vertical.length };
}

/**
 * Pan that recenters the viewport on the document point under a minimap click,
 * keeping the current zoom. Returns the new pan in screen pixels.
 */
export function navigatorRecenterPan(
  thumb: NavigatorThumb,
  minimapX: number,
  minimapY: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
): { panX: number; panY: number } {
  if (thumb.scale <= 0) {
    return { panX: viewport.panX, panY: viewport.panY };
  }

  const documentX = (minimapX - thumb.x) / thumb.scale;
  const documentY = (minimapY - thumb.y) / thumb.scale;
  return {
    panX: Math.round(canvasWidth / 2 - documentX * viewport.zoom),
    panY: Math.round(canvasHeight / 2 - documentY * viewport.zoom),
  };
}
