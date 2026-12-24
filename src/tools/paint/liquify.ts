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
  /**
   * Selection value 0..1 of grid cell (gx, gy); scales the cell's change so
   * unselected cells never move and feathered cells move part way.
   */
  selectionWeight?: (gx: number, gy: number) => number;
  /** Alt held: grow and shrink swap, twirl turns the other way, push is unchanged. */
  reverse?: boolean;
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

/** A top-down grid-cell rectangle on a {@link LiquifyField}. */
export interface LiquifyGridRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** Combined grid and layer-pixel dirty footprint for a Liquify edit. */
export interface LiquifyDirtyRegion {
  gridRect: LiquifyGridRect;
  pixelRect: LiquifyPixelRect;
}

export interface LiquifyPathParams {
  fromX: number;
  fromY: number;
  toX: number;
  toY: number;
  layerWidth: number;
  layerHeight: number;
  gridScale: number;
  brushSize: number;
  strength: number;
  mode: LiquifyMode;
  selectionWeight?: LiquifyDab['selectionWeight'];
  reverse?: boolean;
}

/** Return the smallest grid rect covering both inputs, or null if both are null. */
export function unionLiquifyGridRects(
  a: LiquifyGridRect | null,
  b: LiquifyGridRect | null,
): LiquifyGridRect | null {
  if (!a) return b;
  if (!b) return a;
  const x0 = Math.min(a.x, b.x);
  const y0 = Math.min(a.y, b.y);
  const x1 = Math.max(a.x + a.w, b.x + b.w);
  const y1 = Math.max(a.y + a.h, b.y + b.h);
  return x1 > x0 && y1 > y0 ? { x: x0, y: y0, w: x1 - x0, h: y1 - y0 } : null;
}

/**
 * Map a grid-cell rectangle to the top-down layer-pixel rectangle whose
 * bilinear displacement sample can read any cell inside `gridRect`. Includes
 * the 1-cell bilinear halo and a 1 px margin for GPU interpolation rounding.
 */
export function liquifyGridRectToPixelRect(
  gridRect: LiquifyGridRect,
  gridWidth: number,
  gridHeight: number,
  layerWidth: number,
  layerHeight: number,
): LiquifyPixelRect | null {
  if (gridWidth <= 0 || gridHeight <= 0 || layerWidth <= 0 || layerHeight <= 0) {
    return null;
  }
  const minX = Math.max(0, Math.floor(gridRect.x));
  const minY = Math.max(0, Math.floor(gridRect.y));
  const maxX = Math.min(gridWidth - 1, Math.ceil(gridRect.x + gridRect.w) - 1);
  const maxY = Math.min(gridHeight - 1, Math.ceil(gridRect.y + gridRect.h) - 1);
  if (maxX < minX || maxY < minY) {
    return null;
  }

  const scaleX = layerWidth / gridWidth;
  const scaleY = layerHeight / gridHeight;
  const left = Math.max(0, Math.floor((minX - 0.5) * scaleX - 0.5) - 1);
  const top = Math.max(0, Math.floor((minY - 0.5) * scaleY - 0.5) - 1);
  const right = Math.min(layerWidth, Math.ceil((maxX + 1.5) * scaleX - 0.5) + 1);
  const bottom = Math.min(layerHeight, Math.ceil((maxY + 1.5) * scaleY - 0.5) + 1);
  return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
}

/**
 * Compute the top-down source pixel rectangle that `warpFragmentShader` can
 * sample from the backup texture (with `gl.LINEAR` filtering) while shading
 * `writeRect`. Scans the grid neighborhood contributing to `writeRect` using
 * the accumulated displacement field so prior-move offsets in overlapping
 * cells are covered too. Returns `null` when every contributing cell is zero.
 */
