export const featureLoadDocumentChanged = 'The active document changed while the tool was loading.';

/**
 * The canvas busy overlay's own words. The visible pill and the assistive
 * status region say the same sentence because they call the same function,
 * and every cancellable job — not only Content-Aware Scale — gets a Cancel
 * control that names the work it stops.
 */

export const selectionLoadFailure = 'Selection could not load.';
export const selectionOutlineLoadFailure = 'The selection outline could not load.';
export const selectionRetryLabel = 'Try Again';

export const selectionOutlineBusyLabel = 'Drawing selection';

export const wandSelectionBusyLabel = 'Selecting region';

/** A slow open, named for the file so a batch says which one it is on. */
export function openingDocumentBusyLabel(title: string): string {
  return `Opening “${title}”`;
}

/** What the overlay says while a named piece of work is in flight. */
export function busyWorkAnnouncement(label: string): string {
  return label + '…';
}

/** The accessible name of the overlay's Cancel control for that work. */
export function cancelBusyWorkLabel(label: string): string {
  return 'Cancel ' + label;
}

export const isolatedImageWorkMessage = 'Working on your image. Editing is temporarily unavailable.';
