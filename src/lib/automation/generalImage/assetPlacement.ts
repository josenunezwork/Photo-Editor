import { applyHomography, homographyFromUnitSquare, invertHomography, type QuadCorners } from '@/lib/homography';
import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { GENERAL_IMAGE_REMOVAL_GRID } from './operationRemoval';
import type { NormRect, PixelRect } from './layerProgramTypes';
import { fitSurfaceArtwork } from './logoPlacement';
import { maskBoundingBox } from './sceneModelAnalysis';

const DEFAULT_MARK_WIDTH_FRACTION = 0.52;
const DEFAULT_MARK_HEIGHT_FRACTION = 0.45;
const DEFAULT_MARK_MAX_AREA_FRACTION = 0.28;
const MIN_MARK_SPAN_PX = 16;

function clampInt(value: number, low: number, high: number): number {
  return Math.max(low, Math.min(high, value));
}

function edgeLength(a: { readonly x: number; readonly y: number }, b: { readonly x: number; readonly y: number }): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

/** Fraction of the original explicit box inside the target extent, before either edge is rounded. */
export function explicitBoxCoverage(box: NormRect, photoSize: Size, roi: PixelRect): number {
  const left = box.left * photoSize.width;
  const right = box.right * photoSize.width;
  const top = box.top * photoSize.height;
  const bottom = box.bottom * photoSize.height;
  if (right <= left || bottom <= top) return 0;
  const grid = GENERAL_IMAGE_REMOVAL_GRID;
  const width = Math.max(0, Math.min(right, (roi.x + roi.width) * grid) - Math.max(left, roi.x * grid));
  const height = Math.max(0, Math.min(bottom, (roi.y + roi.height) * grid) - Math.max(top, roi.y * grid));
  return (width / (right - left)) * (height / (bottom - top));
}

/**
 * Converts a normalized `0..10000` placement box in full-photo coordinates into crop-local
 * pixel coordinates clamped to `[0, roi.width] x [0, roi.height]`.
 */
