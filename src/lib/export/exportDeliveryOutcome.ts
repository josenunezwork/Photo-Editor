import { countNoun } from '@/lib/shell/copyFormat';

/** Browser handoff evidence only; a requested download does not prove a file reached disk. */
export interface ExportDeliveryOutcome {
  readonly status: 'not-requested' | 'download-requested' | 'request-unconfirmed';
  readonly fileName: string;
  readonly byteSize?: number;
  readonly reason?: string;
  readonly sourceChanged?: true;
  readonly storageFull?: true;
}

export const EXPORT_DELIVERY_COPY = {
  failed: 'Export could not finish.',
  publicationWarning: 'The download was requested, but editor notifications could not finish.',
  invalidMaximum: 'Maximum file size must be a positive whole number of bytes within the safe integer range.',
} as const;

export function validateExportMaxBytes(maxBytes: number | undefined): void {
  if (maxBytes !== undefined && (!Number.isSafeInteger(maxBytes) || maxBytes < 1)) {
    throw new Error(EXPORT_DELIVERY_COPY.invalidMaximum);
  }
}

export function assertExportByteLimit(byteLength: number, maxBytes: number | undefined): void {
  if (maxBytes !== undefined && byteLength > maxBytes) {
    throw new Error(`Encoded file is ${countNoun(byteLength, 'byte')}; the maximum is ${countNoun(maxBytes, 'byte')}. Download was not requested. Revise the settings or limit before starting a new run.`);
  }
}

/** Error text is retained with at most eight dialog-local receipts. */
export function exportDeliveryReason(error: unknown): string {
  return (error instanceof Error ? error.message.trim() : '').slice(0, 240) || EXPORT_DELIVERY_COPY.failed;
}
