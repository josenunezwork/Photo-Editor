import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { AreaEditRect } from './areaEdit';
import { sameFrameSize } from './framing';

export const GENERAL_IMAGE_REMOVAL_GRID = 10_000;
export const GENERAL_IMAGE_REMOVAL_CONTEXT = 48;
export const GENERAL_IMAGE_REMOVAL_MAX_CROP = 512;
export const GENERAL_IMAGE_REMOVAL_MAX_MARKS = 4;
export const GENERAL_IMAGE_REMOVAL_PROGRAM_ID = '# gimpshop:measured-mark-removal-v1';
export const GENERAL_IMAGE_REMOVAL_SOURCE_ID = 'source';
export const GENERAL_IMAGE_REMOVAL_SOURCE_NAME = 'Native mark detail';
const HALO_MAX_EXPAND = 10;
const HALO_CLEAN_TOLERANCE = 3;
const HALO_SURFACE_TOLERANCE = 18;
const STROKE_MAX_EXPAND = 16;
const STROKE_MIN_CONTEXT = 16;

export interface GeneralImageRemovalLocation {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

export interface GeneralImageRemovalWindow {
  readonly crop: AreaEditRect;
  readonly mask: AreaEditRect;
}

export type GeneralImageRemovalReceipt =
  | Readonly<{ method: 'clean-sample-fill'; reason: 'uniform-surround' }>
  | Readonly<{ method: 'unmix'; reason: 'fitted-opacity'; opacity: number }>
  | Readonly<{ method: 'lama'; reason: 'occluded-texture' }>;

export interface GeneralImageRemovalPatch {
  readonly native: Size;
  readonly box: AreaEditRect;
  readonly before: Uint8Array;
  readonly rgba: Uint8Array;
  readonly receipt: GeneralImageRemovalReceipt;
}

export function generalImageRemovalWindow(location: GeneralImageRemovalLocation, native: Size): GeneralImageRemovalWindow | null {
  const { left, top, right, bottom } = location;
  if (![left, top, right, bottom].every(Number.isSafeInteger) || left < 0 || top < 0
    || right > GENERAL_IMAGE_REMOVAL_GRID || bottom > GENERAL_IMAGE_REMOVAL_GRID || left >= right || top >= bottom) return null;
  const x = Math.floor(left * native.width / GENERAL_IMAGE_REMOVAL_GRID);
  const y = Math.floor(top * native.height / GENERAL_IMAGE_REMOVAL_GRID);
  const x1 = Math.ceil(right * native.width / GENERAL_IMAGE_REMOVAL_GRID);
  const y1 = Math.ceil(bottom * native.height / GENERAL_IMAGE_REMOVAL_GRID);
  const width = x1 - x, height = y1 - y;
  const cropX = Math.max(0, x - GENERAL_IMAGE_REMOVAL_CONTEXT);
  const cropY = Math.max(0, y - GENERAL_IMAGE_REMOVAL_CONTEXT);
  const crop = { x: cropX, y: cropY, width: Math.min(native.width, x1 + GENERAL_IMAGE_REMOVAL_CONTEXT) - cropX,
    height: Math.min(native.height, y1 + GENERAL_IMAGE_REMOVAL_CONTEXT) - cropY };
  if (width < 3 || height < 3 || crop.width > GENERAL_IMAGE_REMOVAL_MAX_CROP || crop.height > GENERAL_IMAGE_REMOVAL_MAX_CROP) return null;
  return { crop, mask: { x: x - cropX, y: y - cropY, width, height } };
}

export function generalImageRemovalContains(box: AreaEditRect, x: number, y: number): boolean {
  return x >= box.x && x < box.x + box.width && y >= box.y && y < box.y + box.height;
}

export function generalImageRemovalBoxesDisjoint(a: GeneralImageRemovalLocation, b: GeneralImageRemovalLocation): boolean {
  return a.right <= b.left || b.right <= a.left || a.bottom <= b.top || b.bottom <= a.top;
}

function percentile(sorted: readonly number[], fraction: number): number {
  if (sorted.length === 0) return 0;
  const index = Math.min(sorted.length - 1, Math.max(0, Math.floor(sorted.length * fraction)));
  return sorted[index]!;
}

/**
 * Deterministically refines a planner-supplied tight mark box inside its already-granted native crop
 * when contiguous JPEG ringing on a uniform surround or a clipped coloured overlay stroke crosses the box edge.
 * Both client and worker run this exact function on the same crop bytes so no untrusted mask crosses the wire.
 */
export function refineGeneralImageRemovalMask(source: RgbaImage, window: GeneralImageRemovalWindow): AreaEditRect {
  const { crop, mask } = window;
  if (!sameFrameSize(source, crop) || source.data.length !== crop.width * crop.height * 4) return mask;
  let x0 = mask.x, y0 = mask.y, x1 = mask.x + mask.width, y1 = mask.y + mask.height;
  const { width: w, height: h, data } = source;

  // 1. Check whether the outer surround ring (10..24 px outside mask) is strictly uniform opaque paint/backdrop.
  const farChannels: [number[], number[], number[]] = [[], [], []];
  let farOpaque = true;
  for (let y = Math.max(0, y0 - 24); y < Math.min(h, y1 + 24); y++) {
    for (let x = Math.max(0, x0 - 24); x < Math.min(w, x1 + 24); x++) {
      const dx = x < x0 ? x0 - x : x >= x1 ? x - x1 + 1 : 0;
      const dy = y < y0 ? y0 - y : y >= y1 ? y - y1 + 1 : 0;
      const dist = Math.max(dx, dy);
      if (dist < 10 || dist > 24) continue;
      const i = (y * w + x) * 4;
      if (data[i + 3] !== 255) { farOpaque = false; break; }
      farChannels[0].push(data[i]!);
      farChannels[1].push(data[i + 1]!);
      farChannels[2].push(data[i + 2]!);
    }
    if (!farOpaque) break;
  }
  if (farOpaque && farChannels[0].length >= 64) {
    for (const ch of farChannels) ch.sort((a, b) => a - b);
    const span = Math.max(
      percentile(farChannels[0], 0.95) - percentile(farChannels[0], 0.05),
      percentile(farChannels[1], 0.95) - percentile(farChannels[1], 0.05),
      percentile(farChannels[2], 0.95) - percentile(farChannels[2], 0.05),
    );
    if (span <= 12) {
      const med: [number, number, number] = [
        percentile(farChannels[0], 0.5),
        percentile(farChannels[1], 0.5),
        percentile(farChannels[2], 0.5),
      ];
      const maxDiffAt = (x: number, y: number): number => {
        const i = (y * w + x) * 4;
        if (data[i + 3] !== 255) return 255;
        return Math.max(Math.abs(data[i]! - med[0]), Math.abs(data[i + 1]! - med[1]), Math.abs(data[i + 2]! - med[2]));
      };
      const rowWorst = (y: number, left: number, right: number) => {
        let worst = 0;
        for (let x = left; x < right; x++) worst = Math.max(worst, maxDiffAt(x, y));
        return worst;
      };
      const colWorst = (x: number, top: number, bottom: number) => {
        let worst = 0;
        for (let y = top; y < bottom; y++) worst = Math.max(worst, maxDiffAt(x, y));
        return worst;
      };
      const canStep = (current: number, next: number) =>
        current > HALO_CLEAN_TOLERANCE && current <= HALO_SURFACE_TOLERANCE && next <= HALO_SURFACE_TOLERANCE;
      for (let step = 0; step < HALO_MAX_EXPAND && y0 > STROKE_MIN_CONTEXT; step++) {
        if (!canStep(rowWorst(y0 - 1, x0, x1), rowWorst(y0 - 2, x0, x1))) break;
        y0 -= 1;
      }
      for (let step = 0; step < HALO_MAX_EXPAND && y1 < h - STROKE_MIN_CONTEXT; step++) {
        if (!canStep(rowWorst(y1, x0, x1), rowWorst(y1 + 1, x0, x1))) break;
        y1 += 1;
      }
      for (let step = 0; step < HALO_MAX_EXPAND && x0 > STROKE_MIN_CONTEXT; step++) {
        if (!canStep(colWorst(x0 - 1, y0, y1), colWorst(x0 - 2, y0, y1))) break;
        x0 -= 1;
      }
      for (let step = 0; step < HALO_MAX_EXPAND && x1 < w - STROKE_MIN_CONTEXT; step++) {
        if (!canStep(colWorst(x1, y0, y1), colWorst(x1 + 1, y0, y1))) break;
        x1 += 1;
      }
      // On a uniform corner/margin where faint specks sit within 1..10 px of the box toward an interior edge
      // (such as a follow-up cleanup box clipped flush to the image bottom), absorb contiguous faint pixels while
      // stopping clear of any product boundary (> HALO_SURFACE_TOLERANCE).
      if (y0 === mask.y && y1 === mask.y + mask.height && x0 === mask.x && x1 === mask.x + mask.width) {
        // Also check when the box touches the crop edge (image edge) and faint specks extend right above/left.
        const nearBottomEdge = y1 === h && y0 > STROKE_MIN_CONTEXT;
        if (nearBottomEdge) {
          for (let step = 0; step < HALO_MAX_EXPAND && y0 > STROKE_MIN_CONTEXT; step++) {
            const cur = rowWorst(y0 - 1, x0, x1);
            const nxt = rowWorst(y0 - 2, x0, x1);
            if (cur <= 1 || cur > HALO_SURFACE_TOLERANCE || nxt > HALO_SURFACE_TOLERANCE) break;
            y0 -= 1;
          }
        }
      }
    }
  }

  const currentBox = (): AreaEditRect => ({ x: x0, y: y0, width: x1 - x0, height: y1 - y0 });

  // 2. For coloured translucent overlays whose planner box clipped the edge of a letter stroke,
  // follow only connected high-chroma stroke pixels crossing the box perimeter (never jumping across clean background).
  let sumDr = 0, sumDg = 0, sumDb = 0, chromaCount = 0;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      const i = (y * w + x) * 4;
      if (data[i + 3] !== 255) continue;
      const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
      const mean = (r + g + b) / 3;
      const dr = r - mean, dg = g - mean, db = b - mean;
      const mag = Math.hypot(dr, dg, db);
      if (mag >= 28) {
        sumDr += dr; sumDg += dg; sumDb += db; chromaCount++;
      }
    }
  }
  if (chromaCount < 32) return currentBox();
  const norm = Math.hypot(sumDr, sumDg, sumDb);
  if (norm < 1) return currentBox();
  const ur = sumDr / norm, ug = sumDg / norm, ub = sumDb / norm;
  const isAlignedStroke = (x: number, y: number): boolean => {
    const i = (y * w + x) * 4;
    if (data[i + 3] !== 255) return false;
    const r = data[i]!, g = data[i + 1]!, b = data[i + 2]!;
    const mean = (r + g + b) / 3;
    const proj = (r - mean) * ur + (g - mean) * ug + (b - mean) * ub;
    return proj >= 22;
  };
  // Do not treat the host surface's own paint colour (e.g. a green or blue locker panel) as a clipped overlay stroke:
  // an overlay stroke's chroma direction is absent from the outer surround ring (10..24 px outside the mask).
  let outerSamples = 0, outerAligned = 0;
  for (let y = Math.max(0, y0 - 24); y < Math.min(h, y1 + 24); y++) {
    for (let x = Math.max(0, x0 - 24); x < Math.min(w, x1 + 24); x++) {
      const dx = x < x0 ? x0 - x : x >= x1 ? x - x1 + 1 : 0;
      const dy = y < y0 ? y0 - y : y >= y1 ? y - y1 + 1 : 0;
      const dist = Math.max(dx, dy);
      if (dist < 10 || dist > 24) continue;
      outerSamples++;
      if (isAlignedStroke(x, y)) outerAligned++;
    }
  }
  if (outerSamples > 0 && outerAligned / outerSamples >= 0.15) return currentBox();
  const minX = Math.min(x0, Math.max(STROKE_MIN_CONTEXT, x0 - STROKE_MAX_EXPAND));
  const minY = Math.min(y0, Math.max(STROKE_MIN_CONTEXT, y0 - STROKE_MAX_EXPAND));
  const maxX = Math.max(x1, Math.min(w - STROKE_MIN_CONTEXT, x1 + STROKE_MAX_EXPAND));
  const maxY = Math.max(y1, Math.min(h - STROKE_MIN_CONTEXT, y1 + STROKE_MAX_EXPAND));
  if (minX >= x0 && minY >= y0 && maxX <= x1 && maxY <= y1) return currentBox();

  const visited = new Uint8Array(w * h);
  const queue: number[] = [];
  const seed = (x: number, y: number) => {
    if (x < minX || x >= maxX || y < minY || y >= maxY) return;
    const idx = y * w + x;
    if (visited[idx] || !isAlignedStroke(x, y)) return;
    visited[idx] = 1;
    queue.push(idx);
  };
  // Seed only from exterior pixels immediately adjacent to an aligned stroke pixel inside the planner box.
  for (let x = x0; x < x1; x++) {
    if (y0 > minY && isAlignedStroke(x, y0)) seed(x, y0 - 1);
    if (y1 < maxY && isAlignedStroke(x, y1 - 1)) seed(x, y1);
  }
  for (let y = y0; y < y1; y++) {
    if (x0 > minX && isAlignedStroke(x0, y)) seed(x0 - 1, y);
    if (x1 < maxX && isAlignedStroke(x1 - 1, y)) seed(x1, y);
  }

  let head = 0;
  let ex0 = x0, ey0 = y0, ex1 = x1, ey1 = y1;
  while (head < queue.length) {
    const idx = queue[head++]!;
    const x = idx % w, y = (idx - x) / w;
    if (x < ex0) ex0 = x;
    if (x + 1 > ex1) ex1 = x + 1;
    if (y < ey0) ey0 = y;
    if (y + 1 > ey1) ey1 = y + 1;
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        if (dx === 0 && dy === 0) continue;
        const nx = x + dx, ny = y + dy;
        if (nx >= x0 && nx < x1 && ny >= y0 && ny < y1) continue;
        seed(nx, ny);
      }
    }
  }
  // Translucent overlays often carry a dark drop shadow offset 3–6 px from the coloured letter strokes.
  // When aligned strokes sit within 6 px of a box edge (or crossed it), reserve 6 px of drop-shadow margin
  // inside the already-granted crop so the shadow does not survive as an unmasked halo outside the tight box.
  const shadowMargin = 6;
  let nearLeft = false, nearRight = false, nearTop = false, nearBottom = false;
  for (let y = y0; y < y1; y++) {
    for (let x = x0; x < x1; x++) {
      if (x >= x0 + shadowMargin && x < x1 - shadowMargin && y >= y0 + shadowMargin && y < y1 - shadowMargin) continue;
      if (!isAlignedStroke(x, y)) continue;
      if (x < x0 + shadowMargin) nearLeft = true;
      if (x >= x1 - shadowMargin) nearRight = true;
      if (y < y0 + shadowMargin) nearTop = true;
      if (y >= y1 - shadowMargin) nearBottom = true;
    }
  }
  if (ex0 < x0 || nearLeft) x0 = Math.max(minX, Math.min(ex0, x0) - shadowMargin);
  if (ey0 < y0 || nearTop) y0 = Math.max(minY, Math.min(ey0, y0) - shadowMargin);
  if (ex1 > x1 || nearRight) x1 = Math.min(maxX, Math.max(ex1, x1) + shadowMargin);
  if (ey1 > y1 || nearBottom) y1 = Math.min(maxY, Math.max(ey1, y1) + shadowMargin);
  return { x: x0, y: y0, width: x1 - x0, height: y1 - y0 };
}