export function liquifyDisplacementReadRect(
  data: Float32Array,
  gridWidth: number,
  gridHeight: number,
  layerWidth: number,
  layerHeight: number,
  writeRect: LiquifyPixelRect,
): LiquifyPixelRect | null {
  if (
    gridWidth <= 0
    || gridHeight <= 0
    || layerWidth <= 0
    || layerHeight <= 0
    || writeRect.w <= 0
    || writeRect.h <= 0
    || data.length < gridWidth * gridHeight * 2
  ) {
    return null;
  }

  const rx = Math.max(0, Math.min(layerWidth, Math.floor(writeRect.x)));
  const ry = Math.max(0, Math.min(layerHeight, Math.floor(writeRect.y)));
  const rRight = Math.max(rx, Math.min(layerWidth, Math.ceil(writeRect.x + writeRect.w)));
  const rBottom = Math.max(ry, Math.min(layerHeight, Math.ceil(writeRect.y + writeRect.h)));
  const rw = rRight - rx;
  const rh = rBottom - ry;
  if (rw <= 0 || rh <= 0) {
    return null;
  }

  const gx0 = Math.max(0, Math.min(gridWidth - 1, Math.floor(((rx + 0.5) * gridWidth) / layerWidth - 0.5)));
  const gx1 = Math.max(0, Math.min(gridWidth - 1, Math.floor(((rRight - 0.5) * gridWidth) / layerWidth - 0.5) + 1));
  const gy0 = Math.max(0, Math.min(gridHeight - 1, Math.floor(((ry + 0.5) * gridHeight) / layerHeight - 0.5)));
  const gy1 = Math.max(0, Math.min(gridHeight - 1, Math.floor(((rBottom - 0.5) * gridHeight) / layerHeight - 0.5) + 1));

  let minDx = 0;
  let maxDx = 0;
  let minDy = 0;
  let maxDy = 0;
  let hasNonZero = false;

  for (let gy = gy0; gy <= gy1; gy += 1) {
    const rowBase = gy * gridWidth * 2;
    for (let gx = gx0; gx <= gx1; gx += 1) {
      const dx = data[rowBase + gx * 2]!;
      const dy = data[rowBase + gx * 2 + 1]!;
      if (dx === 0 && dy === 0) continue;
      hasNonZero = true;
      if (dx < minDx) minDx = dx;
      if (dx > maxDx) maxDx = dx;
      if (dy < minDy) minDy = dy;
      if (dy > maxDy) maxDy = dy;
    }
  }

  if (!hasNonZero) {
    return null;
  }

  const scaleX = layerWidth / gridWidth;
  const scaleY = layerHeight / gridHeight;
  const left = Math.max(0, Math.floor(rx + minDx * scaleX) - 1);
  const top = Math.max(0, Math.floor(ry + minDy * scaleY) - 1);
  const right = Math.min(layerWidth, Math.ceil(rRight + maxDx * scaleX) + 1);
  const bottom = Math.min(layerHeight, Math.ceil(rBottom + maxDy * scaleY) + 1);
  return right > left && bottom > top ? { x: left, y: top, w: right - left, h: bottom - top } : null;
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

  if (maxX < 0) {
    return null;
  }

  return liquifyGridRectToPixelRect(
    { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 },
    width,
    height,
    layerWidth,
    layerHeight,
  );
}

/**
 * Accumulate one brush dab into the displacement field and return the bounding
 * rectangle of grid cells whose offset changed, or `null` when no cell changed.
 * The four modes write a different per-cell offset vector, all weighted by a
 * smooth radial falloff:
 * - push:   shove content along the drag (backward offset = −drag)
 * - grow:   magnify outward from the center (offset toward the center)
 * - shrink: pull inward toward the center (offset away from the center)
 * - twirl:  rotate content around the center (tangential offset)
 */
