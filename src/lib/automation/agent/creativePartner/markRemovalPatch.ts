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

const INK_BACKDROP_DISTANCE = 12;
const MARKED_AREA_CORE_ALPHA = 128;

export function prepareMarkRemovalPatch(
  source: BrandMarkRaster,
  request: MarkRemovalRequest,
  markedArea: Uint8Array | null = null,
): MarkRemovalPatch | null {
  if (!request.supported) return null;
  const { width, height, rgba } = source;
  if (width < 32 || height < 32 || rgba.length !== width * height * 4) return null;
  // A transparent hole cannot be repaired with a colour overlay. The batch guard also admits transparent backdrops.
  for (let p = 3; p < rgba.length; p += 4) if (rgba[p] !== 255) return null;
  if (markedArea) return prepareMarkedRepair(source, request, markedArea);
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
      if (Math.max(Math.abs(r - backgroundRgb[0]), Math.abs(g - backgroundRgb[1]), Math.abs(b - backgroundRgb[2])) <= INK_BACKDROP_DISTANCE) continue;
      // An ink stroke leaving the padded candidate box could belong to an adjacent object.
      if (x === left || x === right - 1 || y === top || y === bottom - 1) return null;
      mask[i] = 1;
      ink++;
      if (r > g + 25 && r > b + 25) red++;
    }
  }
  if (ink === 0 || request.red && red / ink < 0.4) return null;
  return repairPatch(source, mask, { left, top, right, bottom });
}

function histogramMedian(histogram: Uint32Array, count: number): number {
  let seen = 0;
  for (let value = 0; value < histogram.length; value++) {
    seen += histogram[value]!;
    if (seen > count / 2) return value;
  }
  return 255;
}

function prepareMarkedRepair(source: BrandMarkRaster, request: MarkRemovalRequest, area: Uint8Array): MarkRemovalPatch | null {
  const { width, height, rgba } = source;
  if (area.length !== width * height) return null;
  let left = width, top = height, right = 0, bottom = 0;
  for (let i = 0; i < area.length; i++) {
    if (area[i]! < MARKED_AREA_CORE_ALPHA) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    top = Math.min(top, y);
    right = Math.max(right, x + 1);
    bottom = Math.max(bottom, y + 1);
  }
  if (right <= left || bottom <= top) return null;

  // A local median tolerates a stroke crossing the brush outline. The exclusion guard
  // independently verifies the background and the product at the resulting ink mask.
  const reds = new Uint32Array(256), greens = new Uint32Array(256), blues = new Uint32Array(256);
  let samples = 0;
  for (let y = Math.max(0, top - 1); y < Math.min(height, bottom + 1); y++) {
    for (let x = Math.max(0, left - 1); x < Math.min(width, right + 1); x++) {
      const i = y * width + x;
      if (area[i]! >= MARKED_AREA_CORE_ALPHA) continue;
      if (!(x > 0 && area[i - 1]! >= MARKED_AREA_CORE_ALPHA
        || x + 1 < width && area[i + 1]! >= MARKED_AREA_CORE_ALPHA
        || y > 0 && area[i - width]! >= MARKED_AREA_CORE_ALPHA
        || y + 1 < height && area[i + width]! >= MARKED_AREA_CORE_ALPHA)) continue;
      const p = i * 4;
      reds[rgba[p]!]++;
      greens[rgba[p + 1]!]++;
      blues[rgba[p + 2]!]++;
      samples++;
    }
  }
  if (samples < 8) return null;
  const br = histogramMedian(reds, samples), bg = histogramMedian(greens, samples), bb = histogramMedian(blues, samples);
  const mask = new Uint8Array(area.length);
  let ink = 0, red = 0;
  let inkLeft = right, inkTop = bottom, inkRight = left, inkBottom = top;
  for (let y = top; y < bottom; y++) {
    for (let x = left; x < right; x++) {
      const i = y * width + x;
      if (area[i]! < MARKED_AREA_CORE_ALPHA) continue;
      const p = i * 4;
      const r = rgba[p]!, g = rgba[p + 1]!, b = rgba[p + 2]!;
      if (Math.max(Math.abs(r - br), Math.abs(g - bg), Math.abs(b - bb)) <= INK_BACKDROP_DISTANCE) continue;
      mask[i] = 1;
      ink++;
      if (r > g + 25 && r > b + 25) red++;
      inkLeft = Math.min(inkLeft, x);
      inkTop = Math.min(inkTop, y);
      inkRight = Math.max(inkRight, x + 1);
      inkBottom = Math.max(inkBottom, y + 1);
    }
  }
  if (ink === 0 || request.red && red / ink < 0.4) return null;
  if (request.corner) {
    const rightHalf = inkLeft + inkRight >= width;
    const bottomHalf = inkTop + inkBottom >= height;
    if (rightHalf !== request.corner.endsWith('right') || bottomHalf !== request.corner.startsWith('bottom')) return null;
  }
  return repairPatch(source, mask, { left: inkLeft, top: inkTop, right: inkRight, bottom: inkBottom }, area);
}

function repairPatch(
  source: BrandMarkRaster,
  mask: Uint8Array,
  { left, top, right, bottom }: { left: number; top: number; right: number; bottom: number },
  markedArea?: Uint8Array,
): MarkRemovalPatch | null {
  const { width, height } = source;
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
      // The guard needs a fringe to check the fill; that fringe cannot grant permission outside the brush.
      if (!repair.grownMask[i] || markedArea && markedArea[i]! < MARKED_AREA_CORE_ALPHA) continue;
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
