import { countNoun } from '@/lib/shell/copyFormat';

export const NOTIFICATION_CENTER_COPY = {
  /** One name for the bell, its tooltip and its panel. */
  title: 'Recent notifications',
  needsYou: 'Needs you',
  earlier: 'Earlier',
  /** Read before an unread line, whose heavier type a screen reader cannot tell. */
  unread: 'New: ',
  details: 'Details',
  showDetailsLabel: (count: number) => 'Show ' + countNoun(count, 'detail'),
  repeated: (count: number) => 'Repeated ' + count.toString() + ' times',
  diagnosticsCopied: 'Diagnostic details copied.',
  diagnosticsDownloaded: 'Diagnostic details downloaded.',
  diagnosticsUnavailable: 'Diagnostic details could not be exported, and your work is unchanged. Try again.',
  /** The card that counts the notices past the ones shown. */
  more: (hidden: number) => hidden.toString() + ' more',
  liveOverflow: (hidden: number) => hidden.toString() + ' more in Recent notifications',
} as const;

/** Toasts end alike: a message that stops on a letter or digit gets its full stop; other endings stay as written. */
export function withFullStop(message: string): string {
  return /[\p{L}\p{N}]$/u.test(message) ? message + '.' : message;
}
