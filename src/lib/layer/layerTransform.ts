import type { Document } from '@/model/Document';
import { findLayerById, type Layer, type LayerQuad } from '@/model/Layer';
import { createSelectionFromMask, type Selection } from '@/model/Selection';
import type { Point, Size } from '@/model/types';

import { HOMOGRAPHY_MIN_W, applyHomography } from '@/lib/homography';
import { quadTransform } from './layerQuad';

export interface LayerGeometry {
  offset: Point;
  rotation: number;
  size: Size;
  /**
   * Optional perspective quad. When present and renderable it supersedes
   * offset/rotation/size for every mapping below; when absent every function
   * here takes the pre-existing affine path unchanged, arithmetic included.
   * See `docs/adr/0012-layer-quad-transform.md`.
   */
  quad?: LayerQuad | null;
}

/**
 * Where a point beyond a quad's w = 0 horizon lands. Finite (so downstream
 * arithmetic never produces NaN) and far outside any document or layer (so every
 * bounds test rejects it), which is exactly what "not on this layer" means.
 */
const OFF_QUAD_COORDINATE = -1e9;

/** Raster geometry with canonical pixel dimensions distinct from display size. */
export interface RasterLayerGeometry extends LayerGeometry {
  sourceSize: Size;
}

export interface LayerDocumentBounds {
  x: number;
  y: number;
  w: number;
  h: number;
}

function finiteOr(value: number, fallback: number): number {
  return Number.isFinite(value) ? value : fallback;
}

export function layerRotationCenter(layer: LayerGeometry): Point {
  return {
    x: finiteOr(layer.offset.x, 0) + Math.max(0, finiteOr(layer.size.w, 0)) * 0.5,
    y: finiteOr(layer.offset.y, 0) + Math.max(0, finiteOr(layer.size.h, 0)) * 0.5,
  };
}

export function rotatePointAround(point: Point, center: Point, angle: number): Point {
  const safeAngle = finiteOr(angle, 0);

  if (Math.abs(safeAngle) <= 1e-12) {
    return { x: point.x, y: point.y };
  }

  const cosine = Math.cos(safeAngle);
  const sine = Math.sin(safeAngle);
  const x = point.x - center.x;
  const y = point.y - center.y;

  return {
    x: center.x + cosine * x - sine * y,
    y: center.y + sine * x + cosine * y,
  };
}

/** Maps a point in displayed layer coordinates into document coordinates, if projectable. */
export function tryLayerToDocumentPoint(layer: LayerGeometry, point: Point): Point | null {
  const transform = quadTransform(layer);

  if (transform) {
    return applyHomography(transform.forward, point);
  }

  const unrotated = {
    x: finiteOr(layer.offset.x, 0) + point.x,
    y: finiteOr(layer.offset.y, 0) + point.y,
  };

  return rotatePointAround(unrotated, layerRotationCenter(layer), finiteOr(layer.rotation, 0));
}

/** Maps a document point back into displayed layer coordinates, if projectable. */
export function tryDocumentToLayerPoint(layer: LayerGeometry, point: Point): Point | null {
  const transform = quadTransform(layer);

  if (transform) {
    return applyHomography(transform.inverse, point);
  }

  const unrotated = rotatePointAround(point, layerRotationCenter(layer), -finiteOr(layer.rotation, 0));

  return {
    x: unrotated.x - finiteOr(layer.offset.x, 0),
    y: unrotated.y - finiteOr(layer.offset.y, 0),
  };
}

/** Maps a point in displayed layer coordinates into document coordinates. */
export function layerToDocumentPoint(layer: LayerGeometry, point: Point): Point {
  return tryLayerToDocumentPoint(layer, point) ?? { x: OFF_QUAD_COORDINATE, y: OFF_QUAD_COORDINATE };
}

/** Maps a document point back into displayed layer coordinates. */
export function documentToLayerPoint(layer: LayerGeometry, point: Point): Point {
  return tryDocumentToLayerPoint(layer, point) ?? { x: OFF_QUAD_COORDINATE, y: OFF_QUAD_COORDINATE };
}

