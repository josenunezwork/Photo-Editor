import type { RgbaImage, Size } from '@/lib/marketplace/types';
import { SRGB8_TO_LINEAR, encodeLinear } from '@/lib/marketplace/color';
import type { AreaEditRect } from './areaEdit';
import { sameFrameSize } from './framing';

export const GENERAL_IMAGE_REMOVAL_GRID = 10_000;
export const GENERAL_IMAGE_REMOVAL_CONTEXT = 48;
export const GENERAL_IMAGE_REMOVAL_MAX_CROP = 512;
export const GENERAL_IMAGE_REMOVAL_PROGRAM_ID = '# gimpshop:measured-mark-removal-v1';
export const GENERAL_IMAGE_REMOVAL_SOURCE_ID = 'source';
export const GENERAL_IMAGE_REMOVAL_SOURCE_NAME = 'Native mark detail';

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
