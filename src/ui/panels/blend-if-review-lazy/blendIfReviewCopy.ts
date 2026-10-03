import type { BlendIfBand } from '@/lib/shell/blendIfMeta';
import type { BlendIfRange } from '@/model/Layer';

export const BLEND_IF_EDITOR_COPY = {
  title: 'Edit Blend If Ranges',
  description: 'Review the complete Blend If setting for this layer. Drafts leave the document unchanged until Apply Ranges.',
  channel: 'Channel',
  original: 'Original',
  candidate: 'Candidate',
  stripHelp: 'These schematic tonal strips show ranges, not an image preview. Values use display space from 0 to 255; Gray uses Rec.709 luma.',
  orderHelp: 'Keep Black start ≤ Black end ≤ White start ≤ White end. Equal endpoints are allowed. Apply keeps each value at its named endpoint.',
  defaultHelp: 'When both bands are fully open, Blend If is off. Changing only the channel then adds no edit.',
  invalid: 'Enter complete integers from 0 to 255 in ascending named order for both bands. Blank or crossed endpoints remain drafts.',
  invalidBand: 'Complete this band in named order to see its candidate strip.',
  composing: 'Finish composing text before applying or replacing drafts.',
  restore: 'Restore Original',
  resetBand: 'Reset This Band',
  apply: 'Apply Ranges',
  close: 'Close',
  unavailable: 'Close this review and open a fresh visit to edit again.',
  endpoints: { blackFull: 'Black start', blackFade: 'Black end', whiteFade: 'White start', whiteFull: 'White end' } satisfies Record<keyof BlendIfRange, string>,
  bands: { thisLayer: 'This Layer', underlying: 'Underlying Layer' } satisfies Record<BlendIfBand, string>,
  resetLabel: (band: string) => 'Reset ' + band.toLowerCase() + ' range',
  fieldLabel: (band: string, endpoint: string) => band + ' ' + endpoint.toLowerCase(),
} as const;
