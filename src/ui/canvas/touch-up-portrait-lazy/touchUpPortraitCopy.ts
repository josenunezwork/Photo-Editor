import { MODEL_START_COPY } from '@/lib/segmentation/modelStartCopy';

export const TOUCH_UP_PORTRAIT_COPY = {
  title: 'Touch Up Portrait',
  names: { spots: 'Spots', shine: 'Shine', eyes: 'Under the Eyes' },
  spots: (count: number) => (count === 0 ? 'No spots removed. Click one to remove it.'
    : count === 1 ? '1 spot removed. Click the ring to undo, or another spot.'
      : `${count.toString()} spots removed. Click a ring to undo, or another spot.`),
  noShine: 'No shine found.',
  lines: (count: number) => (count === 0 ? 'Draw a line under each eye.' : count === 1 ? '1 line drawn.' : `${count.toString()} lines drawn.`),
  clear: 'Clear',
  looking: 'Looking at the face…',
  shown: 'The photo shows the touch-up.',
  noPhoto: 'There is no photo here to touch up.',
  noSkin: (isSelected: boolean) => (isSelected ? 'No skin found in the selection.' : 'No face or skin found in this photo.'),
  offline: MODEL_START_COPY.message,
  busy: 'Finish the current edit first.',
  unread: 'This photo could not be read, and nothing was changed. Close this window and try again.',
  changed: 'The photo has changed. Open this window again.',
  failed: 'That did not work. The photo is as it was.',
  occupied: 'Turn off Before/After compare to see the touch-up.',
  turnOffCompare: 'Turn Off Compare',
  cancel: 'Cancel',
  keep: 'Keep',
} as const;
