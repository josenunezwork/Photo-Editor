export const contentAwareScaleDocumentChangedMessage = 'The photo changed before Content-Aware Scale could start, so it was not applied. Try again.';
export const contentAwareScalePublicationFailedMessage = 'Could not confirm Content-Aware Scale. Check the photo and History before trying again.';
export const contentAwareScaleBusyLabel = 'Content-Aware Scale';
export const contentAwareScaleCancelledMessage = 'Content-Aware Scale was cancelled.';
export const contentAwareScaleAlreadyRunningMessage = 'Another edit is still running. Wait for it to finish, then try again.';
export const contentAwareScaleStaleMessage = 'The photo changed, so Content-Aware Scale was cancelled. Try again.';
export const contentAwareScaleCancelLabel = 'Cancel Content-Aware Scale';
export const contentAwareScaleCancelButtonText = 'Cancel';

export function contentAwareScaleSuccessMessage(width: number, height: number): string {
  return `Content-Aware Scale resized the image to ${width} × ${height} px.`;
}
