import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportDeliveryReceiptCounts } from './exportDeliveryReceiptModel';

export const EXPORT_DELIVERY_RECEIPT_OWNER_COPY = {
  title: 'Last Export',
  review: 'Show Last Export…',
  retryReview: 'Try Showing Details Again…',
  clear: 'Clear Last Export',
  empty: 'Nothing exported yet in this session.',
  historical: 'This is a record of the last export. It can’t check whether the files are still in your Downloads folder.',
  lifetime: 'Kept until you close Export.',
  loading: 'Loading details…',
  failed: 'The details couldn’t load. The summary above is still correct. Try again in a moment.',
  unavailable: 'The file-by-file details weren’t kept. The counts above still describe your last export.',
  oversized: 'The file-by-file details were too large to keep. The counts above still describe your last export.',
  done: 'Done',
  doneHint: 'Return to editing and keep the record of the last export',
  configure: 'Set Up a New Export',
  exportAgain: 'Export Again',
  configureHint: 'Finish with this export and keep the current settings for a new one. Nothing is saved or downloaded until you export again.',
  duplicateHint: 'Some files were sent to Downloads or may have been. Exporting again can download them twice, so check your Downloads folder first.',
} as const;

export const exportDeliveryReceiptSummary = (counts: ExportDeliveryReceiptCounts) =>
  countNoun(counts.requested, 'file sent to Downloads', 'files sent to Downloads') + ' · ' + countNoun(counts.unconfirmed, 'file not sure to have downloaded', 'files not sure to have downloaded')
    + ' · ' + countNoun(counts.notRequested, 'file not sent', 'files not sent');
export const exportDeliveryReceiptOmissions = (counts: ExportDeliveryReceiptCounts) =>
  countNoun(counts.omitted, 'file you skipped', 'files you skipped') + ' · ' + countNoun(counts.earlierUnconfirmed, 'file that was unsure earlier', 'files that were unsure earlier')
    + '. These can overlap the counts above.';
