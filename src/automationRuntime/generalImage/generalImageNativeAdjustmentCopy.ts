import { countNoun } from '@/lib/shell/copyFormat';
export const GENERAL_IMAGE_NATIVE_ADJUSTMENT_COPY = {
  unavailable: 'This editable adjustment step is unavailable for the current source and retained resources.',
  stale: 'The source, selected working result, or task direction changed before the editable step finished.',
  footprint: 'The exact footprint used for the accepted result is no longer available. No new mask was inferred.',
  protection: 'The staged editable result changed pixels outside its admitted footprint or original permission, or changed original transparency.',
  capacity: 'The ordered adjustments do not fit the remaining local-work allowance.',
  cleanup: 'The previous editable stage could not be released.',
  noChange: 'The ordered adjustments made no new pixel changes to their actual input.',
  failed: 'The ordered adjustments could not be staged as an editable result.',
  dispatch: (count: number) => `Staging ${countNoun(count, 'ordered adjustment')}; this uses ${countNoun(count, 'local-work slot')}.`,
  summary: (count: number) => `${countNoun(count, 'ordered adjustment')} staged as one editable candidate.`,
} as const;
