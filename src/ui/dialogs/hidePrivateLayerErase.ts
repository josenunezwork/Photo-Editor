/**
 * Layer-space hit testing and masked erasure helpers for Edit ▸ Hide Private Details….
 *
 * Uses the editor's canonical transform helpers (`prepareSourceToDocumentPoint`, `integerSourceToDocumentOffset`,
 * `tryDocumentToSourcePoint`, `tryDocumentToLayerPoint`, `layerDocumentBounds`) so rotated layers (radians),
 * scaled layers, and perspective-warped `layer.quad` layers map identically to the GPU compositor.
 */

import {
  integerSourceToDocumentOffset,
  layerDocumentBounds,
  prepareSourceToDocumentPoint,
  tryDocumentToLayerPoint,
  tryDocumentToSourcePoint,
  type RasterLayerGeometry,
} from '@/lib/layer/layerTransform';
import type { HidePrivateRect } from '@/lib/pixelOps/hidePrivate/hidePrivateTypes';
import type { RenderedRedactionPatch } from '@/lib/pixelOps/hidePrivate/redactPixels';
import { layerSourceSize, type Layer } from '@/model/Layer';

export interface LayerEraseCluster {
  /** Tight integer rectangle in top-left canonical source pixel space. */
  readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
  /** One byte per source pixel (0 or 255), or `null` when every pixel in `rect` is 255 (solid). */
  readonly coverage: Uint8Array | null;
}

function rectsOverlap(a: HidePrivateRect, b: HidePrivateRect): boolean {
  return a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
}

function yieldTick(): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

/** Builds canonical `RasterLayerGeometry` with `rotation` directly in radians and optional perspective `quad`. */
export function layerRasterGeometry(layer: Layer, sourceW?: number, sourceH?: number): RasterLayerGeometry {
  const canonical = layerSourceSize(layer);
  const w = sourceW !== undefined && sourceW > 0 ? sourceW : Math.max(1, Math.round(canonical.w));
  const h = sourceH !== undefined && sourceH > 0 ? sourceH : Math.max(1, Math.round(canonical.h));
  return {
    offset: layer.offset,
    rotation: layer.rotation,
    size: layer.size,
    ...(layer.quad ? { quad: layer.quad } : {}),
    sourceSize: { w, h },
  };
}

/** Maps a document-space rectangle to its conservative clamped source-pixel bounding box. */
function tileToSourceRect(
  geom: RasterLayerGeometry,
  tile: RenderedRedactionPatch,
  srcW: number,
  srcH: number,
  pixelBounds?: HidePrivateRect | null,
): { readonly x0: number; readonly y0: number; readonly x1: number; readonly y1: number } | null {
  const clampX0 = pixelBounds ? Math.max(0, Math.floor(pixelBounds.x)) : 0;
  const clampY0 = pixelBounds ? Math.max(0, Math.floor(pixelBounds.y)) : 0;
  const clampX1 = pixelBounds ? Math.min(srcW, Math.ceil(pixelBounds.x + pixelBounds.w)) : srcW;
  const clampY1 = pixelBounds ? Math.min(srcH, Math.ceil(pixelBounds.y + pixelBounds.h)) : srcH;
  if (clampX1 <= clampX0 || clampY1 <= clampY0) return null;

  if (geom.size.w <= 0 || geom.size.h <= 0) {
    return { x0: clampX0, y0: clampY0, x1: clampX1, y1: clampY1 };
  }

  const right = tile.x + tile.width;
  const bottom = tile.y + tile.height;
  const corners = [
    tryDocumentToSourcePoint(geom, { x: tile.x, y: tile.y }),
    tryDocumentToSourcePoint(geom, { x: right, y: tile.y }),
    tryDocumentToSourcePoint(geom, { x: right, y: bottom }),
    tryDocumentToSourcePoint(geom, { x: tile.x, y: bottom }),
  ];
  // Projective horizon crossing invalidates corner bounds; fall back to full clamped source extent and let forward map filter.
  if (!corners.every((pt) => pt !== null && Number.isFinite(pt.x) && Number.isFinite(pt.y))) {
    return { x0: clampX0, y0: clampY0, x1: clampX1, y1: clampY1 };
  }
  const pts = corners.filter((pt) => pt !== null);
  const xs = pts.map((pt) => pt.x);
  const ys = pts.map((pt) => pt.y);
  const pad = 1e-6;
  const x0 = Math.max(clampX0, Math.floor(Math.min(...xs) - 0.5 - pad));
  const y0 = Math.max(clampY0, Math.floor(Math.min(...ys) - 0.5 - pad));
  const x1 = Math.min(clampX1, Math.ceil(Math.max(...xs) - 0.5 + pad) + 1);
  const y1 = Math.min(clampY1, Math.ceil(Math.max(...ys) - 0.5 + pad) + 1);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x0, y0, x1, y1 };
}