function sourceSizeForGeometry(layer: LayerGeometry & { sourceSize?: Size }): Size {
  const sourceWidth = finiteOr(layer.sourceSize?.w ?? layer.size.w, layer.size.w);
  const sourceHeight = finiteOr(layer.sourceSize?.h ?? layer.size.h, layer.size.h);

  return {
    w: sourceWidth > 0 ? sourceWidth : Math.max(0, finiteOr(layer.size.w, 0)),
    h: sourceHeight > 0 ? sourceHeight : Math.max(0, finiteOr(layer.size.h, 0)),
  };
}

/** Maps canonical source-pixel coordinates into displayed layer coordinates. */
export function sourceToLayerPoint(layer: RasterLayerGeometry, point: Point): Point {
  const sourceSize = sourceSizeForGeometry(layer);
  const displayWidth = Math.max(0, finiteOr(layer.size.w, 0));
  const displayHeight = Math.max(0, finiteOr(layer.size.h, 0));

  return {
    x: sourceSize.w > 0 ? point.x * displayWidth / sourceSize.w : 0,
    y: sourceSize.h > 0 ? point.y * displayHeight / sourceSize.h : 0,
  };
}

/** Maps displayed layer coordinates into canonical source-pixel coordinates. */
export function layerToSourcePoint(layer: RasterLayerGeometry, point: Point): Point {
  const sourceSize = sourceSizeForGeometry(layer);
  const displayWidth = Math.max(0, finiteOr(layer.size.w, 0));
  const displayHeight = Math.max(0, finiteOr(layer.size.h, 0));

  return {
    x: displayWidth > 0 ? point.x * sourceSize.w / displayWidth : 0,
    y: displayHeight > 0 ? point.y * sourceSize.h / displayHeight : 0,
  };
}

/** Maps canonical source-pixel coordinates into document coordinates, if projectable. */
export function trySourceToDocumentPoint(layer: RasterLayerGeometry, point: Point): Point | null {
  return tryLayerToDocumentPoint(layer, sourceToLayerPoint(layer, point));
}

/** Maps a document point into source pixels, if projectable. */
export function tryDocumentToSourcePoint(layer: RasterLayerGeometry, point: Point): Point | null {
  const layerPoint = tryDocumentToLayerPoint(layer, point);
  return layerPoint ? layerToSourcePoint(layer, layerPoint) : null;
}

/** Maps canonical source-pixel coordinates through display scale and rotation. */
export function sourceToDocumentPoint(layer: RasterLayerGeometry, point: Point): Point {
  return trySourceToDocumentPoint(layer, point) ?? { x: OFF_QUAD_COORDINATE, y: OFF_QUAD_COORDINATE };
}

/** Maps a document point through inverse rotation and display scale to source pixels. */
export function documentToSourcePoint(layer: RasterLayerGeometry, point: Point): Point {
  return tryDocumentToSourcePoint(layer, point) ?? { x: OFF_QUAD_COORDINATE, y: OFF_QUAD_COORDINATE };
}

/** Converts a displayed layer-local rectangle to canonical source-pixel geometry. */
export function layerRectToSourceRect(
  layer: RasterLayerGeometry,
  rect: LayerDocumentBounds,
): LayerDocumentBounds {
  const topLeft = layerToSourcePoint(layer, { x: rect.x, y: rect.y });
  const bottomRight = layerToSourcePoint(layer, { x: rect.x + rect.w, y: rect.y + rect.h });

  return {
    x: topLeft.x,
    y: topLeft.y,
    w: bottomRight.x - topLeft.x,
    h: bottomRight.y - topLeft.y,
  };
}

export function layerContainsDocumentPoint(layer: LayerGeometry, point: Point, padding = 0): boolean {
  const local = documentToLayerPoint(layer, point);
  const safePadding = Math.max(0, finiteOr(padding, 0));

  return (
    local.x >= -safePadding &&
    local.y >= -safePadding &&
    local.x < Math.max(0, finiteOr(layer.size.w, 0)) + safePadding &&
    local.y < Math.max(0, finiteOr(layer.size.h, 0)) + safePadding
  );
}

