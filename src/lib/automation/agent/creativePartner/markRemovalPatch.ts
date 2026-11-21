import { applyCapabilityExclusionMask, localMethodWorkingSource } from '@/lib/automation/generalImage/methodLocalSubject';
import { proposeDetachedCornerMarks, proposeDetachedMarginMarks, type BrandMarkRaster } from '@/lib/marketplace/brandMarks';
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
  const mask = new Uint8Array(width * height);
  let red = 0;
  let ink = 0;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = y * width + x;
      const p = i * 4;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      if (Math.max(Math.abs(r - backgroundRgb[0]), Math.abs(g - backgroundRgb[1]), Math.abs(b - backgroundRgb[2])) <= 12) continue;
      // An ink stroke leaving the padded candidate box could belong to an adjacent object.
      if (x === left || x === right - 1 || y === top || y === bottom - 1) return null;
      mask[i] = 1;
      ink++;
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
