import { countNoun } from '@/lib/shell/copyFormat';

/** The bell counts live overflow while its panel retains recent occurrences. */
export const NOTIFICATION_CENTER_COPY = {
  /** One name for the bell, its tooltip and its panel. */
  title: 'Recent notifications',
  details: 'Details',
  showDetailsLabel: (count: number) => 'Show ' + countNoun(count, 'detail'),
  repeated: (count: number) => 'Repeated ' + count.toString() + ' times',
  diagnosticsCopied: 'Diagnostic details copied.',
  diagnosticsDownloaded: 'Diagnostic details downloaded.',
  diagnosticsUnavailable: 'Diagnostic details could not be exported.',
  liveOverflow: (hidden: number) => hidden.toString() + ' more in Recent notifications',
} as const;
