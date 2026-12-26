import { countNoun } from '@/lib/shell/copyFormat';
import type { ChooseByEyeDirection } from './chooseByEyeMath';

export const CHOOSE_BY_EYE_COPY = Object.freeze({
  title: 'Choose by Eye',
  subtitle: 'Click a version to move toward it',
  loading: 'Reading the photo…',
  unavailable: 'The photo could not be read right now. Close this window and try again.',
  busy: 'Finish the edit in progress first.',
  changedDocument: 'This photo is no longer open. Close this window and try again.',
  applyFailed: 'The changes could not be applied. Try again.',
  current: 'Current',
  original: 'Original',
  stepBack: 'Step back',
  reset: 'Reset',
  finerSteps: 'Finer steps',
  beforeButton: 'Hold for original',
  beforeLabel: 'Before',
  afterLabel: 'After',
  apply: 'Apply',
  cancel: 'Cancel',
  noChanges: 'Pick a version around the photo to start.',
  noChangesTip: 'Choose at least one version before applying',
  monochromeNotice: 'This photo has no color to shift.',
  keyboardHint: 'Arrow keys move, Return chooses, Backspace goes back.',
  stepCount: (count: number) => countNoun(count, 'step'),
  willAddLayers: (names: readonly string[]) =>
    `Adds ${countNoun(names.length, 'layer')}: ${names.join(', ')}`,
  directions: Object.freeze({
    lighter: 'Lighter',
    darker: 'Darker',
    warmer: 'Warmer',
    cooler: 'Cooler',
    'more-color': 'More color',
    'less-color': 'Less color',
    'more-contrast': 'More contrast',
    softer: 'Softer',
  }) satisfies Record<ChooseByEyeDirection, string>,
});
