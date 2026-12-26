import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

export const SMOOTH_SKIN_COPY = {
  history: 'Add Smooth Skin',
  finding: 'Finding the skin…',
  cancel: 'Cancel',
  pickPhoto: 'Select a photo layer first',
  busy: 'Finish the current edit first',
  moved: 'Smooth Skin was not added: the photo changed while it looked. Choose it again.',
  none: 'No skin found. Select it yourself, then choose Smooth Skin again.',
  offline: MODEL_START_COPY.message,
  failed: 'Smooth Skin could not read this photo. Try again.',
} as const;