export function readGeneralImageRemovalReceipt(measurements: Readonly<Record<string, number>>): GeneralImageRemovalReceipt | null {
  const { removalMethod, overlayAlpha } = measurements;
  if (removalMethod === 1) return { method: 'clean-sample-fill', reason: 'uniform-surround' };
  if (removalMethod === 2 && overlayAlpha !== undefined && overlayAlpha >= 0.15 && overlayAlpha <= 0.85) {
    return { method: 'unmix', reason: 'fitted-opacity', opacity: overlayAlpha };
  }
  return removalMethod === 3 ? { method: 'lama', reason: 'occluded-texture' } : null;
}

export function checkedGeneralImageRemovalPatch(source: RgbaImage, output: RgbaImage, native: Size,
  window: GeneralImageRemovalWindow, receipt: GeneralImageRemovalReceipt): GeneralImageRemovalPatch | null {
  const { crop, mask } = window;
  if (!sameFrameSize(source, crop) || !sameFrameSize(output, crop) || source.data.length !== crop.width * crop.height * 4
    || output.data.length !== source.data.length) return null;
  const rgba = new Uint8Array(mask.width * mask.height * 4);
  const before = new Uint8Array(rgba.length);
  let changed = false;
  for (let y = 0; y < crop.height; y++) {
    for (let x = 0; x < crop.width; x++) {
      const index = (y * crop.width + x) * 4;
      const inside = generalImageRemovalContains(mask, x, y);
      for (let channel = 0; channel < 4; channel++) {
        if (source.data[index + channel] === output.data[index + channel]) continue;
        if (!inside || channel === 3) return null;
        changed = true;
      }
      if (inside) {
        const offset = ((y - mask.y) * mask.width + x - mask.x) * 4;
        rgba.set(output.data.subarray(index, index + 4), offset);
        before.set(source.data.subarray(index, index + 4), offset);
      }
    }
  }
  return changed ? { native, box: { ...mask, x: crop.x + mask.x, y: crop.y + mask.y }, before, rgba, receipt } : null;
}

