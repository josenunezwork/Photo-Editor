import type { LevelsChannelState } from '@/model/AdjustmentNode';
import type { LevelsNumberField } from './levelsReviewModel';

export const LEVELS_EDITOR_COPY = {
  title: 'Edit Levels',
  description: 'Review Value, Red, Green, Blue and Alpha together. Drafts leave the document unchanged until Apply Levels; the complete map becomes one Undo edit.',
  settingsHelp: 'This is a settings review, without an image or histogram preview. The effect’s color space, strength and enabled state stay unchanged.',
  alphaHelp: 'Alpha controls transparency independently of Value: 0 is fully transparent and 1 is fully opaque. Input black and white set the transparency range; output black and white set its resulting endpoints. Value affects RGB only, after the individual color channels.',
  orderHelp: 'Use endpoints from 0 to 1 and Gamma from 0.1 to 10. Keep input black ≤ input white and output black ≤ output white. Equality is allowed; equal input endpoints skip input-range scaling. Values are never sorted or clamped by this review.',
  channel: 'Channel',
  original: 'Original',
  candidate: 'Candidate',
  summary: 'All Channel Settings',
  unchanged: 'Unchanged',
  changed: 'Changed',
  invalidChannel: 'Unfinished or invalid draft',
  invalid: 'Complete every channel with finite values in the allowed ranges and named endpoint order. Blank, crossed or unfinished values remain drafts.',
  composing: 'Finish composing text before switching channels, applying or replacing drafts.',
  longDraft: 'This draft exceeds the text limit. Use text Undo, shorten it, or explicitly reset the channel; Escape has kept the text intact.',
  restore: 'Restore Original',
  reset: 'Reset Channel',
  apply: 'Apply Levels',
  cancel: 'Cancel',
  close: 'Close',
  unavailable: 'Close this review and open a fresh visit to edit again.',
  fields: { lowInput: 'Input black', highInput: 'Input white', gamma: 'Gamma', lowOutput: 'Output black', highOutput: 'Output white' } satisfies Record<LevelsNumberField, string>,
  clamps: { clampInput: 'Clamp input', clampOutput: 'Clamp output' },
  fieldLabel: (channel: string, field: string) => channel + ' ' + field.toLowerCase(),
  resetLabel: (channel: string) => 'Reset Channel: ' + channel,
  summaryValues: (value: LevelsChannelState) => 'Input ' + value.lowInput + ' / ' + value.highInput + '; Gamma ' + value.gamma
    + '; Output ' + value.lowOutput + ' / ' + value.highOutput + '; Clamp input ' + (value.clampInput ? 'on' : 'off')
    + '; Clamp output ' + (value.clampOutput ? 'on' : 'off'),
} as const;
