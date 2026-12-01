import type { LiquifyMode } from '@/model/ToolValueTypes';

export type { LiquifyMode } from '@/model/ToolValueTypes';

// Liquify forward-warp engine (CPU side). A liquify stroke accumulates a
// displacement field — for each grid cell, a backward-sampling offset measured
// in grid pixels — that the GPU warp shader reads as `out(p) = source(p + D(p))`.
// Working on a coarse grid (independent of the layer resolution) keeps the field
// small and the per-move upload cheap; the shader bilinearly interpolates it back
// up to full resolution. Pure + deterministic so the warp math is unit-tested.

export interface LiquifyField {
  /** Grid columns. */
  width: number;
  /** Grid rows. */
  height: number;
  /** width*height*2 backward-offset components (dx, dy) in grid pixels. */
  data: Float32Array;
}

export interface LiquifyDab {
  /** Brush center in grid coordinates. */
  x: number;
  y: number;
  /** Drag since the previous sample, in grid pixels (only used by 'push'). */
  dx: number;
  dy: number;
  /** Brush radius in grid pixels. */
  radius: number;
  /** Effect strength, 0..1. */
  strength: number;
  mode: LiquifyMode;
}

export function createLiquifyField(width: number, height: number): LiquifyField {
  const safeWidth = Math.max(1, Math.floor(width));
  const safeHeight = Math.max(1, Math.floor(height));
  return { width: safeWidth, height: safeHeight, data: new Float32Array(safeWidth * safeHeight * 2) };
}

/**
 * Choose a grid resolution for a layer: proportional to the layer but capped on
 * the long edge so the field stays small regardless of image size.
 */
export function liquifyGridSize(layerWidth: number, layerHeight: number, maxEdge = 512): { width: number; height: number } {
  const longest = Math.max(layerWidth, layerHeight);
  const scale = longest > maxEdge ? maxEdge / longest : 1;
  return {
    width: Math.max(1, Math.round(layerWidth * scale)),
    height: Math.max(1, Math.round(layerHeight * scale)),
  };
}

/** A top-down layer-pixel rectangle (same shape as `PixelRegionRect`). */
export interface LiquifyPixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * The top-down layer-pixel rectangle the warp shader can change for `field`, or
 * `null` when the field holds no displacement. The shader bilinearly reads the
 * grid at `(p + 0.5) * grid / layer - 0.5`, so a pixel moves only when one of the
 * two cells around it on each axis is non-zero; every other pixel is copied
 * exactly. One pixel of margin absorbs GPU interpolation rounding.
 */
export function liquifyFieldPixelBounds(field: LiquifyField, layerWidth: number, layerHeight: number): LiquifyPixelRect | null {
  const { width, height, data } = field;
  let minX = width;
  let minY = height;
  let maxX = -1;
  let maxY = -1;

  for (let gy = 0; gy < height; gy += 1) {
    const row = gy * width * 2;
    for (let gx = 0; gx < width; gx += 1) {
      if (data[row + gx * 2] === 0 && data[row + gx * 2 + 1] === 0) continue;
      if (gx < minX) minX = gx;
      if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }
  }

  if (maxX < 0 || layerWidth <= 0 || layerHeight <= 0) {
    return null;
  }

  const scaleX = layerWidth / width;
  const scaleY = layerHeight / height;
  const left = Math.max(0, Math.floor((minX - 0.5) * scaleX - 0.5) - 1);
  const top = Math.max(0, Math.floor((minY - 0.5) * scaleY - 0.5) - 1);
  const right = Math.min(layerWidth, Math.ceil((maxX + 1.5) * scaleX - 0.5) + 1);
  const bottom = Math.min(layerHeight, Math.ceil((maxY + 1.5) * scaleY - 0.5) + 1);
  return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

/**
 * Accumulate one brush dab into the displacement field. The four modes write a
 * different per-cell offset vector, all weighted by a smooth radial falloff:
 * - push:   shove content along the drag (backward offset = −drag)
 * - grow:   magnify outward from the center (offset toward the center)
 * - shrink: pull inward toward the center (offset away from the center)
 * - twirl:  rotate content around the center (tangential offset)
 */
export function applyLiquifyDab(field: LiquifyField, dab: LiquifyDab): void {
  const { width, height, data } = field;

  // Reject non-finite inputs up front: `NaN <= 0` is false, so a stray NaN would
  // otherwise slip past the guard below and permanently corrupt the field.
  if (
    !Number.isFinite(dab.x) ||
    !Number.isFinite(dab.y) ||
    !Number.isFinite(dab.dx) ||
    !Number.isFinite(dab.dy) ||
    !Number.isFinite(dab.radius) ||
    !Number.isFinite(dab.strength)
  ) {
    return;
  }

  if (dab.radius <= 0 || dab.strength <= 0) {
    return;
  }

  const radius = dab.radius;
  const minX = Math.max(0, Math.floor(dab.x - radius));
  const maxX = Math.min(width - 1, Math.ceil(dab.x + radius));
  const minY = Math.max(0, Math.floor(dab.y - radius));
  const maxY = Math.min(height - 1, Math.ceil(dab.y + radius));
  // Bound accumulated displacement so repeated dabs can't sample wildly out of range.
  const maxOffset = Math.max(width, height);

  for (let gy = minY; gy <= maxY; gy += 1) {
    for (let gx = minX; gx <= maxX; gx += 1) {
      const offsetX = gx - dab.x;
      const offsetY = gy - dab.y;
      const distance = Math.hypot(offsetX, offsetY);

      if (distance > radius) {
        continue;
      }

      const t = distance / radius;
      const weight = (1 - t * t) * dab.strength;

      if (weight <= 0) {
        continue;
      }

      let contribX: number;
      let contribY: number;

      if (dab.mode === 'push') {
        contribX = -dab.dx * weight;
        contribY = -dab.dy * weight;
      } else if (dab.mode === 'grow') {
        contribX = -offsetX * weight * 0.5;
        contribY = -offsetY * weight * 0.5;
      } else if (dab.mode === 'shrink') {
        contribX = offsetX * weight * 0.5;
        contribY = offsetY * weight * 0.5;
      } else {
        // twirl: counter-clockwise tangent of (offsetX, offsetY).
        contribX = -offsetY * weight * 0.5;
        contribY = offsetX * weight * 0.5;
      }

      const index = (gy * width + gx) * 2;
      let nextX = data[index] + contribX;
      let nextY = data[index + 1] + contribY;
      const magnitude = Math.hypot(nextX, nextY);

      if (magnitude > maxOffset) {
        const scale = maxOffset / magnitude;
        nextX *= scale;
        nextY *= scale;
      }

      data[index] = nextX;
      data[index + 1] = nextY;
    }
  }
}
