/**
 * Copy for summarizeProjectExport's first retained failure. Only known producer
 * sentences select specific display copy; arbitrary reasons stay in the export
 * record so exception details do not enter the notification.
 */
import { shortenName } from '@/lib/shell/copyFormat';

const BATCH_EXPORT_FAILURE_COPY = {
  permissionDenied: 'Permission to read the file was denied.',
  unreadablePixels: 'The document’s pixels could not be read.',
  unconfirmed: 'The export request could not be confirmed. Check this document and browser downloads before trying again.',
  untitled: 'Untitled',
} as const;

export function batchExportFirstFailureDetail(title: string, reason: string): string {
  const titleText = shortenName(title.trim() || BATCH_EXPORT_FAILURE_COPY.untitled);
  const detail = reason === BATCH_EXPORT_FAILURE_COPY.permissionDenied
    ? BATCH_EXPORT_FAILURE_COPY.permissionDenied
    : reason === BATCH_EXPORT_FAILURE_COPY.unreadablePixels
      ? BATCH_EXPORT_FAILURE_COPY.unreadablePixels
      : BATCH_EXPORT_FAILURE_COPY.unconfirmed;

  return `First failure: “${titleText}”. ${detail}`;
}

export const PROJECT_EXPORT_DELIVERY_COPY = {
  unreadable: BATCH_EXPORT_FAILURE_COPY.unreadablePixels,
  failed: 'Export failed.',
  stopped: 'Export was stopped before this photo was saved.',
  zipStopped: 'Export was stopped before the ZIP download started.',
} as const;
