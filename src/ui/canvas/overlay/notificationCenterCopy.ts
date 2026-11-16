/** The bell counts live overflow while its panel retains recent occurrences. */
export const NOTIFICATION_CENTER_COPY = {
  details: 'Details',
  repeated: (count: number) => 'Repeated ' + count.toString() + ' times',
  diagnosticsCopied: 'Diagnostic details copied.',
  diagnosticsDownloaded: 'Diagnostic details downloaded.',
  diagnosticsUnavailable: 'Diagnostic details could not be exported.',
  liveOverflow: (hidden: number) => hidden.toString() + ' more in Recent notifications',
} as const;