export function layerDocumentCorners(layer: LayerGeometry): [Point, Point, Point, Point] {
  const corners = quadTransform(layer) ? layer.quad?.corners : undefined;

  if (corners) {
    // The quad IS the answer by definition; re-projecting would only add float drift.
    return [
      { x: corners[0].x, y: corners[0].y },
      { x: corners[1].x, y: corners[1].y },
      { x: corners[2].x, y: corners[2].y },
      { x: corners[3].x, y: corners[3].y },
    ];
  }

  const width = Math.max(0, finiteOr(layer.size.w, 0));
  const height = Math.max(0, finiteOr(layer.size.h, 0));

  return [
    layerToDocumentPoint(layer, { x: 0, y: 0 }),
    layerToDocumentPoint(layer, { x: width, y: 0 }),
    layerToDocumentPoint(layer, { x: width, y: height }),
    layerToDocumentPoint(layer, { x: 0, y: height }),
  ];
}

export function layerDocumentBounds(layer: LayerGeometry): LayerDocumentBounds {
  const corners = layerDocumentCorners(layer);
  const xs = corners.map((point) => point.x);
  const ys = corners.map((point) => point.y);
  const x = Math.min(...xs);
  const y = Math.min(...ys);

  return {
    x,
    y,
    w: Math.max(...xs) - x,
    h: Math.max(...ys) - y,
  };
}

function selectionMaskValue(selection: Selection, x: number, y: number): number {
  return x >= 0 && y >= 0 && x < selection.width && y < selection.height
    ? selection.data[y * selection.width + x] ?? 0
    : 0;
}

function bilinearSelectionValue(selection: Selection, x: number, y: number): number {
  // Selection samples live at pixel centers. Shifting by half a pixel makes an
  // identity transform copy the mask exactly while retaining smooth rotation.
  const sampleX = x - 0.5;
  const sampleY = y - 0.5;
  const x0 = Math.floor(sampleX);
  const y0 = Math.floor(sampleY);
  const tx = sampleX - x0;
  const ty = sampleY - y0;
  const top = selectionMaskValue(selection, x0, y0) * (1 - tx) + selectionMaskValue(selection, x0 + 1, y0) * tx;
  const bottom = selectionMaskValue(selection, x0, y0 + 1) * (1 - tx) + selectionMaskValue(selection, x0 + 1, y0 + 1) * tx;
  return top * (1 - ty) + bottom * ty;
}

/** Maps a layer-local selection mask through offset/rotation into document space. */
export function layerSelectionToDocument(
  selection: Selection,
  layer: LayerGeometry,
  documentSize: { width: number; height: number },
): Selection {
  const width = Math.max(0, Math.floor(finiteOr(documentSize.width, 0)));
  const height = Math.max(0, Math.floor(finiteOr(documentSize.height, 0)));
  const data = new Float32Array(width * height);

  if (!selection.bounds || width === 0 || height === 0) {
    return createSelectionFromMask(width, height, data, selection.feather);
  }

  const localBounds = selection.bounds;
  const localCorners = [
    { x: localBounds.x, y: localBounds.y },
    { x: localBounds.x + localBounds.w, y: localBounds.y },
    { x: localBounds.x + localBounds.w, y: localBounds.y + localBounds.h },
    { x: localBounds.x, y: localBounds.y + localBounds.h },
  ].map((point) => layerToDocumentPoint(layer, point));
  const minX = Math.max(0, Math.floor(Math.min(...localCorners.map((point) => point.x)) - 1));
  const minY = Math.max(0, Math.floor(Math.min(...localCorners.map((point) => point.y)) - 1));
  const maxX = Math.min(width, Math.ceil(Math.max(...localCorners.map((point) => point.x)) + 1));
  const maxY = Math.min(height, Math.ceil(Math.max(...localCorners.map((point) => point.y)) + 1));
  const transform = quadTransform(layer);

  if (transform) {
    // Projective branch: one solve outside the loop, three multiply-adds and a
    // divide inside it. Fragments past the horizon stay zero.
    const m = transform.inverse;

    for (let y = minY; y < maxY; y += 1) {
      const documentY = y + 0.5;

      for (let x = minX; x < maxX; x += 1) {
        const documentX = x + 0.5;
        const w = m[6] * documentX + m[7] * documentY + m[8];

        if (w <= HOMOGRAPHY_MIN_W) {
          continue;
        }

        const localX = (m[0] * documentX + m[1] * documentY + m[2]) / w;
        const localY = (m[3] * documentX + m[4] * documentY + m[5]) / w;
        data[y * width + x] = bilinearSelectionValue(selection, localX, localY);
      }
    }

    return createSelectionFromMask(width, height, data, selection.feather);
  }

  const center = layerRotationCenter(layer);
  const angle = -finiteOr(layer.rotation, 0);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const offsetX = finiteOr(layer.offset.x, 0);
  const offsetY = finiteOr(layer.offset.y, 0);

  for (let y = minY; y < maxY; y += 1) {
    const documentY = y + 0.5;
    const dy = documentY - center.y;

    for (let x = minX; x < maxX; x += 1) {
      const documentX = x + 0.5;
      const dx = documentX - center.x;
      const localX = center.x + cosine * dx - sine * dy - offsetX;
      const localY = center.y + sine * dx + cosine * dy - offsetY;
      data[y * width + x] = bilinearSelectionValue(selection, localX, localY);
    }
  }

  return createSelectionFromMask(width, height, data, selection.feather);
}

