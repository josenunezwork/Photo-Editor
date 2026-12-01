import { encodeLinear, SRGB8_TO_LINEAR } from '@/lib/marketplace/color';
import type { Size } from '@/lib/marketplace/types';
import { sliceDestinationRoi } from './detailTransfer';
import type { PixelRect, Raster, RgbCrop, Source } from './layerProgramTypes';

export const NATIVE_ROI_MAX_PIXELS = 1_500_000;
export const WORKER_SOURCE_CONTEXT_PAD_PX = 48;
export const NATIVE_ROI_MAX_CONTEXT_PAD_PX = 192;

export function nativeContextPadPx(nativeSize: Size, workingSize: Size, roi: PixelRect): number {
  const scale = Math.max(
    1,
    nativeSize.width / Math.max(1, workingSize.width),
    nativeSize.height / Math.max(1, workingSize.height),
  );
  const desired = Math.min(
    NATIVE_ROI_MAX_CONTEXT_PAD_PX,
    Math.max(WORKER_SOURCE_CONTEXT_PAD_PX, Math.round(WORKER_SOURCE_CONTEXT_PAD_PX * scale)),
  );
  if (desired <= WORKER_SOURCE_CONTEXT_PAD_PX) return WORKER_SOURCE_CONTEXT_PAD_PX;
  // Shrink toward the 48 px floor when a wide native mark would otherwise exceed the 1.5 MP ROI cap.
  let lo = WORKER_SOURCE_CONTEXT_PAD_PX;
  let hi = desired;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const padded = padPixelRect(roi, nativeSize, mid);
    if (padded.width * padded.height <= NATIVE_ROI_MAX_PIXELS) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

export interface NativeRoiPatch {
  readonly roi: PixelRect;
  readonly sourceSize: Size;
  readonly before: Uint8Array;
  readonly linear: Float32Array;
  readonly writes: Uint8Array;
}

export function padPixelRect(roi: PixelRect, size: Size, xPad: number, yPad = xPad): PixelRect {
  const x = Math.max(0, roi.x - xPad);
  const y = Math.max(0, roi.y - yPad);
  return {
    x, y,
    width: Math.min(size.width, roi.x + roi.width + xPad) - x,
    height: Math.min(size.height, roi.y + roi.height + yPad) - y,
  };
}

export function canExecuteNativeRoi(source: Source, raster: Size, roi: PixelRect): boolean {
  const padded = padPixelRect(roi, raster, WORKER_SOURCE_CONTEXT_PAD_PX);
  if (roi.width < 1 || roi.height < 1 || padded.width * padded.height > NATIVE_ROI_MAX_PIXELS) return false;
  // Donor search, geometric continuations and paid Sources have their own context or replay contracts.
  return ('op' in source && source.op === 'remove-mark')
    || ('inpaint' in source && source.inpaint === 'lama')
    || ('fill' in source && source.fill === 'match-ring');
}

export function retainNativeRoi(sourceSize: Size, roi: PixelRect, original: Uint8Array, after: Raster, allowed: Uint8Array): NativeRoiPatch {
  const result = after.data;
  const linear = new Float32Array(allowed.length * 3);
  const writes = new Uint8Array(allowed.length);
  for (let i = 0; i < allowed.length; i++) {
    if (!allowed[i]) continue;
    const offset = i * 4;
    if (original[offset + 3] !== result[offset + 3]) throw new Error('Native ROI changed source alpha.');
    for (let c = 0; c < 3; c++) {
      const value = result[offset + c]!;
      linear[i * 3 + c] = SRGB8_TO_LINEAR[value]!;
      if (value !== original[offset + c]) writes[i] = 255;
    }
  }
  return { roi, sourceSize: { width: sourceSize.width, height: sourceSize.height }, before: original, linear, writes };
}

export function copyNativeRoiPatch(patch: NativeRoiPatch): NativeRoiPatch {
  return { ...patch, roi: { ...patch.roi }, sourceSize: { ...patch.sourceSize },
    before: patch.before.slice(), linear: patch.linear.slice(), writes: patch.writes.slice() };
}

/** Projects the native edit's area contribution onto the existing working raster. */
export function previewNativeRoi(working: RgbCrop, patch: NativeRoiPatch, workingSize: Size, allowed: Uint8Array): RgbCrop {
  const data = working.data.slice();
  const { roi, sourceSize, before, writes, linear } = patch;
  const scaleX = sourceSize.width / workingSize.width;
  const scaleY = sourceSize.height / workingSize.height;
  const area = scaleX * scaleY;
  for (let y = 0; y < working.height; y++) {
    const top = (working.roi.y + y) * scaleY;
    const bottom = top + scaleY;
    for (let x = 0; x < working.width; x++) {
      const i = y * working.width + x;
      if (!allowed[i] || data[i * 4 + 3] === 0) continue;
      const left = (working.roi.x + x) * scaleX;
      const right = left + scaleX;
      let red = 0, green = 0, blue = 0;
      for (let sy = Math.max(roi.y, Math.floor(top)); sy < Math.min(roi.y + roi.height, Math.ceil(bottom)); sy++) {
        const weightY = Math.min(bottom, sy + 1) - Math.max(top, sy);
        for (let sx = Math.max(roi.x, Math.floor(left)); sx < Math.min(roi.x + roi.width, Math.ceil(right)); sx++) {
          const sourceIndex = (sy - roi.y) * roi.width + sx - roi.x;
          if (!writes[sourceIndex]) continue;
          const weight = weightY * (Math.min(right, sx + 1) - Math.max(left, sx)) * before[sourceIndex * 4 + 3]! / 255;
          red += weight * (linear[sourceIndex * 3]! - SRGB8_TO_LINEAR[before[sourceIndex * 4]!]!);
          green += weight * (linear[sourceIndex * 3 + 1]! - SRGB8_TO_LINEAR[before[sourceIndex * 4 + 1]!]!);
          blue += weight * (linear[sourceIndex * 3 + 2]! - SRGB8_TO_LINEAR[before[sourceIndex * 4 + 2]!]!);
        }
      }
      const opacity = data[i * 4 + 3]! / 255;
      if (red) data[i * 4] = encodeLinear(SRGB8_TO_LINEAR[data[i * 4]!]! + red / (area * opacity));
      if (green) data[i * 4 + 1] = encodeLinear(SRGB8_TO_LINEAR[data[i * 4 + 1]!]! + green / (area * opacity));
      if (blue) data[i * 4 + 2] = encodeLinear(SRGB8_TO_LINEAR[data[i * 4 + 2]!]! + blue / (area * opacity));
    }
  }
  return { ...working, data };
}

/** Reuses already-composited pixels only on the source and permission they were rendered for. */
export function replayNativeRoi(current: Raster, patch: NativeRoiPatch, permission?: Uint8Array): Raster {
  const { roi, sourceSize, before, writes, linear } = patch;
  if (current.width !== sourceSize.width || current.height !== sourceSize.height
    || permission && permission.length !== current.width * current.height) return current;
  const original = sliceDestinationRoi(current, roi);
  if (original.some((value, i) => value !== before[i])) return current;

  const data = current.data.slice();
  for (let y = 0; y < roi.height; y++) {
    for (let x = 0; x < roi.width; x++) {
      const i = y * roi.width + x;
      const pixel = (roi.y + y) * current.width + roi.x + x;
      if (!writes[i] || (permission && permission[pixel] !== 255)) continue;
      for (let c = 0; c < 3; c++) data[pixel * 4 + c] = encodeLinear(linear[i * 3 + c]!);
    }
  }
  return { ...current, data };
}
