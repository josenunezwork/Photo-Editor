import type { HandFault, HandLightFrom } from '@/lib/hand/contract';

interface FaultCopy {
  readonly name: string; readonly looking: string; readonly one: string; readonly none: string; readonly step: string;
  readonly done: (count: number) => string; /** What the thread keeps when it was more than one. */ readonly several: string; readonly byHand: string;
}

const FAULTS: Readonly<Record<HandFault, FaultCopy>> = {
  stain: { name: 'Stain', looking: 'Looking for the stain…', one: 'Is this the stain? Click it.', none: 'No stain found. Click it on your photo.', step: 'Clean Stain', done: (n) => (n === 1 ? 'Stain cleaned.' : `Cleaned ${n} places.`), several: 'Stains cleaned.', byHand: 'Use the Healing Brush' },
  'dark face': { name: 'Face', looking: 'Looking for the face…', one: 'Is this the face? Click it.', none: 'No dark face found. Brush over it with Dodge.', step: 'Brighten Face', done: (n) => (n === 1 ? 'Face brightened.' : `Brightened ${n} faces.`), several: 'Faces brightened.', byHand: 'Use the Dodge brush' },
  'missing shadow': { name: 'Place', looking: 'Looking for the missing shadow…', one: 'Is this the place? Click it.', none: 'No place for a shadow found. Brush it in with Burn.', step: 'Add Shadow', done: (n) => (n === 1 ? 'Shadow added.' : `Added ${n} shadows.`), several: 'Shadows added.', byHand: 'Use the Burn brush' },
  'lost color': { name: 'Gray place', looking: 'Looking for the gray place…', one: 'Is this the gray place? Click it.', none: 'No gray place found. Paint over it with the Brush, blend mode Color.', step: 'Bring Back Color', done: (n) => (n === 1 ? 'Color is back.' : `Color is back in ${n} places.`), several: 'Color is back.', byHand: 'Use the Brush' },
  'thin line': { name: 'Line', looking: 'Looking for the line…', one: 'Is this the line? Click it.', none: 'No thin line found. Brush over it with the Healing Brush.', step: 'Remove Line', done: (n) => (n === 1 ? 'Line removed.' : `Removed ${n} lines.`), several: 'Lines removed.', byHand: 'Use the Healing Brush' },
};

export const ASK_NUMBERS_COPY = Object.freeze({
  fault: FAULTS,
  which: 'Which one? Click it.',
  more: 'Click the next one, or press Done.',
  untouched: 'Your photo is as it was.',
  unread: 'Your photo couldn’t be read just now.',
  unchanged: 'Nothing got better there, so your photo is as it was. Try another one, or use AI instead.',
  noRim: 'No stain found there. Click its middle, or brush over it.',
  draftFirst: 'Keep or discard the draft on your photo first. Then this goes on by itself.',
  group: (count: number) => (count === 0 ? 'No stain found. Click it on your photo, or press Escape to cancel.' : count === 1 ? '1 place found. Press 1 to choose it, or Escape to cancel.' : `${count} places found. Press 1 to ${count} to choose one, or Escape to cancel.`),
  number: (name: string, at: number, of: number, where: string) => `${name} ${at} of ${of}, ${where}`,
  cancel: 'Cancel',
  done: 'Done',
  again: 'Try Again',
  model: 'Use AI Instead',
  bar: 'The place you clicked',
  smaller: 'Smaller',
  larger: 'Larger',
  softer: 'Softer',
  stronger: 'Stronger',
  undo: 'Undo',
  light: 'Light comes from',
  lights: [{ value: 'left', label: 'Left' }, { value: 'above', label: 'Above' }, { value: 'right', label: 'Right' }, { value: 'behind', label: 'Behind' }] satisfies { value: HandLightFrom; label: string }[],
  alreadyShadow: 'It has a shadow already.',
  makeStronger: 'Make It Stronger',
  addAnyway: 'Add One Anyway',
  strengthenStep: 'Strengthen Shadow',
  strengthened: 'Shadow made stronger.',
  strengthening: 'Making the shadow stronger…',
  addingShadow: 'Adding the shadow…',
  working: 'Working on it…',
});
