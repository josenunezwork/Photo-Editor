import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const EXPORT_WIDTH_SET_COPY = {
  title: 'Prepare Width Set',
  description: 'Enter pixel widths in delivery order, separated by commas or newlines. Review the complete replacement before applying it.',
  widths: 'Pixel widths',
  placeholder: '320, 640, 960, 1280',
  limits: 'Use 1–8 whole pixel widths and at most 256 characters. Unattainable widths are refused; native scale precision stays unchanged.',
  review: 'Review Width Set',
  replace: 'Replace Size Queue',
  cancel: 'Cancel Width Set',
  return: 'Return to Size Editing',
  candidates: 'Proposed Sizes',
  previousCandidates: 'Previously Reviewed Sizes',
  displaced: 'Sizes Being Replaced',
  suffix: 'Suffix',
  noSuffix: 'No custom suffix',
  requested: 'Requested width',
  result: 'Native result',
  scale: 'Scale',
  filename: 'Full filename',
  queueOnly: 'Replace Size Queue changes export settings only. Export is a separate gesture. Saved presets store relative scales, so they do not retain fixed pixel widths.',
  receipts: 'Earlier download receipts remain historical. Changed settings can require a new run; use the existing Restart All controls after reviewing them.',
  comparison: 'Replacing the queue changes the active size and retires its held encoding comparison.',
  parse: 'Enter 1–8 positive integer widths separated only by commas or newlines.',
  textLimit: 'The width text exceeds 256 characters. Shorten it before reviewing.',
  nameLimit: 'A full filename exceeds the 320-character review limit. Shorten the export filename before preparing a width set.',
  invalidName: 'The export filename is blank or would change during native filename cleanup. Choose a filename that needs no cleanup before preparing a width set.',
  invalidQueue: 'The current queue cannot be reviewed exactly. Return to ordinary size editing before preparing a width set.',
  stale: 'The reviewed export source, dimensions, queue, filename or format changed. This review is retired. Return to size editing and prepare a fresh set.',
  refused: 'The replacement was not committed. Return to size editing and prepare a fresh set.',
  unconfirmed: 'The exact replacement could not be confirmed. Inspect the current size queue before preparing another set.',
  pending: 'Waiting for the exact size queue replacement to commit…',
  changedAfterApply: 'The queue changed after this replacement. The applied outcome below describes the earlier replacement.',
  ready: 'Review the proposed filenames and displaced sizes, then explicitly replace the complete queue.',
  draft: 'The widths have changed. Review the complete set again before replacing the queue.',
  invalid: 'The complete set is refused. Correct the widths and review again; no sizes have been substituted or omitted.',
  widthLimit: 'This requested width exceeds the native maximum dimension.',
} as const;

export function exportWidthSetRequested(width: number): string {
  return width.toString() + ' px';
}

export function exportWidthSetUnattainable(width: number, height: number): string {
  return 'This width is unattainable at native scale precision. The native result is ' + dimensionText(width, height) + '.';
}

export function exportWidthSetApplied(count: number): string {
  return 'Replaced the size queue with ' + countNoun(count, 'reviewed size') + '. Export remains a separate gesture.';
}
