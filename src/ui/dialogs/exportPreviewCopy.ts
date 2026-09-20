/**
 * Copy that names the asset shown in Export for Web's live preview.
 *
 * The source fallback names its cause because source pixels and encoded bytes
 * are different artifacts. A size limit, unsupported browser display, and a
 * failed encoder require different recovery expectations.
 */

export type ExportPreviewFallbackReason = 'too-large' | 'unsupported' | 'error';

export const EXPORT_PREVIEW_ENCODED_LABEL = 'Encoded export preview';
export const EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL = 'Source preview — encoded preview is unavailable at this size';
export const EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL = 'Source preview — this format cannot be displayed by the browser';
export const EXPORT_PREVIEW_SOURCE_ERROR_LABEL = 'Source preview — encoded preview could not be prepared';

export function exportPreviewAssetLabel(
  source: 'encoded' | 'source',
  fallbackReason: ExportPreviewFallbackReason | null,
): string {
  if (source === 'encoded') {
    return EXPORT_PREVIEW_ENCODED_LABEL;
  }

  if (fallbackReason === 'too-large') {
    return EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL;
  }

  if (fallbackReason === 'unsupported') {
    return EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL;
  }

  return EXPORT_PREVIEW_SOURCE_ERROR_LABEL;
}
