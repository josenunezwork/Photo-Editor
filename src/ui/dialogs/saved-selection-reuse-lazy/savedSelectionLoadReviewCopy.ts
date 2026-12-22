import { dimensionText, numberText } from '@/lib/shell/copyFormat';

export const SAVED_SELECTION_LOAD_REVIEW_COPY = {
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
  empty: 'Empty selection',
  none: 'No current selection',
  invertedBadge: 'Inverted',
  detailsSummary: 'Details for support',
  detailsFactsLabel: 'Selection details for support',
  slotLabel: 'Automation slot',
  slotValue: (slot: number) => `Slot ${slot.toString()}`,
  storageLabel: 'Stored mask',
  currentBoundsLabel: 'Current bounds',
  lastReviewedBoundsLabel: 'Last reviewed bounds',
  featherValue: (radius: number) => `Feather ${numberText(radius, 1)} px`,
  optionLabel: (name: string, width: number, height: number) => `${name} · ${dimensionText(width, height, '')}`,
  previewAlt: (name: string, inverted: boolean) => (inverted ? `Inverted preview of ${name}` : `Preview of ${name}`),
  retired: 'Choose Review Current Source before applying another selection.',
  refused: 'The editor is busy with something else. Finish it, then choose Review Current Source.',
  applying: 'Applying the reviewed selection…',
  unconfirmed: 'Could not confirm the selection changed. It was not retried or undone for you. Check the canvas and History before trying again.',
  unchanged: 'The selection did not change. Review it before applying again.',
  renewedFailed: 'The selection changed, but this list could not be refreshed. Choose Review Current Source before continuing.',
  bounds: (x: number, y: number, w: number, h: number) => `Bounds: ${dimensionText(w, h)} at (${x.toString()}, ${y.toString()}).`,
  boundsCompact: (x: number, y: number, w: number, h: number) => `${dimensionText(w, h)} at (${x.toString()}, ${y.toString()})`,
};

export function savedSelectionLoadOutcome(sequence: number, name: string, publishedWithError: boolean): string {
  return `Apply ${sequence.toString()}: “${name}” changed the selection.`
    + (publishedWithError ? ' Something went wrong afterward; check the canvas and History.' : '');
}
