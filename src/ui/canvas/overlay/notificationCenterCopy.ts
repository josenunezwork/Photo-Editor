/**
 * The canvas notification overlay's user-facing sentences, following
 * `documentTabStripCopy.ts` and `toolOptionsBarCopy.ts`.
 *
 * `liveOverflow` names the durable home by the accessible name the bell's panel
 * already carries, so the line points somewhere the reader can actually go. It
 * is a fragment, not a sentence: count first, no ellipsis, and no state hue on
 * the label.
 */
export const NOTIFICATION_CENTER_COPY = {
  details: 'Details',
  repeated: (count: number) => 'Repeated ' + count.toString() + ' times',
  diagnosticsCopied: 'Diagnostic details copied.',
  diagnosticsDownloaded: 'Diagnostic details downloaded.',
  diagnosticsUnavailable: 'Diagnostic details could not be exported.',
  liveOverflow: (hidden: number) => hidden.toString() + ' more in Recent notifications',
} as const;
