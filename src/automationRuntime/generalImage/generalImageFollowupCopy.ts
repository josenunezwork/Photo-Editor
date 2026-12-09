import { arrowText } from '@/lib/shell/copyFormat';

export const GENERAL_IMAGE_FOLLOWUP_COPY = {
  stepArrow: arrowText('', '').trim(), steps: 'Your steps', original: 'Original', step: (step: number) => `Step ${String(step)}`,
  strength: 'Result strength', followup: 'Refine this result',
  less: 'A bit less', detail: 'Preserve fine detail', removal: 'Preserve surrounding texture', lighting: 'Soften the light', background: 'Blend the background edges', retry: 'Try again', undo: 'Undo that',
  cost: (model: string, image: string) => `Model budget · ${model} left · Image budget · ${image} left`,
  unsupported: 'That change didn’t come out right, so your current result is still here. Try saying it another way, or mark the area to change.',
  unsupportedNext: 'Your current result is still here. Try saying it another way, or mark the area to change.',
  limit: 'There isn’t enough of your remaining limit for another pass; your current result is still here.',
  full: 'This result is already at full strength.',
  nativeUnavailable: 'That editable step needs a new engine pass; the kept photo is still here.',
  replanFrame: (original: string, reply: string) => `Previous request: ${original}\nFollow-up: ${reply}\nThe input is the original photo. Recreate the requested draft with the follow-up changes applied. Preserve previous requirements unless the follow-up changes them.`,
  native: 'This editable result can be kept as it is; strength changes need a pixel result.',
  workerChanged: 'The engine or its prices changed; review the connection before sending another request.',
  uncertain: 'Keep may have completed; check History before starting another request.',
  closed: 'The photo changed; open a new request to continue.',
  frameAreaMoved: 'Start a new request with an area marked on the reframed photo.',
  kept: 'Kept. You can keep refining this photo.',
} as const;
