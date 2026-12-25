import { checkedRgba8BufferByteLength } from '@/lib/dimensions';

import { clipboardErrorMessage } from './clipboardText';

export const CLIPBOARD_IMAGE_DOWNSCALES = [0.75, 0.5, 0.25] as const;

export type ClipboardImageScale = 1 | (typeof CLIPBOARD_IMAGE_DOWNSCALES)[number];

/**
 * What a copy takes: the whole photo, the visible pixels in the selection, or the active layer alone. `layers` is what
 * Copy does: with no area marked the photo goes to other apps, and a paste in this one brings the chosen layers.
 */
export type ClipboardCopyScope = 'document' | 'selection' | 'active-layer' | 'layers';

export const CLIPBOARD_SELECTION_COPY = {
  action: 'Copy Selected Pixels',
  empty: 'Select an area before copying pixels.',
  changed: 'The selection changed before copying. Select the area and try again.',
  transparent: 'The selected area is transparent. Nothing was copied.',
} as const;

export const CLIPBOARD_COPY_IMAGE_COPY = {
  changed: 'The photo changed before it was copied. Copy it again.',
  failed: 'The photo could not be copied. Your document is unchanged.',
  retry: 'Try again, or select a smaller area.',
  layerCopied: 'Copied layer to clipboard.',
  layersCopied: (what: string) => `Copied ${what}. Other apps paste the whole photo.`,
  layerTransparent: 'This layer has nothing visible to copy.',
} as const;

export const CLIPBOARD_CUT_COPY = {
  empty: 'No selected pixels on the active layer.',
  changedBefore: 'The photo changed before the cut, so nothing was cut. Try again.',
  changedAfter: 'The photo changed before the cut finished. The pixels were copied but not cut.',
  notCopied: 'The pixels could not be copied, so nothing was cut.',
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
  action: 'copy-image' | 'copy-selection' | 'cut-pixels',
  scale: ClipboardImageScale,
): string {
  const lead = action === 'copy-image' ? 'Copied image to clipboard'
    : action === 'copy-selection' ? 'Copied selected pixels to clipboard' : 'Cut pixels to clipboard';
  const scaleCopy = scale === 1 ? '' : ' at ' + clipboardImageScalePercent(scale).toString() + '%';
  return lead + scaleCopy + '.';
}

/** Names a blocked clipboard as such; any other failure gets advice that can help with a large photo. */
export function clipboardCopyFailureMessage(error: unknown): string {
  const message = clipboardErrorMessage(error, CLIPBOARD_COPY_IMAGE_COPY.failed);
  return message === CLIPBOARD_COPY_IMAGE_COPY.failed ? message + ' ' + CLIPBOARD_COPY_IMAGE_COPY.retry : message;
}

/** A blank image on the clipboard would replace what was there and paste as nothing. */
export function hasVisiblePixels(data: Uint8Array): boolean {
  for (let index = 3; index < data.length; index += 4) if (data[index] !== 0) return true;
  return false;
}