export function applyLiquifyDab(field: LiquifyField, dab: LiquifyDab): LiquifyGridRect | null {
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
    return null;
  }

  if (dab.radius <= 0 || dab.strength <= 0) {
    return null;
  }

  if (dab.mode === 'push' && dab.dx === 0 && dab.dy === 0) {
    return null;
  }

  const radius = dab.radius;
  const minX = Math.max(0, Math.floor(dab.x - radius));
  const maxX = Math.min(width - 1, Math.ceil(dab.x + radius));
  const minY = Math.max(0, Math.floor(dab.y - radius));
  const maxY = Math.min(height - 1, Math.ceil(dab.y + radius));
  // Bound accumulated displacement so repeated dabs can't sample wildly out of range.
  const maxOffset = Math.max(width, height);
  const mode = dab.reverse && dab.mode !== 'push'
    ? (dab.mode === 'grow' ? 'shrink' : dab.mode === 'shrink' ? 'grow' : dab.mode)
    : dab.mode;
  const turn = dab.reverse && dab.mode === 'twirl' ? -1 : 1;

  let dirtyMinX = width;
  let dirtyMinY = height;
  let dirtyMaxX = -1;
  let dirtyMaxY = -1;

  for (let gy = minY; gy <= maxY; gy += 1) {
    for (let gx = minX; gx <= maxX; gx += 1) {
      const offsetX = gx - dab.x;
      const offsetY = gy - dab.y;
      const distance = Math.hypot(offsetX, offsetY);

      if (distance > radius) {
        continue;
      }

      const t = distance / radius;
      const selected = dab.selectionWeight ? Math.min(1, Math.max(0, dab.selectionWeight(gx, gy))) : 1;
      const weight = (1 - t * t) * dab.strength * selected;

      if (weight <= 0) {
        continue;
      }

      let contribX: number;
      let contribY: number;

      if (mode === 'push') {
        contribX = -dab.dx * weight;
        contribY = -dab.dy * weight;
      } else if (mode === 'grow') {
        contribX = -offsetX * weight * 0.5;
        contribY = -offsetY * weight * 0.5;
      } else if (mode === 'shrink') {
        contribX = offsetX * weight * 0.5;
        contribY = offsetY * weight * 0.5;
      } else {
        // twirl: counter-clockwise tangent of (offsetX, offsetY); reversed, clockwise.
        contribX = -offsetY * weight * 0.5 * turn;
        contribY = offsetX * weight * 0.5 * turn;
      }

      const index = (gy * width + gx) * 2;
      const prevX = data[index]!;
      const prevY = data[index + 1]!;
      let nextX = prevX + contribX;
      let nextY = prevY + contribY;
      const magnitude = Math.hypot(nextX, nextY);

      if (magnitude > maxOffset) {
        const scale = maxOffset / magnitude;
        nextX *= scale;
        nextY *= scale;
      }

      if (nextX === prevX && nextY === prevY) {
        continue;
      }

      data[index] = nextX;
      data[index + 1] = nextY;
      if (gx < dirtyMinX) dirtyMinX = gx;
      if (gx > dirtyMaxX) dirtyMaxX = gx;
      if (gy < dirtyMinY) dirtyMinY = gy;
      if (gy > dirtyMaxY) dirtyMaxY = gy;
    }
  }

  return dirtyMaxX >= dirtyMinX && dirtyMaxY >= dirtyMinY
    ? { x: dirtyMinX, y: dirtyMinY, w: dirtyMaxX - dirtyMinX + 1, h: dirtyMaxY - dirtyMinY + 1 }
    : null;
}

/**
 * One short step of Twirl, Grow or Shrink held in place, `amount` being the part of a full dab it is worth.
 * `applyLiquifyDab` adds offsets, which is right for a few dabs; added for seconds, Grow would turn the picture inside
 * out and Twirl would fling it apart. Here each cell takes the offset of the place the small step sends it to,
 * D'(p) = d(p) + D(p + d(p)), so the picture under the brush goes on turning or growing for as long as it is held.
 */
