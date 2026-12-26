import { countNoun, countText, dimensionText, shortenName } from '@/lib/shell/copyFormat';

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

/** Two names in full, more of them as a number. */
const named = (titles: readonly string[]): string => (titles.length > 2 ? countNoun(titles.length, 'size') : titles.map((title) => shortenName(title, 28)).join(' and '));

const inWords = (titles: readonly string[]): string => titles.map((title) => shortenName(title, 28)).join(', ').replace(/, (?!.*, )/u, ' and ');
const upToThree = (titles: readonly string[]): string => (titles.length > 3 ? countNoun(titles.length, 'size') : inWords(titles));

export const SIZE_NEWS_COPY = {
  step: (from: string) => `Update from ${shortenName(from, 28)}`,
  title: 'Update Sizes',
  bringsTo: (titles: readonly string[]) => `Brings what changed here to ${upToThree(titles)}`,
  bringsFrom: (from: string, titles: readonly string[]) => `Brings what changed in ${shortenName(from, 28)} to ${upToThree(titles)}`,
  updating: 'Updating…',
  hint: 'Changed in more than one size. Choose the one that all of them get.',
  each: 'Leave each as it is',
  takenOut: 'Taken out',
  sizes: inWords,
  updated: (titles: readonly string[]) => `${named(titles)} updated`,
  takenBack: (titles: readonly string[], kept: number) => (titles.length === 0 ? (kept > 0 ? 'Changed since. Use Undo in each size.' : 'Already undone')
    : `${named(titles)} as before` + (kept > 0 ? `. ${countNoun(kept, 'size')} changed since; use Undo there.` : '')),
  undo: 'Undo',
  undoAll: 'Undo All',
  nothing: 'Every open size is up to date',
  busy: 'Finish the edit in progress first.',
  wait: 'Wait until the photo has opened, then try again',
  closed: 'Closed meanwhile',
  changed: 'Changed meanwhile. Update it again.',
  failed: 'Could not be updated. Nothing was changed there; try again.',
} as const;

export const EXPORT_SIZES_COPY = {
  all: (count: number) => `Export All ${countText(count)} Sizes`,
  updateFirst: (count: number) => `Update and Export All ${countText(count)}`,
  sending: (at: number, of: number) => `Exporting size ${at.toString()} of ${of.toString()}…`,
  sent: (files: readonly string[]) => `${countNoun(files.length, 'file')} exported: ${files.map((name) => shortenName(name, 28)).join(', ')}`,
  left: (sent: number, titles: readonly string[]) => `${sent > 0 ? `${countNoun(sent, 'file')} exported. ` : ''}Not exported: ${titles.map((title) => shortenName(title, 28)).join(', ')}`,
  stopped: (sent: number) => (sent > 0 ? `Stopped after ${countNoun(sent, 'file')}` : 'Export canceled'),
  behind: (titles: readonly string[]) => `${named(titles)} ${titles.length > 1 ? 'do' : 'does'} not have your last change yet`,
  updateAndExport: 'Update and Export',
  asTheyAre: 'Export as They Are',
  cancel: 'Cancel',
  busy: 'Finish the edit in progress first.',
  hidden: 'Every layer in it is hidden',
  notShown: 'It could not be brought to the front, which exporting it needs.',
  failed: 'It could not be exported. Export it by itself to see why.',
} as const;
