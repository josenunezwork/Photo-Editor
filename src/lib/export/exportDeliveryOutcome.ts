/** Browser handoff evidence only; a requested download does not prove a file reached disk. */
export interface ExportDeliveryOutcome {
  readonly status: 'not-requested' | 'download-requested' | 'request-unconfirmed';
  readonly fileName: string;
  readonly reason?: string;
  readonly sourceChanged?: true;
}

export const EXPORT_DELIVERY_COPY = {
  failed: 'Export could not finish.',
  publicationWarning: 'The download was requested, but editor notifications could not finish.',
} as const;

/** Error text is retained with at most eight dialog-local receipts. */
export function exportDeliveryReason(error: unknown): string {
  return (error instanceof Error ? error.message.trim() : '').slice(0, 240) || EXPORT_DELIVERY_COPY.failed;
}
