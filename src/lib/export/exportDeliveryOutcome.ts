import { StorageFullError } from '@/lib/platform/storageFullCopy';
import { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';
import { ExportEncodeStalledError } from './exportEncodePool';
import { ExportSourceChangedError } from './exportSource';

export { EXPORT_DELIVERY_COPY } from './exportDeliveryCopy';

/** Browser handoff evidence only; a requested download does not prove a file reached disk. */
export interface ExportDeliveryOutcome {
  readonly status: 'not-requested' | 'download-requested' | 'request-unconfirmed';
  readonly fileName: string;
  readonly byteSize?: number;
  readonly reason?: string;
  readonly sourceChanged?: true;
  readonly storageFull?: true;
}

/** Created by local export checks with authored recovery text. */
export class ExportRefusal extends Error {}

/** The encoder refuses in its worker, which passes back only the sentence, so the sentence identifies it. */
export function isWebpSizeRefusal(error: unknown): error is Error {
  return error instanceof Error && error.message === EXPORT_DELIVERY_COPY.webpTooLarge;
}

export function validateExportMaxBytes(maxBytes: number | undefined): void {
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new ExportRefusal(EXPORT_DELIVERY_COPY.invalidMaximum);
  }
}

export function assertExportByteLimit(byteLength: number, maxBytes: number | undefined): void {
  if (maxBytes !== undefined && byteLength > maxBytes) {
    throw new ExportRefusal(EXPORT_DELIVERY_COPY.tooLarge(byteLength, maxBytes));
  }
}

export function exportDeliveryReason(error: unknown, status?: ExportDeliveryOutcome['status']): string {
  if (status === 'download-requested') return EXPORT_DELIVERY_COPY.publicationWarning;
  if (status === 'request-unconfirmed') return EXPORT_DELIVERY_COPY.unconfirmed;
  if (error instanceof ExportEncodeStalledError) return EXPORT_DELIVERY_COPY.stalled;
  if (error instanceof ExportRefusal || error instanceof StorageFullError || isWebpSizeRefusal(error)) return error.message;
  if (error instanceof ExportSourceChangedError) return EXPORT_DELIVERY_COPY.sourceChanged;
  return status === 'not-requested' ? EXPORT_DELIVERY_COPY.beforeDownload : EXPORT_DELIVERY_COPY.failed;
}
