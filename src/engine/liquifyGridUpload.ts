import type { LiquifyGridRect } from '@/tools/paint/liquify';
import type { Texture } from './gl/texture';

// The Liquify displacement grid on the GPU and its CPU shadow (what the grid texture holds now). `takeScratch` lends the
// Compositor's reusable upload buffer, which the Compositor drops when it frees transient memory.

export function uploadLiquifySubRect(
  gl: WebGL2RenderingContext,
  takeScratch: (floats: number) => Float32Array,
  grid: Texture,
  gridWidth: number,
  displacement: Float32Array,
  shadow: Float32Array,
  rect: LiquifyGridRect,
): void {
  const rowFloats = rect.w * 2;
  if (rect.x === 0 && rect.w === gridWidth) {
    const start = rect.y * gridWidth * 2;
    const end = (rect.y + rect.h) * gridWidth * 2;
    const slice = displacement.subarray(start, end);
    grid.uploadSubPixels(0, rect.y, gridWidth, rect.h, slice, gl.RG, gl.FLOAT);
    shadow.set(slice, start);
    return;
  }

  const needed = rowFloats * rect.h;
  const scratch = takeScratch(needed);
  for (let row = 0; row < rect.h; row += 1) {
    const srcStart = ((rect.y + row) * gridWidth + rect.x) * 2;
    const rowSlice = displacement.subarray(srcStart, srcStart + rowFloats);
    scratch.set(rowSlice, row * rowFloats);
    shadow.set(rowSlice, srcStart);
  }
  grid.uploadSubPixels(rect.x, rect.y, rect.w, rect.h, scratch.subarray(0, needed), gl.RG, gl.FLOAT);
}

export function clearLiquifySubRect(
  gl: WebGL2RenderingContext,
  takeScratch: (floats: number) => Float32Array,
  grid: Texture,
  gridWidth: number,
  shadow: Float32Array,
  rect: LiquifyGridRect,
): void {
  const rowFloats = rect.w * 2;
  const needed = rowFloats * rect.h;
  const scratch = takeScratch(needed);
  scratch.fill(0, 0, needed);
  grid.uploadSubPixels(rect.x, rect.y, rect.w, rect.h, scratch.subarray(0, needed), gl.RG, gl.FLOAT);
  if (rect.x === 0 && rect.w === gridWidth) {
    shadow.fill(0, rect.y * gridWidth * 2, (rect.y + rect.h) * gridWidth * 2);
    return;
  }
  for (let row = 0; row < rect.h; row += 1) {
    const start = ((rect.y + row) * gridWidth + rect.x) * 2;
    shadow.fill(0, start, start + rowFloats);
  }
}

export function diffLiquifyShadow(
  displacement: Float32Array,
  shadow: Float32Array,
  gridWidth: number,
  gridHeight: number,
): LiquifyGridRect | null {
  let minX = gridWidth;
  let minY = gridHeight;
  let maxX = -1;
  let maxY = -1;
  for (let gy = 0; gy < gridHeight; gy += 1) {
    const rowBase = gy * gridWidth * 2;
    for (let gx = 0; gx < gridWidth; gx += 1) {
      const idx = rowBase + gx * 2;
      if (displacement[idx] === shadow[idx] && displacement[idx + 1] === shadow[idx + 1]) {
        continue;
      }
      if (gx < minX) minX = gx;
      if (gx > maxX) maxX = gx;
      if (gy < minY) minY = gy;
      if (gy > maxY) maxY = gy;
    }
  }
  return maxX >= minX && maxY >= minY
    ? { x: minX, y: minY, w: maxX - minX + 1, h: maxY - minY + 1 }
    : null;
}
