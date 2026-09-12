export const contentAwareScaleDocumentChangedMessage = 'The active document changed before Content-Aware Scale could begin.';
export const contentAwareScalePublicationFailedMessage = 'Could not confirm Content-Aware Scale.';
export const contentAwareScaleBusyLabel = 'Content-Aware Scale';
export const contentAwareScaleCancelledMessage = 'Content-Aware Scale was cancelled.';
export const contentAwareScaleAlreadyRunningMessage = 'Another content-aware or whole-layer operation is already running.';
export const contentAwareScaleStaleMessage = 'The active document changed, so Content-Aware Scale was cancelled.';
export const contentAwareScaleCancelLabel = 'Cancel Content-Aware Scale';
export const contentAwareScaleCancelButtonText = 'Cancel';

export function contentAwareScaleSuccessMessage(width: number, height: number): string {
  return `Content-Aware Scale resized the image to ${width} × ${height} px.`;
}