export function normRectToCropRect(box: NormRect, photoSize: Size, roi: PixelRect): PixelRect | null {
  if (photoSize.width <= 0 || photoSize.height <= 0 || roi.width <= 0 || roi.height <= 0) return null;
  const x0 = clampInt(Math.round((box.left / GENERAL_IMAGE_REMOVAL_GRID) * photoSize.width) - roi.x, 0, roi.width);
  const y0 = clampInt(Math.round((box.top / GENERAL_IMAGE_REMOVAL_GRID) * photoSize.height) - roi.y, 0, roi.height);
  const x1 = clampInt(Math.round((box.right / GENERAL_IMAGE_REMOVAL_GRID) * photoSize.width) - roi.x, 0, roi.width);
  const y1 = clampInt(Math.round((box.bottom / GENERAL_IMAGE_REMOVAL_GRID) * photoSize.height) - roi.y, 0, roi.height);
  if (x1 <= x0 || y1 <= y0) return null;
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

/**
 * Computes a proportionate default target box for placing a mark/logo onto a surface panel
 * rather than stretching it edge-to-edge across the entire panel.
 */
export function computeDefaultMarkTargetRect(panelBox: PixelRect, asset: Size): PixelRect {
  const maxW = Math.max(Math.min(panelBox.width, MIN_MARK_SPAN_PX), Math.round(panelBox.width * DEFAULT_MARK_WIDTH_FRACTION));
  const maxH = Math.max(Math.min(panelBox.height, MIN_MARK_SPAN_PX), Math.round(panelBox.height * DEFAULT_MARK_HEIGHT_FRACTION));
  let scale = Math.min(maxW / Math.max(1, asset.width), maxH / Math.max(1, asset.height));
  const area = panelBox.width * panelBox.height;
  const placedArea = asset.width * scale * asset.height * scale;
  if (area > 0 && placedArea > area * DEFAULT_MARK_MAX_AREA_FRACTION) {
    scale *= Math.sqrt((area * DEFAULT_MARK_MAX_AREA_FRACTION) / placedArea);
  }
  const width = clampInt(Math.floor(asset.width * scale), 1, panelBox.width);
  const height = clampInt(Math.floor(asset.height * scale), 1, panelBox.height);
  const x = panelBox.x + Math.floor((panelBox.width - width) / 2);
  const y = panelBox.y + Math.floor((panelBox.height - height) / 2);
  return { x, y, width, height };
}

function buildBlockedIntegral(mask: Uint8Array, width: number, height: number): Int32Array {
  const stride = width + 1;
  const integral = new Int32Array(stride * (height + 1));
  for (let y = 0; y < height; y++) {
    const srcRow = y * width;
    const prevRow = y * stride;
    const currRow = (y + 1) * stride;
    let rowSum = 0;
    for (let x = 0; x < width; x++) {
      if (mask[srcRow + x]! !== 255) rowSum += 1;
      integral[currRow + x + 1] = integral[prevRow + x + 1]! + rowSum;
    }
  }
  return integral;
}

function queryBlockedCount(integral: Int32Array, width: number, x: number, y: number, w: number, h: number): number {
  const stride = width + 1;
  const x2 = x + w;
  const y2 = y + h;
  return integral[y2 * stride + x2]! - integral[y * stride + x2]! - integral[y2 * stride + x]! + integral[y * stride + x]!;
}

/**
 * Returns true if any non-transparent pixel of `asset` resampled into `(dstX, dstY, dstW, dstH)`
 * would land outside `mask === 255` (and thus be silently clipped or overlap protected pixels).
 */
export function hasClippedAssetInk(
  mask: Uint8Array,
  width: number,
  height: number,
  asset: RgbaImage,
  dstX: number,
  dstY: number,
  dstW: number,
  dstH: number,
): boolean {
  if (dstW <= 0 || dstH <= 0) return false;
  for (let y = 0; y < dstH; y++) {
    const cy = dstY + y;
    const ay = clampInt(Math.floor(((y + 0.5) * asset.height) / dstH), 0, asset.height - 1);
    const assetRow = ay * asset.width;
    for (let x = 0; x < dstW; x++) {
      const ax = clampInt(Math.floor(((x + 0.5) * asset.width) / dstW), 0, asset.width - 1);
      if (asset.data[(assetRow + ax) * 4 + 3]! === 0) continue;
      const cx = dstX + x;
      if (cx < 0 || cx >= width || cy < 0 || cy >= height || mask[cy * width + cx]! !== 255) {
        return true;
      }
    }
  }
  return false;
}

export interface FindClearRectOptions {
  readonly searchBox?: PixelRect;
  readonly targetRect?: PixelRect;
  readonly minScale?: number;
  readonly minSpanPx?: number;
  /** Preferred clearance (px) from blocked pixels (`mask !== 255`); falls back to 0 if too tight. */
  readonly preferredClearancePx?: number;
}

function erodeAllowedMask(mask: Uint8Array, width: number, height: number, radius: number): Uint8Array {
  const r = Math.max(1, Math.min(12, Math.round(radius)));
  const integral = buildBlockedIntegral(mask, width, height);
  const out = new Uint8Array(mask.length);
  for (let y = r; y < height - r; y++) {
    const row = y * width;
    for (let x = r; x < width - r; x++) {
      if (queryBlockedCount(integral, width, x - r, y - r, r * 2 + 1, r * 2 + 1) === 0) {
        out[row + x] = 255;
      }
    }
  }
  return out;
}

/**
 * Finds an obstacle-free axis-aligned rectangle inside `mask === 255` matching `asset`'s aspect
 * ratio as closely as possible to `targetRect` (or the center of `searchBox`), shrinking only
 * when obstacles prevent the requested size from fitting cleanly.
 */
export function findClearRectInMask(
  mask: Uint8Array,
  width: number,
  height: number,
  asset: Size,
  options: FindClearRectOptions = {},
): PixelRect | null {
  if (width <= 0 || height <= 0 || asset.width <= 0 || asset.height <= 0 || mask.length !== width * height) {
    return null;
  }
  const searchBox = options.searchBox ?? maskBoundingBox(mask, width, height, 1);
  if (!searchBox || searchBox.width <= 0 || searchBox.height <= 0) return null;

  const clearance = Math.max(0, Math.round(options.preferredClearancePx ?? 0));
  if (clearance > 0 && Math.min(searchBox.width, searchBox.height) >= clearance * 4) {
    const eroded = erodeAllowedMask(mask, width, height, clearance);
    const paddedHit = findClearRectInMask(eroded, width, height, asset, {
      ...options,
      searchBox,
      preferredClearancePx: 0,
      minScale: Math.max(options.minScale ?? 0.25, 0.75),
    });
    if (paddedHit) return paddedHit;
  }

  const integral = buildBlockedIntegral(mask, width, height);
  const target = options.targetRect ?? searchBox;
  const idealScale = Math.min(target.width / asset.width, target.height / asset.height);
  const idealW = clampInt(Math.floor(asset.width * idealScale), 1, searchBox.width);
  const idealH = clampInt(Math.floor(asset.height * idealScale), 1, searchBox.height);
  const prefX = target.x + target.width / 2;
  const prefY = target.y + target.height / 2;

  const centeredX = Math.floor(prefX - idealW / 2);
  const centeredY = Math.floor(prefY - idealH / 2);
  if (
    centeredX >= 0
    && centeredY >= 0
    && centeredX + idealW <= width
    && centeredY + idealH <= height
    && queryBlockedCount(integral, width, centeredX, centeredY, idealW, idealH) === 0
  ) {
    return { x: centeredX, y: centeredY, width: idealW, height: idealH };
  }

  const findBestAtSize = (w: number, h: number, winX0: number, winY0: number, winX1: number, winY1: number): PixelRect | null => {
    const maxX = Math.min(width, winX1) - w;
    const maxY = Math.min(height, winY1) - h;
    const minX = Math.max(0, winX0);
    const minY = Math.max(0, winY0);
    if (maxX < minX || maxY < minY) return null;

    const spanX = maxX - minX + 1;
    const spanY = maxY - minY + 1;
    // Coarse-to-fine scan keeps large native ROIs under a few milliseconds while remaining 1-px exact.
    const step = spanX * spanY > 64_000 ? Math.max(2, Math.floor(Math.sqrt((spanX * spanY) / 32_000))) : 1;
    let bestX = -1;
    let bestY = -1;
    let bestDist = Infinity;

    const evaluate = (x: number, y: number) => {
      if (queryBlockedCount(integral, width, x, y, w, h) !== 0) return;
      const dx = x + w * 0.5 - prefX;
      const dy = y + h * 0.5 - prefY;
      const dist = dx * dx + dy * dy;
      if (dist < bestDist || (dist === bestDist && (y < bestY || (y === bestY && x < bestX)))) {
        bestDist = dist;
        bestX = x;
        bestY = y;
      }
    };

    for (let y = minY; y <= maxY; y += step) {
      for (let x = minX; x <= maxX; x += step) {
        evaluate(x, y);
      }
    }
    if (step > 1 && bestX >= 0) {
      const refX0 = Math.max(minX, bestX - step);
      const refX1 = Math.min(maxX, bestX + step);
      const refY0 = Math.max(minY, bestY - step);
      const refY1 = Math.min(maxY, bestY + step);
      for (let y = refY0; y <= refY1; y++) {
        for (let x = refX0; x <= refX1; x++) {
          evaluate(x, y);
        }
      }
    }
    return bestX >= 0 ? { x: bestX, y: bestY, width: w, height: h } : null;
  };

  const sizeAtScale = (scaleFrac: number) => {
    const s = idealScale * scaleFrac;
    const w = Math.max(1, Math.floor(asset.width * s));
    const h = Math.max(1, Math.floor(asset.height * s));
    return { w, h };
  };

  const minScale = Math.max(0.1, Math.min(1, options.minScale ?? 0.25));
  const minSpanPx = Math.max(4, options.minSpanPx ?? 8);

  const searchWindow = (winX0: number, winY0: number, winX1: number, winY1: number, floorScale: number): PixelRect | null => {
    const full = findBestAtSize(idealW, idealH, winX0, winY0, winX1, winY1);
    if (full) return full;

    const minDims = sizeAtScale(floorScale);
    if (Math.min(minDims.w, minDims.h) < minSpanPx) {
      // Raise floorScale so the minimum candidate remains legible.
      const needed = minSpanPx / Math.max(1, Math.min(idealW, idealH));
      if (needed >= 1) return null;
      floorScale = Math.max(floorScale, needed);
    }

    const lowestDims = sizeAtScale(floorScale);
    let best = findBestAtSize(lowestDims.w, lowestDims.h, winX0, winY0, winX1, winY1);
    if (!best) return null;

    let lo = floorScale;
    let hi = 1.0;
    for (let iter = 0; iter < 10; iter++) {
      const mid = (lo + hi) * 0.5;
      const dims = sizeAtScale(mid);
      const candidate = findBestAtSize(dims.w, dims.h, winX0, winY0, winX1, winY1);
      if (candidate) {
        best = candidate;
        lo = mid;
      } else {
        hi = mid;
      }
    }
    return best;
  };

  if (options.targetRect) {
    // First prefer staying close to the requested placement box before widening to the full matte.
    const expand = Math.max(16, Math.round(Math.max(target.width, target.height) * 0.35));
    const locX0 = Math.max(searchBox.x, target.x - expand);
    const locY0 = Math.max(searchBox.y, target.y - expand);
    const locX1 = Math.min(searchBox.x + searchBox.width, target.x + target.width + expand);
    const locY1 = Math.min(searchBox.y + searchBox.height, target.y + target.height + expand);
    const localHit = searchWindow(locX0, locY0, locX1, locY1, Math.max(minScale, 0.45));
    if (localHit) return localHit;
  }

  return searchWindow(
    searchBox.x,
    searchBox.y,
    searchBox.x + searchBox.width,
    searchBox.y + searchBox.height,
    minScale,
  );
}

interface CollisionSummary {
  readonly clear: boolean;
  readonly outOfPanelBox: boolean;
  readonly interiorHit: boolean;
}

/**
 * Checks whether every opaque ink pixel of `asset` projected onto `corners` lies inside
 * `allowed === 255` and `sourceAlpha === 255` within `panelBox`, and distinguishes interior
 * protected collisions from slight matte-boundary discrepancies.
 */
export function inspectProjectedClearance(
  source: RgbaImage,
  asset: RgbaImage,
  corners: QuadCorners,
  panel: QuadCorners,
  allowed: Uint8Array,
  panelBox: PixelRect,
): CollisionSummary {
  const forward = homographyFromUnitSquare(corners);
  const inverse = forward && invertHomography(forward);
  const panelForward = homographyFromUnitSquare(panel);
  const panelInverse = panelForward && invertHomography(panelForward);
  if (!inverse || !panelInverse) return { clear: false, outOfPanelBox: true, interiorHit: true };

  const x0 = Math.max(0, Math.floor(Math.min(...corners.map(p => p.x))));
  const y0 = Math.max(0, Math.floor(Math.min(...corners.map(p => p.y))));
  const x1 = Math.min(source.width, Math.ceil(Math.max(...corners.map(p => p.x))));
  const y1 = Math.min(source.height, Math.ceil(Math.max(...corners.map(p => p.y))));
  if (x0 >= x1 || y0 >= y1) return { clear: false, outOfPanelBox: true, interiorHit: true };

  const outOfPanelBox = x0 < panelBox.x || y0 < panelBox.y
    || x1 > panelBox.x + panelBox.width || y1 > panelBox.y + panelBox.height;

  // Match paintBrandMark's exact sampling radius so any pixel that paintBrandMark rejects is caught here.
  const [cTl, cTr, cBr, cBl] = corners;
  const upscaleBilinear = asset.width <= Math.min(edgeLength(cTl, cTr), edgeLength(cBl, cBr))
    && asset.height <= Math.min(edgeLength(cTl, cBl), edgeLength(cTr, cBr));

  const assetHasInkAt = (ax: number, ay: number): boolean => {
    const ix = Math.floor(ax);
    const iy = Math.floor(ay);
    const lo = upscaleBilinear ? 0 : -1;
    const hi = upscaleBilinear ? 1 : 2;
    for (let dy = lo; dy <= hi; dy++) {
      const yy = clampInt(iy + dy, 0, asset.height - 1);
      const row = yy * asset.width;
      for (let dx = lo; dx <= hi; dx++) {
        const xx = clampInt(ix + dx, 0, asset.width - 1);
        if (asset.data[(row + xx) * 4 + 3]! > 0) return true;
      }
    }
    return false;
  };

  let clear = !outOfPanelBox;
  let interiorHit = false;
  const borderBand = 0.08;

  for (let y = y0; y < y1; y++) {
    const row = y * source.width;
    const py = y + 0.5;
    for (let x = x0; x < x1; x++) {
      const px = x + 0.5;
      const w = inverse[6] * px + inverse[7] * py + inverse[8];
      if (w <= 0) continue;
      const u = (inverse[0] * px + inverse[1] * py + inverse[2]) / w;
      const v = (inverse[3] * px + inverse[4] * py + inverse[5]) / w;
      if (u < 0 || u > 1 || v < 0 || v > 1) continue;

      const idx = row + x;
      if (allowed[idx] === 255 && source.data[idx * 4 + 3] === 255) continue;

      let hasInk = false;
      if (upscaleBilinear) {
        hasInk = assetHasInkAt(u * asset.width - 0.5, v * asset.height - 0.5);
      } else {
        for (let sy = -1; sy <= 1 && !hasInk; sy += 2) {
          for (let sx = -1; sx <= 1 && !hasInk; sx += 2) {
            const dx = px + 0.25 * sx;
            const dy = py + 0.25 * sy;
            const sw = inverse[6] * dx + inverse[7] * dy + inverse[8];
            if (sw <= 0) continue;
            const su = (inverse[0] * dx + inverse[1] * dy + inverse[2]) / sw;
            const sv = (inverse[3] * dx + inverse[4] * dy + inverse[5]) / sw;
            if (su < 0 || su > 1 || sv < 0 || sv > 1) continue;
            hasInk = assetHasInkAt(su * asset.width - 0.5, sv * asset.height - 0.5);
          }
        }
      }
      if (!hasInk) continue;

      clear = false;
      const pw = panelInverse[6] * px + panelInverse[7] * py + panelInverse[8];
      if (pw <= 0) {
        interiorHit = true;
        return { clear, outOfPanelBox, interiorHit };
      }
      const pu = (panelInverse[0] * px + panelInverse[1] * py + panelInverse[2]) / pw;
      const pv = (panelInverse[3] * px + panelInverse[4] * py + panelInverse[5]) / pw;
      if (pu >= borderBand && pu <= 1 - borderBand && pv >= borderBand && pv <= 1 - borderBand) {
        interiorHit = true;
        return { clear, outOfPanelBox, interiorHit };
      }
    }
  }
  return { clear, outOfPanelBox, interiorHit };
}

export interface FitSurfacePanelOptions {
  readonly mode: 'contain' | 'mark';
  readonly insetPx: number;
  readonly targetRect?: PixelRect | null;
  readonly panelBox: PixelRect;
}

/**
 * Computes perspective-projected placement corners inside a measured 4-edge planar surface.
 * - For standard `contain` without an explicit `targetRect`, preserves exact `fitSurfaceArtwork`
 *   and retries only a small extra boundary inset when ragged matte borders (never interior
 *   protected pixels) clip the edges.
 * - For `mark` placement or an explicit `targetRect`, solves for an obstacle-free sub-quad
 *   inside the rectified `(u, v)` plane so hardware, vents, and protected cutouts stay untouched.
 */
export function fitSurfaceArtworkInPanel(
  source: RgbaImage,
  asset: RgbaImage,
  panel: QuadCorners,
  allowed: Uint8Array,
  options: FitSurfacePanelOptions,
): QuadCorners | null {
  const { mode, insetPx, targetRect, panelBox } = options;
  const [tl, tr, br, bl] = panel;
  const panelW = (edgeLength(tl, tr) + edgeLength(bl, br)) * 0.5;
  const panelH = (edgeLength(tl, bl) + edgeLength(tr, br)) * 0.5;
  if (panelW < 8 || panelH < 8) return null;

  if (mode === 'contain' && !targetRect) {
    const standard = fitSurfaceArtwork(asset, panel, insetPx);
    if (!standard) return null;
    const status = inspectProjectedClearance(source, asset, standard, panel, allowed, panelBox);
    if (status.clear) return standard;
    if (status.interiorHit) return null;

    // Only retry slightly larger boundary insets when all misses are on the outer matte rim.
    const maxExtraInset = Math.min(10, Math.max(insetPx + 2, Math.round(Math.min(panelW, panelH) * 0.06)));
    for (let nextInset = insetPx + 2; nextInset <= maxExtraInset; nextInset += 2) {
      const candidate = fitSurfaceArtwork(asset, panel, nextInset);
      if (!candidate) break;
      if (inspectProjectedClearance(source, asset, candidate, panel, allowed, panelBox).clear) {
        return candidate;
      }
    }
    return null;
  }

  const forward = homographyFromUnitSquare(panel);
  const inverse = forward && invertHomography(forward);
  if (!forward || !inverse) return null;

  const gridW = clampInt(Math.round(panelW * 0.5), 64, 160);
  const gridH = clampInt(Math.round(panelH * 0.5), 64, 160);
  const insetU = Math.min(0.15, Math.max(insetPx, 2) / Math.max(1, Math.min(edgeLength(tl, tr), edgeLength(bl, br))));
  const insetV = Math.min(0.15, Math.max(insetPx, 2) / Math.max(1, Math.min(edgeLength(tl, bl), edgeLength(tr, br))));
  const uvMask = new Uint8Array(gridW * gridH);

  // Mark a rectified cell clear only when its entire footprint (center + 4 corners) stays inside
  // `allowed === 255` and `panelBox`, preventing sub-grid bleeding onto vents or hardware edges.
  for (let gy = 0; gy < gridH; gy++) {
    const v0 = gy / gridH;
    const v1 = (gy + 1) / gridH;
    if (v0 < insetV || v1 > 1 - insetV) continue;
    const vc = (v0 + v1) * 0.5;
    for (let gx = 0; gx < gridW; gx++) {
      const u0 = gx / gridW;
      const u1 = (gx + 1) / gridW;
      if (u0 < insetU || u1 > 1 - insetU) continue;
      const uc = (u0 + u1) * 0.5;
      const samples = [
        [uc, vc],
        [u0, v0],
        [u1, v0],
        [u1, v1],
        [u0, v1],
      ] as const;
      let cellClear = true;
      for (const [su, sv] of samples) {
        const pt = applyHomography(forward, { x: su, y: sv });
        if (!pt) {
          cellClear = false;
          break;
        }
        const px = Math.floor(pt.x);
        const py = Math.floor(pt.y);
        if (
          px < panelBox.x || px >= panelBox.x + panelBox.width
          || py < panelBox.y || py >= panelBox.y + panelBox.height
          || px < 0 || px >= source.width || py < 0 || py >= source.height
        ) {
          cellClear = false;
          break;
        }
        const idx = py * source.width + px;
        if (allowed[idx] !== 255 || source.data[idx * 4 + 3] !== 255) {
          cellClear = false;
          break;
        }
      }
      if (cellClear) uvMask[gy * gridW + gx] = 255;
    }
  }

  const uvSearchBox = maskBoundingBox(uvMask, gridW, gridH, 1);
  if (!uvSearchBox) return null;

  // An asset with aspect `asset.width / asset.height` in physical panel space occupies `(du, dv)`
  // in rectified grid cells where `du / dv = (asset.width / asset.height) * (panelH / panelW) * (gridW / gridH)`.
  const virtualAsset: Size = {
    width: Math.max(1, Math.round(asset.width * panelH * gridW)),
    height: Math.max(1, Math.round(asset.height * panelW * gridH)),
  };

  let uvTarget: PixelRect;
  if (targetRect) {
    const rectPts = [
      { x: targetRect.x, y: targetRect.y },
      { x: targetRect.x + targetRect.width, y: targetRect.y },
      { x: targetRect.x + targetRect.width, y: targetRect.y + targetRect.height },
      { x: targetRect.x, y: targetRect.y + targetRect.height },
    ];
    let minU = 1, maxU = 0, minV = 1, maxV = 0;
    for (const pt of rectPts) {
      const uv = applyHomography(inverse, pt);
      if (!uv) continue;
      minU = Math.min(minU, uv.x);
      maxU = Math.max(maxU, uv.x);
      minV = Math.min(minV, uv.y);
      maxV = Math.max(maxV, uv.y);
    }
    const gx0 = clampInt(Math.floor(minU * gridW), uvSearchBox.x, uvSearchBox.x + uvSearchBox.width - 1);
    const gy0 = clampInt(Math.floor(minV * gridH), uvSearchBox.y, uvSearchBox.y + uvSearchBox.height - 1);
    const gx1 = clampInt(Math.ceil(maxU * gridW), gx0 + 1, uvSearchBox.x + uvSearchBox.width);
    const gy1 = clampInt(Math.ceil(maxV * gridH), gy0 + 1, uvSearchBox.y + uvSearchBox.height);
    uvTarget = { x: gx0, y: gy0, width: gx1 - gx0, height: gy1 - gy0 };
  } else {
    uvTarget = computeDefaultMarkTargetRect({ x: 0, y: 0, width: gridW, height: gridH }, virtualAsset);
  }

  const clearUv = findClearRectInMask(uvMask, gridW, gridH, virtualAsset, {
    searchBox: uvSearchBox,
    targetRect: uvTarget,
    minScale: 0.25,
    minSpanPx: 6,
    preferredClearancePx: mode === 'mark' ? Math.max(1, Math.round(Math.min(gridW, gridH) * 0.02)) : 0,
  });
  if (!clearUv) return null;

  const projectRect = (u0: number, v0: number, u1: number, v1: number): QuadCorners | null => {
    const a = applyHomography(forward, { x: u0, y: v0 });
    const b = applyHomography(forward, { x: u1, y: v0 });
    const c = applyHomography(forward, { x: u1, y: v1 });
    const d = applyHomography(forward, { x: u0, y: v1 });
    return a && b && c && d ? [a, b, c, d] : null;
  };

  // Refine inward by up to 3 image-space pixels if discrete grid rounding clipped a border pixel.
  const stepU = 1 / Math.max(1, panelW);
  const stepV = 1 / Math.max(1, panelH);
  const baseU0 = clearUv.x / gridW;
  const baseV0 = clearUv.y / gridH;
  const baseU1 = (clearUv.x + clearUv.width) / gridW;
  const baseV1 = (clearUv.y + clearUv.height) / gridH;
  for (let pad = 0; pad <= 3; pad++) {
    const u0 = baseU0 + pad * stepU;
    const v0 = baseV0 + pad * stepV;
    const u1 = baseU1 - pad * stepU;
    const v1 = baseV1 - pad * stepV;
    if (u1 <= u0 || v1 <= v0) break;
    const corners = projectRect(u0, v0, u1, v1);
    if (!corners) continue;
    if (inspectProjectedClearance(source, asset, corners, panel, allowed, panelBox).clear) {
      return corners;
    }
  }
  return null;
}
