import { applyCapabilityExclusionMask, localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { BRAND_MARK_RULES, proposeDetachedCornerMarks, proposeDetachedMarginMarks, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
import { dilate } from '@/lib/marketplace/morphology';
import { MARK_REMOVAL_INITIAL_PERMILLE, type MarkRemovalRequest } from './markRemovalRequest';

export interface MarkRemovalPatch {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8Array;
  readonly core: Uint8Array;
}

const INK_DISTANCE = 12;

export function prepareMarkRemovalPatch(source: BrandMarkRaster, request: MarkRemovalRequest): MarkRemovalPatch | null {
  if (!request.supported) return null;
  const { width, height, rgba } = source;
  if (width < 32 || height < 32 || rgba.length !== width * height * 4) return null;
  // A transparent hole cannot be repaired with a colour overlay. The batch guard also admits transparent backdrops.
  for (let p = 3; p < rgba.length; p += 4) if (rgba[p] !== 255) return null;
  const working = localMethodWorkingSource(source);
  const raster = { width: working.width, height: working.height, rgba: working.data };
  const corners = request.target !== 'text' || request.cornerOnly ? proposeDetachedCornerMarks(raster)
    .filter(mark => request.corner === null || mark.corner === request.corner) : [];
  const candidates = corners.length || request.cornerOnly || request.target === 'logo'
    ? corners
    : proposeDetachedMarginMarks(raster).marks;
  if (candidates.length !== 1) return null;
  const mark = candidates[0]!;
  if ('ambiguous' in mark && mark.ambiguous) return null;
  const { box, backgroundRgb } = mark;
  const scaleX = width / working.width;
  const scaleY = height / working.height;
  // Map the working box back to native pixels without sweeping nearby hardware into the ink mask.
  const left = Math.max(0, Math.floor((box.x - 1) * scaleX));
  const top = Math.max(0, Math.floor((box.y - 1) * scaleY));
  const right = Math.min(width, Math.ceil((box.x + box.width + 1) * scaleX));
  const bottom = Math.min(height, Math.ceil((box.y + box.height + 1) * scaleY));
  const distance = (p: number) => Math.max(Math.abs(rgba[p]! - backgroundRgb[0]), Math.abs(rgba[p + 1]! - backgroundRgb[1]),
    Math.abs(rgba[p + 2]! - backgroundRgb[2]));
  // Allow a faint diagonal speck only if the next native row or column breaks the connection.
  const hasBackdropOutside = (x: number, y: number, dx: number, dy: number) => {
    const nx = x + dx, ny = y + dy;
    if (nx < 0 || nx >= width || ny < 0 || ny >= height || distance((ny * width + nx) * 4) > INK_DISTANCE) return false;
    let inkAlongEdge = 0;
    for (const offset of [-1, 1]) {
      const sx = nx + offset * dy, sy = ny + offset * dx;
      if (sx < 0 || sx >= width || sy < 0 || sy >= height) continue;
      if (distance(((sy - dy) * width + sx - dx) * 4) > INK_DISTANCE) inkAlongEdge++;
      const sideDistance = distance((sy * width + sx) * 4);
      if (sideDistance > BRAND_MARK_RULES.inkDistance) return false;
      if (sideDistance <= INK_DISTANCE) continue;
      for (let across = -1; across <= 1; across++) {
        const ox = sx + dx + across * dy, oy = sy + dy + across * dx;
        if (ox < 0 || ox >= width || oy < 0 || oy >= height || distance((oy * width + ox) * 4) > INK_DISTANCE) return false;
      }
    }
    // A pale rail can follow the edge without crossing it.
    return inkAlongEdge < 2;
  };
  const mask = new Uint8Array(width * height);
  let red = 0;
  let ink = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = y * width + x;
      const p = i * 4;
      const pixelDistance = distance(p);
      if (pixelDistance <= INK_DISTANCE) continue;
      if (x === left || x === right - 1 || y === top || y === bottom - 1) {
        // Faint corner ringing can straddle the padded edge. A stroke must still be bounded by paper at native resolution.
        if (!('corner' in mark) || pixelDistance > BRAND_MARK_RULES.inkDistance
          || (x === left && !hasBackdropOutside(x, y, -1, 0))
          || (x === right - 1 && !hasBackdropOutside(x, y, 1, 0))
          || (y === top && !hasBackdropOutside(x, y, 0, -1))
          || (y === bottom - 1 && !hasBackdropOutside(x, y, 0, 1))) return null;
      }
      mask[i] = 1;
      ink++;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      if (r > g + 25 && r > b + 25) red++;
    }
  }
  if (ink === 0 || request.red && red / ink < 0.4) return null;
  const repair = applyCapabilityExclusionMask(source, mask);
  if (!repair.ok || !repair.applied) return null;
  const x = Math.max(0, left - 2), y = Math.max(0, top - 2);
  const patchWidth = Math.min(width, right + 2) - x;
  const patchHeight = Math.min(height, bottom + 2) - y;
  const coreSeed = new Uint8Array(patchWidth * patchHeight);
  const pixels = new Uint8Array(patchWidth * patchHeight * 4);
  for (let row = 0; row < patchHeight; row++) {
    for (let col = 0; col < patchWidth; col++) {
      const i = (y + row) * width + x + col, dst = row * patchWidth + col;
      coreSeed[dst] = mask[i]!;
      if (!repair.grownMask[i]) continue;
      pixels.set(repair.cleanedRgba.subarray(i * 4, i * 4 + 4), dst * 4);
      if (pixels[dst * 4 + 3] !== 255) return null;
    }
  }
  return { x, y, width: patchWidth, height: patchHeight, rgba: pixels, core: dilate(coreSeed, patchWidth, patchHeight, 1) };
}

export function renderMarkRemovalPatch(patch: MarkRemovalPatch, amount: number): Uint8Array {
  const pixels = patch.rgba.slice();
  const core = Math.min(1, amount / MARK_REMOVAL_INITIAL_PERMILLE);
  const fringe = Math.max(0, (amount - MARK_REMOVAL_INITIAL_PERMILLE) / (1000 - MARK_REMOVAL_INITIAL_PERMILLE));
  for (let i = 0; i < patch.core.length; i++) {
    const alpha = i * 4 + 3;
    pixels[alpha] = Math.round(pixels[alpha]! * (patch.core[i] ? core : fringe));
  }
  return pixels;
}