/** Maps a canonical source-pixel selection through display scale/rotation into document space. */
export function sourceSelectionToDocument(
  selection: Selection,
  layer: RasterLayerGeometry,
  documentSize: { width: number; height: number },
): Selection {
  const width = Math.max(0, Math.floor(finiteOr(documentSize.width, 0)));
  const height = Math.max(0, Math.floor(finiteOr(documentSize.height, 0)));
  const data = new Float32Array(width * height);

  if (!selection.bounds || width === 0 || height === 0) {
    return createSelectionFromMask(width, height, data, selection.feather);
  }

  const sourceBounds = selection.bounds;
  const sourceCorners = [
    { x: sourceBounds.x, y: sourceBounds.y },
    { x: sourceBounds.x + sourceBounds.w, y: sourceBounds.y },
    { x: sourceBounds.x + sourceBounds.w, y: sourceBounds.y + sourceBounds.h },
    { x: sourceBounds.x, y: sourceBounds.y + sourceBounds.h },
  ].map((point) => sourceToDocumentPoint(layer, point));
  const minX = Math.max(0, Math.floor(Math.min(...sourceCorners.map((point) => point.x)) - 1));
  const minY = Math.max(0, Math.floor(Math.min(...sourceCorners.map((point) => point.y)) - 1));
  const maxX = Math.min(width, Math.ceil(Math.max(...sourceCorners.map((point) => point.x)) + 1));
  const maxY = Math.min(height, Math.ceil(Math.max(...sourceCorners.map((point) => point.y)) + 1));
  const sourceSize = sourceSizeForGeometry(layer);
  const displayWidth = Math.max(0, finiteOr(layer.size.w, 0));
  const displayHeight = Math.max(0, finiteOr(layer.size.h, 0));
  const sourceScaleX = displayWidth > 0 ? sourceSize.w / displayWidth : 0;
  const sourceScaleY = displayHeight > 0 ? sourceSize.h / displayHeight : 0;
  const transform = quadTransform(layer);

  if (transform) {
    const m = transform.inverse;

    for (let y = minY; y < maxY; y += 1) {
      const documentY = y + 0.5;

      for (let x = minX; x < maxX; x += 1) {
        const documentX = x + 0.5;
        const w = m[6] * documentX + m[7] * documentY + m[8];

        if (w <= HOMOGRAPHY_MIN_W) {
          continue;
        }

        const localX = (m[0] * documentX + m[1] * documentY + m[2]) / w;
        const localY = (m[3] * documentX + m[4] * documentY + m[5]) / w;
        data[y * width + x] = bilinearSelectionValue(selection, localX * sourceScaleX, localY * sourceScaleY);
      }
    }

    return createSelectionFromMask(width, height, data, selection.feather);
  }

  const center = layerRotationCenter(layer);
  const angle = -finiteOr(layer.rotation, 0);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const offsetX = finiteOr(layer.offset.x, 0);
  const offsetY = finiteOr(layer.offset.y, 0);

  for (let y = minY; y < maxY; y += 1) {
    const documentY = y + 0.5;
    const dy = documentY - center.y;

    for (let x = minX; x < maxX; x += 1) {
      const documentX = x + 0.5;
      const dx = documentX - center.x;
      const localX = center.x + cosine * dx - sine * dy - offsetX;
      const localY = center.y + sine * dx + cosine * dy - offsetY;
      data[y * width + x] = bilinearSelectionValue(
        selection,
        localX * sourceScaleX,
        localY * sourceScaleY,
      );
    }
  }

  return createSelectionFromMask(width, height, data, selection.feather);
}

