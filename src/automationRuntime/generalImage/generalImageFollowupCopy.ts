import { arrowText } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_FOLLOWUP_COPY = {
  stepArrow: arrowText('', '').trim(), steps: 'Your steps', original: 'Original', step: (step: number) => `Step ${String(step)}`,
  strength: 'Result strength', followup: 'Refine this result', send: 'Try This',
  less: 'A bit less', smaller: 'Smaller', red: 'More red', left: 'Move it left', retry: 'Try again', undo: 'Undo that',
  cost: (remaining: string) => `Another engine pass · ${remaining} left`,
  placeholder: 'Make it smaller, change the colour…',
  unsupported: 'I couldn’t make that change; your current result is still here.',
  limit: 'There isn’t enough of your remaining limit for another pass; your current result is still here.',
  full: 'This result is already at full strength.',
  nativeUnavailable: 'That editable step needs a new engine pass; the kept photo is still here.',
  native: 'This editable result can be kept as it is; strength changes need a pixel result.',
  workerChanged: 'The engine or its prices changed; review the connection before sending another request.',
  uncertain: 'Keep may have completed; check History before starting another request.',
  closed: 'The photo changed; open a new request to continue.',
  kept: 'Kept. You can keep refining this photo.',
} as const;
