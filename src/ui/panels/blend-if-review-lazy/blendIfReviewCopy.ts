import type { BlendIfBand } from '@/lib/shell/blendIfMeta';
import type { BlendIfRange } from '@/model/Layer';

export const BLEND_IF_EDITOR_COPY = {
  title: 'Edit Blend If Ranges',
  description: 'Set both Blend If ranges for this layer. Nothing changes until you choose Apply Ranges, which adds one Undo step.',
  channel: 'Channel',
  original: 'Original',
  candidate: 'New',
  stripHelp: 'These strips show the ranges, not an image preview. Values go from 0 to 255; Gray uses Rec. 709 brightness.',
  orderHelp: 'Keep Black start ≤ Black end ≤ White start ≤ White end. Equal values are allowed, and each value stays where you put it.',
  defaultHelp: 'When both ranges are fully open, Blend If is off, so changing only the channel adds no Undo step.',
  invalid: 'Enter whole numbers from 0 to 255, in order, for both ranges. Blank or crossed values are not applied.',
  invalidBand: 'Finish this range, in order, to see its new strip.',
  composing: 'Finish typing before applying.',
  restore: 'Restore Original',
  resetBand: 'Reset This Band',
  apply: 'Apply Ranges',
  close: 'Close',
  unavailable: 'Close this and open it again to keep editing.',
  howItWorks: 'How ranges work',
  stripValues: (range: BlendIfRange) => range.blackFull + '–' + range.blackFade + ' · ' + range.whiteFade + '–' + range.whiteFull,
  stripValuesLabel: (range: BlendIfRange) => 'Black ' + range.blackFull + ' to ' + range.blackFade + ', white ' + range.whiteFade + ' to ' + range.whiteFull,
  endpoints: { blackFull: 'Black start', blackFade: 'Black end', whiteFade: 'White start', whiteFull: 'White end' } satisfies Record<keyof BlendIfRange, string>,
  bands: { thisLayer: 'This Layer', underlying: 'Underlying Layer' } satisfies Record<BlendIfBand, string>,
  resetLabel: (band: string) => 'Reset ' + band.toLowerCase() + ' range',
  fieldLabel: (band: string, endpoint: string) => band + ' ' + endpoint.toLowerCase(),
} as const;
