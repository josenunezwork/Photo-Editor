import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

export const TOUCH_UP_PORTRAIT_COPY = {
  title: 'Touch Up Portrait',
  names: { spots: 'Spots', shine: 'Shine', eyes: 'Under the Eyes' },
  spots: (count: number) => (count === 0 ? 'No spots. Click one on the photo to add it.'
    : count === 1 ? '1 spot. Click it to leave it, or click another to add it.'
      : `${count.toString()} spots. Click one to leave it, or click another to add it.`),
  noShine: 'No shine found.',
  lines: (count: number) => (count === 0 ? 'Draw a line under each eye.' : count === 1 ? '1 line drawn.' : `${count.toString()} lines drawn.`),
  clear: 'Clear',
  looking: 'Looking at the face…',
  shown: 'The photo shows the touch-up.',
  noPhoto: 'There is no photo here to touch up.',
  noSkin: (isSelected: boolean) => (isSelected ? 'No skin found in the selection.' : 'No face or skin found in this photo.'),
  offline: MODEL_START_COPY.message,
  busy: 'Finish the current edit first.',
  unread: 'This photo could not be read.',
  changed: 'The photo has changed. Open this window again.',
  failed: 'That did not work. The photo is as it was.',
  occupied: 'Turn off Before/After compare to see the touch-up.',
  turnOffCompare: 'Turn Off Compare',
  cancel: 'Cancel',
  keep: 'Keep',
} as const;
