import type { ExportSourceSummary } from '@/lib/export/exportSource';

export const EXPORT_SOURCE_REVIEW_COPY = {
  title: 'Reviewed source',
  current: 'Preview and queued files use this source. Changes to the document require another review.',
  changed: 'The export source changed. Use Current Source to review it before exporting again.',
  unavailable: 'Open or create a document to review an export source.',
  refresh: 'Use Current Source',
  refreshHint: 'Refresh the source and preview while keeping your export settings',
  stopped: 'The source changed before the next file was captured. Remaining files were not requested.',
  remaining: 'The previous export belongs to an earlier source review. Review the current source and start a new export.',
} as const;

export function exportReviewedSourceLabel(source: ExportSourceSummary): string {
  return `“${source.documentName}” · Revision ${source.documentRevision.toString()}`
    + (source.activeLayerName ? ` · Layer “${source.activeLayerName}”` : '');
}
