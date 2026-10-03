import { dimensionText } from '@/lib/shell/copyFormat';

export const SAVED_SELECTION_LOAD_REVIEW_COPY = {
  description: 'Combine stored selections one at a time. Each applied change has its own Undo step. Done keeps the changes.',
  source: 'Source',
  sourceLabel: 'Stored selection',
  combine: 'Combine',
  combineLabel: 'Stored selection combine mode',
  invert: 'Invert the stored selection before combining',
  apply: 'Apply to Selection',
  review: 'Review Current Source',
  current: 'Current selection',
  lastReviewed: 'Last reviewed selection',
  latestApply: 'Latest Apply',
  empty: 'The current selection is empty.',
  none: 'There is no current selection.',
  retired: 'This decision has ended. Review the current source explicitly before applying another selection.',
  refused: 'The current source cannot be reviewed while another document operation or presentation is active.',
  applying: 'Applying the reviewed selection…',
  unconfirmed: 'Publication could not be confirmed. No automatic retry or Undo was performed.',
  unchanged: 'No selection change was confirmed. Review the current source before applying again.',
  renewedFailed: 'The selection change was confirmed, but a fresh Load Selection request could not be confirmed. Review the current source before continuing.',
  bounds: (x: number, y: number, w: number, h: number) => `Bounds: ${dimensionText(w, h)} at (${x.toString()}, ${y.toString()}).`,
};

export function savedSelectionLoadOutcome(sequence: number, name: string, publishedWithError: boolean): string {
  return `Apply ${sequence.toString()}: “${name}” changed the selection. Each Apply is a separate Undo step.`
    + (publishedWithError ? ' The action also reported an error.' : '');
}
