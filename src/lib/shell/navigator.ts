// Navigator (minimap) geometry. Pure functions mapping between three spaces:
// document pixels, on-screen canvas pixels (via the viewport pan/zoom), and the
// minimap's own pixel box. Keeping the math here makes the bidirectional mapping
// (draw the viewport rectangle / recenter on click) unit-testable without a DOM.
//
// Screen↔document convention matches the compositor/CanvasView:
//   screen = doc * zoom + pan      doc = (screen - pan) / zoom

import { clampNumber } from '@/lib/mathUtils';
import type { Viewport } from '@/model/EditorValueTypes';
import { dimensionText } from './copyFormat';
import { clampViewportZoom } from './viewportZoom';

const FIT_MARGIN = 32;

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

export interface NavigatorViewSummary {
  ariaLabel: string;
  /** "45% visible": the Navigator dock badge reads this one; keep its wording. */
  coverageLabel: string;
  /** Bare "45%" for the panel's Coverage row, whose row label already says what it is. */
  coveragePercentLabel: string;
  documentLabel: string;
  positionLabel: string;
  visibleLabel: string;
  zoomLabel: string;
}

export interface NavigatorViewCopyOptions {
  documentName?: string;
}

export interface NavigatorViewCopyPayload {
  successMessage: string;
  text: string;
}

export interface NavigatorViewCopyMeta {
  ariaLabel: string;
  tooltip: string;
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
  // Clamped on both sides: a view wholly past the far edge is an empty span on that edge.
  const clampedStart = Math.min(max, Math.max(min, start));
  return { start: clampedStart, length: Math.max(0, end - clampedStart) };
}

/** The pan that puts document point (x, y) at the canvas centre: screen = doc * zoom + pan. */
function panCenteredOn(documentX: number, documentY: number, canvasWidth: number, canvasHeight: number, zoom: number): { panX: number; panY: number } {
  return {
    panX: Math.round(canvasWidth / 2 - documentX * zoom),
    panY: Math.round(canvasHeight / 2 - documentY * zoom),
  };
}

function navigatorCoveragePercent(visibleArea: number, documentArea: number): string {
  if (visibleArea <= 0 || documentArea <= 0) {
    return '0%';
  }

  const percent = clampNumber((visibleArea / documentArea) * 100, 0, 100);

  if (percent > 0 && percent < 0.1) {
    return '<0.1%';
  }

  return (percent < 10 ? percent.toFixed(1) : Math.round(percent).toString()) + '%';
}

