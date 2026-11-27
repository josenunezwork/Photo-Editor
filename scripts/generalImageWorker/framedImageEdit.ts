import { isWholePhotoEngineRegionCoverage, measureMaskEditableFraction } from '@/lib/automation/generalImage/editScope';
import type { GeneralImageFramedServiceInput } from '@/lib/automation/generalImage/framing';
import { renderGeneralImageFrame, renderGeneralImageFrameExtension, unwarpGeneralImageFrameMask, warpGeneralImageFrameMaskOnto } from '@/lib/automation/generalImage/framingRaster';
import { decodeGeneralImagePixels, encodeGeneralImagePixels } from '@/lib/automation/generalImage/pixels';
import type { GeneralImageAsset } from '@/lib/automation/generalImage/types';

function maskAlpha(bytes: Uint8Array): Uint8Array {
  const alpha = new Uint8Array(bytes.length / 4);
  for (let i = 0; i < alpha.length; i += 1) alpha[i] = bytes[i * 4 + 3]!;
  return alpha;
}

/** Derives provider pixels from the task-bound original and limits the projected edit to its admitted permission. */
export function prepareFramedImageEdit(
  source: GeneralImageAsset,
  mask: GeneralImageAsset,
  frame: GeneralImageFramedServiceInput,
): { source: GeneralImageAsset; mask: GeneralImageAsset } | null {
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