/** Resamples a document selection into the raster layer's canonical source grid. */
export function documentSelectionToSource(selection: Selection, layer: RasterLayerGeometry): Selection {
  const sourceSize = sourceSizeForGeometry(layer);
  const width = Math.max(0, Math.floor(sourceSize.w));
  const height = Math.max(0, Math.floor(sourceSize.h));
  const data = new Float32Array(width * height);

  if (!selection.bounds || width === 0 || height === 0) {
    return createSelectionFromMask(width, height, data, selection.feather);
  }

  const displayWidth = Math.max(0, finiteOr(layer.size.w, 0));
  const displayHeight = Math.max(0, finiteOr(layer.size.h, 0));
  const displayScaleX = sourceSize.w > 0 ? displayWidth / sourceSize.w : 0;
  const displayScaleY = sourceSize.h > 0 ? displayHeight / sourceSize.h : 0;
  const transform = quadTransform(layer);

  if (transform) {
    // Forward map here: each source texel asks where it lands in the document.
    const m = transform.forward;

    for (let y = 0; y < height; y += 1) {
      const localY = (y + 0.5) * displayScaleY;

      for (let x = 0; x < width; x += 1) {
        const localX = (x + 0.5) * displayScaleX;
        const w = m[6] * localX + m[7] * localY + m[8];

        if (w <= HOMOGRAPHY_MIN_W) {
          continue;
        }

        data[y * width + x] = bilinearSelectionValue(
          selection,
          (m[0] * localX + m[1] * localY + m[2]) / w,
          (m[3] * localX + m[4] * localY + m[5]) / w,
        );
      }
    }

    return createSelectionFromMask(width, height, data, selection.feather);
  }

  const center = layerRotationCenter(layer);
  const angle = finiteOr(layer.rotation, 0);
  const cosine = Math.cos(angle);
  const sine = Math.sin(angle);
  const offsetX = finiteOr(layer.offset.x, 0);
  const offsetY = finiteOr(layer.offset.y, 0);

  for (let y = 0; y < height; y += 1) {
    const unrotatedY = offsetY + (y + 0.5) * displayScaleY;
    const dy = unrotatedY - center.y;

    for (let x = 0; x < width; x += 1) {
      const unrotatedX = offsetX + (x + 0.5) * displayScaleX;
      const dx = unrotatedX - center.x;
      const documentX = center.x + cosine * dx - sine * dy;
      const documentY = center.y + sine * dx + cosine * dy;
      data[y * width + x] = bilinearSelectionValue(selection, documentX, documentY);
    }
  }

  return createSelectionFromMask(width, height, data, selection.feather);
}

export function layerHasVisibleAncestry(document: Document, layer: Layer): boolean {
  if (!layer.visible || layer.opacity <= 0) {
    return false;
  }

  const visited = new Set<string>([layer.id]);
  let parentId = layer.parentId;

  while (parentId) {
    if (visited.has(parentId)) {
      return false;
    }

    visited.add(parentId);
    const parent = findLayerById(document.layers, parentId);

    if (!parent || parent.type !== 'group' || !parent.visible || parent.opacity <= 0) {
      return false;
    }

    parentId = parent.parentId;
  }

  return true;
}

export function nearestLayerGroup(document: Document, layer: Layer): Layer | null {
  const visited = new Set<string>([layer.id]);
  let parentId = layer.parentId;

  while (parentId) {
    if (visited.has(parentId)) {
      return null;
    }

    visited.add(parentId);
    const parent = findLayerById(document.layers, parentId) ?? null;

    if (!parent) {
      return null;
    }

    if (parent.type === 'group') {
      return parent;
    }

    parentId = parent.parentId;
  }

  return null;
}
