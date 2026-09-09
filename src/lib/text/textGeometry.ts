import type { Homography } from '@/lib/homography';
import { applyHomography, homographyFromRect } from '@/lib/homography';
import { tryDocumentToSourcePoint, trySourceToDocumentPoint, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import type { Viewport } from '@/model/EditorValueTypes';
import type { Point } from '@/model/types';

/**
 * A source-space CSS projection for the outer inline-text wrapper.
 *
 * The inner editor stays in logical source pixels: its DOM selection, IME
 * value, shaped caret and selection rectangles must not be reflected or
 * re-ordered. The host applies this transform only to the wrapper that is
 * exactly `sourceSize` wide and high with `transform-origin: 0 0`.
 */
export interface TextSourceViewportProjection {
  /** Source pixels mapped directly into the canvas-overlay viewport. */
  readonly sourceToViewport: Homography;
  /** CSS `matrix3d(...)` spelling of `sourceToViewport`. */
  readonly transform: string;
  readonly transformOrigin: '0 0';
}

function sourceSize(layer: RasterLayerGeometry): { width: number; height: number } | null {
  const width = Number.isFinite(layer.sourceSize.w) && layer.sourceSize.w > 0
    ? layer.sourceSize.w
    : layer.size.w;
  const height = Number.isFinite(layer.sourceSize.h) && layer.sourceSize.h > 0
    ? layer.sourceSize.h
    : layer.size.h;

  return Number.isFinite(width) && Number.isFinite(height) && width > 0 && height > 0
    ? { width, height }
    : null;
}

function viewportPoint(point: Point, viewport: Pick<Viewport, 'panX' | 'panY' | 'zoom'>): Point | null {
  if (!Number.isFinite(viewport.panX) || !Number.isFinite(viewport.panY) || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0) {
    return null;
  }

  const x = viewport.panX + point.x * viewport.zoom;
  const y = viewport.panY + point.y * viewport.zoom;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function documentPoint(point: Point, viewport: Pick<Viewport, 'panX' | 'panY' | 'zoom'>): Point | null {
  if (!Number.isFinite(point.x) || !Number.isFinite(point.y)
    || !Number.isFinite(viewport.panX) || !Number.isFinite(viewport.panY)
    || !Number.isFinite(viewport.zoom) || viewport.zoom <= 0) {
    return null;
  }

  const x = (point.x - viewport.panX) / viewport.zoom;
  const y = (point.y - viewport.panY) / viewport.zoom;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

function cssNumber(value: number): string {
  // A CSS matrix with roughly float64's useful visible precision is stable
  // across renders, while avoiding exponent notation that is harder to inspect
  // in a style attribute and unnecessary for screen-space geometry.
  return Number(value.toFixed(12)).toString();
}

/**
 * Converts the row-major 2D homography into CSS's column-major 4×4 spelling.
 * For a source point `(x, y, 0, 1)`, CSS produces the same homogeneous
 * `(x', y', w')` as `applyHomography(matrix, { x, y })`.
 */
export function textCssMatrix3d(matrix: Homography): string {
  const [m00, m01, m02, m10, m11, m12, m20, m21, m22] = matrix;
  return 'matrix3d(' + [
    m00, m10, 0, m20,
    m01, m11, 0, m21,
    0, 0, 1, 0,
    m02, m12, 0, m22,
  ].map(cssNumber).join(', ') + ')';
}

/**
 * Resolves a canonical text-source rectangle through the layer's existing
 * affine/quad transform and the CanvasView document viewport. `null` means the
 * geometry cannot be projected safely, so the host must retain its current
 * refusal rather than mounting a visually plausible but incorrect editor.
 */
export function textSourceViewportProjection(
  layer: RasterLayerGeometry,
  viewport: Pick<Viewport, 'panX' | 'panY' | 'zoom'>,
): TextSourceViewportProjection | null {
  const source = sourceSize(layer);

  if (!source) {
    return null;
  }

  const sourceCorners: readonly [Point, Point, Point, Point] = [
    { x: 0, y: 0 },
    { x: source.width, y: 0 },
    { x: source.width, y: source.height },
    { x: 0, y: source.height },
  ];
  const viewportCorners = sourceCorners.map((corner) => {
    const documentPoint = trySourceToDocumentPoint(layer, corner);
    return documentPoint ? viewportPoint(documentPoint, viewport) : null;
  });

  if (viewportCorners.some((corner) => corner === null)) {
    return null;
  }

  const corners = viewportCorners as [Point, Point, Point, Point];
  const sourceToViewport = homographyFromRect(source.width, source.height, corners);

  if (!sourceToViewport) {
    return null;
  }

  return {
    sourceToViewport,
    transform: textCssMatrix3d(sourceToViewport),
    transformOrigin: '0 0',
  };
}

/** Applies a resolved wrapper projection for host-side hit-test assertions. */
export function projectTextSourcePoint(projection: TextSourceViewportProjection, point: Point): Point | null {
  return applyHomography(projection.sourceToViewport, point);
}

/**
 * Converts a canvas-overlay pointer back to logical source coordinates using
 * the same layer mapping as the rendered source. Callers retain their existing
 * source-bounds test; this deliberately maps points outside the visible text
 * ink too, because caret hit-testing needs whitespace and box padding.
 */
export function tryTextViewportToSourcePoint(
  layer: RasterLayerGeometry,
  viewport: Pick<Viewport, 'panX' | 'panY' | 'zoom'>,
  point: Point,
): Point | null {
  const document = documentPoint(point, viewport);
  return document ? tryDocumentToSourcePoint(layer, document) : null;
}
