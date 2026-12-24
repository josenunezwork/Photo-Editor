import { clampNumber } from '@/lib/mathUtils';
import { clampViewportZoom } from '@/lib/shell/viewportZoom';
import { panCenteredOn, NavigatorPanDirection, NavigatorThumb, NavigatorRect } from '@/lib/shell/navigator';
import type { Viewport } from '@/model/EditorValueTypes';

/**
 * Pan that keeps the current zoom and centers the viewport on the whole
 * document (keyboard Home). Shares the recenter pan formula.
 */

export function navigatorCenterPan(
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport
): { panX: number; panY: number; } {
  if (documentWidth <= 0 || documentHeight <= 0) {
    return { panX: viewport.panX, panY: viewport.panY };
  }

  return panCenteredOn(documentWidth / 2, documentHeight / 2, canvasWidth, canvasHeight, viewport.zoom);
}
/**
 * Pan that nudges the viewport one keyboard step in `direction`, keeping the
 * current zoom. The step is a fraction of the visible document span along the
 * moved axis, so it feels consistent at any zoom. The recentered document point
 * is clamped to document bounds and fed through the same pan formula the pointer
 * recenter path uses, so keyboard and click panning stay in sync.
 */

export function navigatorNudgePan(
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
  direction: NavigatorPanDirection,
  fraction: number
): { panX: number; panY: number; } {
  if (documentWidth <= 0 || documentHeight <= 0 || viewport.zoom <= 0) {
    return { panX: viewport.panX, panY: viewport.panY };
  }

  const centerX = (canvasWidth / 2 - viewport.panX) / viewport.zoom;
  const centerY = (canvasHeight / 2 - viewport.panY) / viewport.zoom;
  const stepX = (canvasWidth / viewport.zoom) * fraction;
  const stepY = (canvasHeight / viewport.zoom) * fraction;

  let nextCenterX = centerX;
  let nextCenterY = centerY;

  if (direction === 'left') {
    nextCenterX -= stepX;
  } else if (direction === 'right') {
    nextCenterX += stepX;
  } else if (direction === 'up') {
    nextCenterY -= stepY;
  } else {
    nextCenterY += stepY;
  }

  nextCenterX = clampNumber(nextCenterX, 0, documentWidth);
  nextCenterY = clampNumber(nextCenterY, 0, documentHeight);

  return panCenteredOn(nextCenterX, nextCenterY, canvasWidth, canvasHeight, viewport.zoom);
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
  viewport: Viewport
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
/** Smallest side of the drawn view box, in minimap pixels: far in, the true box is a dot nobody can grab. */
const VIEW_BOX_MIN = 10;
function grabbableSpan(start: number, length: number, min: number, max: number): { start: number; length: number; } {
  const wanted = Math.min(VIEW_BOX_MIN, max - min);
  if (length <= 0 || length >= wanted) return { start, length };
  return { start: clampNumber(start + (length - wanted) / 2, min, max - wanted), length: wanted };
}
/** The view rectangle as drawn and as grabbed: the true one, grown about its center when it is too small to use. */

export function navigatorViewBox(thumb: NavigatorThumb, canvasWidth: number, canvasHeight: number, viewport: Viewport): NavigatorRect {
  const view = navigatorViewRect(thumb, canvasWidth, canvasHeight, viewport);
  const horizontal = grabbableSpan(view.x, view.w, thumb.x, thumb.x + thumb.w);
  const vertical = grabbableSpan(view.y, view.h, thumb.y, thumb.y + thumb.h);
  return { x: horizontal.start, y: vertical.start, w: horizontal.length, h: vertical.length };
}
/**
 * Pan that recenters the viewport on the document point under a minimap click,
 * keeping the current zoom. Returns the new pan in screen pixels.
 *
 * The sampled point is clamped to the THUMBNAIL before it is converted, because
 * the minimap box has a fixed aspect and `navigatorThumb` letterboxes the
 * document inside it: for any other aspect ratio there are dead bands on two
 * sides, and a click or a captured drag that lands in one would otherwise
 * resolve to a document point outside the document. Clamping here makes a band
 * read as the nearest document edge, which is both what dragging the rectangle
 * looks like and the bound the keyboard path (`navigatorNudgePan`) and the
 * drawn rectangle (`navigatorViewRect`) already apply. Inside the thumbnail the
 * clamp is a no-op, so ordinary clicks are unaffected.
 */

export function navigatorRecenterPan(
  thumb: NavigatorThumb,
  minimapX: number,
  minimapY: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport
): { panX: number; panY: number; } {
  if (thumb.scale <= 0) {
    return { panX: viewport.panX, panY: viewport.panY };
  }

  const documentX = (clampNumber(minimapX, thumb.x, thumb.x + thumb.w) - thumb.x) / thumb.scale;
  const documentY = (clampNumber(minimapY, thumb.y, thumb.y + thumb.h) - thumb.y) / thumb.scale;
  return panCenteredOn(documentX, documentY, canvasWidth, canvasHeight, viewport.zoom);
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

export function clampSpan(start: number, length: number, min: number, max: number): { start: number; length: number; } {
  const end = Math.min(max, start + length);
  // Clamped on both sides: a view wholly past the far edge is an empty span on that edge.
  const clampedStart = Math.min(max, Math.max(min, start));
  return { start: clampedStart, length: Math.max(0, end - clampedStart) };
}

/** A strip-shaped photo still gets a map tall or wide enough to press. */
const MAP_MIN_EDGE = 24;

/** The map's own size: the photo's shape inside the given limits, so no dead bands stand beside it. */
export function navigatorMapBox(documentWidth: number, documentHeight: number, maxWidth: number, maxHeight: number): { w: number; h: number } {
  const { w, h } = navigatorThumb(documentWidth, documentHeight, maxWidth, maxHeight);
  return { w: Math.max(MAP_MIN_EDGE, Math.round(w)), h: Math.max(MAP_MIN_EDGE, Math.round(h)) };
}

/** Whether every edge of the photo is on screen, so there is nowhere to move to. Half a pixel of rounding is not an edge. */
export function wholePhotoInView(documentWidth: number, documentHeight: number, canvasWidth: number, canvasHeight: number, viewport: Viewport): boolean {
  return viewport.panX >= -0.5 && viewport.panY >= -0.5
    && viewport.panX + documentWidth * viewport.zoom <= canvasWidth + 0.5
    && viewport.panY + documentHeight * viewport.zoom <= canvasHeight + 0.5;
}

/** A press on the map while the whole photo is in view goes there at real pixels, or twice as close where real pixels would be no closer look. */
export function navigatorLookCloser(thumb: NavigatorThumb, mapX: number, mapY: number, canvasWidth: number, canvasHeight: number, viewport: Viewport): Viewport {
  const zoom = clampViewportZoom(viewport.zoom < 0.8 ? 1 : viewport.zoom * 2);
  return { zoom, ...navigatorRecenterPan(thumb, mapX, mapY, canvasWidth, canvasHeight, { ...viewport, zoom }) };
}
