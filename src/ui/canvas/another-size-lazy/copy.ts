import { countNoun, dimensionText } from '@/lib/shell/copyFormat';

export const ANOTHER_SIZE_COPY = {
  title: 'Same in Another Size',
  sizes: 'Sizes',
  hint: 'Each size opens in a tab of its own. This one stays as it is.',
  own: 'Your Size',
  photo: 'Photo',
  cover: 'Fill the Size',
  whole: 'Show All of It',
  make: (count: number) => (count > 1 ? `Make ${countNoun(count, 'Size')}` : 'Make Size'),
  making: (name: string, index: number, count: number) => (count > 1 ? `Making ${name}, ${index.toString()} of ${count.toString()}…` : `Making ${name}…`),
  noPreview: 'No preview',
  none: 'Choose a size first',
  looking: 'Looking at the photo…',
  busy: 'Finish the edit in progress first.',
  failed: (name: string) => `${name} could not be made. The photo is unchanged; try again.`,
  noRoom: (left: number) => (left > 0 ? `There is room for ${countNoun(left, 'more tab')}. Close some, or choose fewer sizes.` : 'All tabs are in use. Close one first.'),
  card: (name: string, width: number, height: number) => `${name}, ${dimensionText(width, height)}`,
} as const;
