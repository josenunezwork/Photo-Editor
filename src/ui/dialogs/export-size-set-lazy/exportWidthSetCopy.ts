import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const EXPORT_WIDTH_SET_COPY = {
  title: 'Prepare Widths',
  description: 'Widths by comma or new line.',
  widths: 'Pixel widths',
  placeholder: '320, 640, 960, 1280',
  limits: 'Up to 8 widths.',
  review: 'Check Widths',
  replace: 'Replace Size List',
  cancel: 'Cancel',
  return: 'Back to Sizes',
  candidates: 'Proposed Sizes',
  previousCandidates: 'Previously Reviewed Sizes',
  newSizes: 'New Sizes',
  displaced: 'Sizes Being Replaced',
  suffix: 'Suffix',
  noSuffix: 'No custom suffix',
  requested: 'Requested width',
  result: 'Actual size',
  scale: 'Scale',
  filename: 'Full filename',
  queueOnly: 'Only the size list changes; earlier exports stay as they are, and nothing exports until you choose Export.',
  parse: 'Enter 1 to 8 whole widths, separated by commas or new lines.',
  textLimit: 'The width text exceeds 256 characters. Shorten it and try again.',
  nameLimit: 'A file name is too long. Shorten the export file name first.',
  invalidName: 'Choose a file name without special characters first.',
  invalidQueue: "These sizes can't be checked here. Go back and edit the sizes directly.",
  stale: 'Export settings changed. Go back and prepare the sizes again.',
  refused: 'The sizes were not replaced. Go back and prepare them again.',
  unconfirmed: "We couldn't confirm the change. Check the current size list before trying again.",
  pending: 'Updating sizes…',
  changedAfterApply: 'The size list changed after this. The result below describes the earlier change.',
  ready: 'Ready to replace the size list.',
  draft: 'The widths changed. Check them again before replacing the size list.',
  invalid: "Some widths can't be used. Fix them and check again; nothing was changed.",
  widthLimit: 'This width is larger than the maximum size.',
} as const;

export function exportWidthSetChangesSummary(beforeCount: number, afterCount: number): string {
  return 'Old → new sizes (' + beforeCount.toString() + ' → ' + afterCount.toString() + ')';
}

export function exportWidthSetRequested(width: number): string {
  return width.toString() + ' px';
}

export function exportWidthSetUnattainable(width: number, height: number): string {
  return 'This width can\'t be hit exactly; you\'ll get ' + dimensionText(width, height) + '.';
}

/** Names the first entry the parser refused, so a long list does not have to be searched by eye. */
export function exportWidthSetBadEntry(entry: string): string {
  return (entry ? '“' + entry + '” is not a whole width. ' : 'One entry is empty. ') + EXPORT_WIDTH_SET_COPY.parse;
}

export function exportWidthSetTooMany(count: number): string {
  return 'That is ' + countNoun(count, 'width') + '; enter up to 8.';
}

/** A note, not an error: enlarging is allowed, but the person should know the photo is smaller. */
export function exportWidthSetUpscale(photoWidth: number, percent: number): string {
  return 'Wider than the photo (' + photoWidth.toString() + ' px), so it is enlarged to ' + percent.toString() + '% and may look soft.';
}

export function exportWidthSetApplied(count: number): string {
  return 'Replaced the size list with ' + countNoun(count, 'size') + '. Nothing exports until you choose Export.';
}
