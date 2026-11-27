import { isWholePhotoEngineRegionCoverage, measureMaskEditableFraction } from '@/lib/automation/generalImage/editScope';
import type { GeneralImageFramedServiceInput } from '@/lib/automation/generalImage/framing';
import { generalImageFrameExtensionMask, renderGeneralImageFrame, renderGeneralImageFrameExtension, unwarpGeneralImageFrameMask, warpGeneralImageFrameMaskOnto } from '@/lib/automation/generalImage/framingRaster';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';
import { GEMINI_PASTE_FEATHER_PIXELS } from './geminiFrameMapping';

function maskAlpha(bytes: Uint8Array): Uint8Array {
  const alpha = new Uint8Array(bytes.length / 4);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = bytes[i * 4 + 3]!;
  return alpha;
}

/** Give the provider's inward feather real edge colours wherever it would blend into empty canvas. */
function seedExtensionFeather(
  raster: Uint8Array,
  mask: Uint8Array,
  transform: GeneralImageFramedServiceInput['transform'],
): void {
  if (transform.rotation !== 0) return;
  const { width, height } = transform.output;
  const exterior = generalImageFrameExtensionMask(transform);
  let left = width, right = -1, top = height, bottom = -1;
  for (let i = 0; i < exterior.length; i += 1) {
    if (exterior[i]) continue;
    const x = i % width, y = Math.floor(i / width);
    left = Math.min(left, x);
    right = Math.max(right, x);
    top = Math.min(top, y);
    bottom = Math.max(bottom, y);
  }
  if (right < left) return;
  for (let y = Math.max(0, top - GEMINI_PASTE_FEATHER_PIXELS); y < Math.min(height, bottom + GEMINI_PASTE_FEATHER_PIXELS + 1); y += 1) {
    const sourceY = Math.max(top, Math.min(bottom, y));
    for (let x = Math.max(0, left - GEMINI_PASTE_FEATHER_PIXELS); x < Math.min(width, right + GEMINI_PASTE_FEATHER_PIXELS + 1); x += 1) {
      const index = y * width + x, offset = index * 4;
      if (!exterior[index] || !mask[offset + 3]) continue;
      const sourceX = Math.max(left, Math.min(right, x));
      const from = (sourceY * width + sourceX) * 4;
      if (!raster[from + 3]) continue;
      raster.copyWithin(offset, from, from + 3);
    }
  }
}

/** Derives provider pixels from the task-bound original and limits the projected edit to its admitted permission. */
export function prepareFramedImageEdit(
  source: GeneralImageAsset,
  mask: GeneralImageAsset,
  frame: GeneralImageFramedServiceInput,
): { source: GeneralImageAsset; mask: GeneralImageAsset } | null {
  // Providers restore transparent input pixels after generation, so an empty strip cannot retain the result.
  if (frame.expandsCanvas && frame.padding === null) return null;
  const sourceBytes = decodeGeneralImagePixels(source);
  const maskBytes = decodeGeneralImagePixels(mask);
  const permission = frame.permission && decodeGeneralImagePixels(frame.permission);
  if (!sourceBytes || !maskBytes || (frame.permission && !permission)) return null;
  const { transform } = frame;
  const { width, height } = transform.output;
  if (permission) {
    const projected = warpGeneralImageFrameMaskOnto(maskAlpha(permission), transform, source, transform.output);
    for (let i = 0; i < projected.length; i += 1) {
      const offset = i * 4 + 3;
      maskBytes[offset] = Math.min(maskBytes[offset]!, projected[i]!);
    }
  }
  if (!maskBytes.some((value, index) => index % 4 === 3 && value > 0)) return null;
  const raster = { width: source.width, height: source.height, data: sourceBytes };
  const rendered = frame.expandsCanvas
    ? renderGeneralImageFrameExtension(raster, transform.output, transform, frame.padding)
    : renderGeneralImageFrame(raster, transform.output, transform, null, undefined, frame.padding ?? undefined);
  if (frame.expandsCanvas && frame.padding) seedExtensionFeather(rendered, maskBytes, transform);
  const pixels = encodeGeneralImagePixels(width, height, rendered);
  const maskPixels = encodeGeneralImagePixels(width, height, maskBytes);
  return pixels && maskPixels ? { source: { ...source, ...pixels }, mask: { ...mask, ...maskPixels } } : null;
}

/** Padding or cropping cannot dilute whole-photo coverage on the admitted grid. */
export function framedMaskCoversOriginal(mask: GeneralImageAsset, frame: GeneralImageFramedServiceInput): boolean {
  const bytes = decodeGeneralImagePixels(mask);
  if (!bytes) return true;
  const original = unwarpGeneralImageFrameMask(maskAlpha(bytes), frame.transform);
  return isWholePhotoEngineRegionCoverage(measureMaskEditableFraction(original, original.length));
}
