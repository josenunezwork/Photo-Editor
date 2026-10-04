import { countNoun } from '@/lib/shell/copyFormat';
import type { ExportDeliveryReceiptCounts } from './exportDeliveryReceiptModel';

export const EXPORT_DELIVERY_RECEIPT_OWNER_COPY = {
  title: 'Last Delivery',
  review: 'Review Last Delivery…',
  retryReview: 'Try Loading Delivery Details Again…',
  clear: 'Clear Last Delivery',
  empty: 'No delivery report is retained in this Export session.',
  historical: 'This is a historical delivery plan. It does not establish which files reached disk or correspond to the current photo. Recovery controls belong only to the original live export visit.',
  lifetime: 'Only the latest settled plan is retained, until replacement, clearing, or the Export workspace is unloaded. Nothing is saved to browser storage.',
  loading: 'Loading historical delivery details…',
  failed: 'Delivery details could not load. The retained summary and native download outcomes are unchanged. Try loading details again when available.',
  unavailable: 'Detailed metadata could not be retained. These counts describe the latest settled plan; no older report is substituted.',
  oversized: 'Detailed metadata exceeds this report’s retention limit. These counts describe the latest settled plan; no older report is substituted.',
  done: 'Done',
  doneHint: 'Return to editing with the last delivery report retained',
  configure: 'Configure New Delivery',
  configureHint: 'End this live recovery plan and keep the current settings as a new draft. No encoding or downloads start until you export again.',
  duplicateHint: 'This plan includes requested or previously unconfirmed downloads. A new delivery can download those files again; check browser downloads first.',
} as const;

export const exportDeliveryReceiptSummary = (counts: ExportDeliveryReceiptCounts) =>
  countNoun(counts.requested, 'requested download') + ' · ' + countNoun(counts.unconfirmed, 'unconfirmed request')
    + ' · ' + countNoun(counts.notRequested, 'file not requested', 'files not requested');
export const exportDeliveryReceiptOmissions = (counts: ExportDeliveryReceiptCounts) =>
  countNoun(counts.omitted, 'omitted file') + ' · ' + countNoun(counts.earlierUnconfirmed, 'file with earlier uncertainty', 'files with earlier uncertainty')
    + '. These counts can overlap the delivery statuses.';