export function applyLiquifyHoldStep(field: LiquifyField, dab: Omit<LiquifyDab, 'dx' | 'dy'>, amount: number): LiquifyGridRect | null {
  const { width, height, data } = field;
  if (dab.mode === 'push' || ![dab.x, dab.y, dab.radius, dab.strength, amount].every(Number.isFinite)
    || dab.radius <= 0 || dab.strength <= 0 || amount <= 0) return null;
  const minX = Math.max(0, Math.floor(dab.x - dab.radius));
  const maxX = Math.min(width - 1, Math.ceil(dab.x + dab.radius));
  const minY = Math.max(0, Math.floor(dab.y - dab.radius));
  const maxY = Math.min(height - 1, Math.ceil(dab.y + dab.radius));
  if (maxX < minX || maxY < minY) return null;
  const w = maxX - minX + 1;
  const h = maxY - minY + 1;
  // Read from a copy: a cell must not see a neighbour this step has already moved.
  const before = new Float32Array(w * h * 2);
  for (let row = 0; row < h; row += 1) {
    const from = ((minY + row) * width + minX) * 2;
    before.set(data.subarray(from, from + w * 2), row * w * 2);
  }
  const maxOffset = Math.max(width, height);
  const sign = dab.reverse ? -1 : 1;
  let changed = false;

  for (let gy = minY; gy <= maxY; gy += 1) {
    for (let gx = minX; gx <= maxX; gx += 1) {
      const offsetX = gx - dab.x;
      const offsetY = gy - dab.y;
      const t = Math.hypot(offsetX, offsetY) / dab.radius;
      if (t >= 1) continue;
      const selected = dab.selectionWeight ? Math.min(1, Math.max(0, dab.selectionWeight(gx, gy))) : 1;
      const step = (1 - t * t) * dab.strength * selected * amount * 0.5 * sign;
      if (step === 0) continue;
      const stepX = dab.mode === 'twirl' ? -offsetY * step : dab.mode === 'grow' ? -offsetX * step : offsetX * step;
      const stepY = dab.mode === 'twirl' ? offsetX * step : dab.mode === 'grow' ? -offsetY * step : offsetY * step;

      const x = Math.min(w - 1, Math.max(0, gx + stepX - minX));
      const y = Math.min(h - 1, Math.max(0, gy + stepY - minY));
      const x0 = Math.floor(x);
      const y0 = Math.floor(y);
      const fx = x - x0;
      const fy = y - y0;
      const right = x0 < w - 1 ? 2 : 0;
      const top = (y0 * w + x0) * 2;
      const bottom = y0 < h - 1 ? top + w * 2 : top;
      const at = (axis: 0 | 1) => (
        (before[top + axis]! * (1 - fx) + before[top + right + axis]! * fx) * (1 - fy)
        + (before[bottom + axis]! * (1 - fx) + before[bottom + right + axis]! * fx) * fy
      );
      let nextX = stepX + at(0);
      let nextY = stepY + at(1);
      const magnitude = Math.hypot(nextX, nextY);
      if (magnitude > maxOffset) {
        nextX *= maxOffset / magnitude;
        nextY *= maxOffset / magnitude;
      }
      const index = (gy * width + gx) * 2;
      data[index] = nextX;
      data[index + 1] = nextY;
      changed = true;
    }
  }
  return changed ? { x: minX, y: minY, w, h } : null;
}

/**
 * Step along a Liquify drag segment, accumulate dabs into `field`, and return
 * the touched grid rect mapped to layer pixels (or `null` if nothing changed).
 */
export function applyLiquifyPath(field: LiquifyField, params: LiquifyPathParams): LiquifyDirtyRegion | null {
  const radiusLayer = Math.max(1, params.brushSize / 2);
  const deltaX = params.toX - params.fromX;
  const deltaY = params.toY - params.fromY;
  const distance = Math.hypot(deltaX, deltaY);
  const steps = Math.max(1, Math.ceil(distance / Math.max(1, radiusLayer * 0.25)));

  let gridRect = null as LiquifyGridRect | null;
  for (let step = 1; step <= steps; step += 1) {
    const t = step / steps;
    const dabRect = applyLiquifyDab(field, {
      x: (params.fromX + deltaX * t) * params.gridScale,
      y: (params.fromY + deltaY * t) * params.gridScale,
      dx: (deltaX / steps) * params.gridScale,
      dy: (deltaY / steps) * params.gridScale,
      radius: radiusLayer * params.gridScale,
      strength: params.strength,
      mode: params.mode,
      selectionWeight: params.selectionWeight,
      reverse: params.reverse,
    });
    gridRect = unionLiquifyGridRects(gridRect, dabRect);
  }

  if (!gridRect) {
    return null;
  }

  const pixelRect = liquifyGridRectToPixelRect(
    gridRect,
    field.width,
    field.height,
    params.layerWidth,
    params.layerHeight,
  );
  return pixelRect ? { gridRect, pixelRect } : null;
}
