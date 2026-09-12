export const contentAwareScaleDocumentChangedMessage = 'The active document changed before Content-Aware Scale could begin.';
export const contentAwareScalePublicationFailedMessage = 'Could not confirm Content-Aware Scale.';
export const contentAwareScaleBusyLabel = 'Content-Aware Scale';
export const contentAwareScaleCancelledMessage = 'Content-Aware Scale was cancelled.';
export const contentAwareScaleAlreadyRunningMessage = 'Another content-aware or whole-layer operation is already running.';
export const contentAwareScaleStaleMessage = 'The active document changed while Content-Aware Scale was running.';
export const contentAwareScaleCancelLabel = 'Cancel';

export function contentAwareScaleSuccessMessage(width: number, height: number): string {
  return `Content-aware scaled to ${width} x ${height}px.`;
}
