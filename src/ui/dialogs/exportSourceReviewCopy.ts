import type { ExportSourceSummary } from '@/lib/export/exportSource';

export const EXPORT_SOURCE_REVIEW_COPY = {
  title: 'Exporting',
  changed: 'The photo changed. Choose Use Current Photo to update the preview before exporting again.',
  unavailable: 'Open or create a photo to export.',
  refresh: 'Use Current Photo',
  refreshHint: 'Update the preview to the photo as it is now, keeping your export settings',
  stopped: 'The photo changed before the next file was made. The rest were not downloaded.',
  remaining: 'The last export was made from an earlier version of the photo. Use Current Photo and export again.',
} as const;

export function exportReviewedSourceLabel(source: ExportSourceSummary): string {
  // The revision number stays in the source summary for matching; people only need the photo and layer names.
  return `“${source.documentName}”` + (source.activeLayerName ? ` · layer “${source.activeLayerName}”` : '');
}
