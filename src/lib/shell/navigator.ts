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

/** The pan that puts document point (x, y) at the canvas centre: screen = doc * zoom + pan. */
export function panCenteredOn(documentX: number, documentY: number, canvasWidth: number, canvasHeight: number, zoom: number): { panX: number; panY: number } {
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

export type NavigatorPanDirection = 'left' | 'right' | 'up' | 'down';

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

/** Whether every edge of the photo is on screen, so there is nowhere to move to. Half a pixel of rounding is not an edge. */
export function wholePhotoInView(documentWidth: number, documentHeight: number, canvasWidth: number, canvasHeight: number, viewport: Viewport): boolean {
  return viewport.panX >= -0.5 && viewport.panY >= -0.5
    && viewport.panX + documentWidth * viewport.zoom <= canvasWidth + 0.5
    && viewport.panY + documentHeight * viewport.zoom <= canvasHeight + 0.5;
}