function pointCoveredByTiles(docX: number, docY: number, tiles: readonly RenderedRedactionPatch[]): boolean {
  for (let i = 0; i < tiles.length; i += 1) {
    const tile = tiles[i]!;
    const px = docX - tile.x;
    const py = docY - tile.y;
    if (px >= 0 && px < tile.width && py >= 0 && py < tile.height && tile.mask[py * tile.width + px]! > 0) {
      return true;
    }
  }
  return false;
}

interface PendingSourceCluster {
  x0: number;
  y0: number;
  x1: number;
  y1: number;
  readonly tiles: RenderedRedactionPatch[];
}

/**
 * Computes strictly disjoint source-space coverage clusters for GPU scissored erasure (`applySelectionCoverage`).
 * Honors `layer.offset`, `layer.size`/`layer.sourceSize`, `layer.rotation` (radians), and `layer.quad`.
 * Returns `[]` when no hidden pixel actually hits the layer, so untouched layers and Smart Objects are never disturbed.
 */
export async function buildLayerEraseClusters(
  layer: Layer,
  tiles: readonly RenderedRedactionPatch[],
  options: {
    readonly sourceWidth?: number;
    readonly sourceHeight?: number;
    readonly pixelBounds?: HidePrivateRect | null;
    readonly signal?: AbortSignal;
  } = {},
): Promise<readonly LayerEraseCluster[]> {
  const docBounds = layerDocumentBounds(layer);
  const hittingTiles = tiles.filter((tile) => rectsOverlap(docBounds, { x: tile.x, y: tile.y, w: tile.width, h: tile.height }));
  if (hittingTiles.length === 0) return [];

  const geom = layerRasterGeometry(layer, options.sourceWidth, options.sourceHeight);
  const srcW = Math.max(1, Math.round(geom.sourceSize.w));
  const srcH = Math.max(1, Math.round(geom.sourceSize.h));

  const pending: PendingSourceCluster[] = [];
  for (const tile of hittingTiles) {
    const srcRect = tileToSourceRect(geom, tile, srcW, srcH, options.pixelBounds);
    if (!srcRect) continue;
    pending.push({ x0: srcRect.x0, y0: srcRect.y0, x1: srcRect.x1, y1: srcRect.y1, tiles: [tile] });
  }
  if (pending.length === 0) return [];

  // Merge any overlapping source-space rects so GPU scissored passes are strictly disjoint.
  let merged = true;
  while (merged) {
    merged = false;
    for (let i = 0; i < pending.length; i += 1) {
      const a = pending[i]!;
      for (let j = i + 1; j < pending.length; j += 1) {
        const b = pending[j]!;
        if (a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0) {
          a.x0 = Math.min(a.x0, b.x0);
          a.y0 = Math.min(a.y0, b.y0);
          a.x1 = Math.max(a.x1, b.x1);
          a.y1 = Math.max(a.y1, b.y1);
          for (const t of b.tiles) {
            if (!a.tiles.includes(t)) a.tiles.push(t);
          }
          pending.splice(j, 1);
          merged = true;
          break;
        }
      }
      if (merged) break;
    }
  }

  const translation = integerSourceToDocumentOffset(geom);
  const mapPoint = translation ? null : prepareSourceToDocumentPoint(geom);
  const point = { x: 0, y: 0 };
  const result: LayerEraseCluster[] = [];

  for (const cluster of pending) {
    if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
    const rw = cluster.x1 - cluster.x0;
    const rh = cluster.y1 - cluster.y0;
    const bytes = new Uint8Array(rw * rh);
    let minX = rw;
    let minY = rh;
    let maxX = -1;
    let maxY = -1;
    let hitCount = 0;
    let sliceStart = typeof performance !== 'undefined' ? performance.now() : 0;

    if (translation) {
      for (let y = 0; y < rh; y += 1) {
        const docY = cluster.y0 + y + translation.y;
        const rowOff = y * rw;
        for (let x = 0; x < rw; x += 1) {
          const docX = cluster.x0 + x + translation.x;
          if (!pointCoveredByTiles(docX, docY, cluster.tiles)) continue;
          bytes[rowOff + x] = 255;
          hitCount += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if ((y & 255) === 255 && typeof performance !== 'undefined' && performance.now() - sliceStart >= 8) {
          await yieldTick();
          if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          sliceStart = performance.now();
        }
      }
    } else {
      for (let y = 0; y < rh; y += 1) {
        const sy = cluster.y0 + y + 0.5;
        const rowOff = y * rw;
        for (let x = 0; x < rw; x += 1) {
          if (!mapPoint!(cluster.x0 + x + 0.5, sy, point)) continue;
          if (!pointCoveredByTiles(Math.floor(point.x), Math.floor(point.y), cluster.tiles)) continue;
          bytes[rowOff + x] = 255;
          hitCount += 1;
          if (x < minX) minX = x;
          if (x > maxX) maxX = x;
          if (y < minY) minY = y;
          if (y > maxY) maxY = y;
        }
        if ((y & 127) === 127 && typeof performance !== 'undefined' && performance.now() - sliceStart >= 8) {
          await yieldTick();
          if (options.signal?.aborted) throw new DOMException('Cancelled', 'AbortError');
          sliceStart = performance.now();
        }
      }
    }

    if (hitCount === 0 || maxX < minX || maxY < minY) continue;
    const tw = maxX - minX + 1;
    const th = maxY - minY + 1;
    const tightRect = { x: cluster.x0 + minX, y: cluster.y0 + minY, w: tw, h: th };
    if (hitCount === tw * th) {
      result.push({ rect: tightRect, coverage: null });
    } else if (minX === 0 && minY === 0 && tw === rw && th === rh) {
      result.push({ rect: tightRect, coverage: bytes });
    } else {
      const tight = new Uint8Array(tw * th);
      for (let y = 0; y < th; y += 1) {
        const srcOff = (minY + y) * rw + minX;
        tight.set(bytes.subarray(srcOff, srcOff + tw), y * tw);
      }
      result.push({ rect: tightRect, coverage: tight });
    }
  }

  return result;
}

/**
 * True when at least one masked hidden pixel lands inside `layer`'s transformed display footprint.
 * Tests against individual tile masks (never the combined union bounding box) and honors rotation and perspective quads.
 */
export function layerFootprintHitsHiddenTiles(
  layer: Layer,
  tiles: readonly RenderedRedactionPatch[],
): boolean {
  const w = Math.max(0, layer.size.w);
  const h = Math.max(0, layer.size.h);
  if (w <= 0 || h <= 0) return false;
  const docBounds = layerDocumentBounds(layer);

  for (const tile of tiles) {
    const tileRect: HidePrivateRect = { x: tile.x, y: tile.y, w: tile.width, h: tile.height };
    if (!rectsOverlap(docBounds, tileRect)) continue;

    // Intersect scan bounds with `docBounds` so large tiles only test the overlapping strip.
    const x0 = Math.max(0, Math.floor(docBounds.x - tile.x));
    const y0 = Math.max(0, Math.floor(docBounds.y - tile.y));
    const x1 = Math.min(tile.width, Math.ceil(docBounds.x + docBounds.w - tile.x));
    const y1 = Math.min(tile.height, Math.ceil(docBounds.y + docBounds.h - tile.y));
    for (let py = y0; py < y1; py += 1) {
      const mRow = py * tile.width;
      const docY = tile.y + py + 0.5;
      for (let px = x0; px < x1; px += 1) {
        if (!tile.mask[mRow + px]) continue;
        const local = tryDocumentToLayerPoint(layer, { x: tile.x + px + 0.5, y: docY });
        if (local && local.x >= 0 && local.y >= 0 && local.x < w && local.y < h) {
          return true;
        }
      }
    }
  }
  return false;
}

/**
 * CPU fallback for destructively zeroing hidden pixels (`[0, 0, 0, 0]`) on a raster layer buffer when GPU
 * `applySelectionCoverage` is unavailable (e.g. headless/mock resource bridges). Uses the exact same
 * `prepareSourceToDocumentPoint` mapping as the GPU path, honoring rotation in radians and perspective `layer.quad`.
 */
export function eraseHiddenPixelsFromLayerRgba(
  layerRgba: Uint8Array,
  layer: Layer,
  sourceWidth: number,
  sourceHeight: number,
  tiles: readonly RenderedRedactionPatch[],
): boolean {
  const docBounds = layerDocumentBounds(layer);
  const hittingTiles = tiles.filter((tile) => rectsOverlap(docBounds, { x: tile.x, y: tile.y, w: tile.width, h: tile.height }));
  if (hittingTiles.length === 0) return false;

  const geom = layerRasterGeometry(layer, sourceWidth, sourceHeight);
  const translation = integerSourceToDocumentOffset(geom);
  let changed = false;

  if (translation) {
    for (const tile of hittingTiles) {
      const startX = Math.max(0, Math.floor(tile.x - translation.x));
      const endX = Math.min(sourceWidth, Math.ceil(tile.x + tile.width - translation.x));
      const startY = Math.max(0, Math.floor(tile.y - translation.y));
      const endY = Math.min(sourceHeight, Math.ceil(tile.y + tile.height - translation.y));
      for (let ly = startY; ly < endY; ly += 1) {
        const py = ly + translation.y - tile.y;
        if (py < 0 || py >= tile.height) continue;
        const mRow = py * tile.width;
        const lRow = ly * sourceWidth;
        for (let lx = startX; lx < endX; lx += 1) {
          const px = lx + translation.x - tile.x;
          if (px < 0 || px >= tile.width || !tile.mask[mRow + px]) continue;
          const off = (lRow + lx) * 4;
          if (layerRgba[off + 3]! !== 0 || layerRgba[off]! !== 0 || layerRgba[off + 1]! !== 0 || layerRgba[off + 2]! !== 0) {
            layerRgba[off] = 0;
            layerRgba[off + 1] = 0;
            layerRgba[off + 2] = 0;
            layerRgba[off + 3] = 0;
            changed = true;
          }
        }
      }
    }
    return changed;
  }

  const mapPoint = prepareSourceToDocumentPoint(geom);
  const point = { x: 0, y: 0 };
  for (let ly = 0; ly < sourceHeight; ly += 1) {
    const lRow = ly * sourceWidth;
    for (let lx = 0; lx < sourceWidth; lx += 1) {
      if (!mapPoint(lx + 0.5, ly + 0.5, point)) continue;
      if (!pointCoveredByTiles(Math.floor(point.x), Math.floor(point.y), hittingTiles)) continue;
      const off = (lRow + lx) * 4;
      if (layerRgba[off + 3]! !== 0 || layerRgba[off]! !== 0 || layerRgba[off + 1]! !== 0 || layerRgba[off + 2]! !== 0) {
        layerRgba[off] = 0;
        layerRgba[off + 1] = 0;
        layerRgba[off + 2] = 0;
        layerRgba[off + 3] = 0;
        changed = true;
      }
    }
  }
  return changed;
}
