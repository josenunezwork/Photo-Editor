import { countNoun } from '@/lib/shell/copyFormat';

export const REUSE_REVIEW_COPY = {
  title: 'Use Settings From',
  description: 'Choose a compatible effect in this document, compare its stored settings and select the parameters to reuse. Apply changes the destination through one adjustment and one ordinary Undo edit.',
  preservation: 'The source, effect opacity, enabled state and unselected settings stay unchanged. This comparison has no separate image preview.',
  destination: (destination: string) => 'Destination: ' + destination,
  source: (effect: string, layer: string, position: number, layerPosition: number) => effect + ' on “' + layer + '”, layer position ' + layerPosition + ', stack position ' + position,
  sources: 'Compatible Sources',
  search: 'Find sources by layer or stack position',
  empty: 'No compatible sources match. Sources require the same effect type and supported finite stored settings.',
  unsupported: 'The destination has unsupported or malformed stored settings. Close this review and use its existing editor.',
  current: 'Current',
  from: 'Source',
  result: 'Result',
  comparison: 'Parameter Comparison',
  reuse: (label: string) => 'Reuse ' + label,
  array: 'Range Values',
  balanceRanges: ['Shadows', 'Midtones', 'Highlights'],
  yes: 'On',
  no: 'Off',
  kept: 'Retained',
  appliedField: 'Reused',
  previous: 'Previous Sources',
  next: 'Next Sources',
  page: (page: number, total: number) => 'Page ' + (page + 1) + ' · ' + countNoun(total, 'compatible source'),
  selected: (count: number) => countNoun(count, 'changed parameter') + ' selected',
  apply: 'Apply Settings',
  applyTo: (destination: string) => 'Apply Settings to ' + destination,
  close: 'Close',
  cancel: 'Cancel',
  longDraft: 'This search exceeds the text limit. Use text Undo or shorten it.',
  composing: 'Finish composing the search before choosing or applying settings.',
  stale: 'This source is no longer available. Close the review and choose again from Properties.',
} as const;

export function reuseValueText(value: number | string | boolean): string {
  return typeof value === 'boolean' ? (value ? REUSE_REVIEW_COPY.yes : REUSE_REVIEW_COPY.no)
    : typeof value === 'number' && Object.is(value, -0) ? '−0' : String(value);
}