/** The legacy "x 100-500, y 50-300" range, kept only for the copied handoff text. */
function navigatorRangeText(visible: NavigatorRect): string {
  return 'x ' + visible.x.toString() + '-' + (visible.x + visible.w).toString() +
    ', y ' + visible.y.toString() + '-' + (visible.y + visible.h).toString();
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

/** Smallest side of the drawn view box, in minimap pixels: far in, the true box is a dot nobody can grab. */
const VIEW_BOX_MIN = 10;

function grabbableSpan(start: number, length: number, min: number, max: number): { start: number; length: number } {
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
  viewport: Viewport,
): { panX: number; panY: number } {
  if (thumb.scale <= 0) {
    return { panX: viewport.panX, panY: viewport.panY };
  }

  const documentX = (clampNumber(minimapX, thumb.x, thumb.x + thumb.w) - thumb.x) / thumb.scale;
  const documentY = (clampNumber(minimapY, thumb.y, thumb.y + thumb.h) - thumb.y) / thumb.scale;
  return panCenteredOn(documentX, documentY, canvasWidth, canvasHeight, viewport.zoom);
}

export type NavigatorPanDirection = 'left' | 'right' | 'up' | 'down';

/**
 * Pan that keeps the current zoom and centers the viewport on the whole
 * document (keyboard Home). Shares the recenter pan formula.
 */
export function navigatorCenterPan(
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
): { panX: number; panY: number } {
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
  fraction: number,
): { panX: number; panY: number } {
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
 * The visible document span in document pixels. Values are rounded outwards so
 * partially visible pixels count as visible, matching the user's mental model.
 */
export function navigatorVisibleDocumentRect(
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
): NavigatorRect {
  if (documentWidth <= 0 || documentHeight <= 0 || canvasWidth <= 0 || canvasHeight <= 0 || viewport.zoom <= 0) {
    return { x: 0, y: 0, w: 0, h: 0 };
  }

  const left = clampNumber(-viewport.panX / viewport.zoom, 0, documentWidth);
  const top = clampNumber(-viewport.panY / viewport.zoom, 0, documentHeight);
  const right = clampNumber((canvasWidth - viewport.panX) / viewport.zoom, 0, documentWidth);
  const bottom = clampNumber((canvasHeight - viewport.panY) / viewport.zoom, 0, documentHeight);
  const x = Math.floor(Math.min(left, right));
  const y = Math.floor(Math.min(top, bottom));
  const w = Math.ceil(Math.max(left, right)) - x;
  const h = Math.ceil(Math.max(top, bottom)) - y;

  return { x, y, w, h };
}

export function navigatorViewSummary(
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
): NavigatorViewSummary {
  if (documentWidth <= 0 || documentHeight <= 0) {
    return {
      ariaLabel: 'Open or create a document to use Navigator view details',
      coverageLabel: 'No coverage',
      coveragePercentLabel: 'None',
      documentLabel: 'No document',
      positionLabel: 'Nothing visible',
      visibleLabel: 'Unavailable',
      zoomLabel: 'No zoom',
    };
  }

  const visible = navigatorVisibleDocumentRect(documentWidth, documentHeight, canvasWidth, canvasHeight, viewport);
  const zoomPercent = Number.isFinite(viewport.zoom) && viewport.zoom > 0 ? Math.round(viewport.zoom * 100) : 100;
  const zoomLabel = zoomPercent.toString() + '%';
  const documentLabel = dimensionText(documentWidth, documentHeight);
  const visibleLabel = dimensionText(visible.w, visible.h);
  const coveragePercentLabel = navigatorCoveragePercent(visible.w * visible.h, documentWidth * documentHeight);
  const coverageLabel = coveragePercentLabel + ' visible';
  const positionLabel = 'From ' + visible.x.toString() + ', ' + visible.y.toString() +
    ' to ' + (visible.x + visible.w).toString() + ', ' + (visible.y + visible.h).toString();

  return {
    ariaLabel: 'Navigator view at ' + zoomLabel + ', showing ' + visibleLabel + ', ' + coveragePercentLabel +
      ' of the document, ' + positionLabel.charAt(0).toLowerCase() + positionLabel.slice(1) + ', in a ' + documentLabel + ' document',
    coverageLabel,
    coveragePercentLabel,
    documentLabel,
    positionLabel,
    visibleLabel,
    zoomLabel,
  };
}

export function navigatorViewCopyMeta(hasDocument: boolean): NavigatorViewCopyMeta {
  if (!hasDocument) {
    return {
      ariaLabel: 'Open or create a document to copy Navigator view summary',
      tooltip: 'Open or create a document to copy Navigator view summary',
    };
  }

  return {
    ariaLabel: 'Copy Navigator view summary',
    tooltip: 'Copy Navigator view summary for handoff notes',
  };
}

export function navigatorViewCopyPayload(
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  viewport: Viewport,
  options: NavigatorViewCopyOptions = {},
): NavigatorViewCopyPayload {
  const summary = navigatorViewSummary(documentWidth, documentHeight, canvasWidth, canvasHeight, viewport);
  const visible = navigatorVisibleDocumentRect(documentWidth, documentHeight, canvasWidth, canvasHeight, viewport);
  const documentName = options.documentName?.trim();

  return {
    successMessage: 'Copied Navigator view summary.',
    text: [
      'Navigator view summary',
      ...(documentName ? ['Document: ' + documentName] : []),
      'Document size: ' + summary.documentLabel,
      'Canvas viewport: ' + dimensionText(Math.max(0, Math.round(canvasWidth)), Math.max(0, Math.round(canvasHeight))),
      'Zoom: ' + summary.zoomLabel,
      'Visible document: ' + (documentWidth > 0 && documentHeight > 0 ? summary.visibleLabel : 'unavailable'),
      'Visible coverage: ' + summary.coverageLabel,
      'Visible range: ' + (documentWidth > 0 && documentHeight > 0 ? navigatorRangeText(visible) : 'No visible document range'),
      'Visible origin: x ' + visible.x.toString() + ', y ' + visible.y.toString(),
      'Viewport pan: x ' + Math.round(viewport.panX).toString() + ', y ' + Math.round(viewport.panY).toString(),
    ].join('\n'),
  };
}

/**
 * Viewport that fits an arbitrary document-space target rect with a small
 * margin. Returns null for invalid or fully off-document targets.
 */
export function navigatorFitRectViewport(
  target: NavigatorRect,
  documentWidth: number,
  documentHeight: number,
  canvasWidth: number,
  canvasHeight: number,
  margin = FIT_MARGIN,
): Viewport | null {
  if (
    documentWidth <= 0 ||
    documentHeight <= 0 ||
    canvasWidth <= 0 ||
    canvasHeight <= 0 ||
    target.w <= 0 ||
    target.h <= 0
  ) {
    return null;
  }

  const left = clampNumber(target.x, 0, documentWidth);
  const top = clampNumber(target.y, 0, documentHeight);
  const right = clampNumber(target.x + target.w, 0, documentWidth);
  const bottom = clampNumber(target.y + target.h, 0, documentHeight);
  const x = Math.min(left, right);
  const y = Math.min(top, bottom);
  const w = Math.max(left, right) - x;
  const h = Math.max(top, bottom) - y;

  if (w <= 0 || h <= 0) {
    return null;
  }

  const safeMargin = Number.isFinite(margin) ? Math.max(0, margin) : FIT_MARGIN;
  const availableWidth = Math.max(1, canvasWidth - safeMargin * 2);
  const availableHeight = Math.max(1, canvasHeight - safeMargin * 2);
  const zoom = clampViewportZoom(Math.min(availableWidth / w, availableHeight / h));
  return { zoom, ...panCenteredOn(x + w / 2, y + h / 2, canvasWidth, canvasHeight, zoom) };
}
