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
