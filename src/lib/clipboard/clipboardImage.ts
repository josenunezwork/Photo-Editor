import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

export const CLIPBOARD_IMAGE_DOWNSCALES = [0.75, 0.5, 0.25] as const;

export type ClipboardImageScale = 1 | (typeof CLIPBOARD_IMAGE_DOWNSCALES)[number];

export const CLIPBOARD_SELECTION_COPY = {
  action: 'Copy selected pixels',
  copied: 'Copied selected pixels to clipboard.',
  empty: 'Select an area before copying pixels.',
  changed: 'The selection changed before copying. Select the area and try again.',
} as const;

export interface ClipboardImageTargetDimensions {
  height: number;
  scale: ClipboardImageScale;
  width: number;
}

export function normalizeClipboardImageScale(scale: number | undefined): ClipboardImageScale {
  if (scale === 0.75 || scale === 0.5 || scale === 0.25) {
    return scale;
  }

  return 1;
}

export function clipboardImageScalePercent(scale: ClipboardImageScale): number {
  return Math.round(scale * 100);
}

/**
 * Validates the exact rounded clipboard target before encoding. Independent
 * full-source readback and encoder safety limits still apply, as recorded in
 * the IMP14 D2 deviation.
 */
export function checkedClipboardImageTargetDimensions(
  sourceWidth: number,
  sourceHeight: number,
  requestedScale?: number,
): ClipboardImageTargetDimensions {
  const scale = normalizeClipboardImageScale(requestedScale);
  const width = Math.max(1, Math.round(sourceWidth * scale));
  const height = Math.max(1, Math.round(sourceHeight * scale));
  checkedRgba8BufferByteLength(width, height, 'Copy image');

  return { height, scale, width };
}

export function clipboardImageSuccessMessage(
  action: 'copy-image' | 'cut-pixels',
  scale: ClipboardImageScale,
): string {
  const lead = action === 'copy-image' ? 'Copied image to clipboard' : 'Cut pixels to clipboard';
  const scaleCopy = scale === 1 ? '' : ' at ' + clipboardImageScalePercent(scale).toString() + '%';
  return lead + scaleCopy + '.';
}