export function applyGeneralImageRemovalPatch(source: RgbaImage, patch: Omit<GeneralImageRemovalPatch, 'receipt'>): RgbaImage {
  const { box, native, before, rgba } = patch;
  const nativeGrid = sameFrameSize(source, native);
  const scaleX = native.width / source.width, scaleY = native.height / source.height;
  const data = source.data.slice();
  const endX = box.x + box.width, endY = box.y + box.height;
  for (let y = Math.floor(box.y / scaleY); y < Math.min(source.height, Math.ceil(endY / scaleY)); y++) {
    for (let x = Math.floor(box.x / scaleX); x < Math.min(source.width, Math.ceil(endX / scaleX)); x++) {
      const to = (y * source.width + x) * 4;
      if (nativeGrid) {
        const from = ((y - box.y) * box.width + x - box.x) * 4;
        for (let channel = 0; channel < 4; channel++) {
          if (before[from + channel] !== data[to + channel]) throw new Error('The native mark patch no longer matches the photo.');
        }
        data.set(rgba.subarray(from, from + 3), to);
        continue;
      }
      // Average the edit over the preview pixel so unchanged texture inside the box keeps its original sampling.
      const left = x * scaleX, top = y * scaleY, right = left + scaleX, bottom = top + scaleY;
      for (let channel = 0; channel < 3; channel++) {
        let delta = 0;
        for (let py = Math.max(box.y, Math.floor(top)); py < Math.min(endY, Math.ceil(bottom)); py++) {
          const weightY = Math.min(bottom, py + 1) - Math.max(top, py);
          for (let px = Math.max(box.x, Math.floor(left)); px < Math.min(endX, Math.ceil(right)); px++) {
            const weightX = Math.min(right, px + 1) - Math.max(left, px);
            const from = ((py - box.y) * box.width + px - box.x) * 4 + channel;
            delta += weightX * weightY * (SRGB8_TO_LINEAR[rgba[from]!]! - SRGB8_TO_LINEAR[before[from]!]!);
          }
        }
        if (delta) data[to + channel] = encodeLinear(SRGB8_TO_LINEAR[data[to + channel]!]! + delta / (scaleX * scaleY));
      }
    }
  }
  return { width: source.width, height: source.height, data };
}
