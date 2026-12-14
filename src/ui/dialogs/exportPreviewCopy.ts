/**
 * Copy that names the asset shown in Export for Web's live preview.
 *
 * The source fallback names its cause because source pixels and encoded bytes
 * are different artifacts. A size limit, unsupported browser display, and a
 * failed encoder require different recovery expectations.
 */

export type ExportPreviewFallbackReason = 'too-large' | 'unsupported' | 'error';

export const EXPORT_PREVIEW_LOADING_LABEL = 'Rendering preview…';
export const EXPORT_PREVIEW_IDLE_LABEL = 'Waiting for preview…';
export const EXPORT_PREVIEW_ENCODED_LABEL = 'Preview';
export const EXPORT_PREVIEW_FILE_SIZE_LABEL = 'File size';
export const EXPORT_PREVIEW_SOURCE_TOO_LARGE_LABEL = 'Source preview — encoded preview is unavailable at this size';
export const EXPORT_PREVIEW_SOURCE_UNSUPPORTED_LABEL = 'Source preview — this format cannot be displayed by the browser';
export const EXPORT_PREVIEW_SOURCE_ERROR_LABEL = 'Source preview — encoded preview could not be prepared';
export const EXPORT_FORMAT_TOOLTIP = 'Choose the export format';

export const EXPORT_AVIF_PENDING_COPY = {
  previewLabel: 'Checking AVIF support…',
  measurementNote: 'Encoded size is unavailable while AVIF support is checked.',
  formatNote: 'Checking AVIF support… You can choose another format.',
  actionReason: 'AVIF support is being checked',
};

export function exportAvifPendingActionLabel(label: string): string {
  return label + ' — ' + EXPORT_AVIF_PENDING_COPY.actionReason;
}

export function exportPreviewAssetLabel(
  source: 'encoded' | 'source',
  fallbackReason: ExportPreviewFallbackReason | null,
  status: 'idle' | 'loading' | 'ready' | 'error' = 'ready',
): string {
  if (status === 'loading') return EXPORT_PREVIEW_LOADING_LABEL;
  if (status === 'idle') return EXPORT_PREVIEW_IDLE_LABEL;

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
