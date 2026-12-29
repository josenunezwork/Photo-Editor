/**
 * Copy for summarizeProjectExport's first retained failure. Only closed authored
 * refusals and known producer sentences pass into user-facing copy; arbitrary
 * exceptions stay out of the UI and fall back to destination-honest wording.
 */
import { shortenName } from '@/lib/shell/copyFormat';

export type BatchExportDeliveryTarget = 'folder' | 'zip';

/**
 * Closed authored failure reason raised by batch export producers (delivery,
 * decode, source read). Only instances of `BatchExportRefusal` (plus
 * `StorageFullError` and known delivery sentences) pass through verbatim into
 * export status and per-photo result copy.
 */
export class BatchExportRefusal extends Error {
  readonly authored = true as const;
  readonly fatalDestination?: true;
  /** True when the photo was left alone by the person's own "Skip it" choice, not a fault. */
  readonly skippedExisting?: true;
  constructor(message: string, options?: ErrorOptions & { readonly fatalDestination?: true; readonly skippedExisting?: true }) {
    super(message, options);
    this.name = 'BatchExportRefusal';
    if (options?.fatalDestination) this.fatalDestination = true;
    if (options?.skippedExisting) this.skippedExisting = true;
  }
}

export const BATCH_EXPORT_FAILURE_COPY = {
  permissionDenied: 'Permission to read the file was denied.',
  folderPermissionDenied: 'Permission to write to that folder was denied. Choose the folder again or download a ZIP.',
  folderNotFound: 'The chosen folder could not be found. Choose the folder again or download a ZIP.',
  unreadablePixels: 'The photo could not be read.',
  unconfirmed: 'The export request could not be confirmed. Check this document and browser downloads before trying again.',
  unconfirmedFolder: 'The export request could not be confirmed. Check the chosen folder before trying again.',
  unconfirmedZip: 'The ZIP was not saved. Try again.',
  untitled: 'Untitled',
} as const;

export const PROJECT_EXPORT_DELIVERY_COPY = {
  unreadable: BATCH_EXPORT_FAILURE_COPY.unreadablePixels,
  failed: 'Export failed.',
  stopped: 'Export was stopped before this photo was saved.',
  zipStopped: 'Export was stopped before the ZIP download started.',
} as const;

const ADMITTED_REASONS: ReadonlySet<string> = new Set([
  BATCH_EXPORT_FAILURE_COPY.permissionDenied,
  BATCH_EXPORT_FAILURE_COPY.folderPermissionDenied,
  BATCH_EXPORT_FAILURE_COPY.folderNotFound,
  BATCH_EXPORT_FAILURE_COPY.unreadablePixels,
  PROJECT_EXPORT_DELIVERY_COPY.failed,
  PROJECT_EXPORT_DELIVERY_COPY.stopped,
  PROJECT_EXPORT_DELIVERY_COPY.zipStopped,
]);

export function batchExportUnconfirmedReason(delivery?: BatchExportDeliveryTarget): string {
  if (delivery === 'folder') return BATCH_EXPORT_FAILURE_COPY.unconfirmedFolder;
  if (delivery === 'zip') return BATCH_EXPORT_FAILURE_COPY.unconfirmedZip;
  return BATCH_EXPORT_FAILURE_COPY.unconfirmed;
}

export function isAdmittedBatchExportReason(
  reason: string,
  options?: { readonly storageFull?: boolean; readonly authored?: boolean },
): boolean {
  return Boolean(options?.storageFull || options?.authored || ADMITTED_REASONS.has(reason));
}

export function batchExportFirstFailureDetail(
  title: string,
  reason: string,
  storageFull = false,
  delivery?: BatchExportDeliveryTarget,
  authored = false,
): string {
  const titleText = shortenName(title.trim() || BATCH_EXPORT_FAILURE_COPY.untitled);
  const detail = isAdmittedBatchExportReason(reason, { storageFull, authored })
    ? reason
    : batchExportUnconfirmedReason(delivery);

  // The reason continues the sentence after the colon, so its capital drops unless it starts a name ("PNG", "ZIP").
  const tail = /^[A-Z](?:[a-z]|\s)/u.test(detail) ? detail.charAt(0).toLowerCase() + detail.slice(1) : detail;
  // A reason that already says the photo is unchanged (storage full) is not told so twice.
  // An unconfirmed request may have saved the file, so its lead must not say it did not.
  const unconfirmed = detail === BATCH_EXPORT_FAILURE_COPY.unconfirmed || detail === BATCH_EXPORT_FAILURE_COPY.unconfirmedFolder;
  const lead = unconfirmed ? 'may not have been exported' : 'was not exported';
  return `“${titleText}” ${lead}: ${tail}${/\bunchanged\b/.test(detail) ? '' : ' Your photos are unchanged.'}`;
}
