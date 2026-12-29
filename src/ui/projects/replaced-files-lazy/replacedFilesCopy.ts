import { countNoun } from '@/lib/shell/copyFormat';

const photos = (count: number) => countNoun(count, 'photo');

export const REPLACED_FILES_COPY = {
  title: 'Files That Were Replaced',
  description: 'Another file lies under the name of these photos now. Say what each one is. Until then no edit goes onto it, and an unedited one is not exported.',
  before: 'When added',
  now: 'In the folder now',
  same: 'Same product, newer photo',
  another: 'Another photo',
  choiceFor: (title: string) => `What ${title} is now`,
  alike: (count: number) => `Look alike (${count.toLocaleString('en-US')})`,
  different: (count: number) => `Look different (${count.toLocaleString('en-US')})`,
  uncompared: (count: number) => `Not compared (${count.toLocaleString('en-US')})`,
  allSame: 'All the Same Product',
  allAnother: 'All Other Photos',
  edited: 'Edited. Its adjustments are given to the newer photo. Cut-outs, masks and retouching stay in the earlier version.',
  reading: 'Reading…',
  comparing: (done: number, all: number) => `Comparing ${done.toLocaleString('en-US')} of ${photos(all)}…`,
  working: (done: number, all: number) => `${done.toLocaleString('en-US')} of ${photos(all)}…`,
  apply: (count: number) => count === 0 ? 'Apply' : `Apply to ${countNoun(count, 'Photo')}`,
  nothingChosen: 'Choose for at least one photo.',
  unavailable: 'The editor is not ready yet.',
  later: 'Later',
  close: 'Close',
  undo: 'Undo',
  step: 'Replaced Files',
  told: ({ accepted, given, added }: { readonly accepted: number; readonly given: number; readonly added: number }): string => [
    accepted + given > 0 ? `${photos(accepted + given)} ${accepted + given === 1 ? 'uses its' : 'use their'} newer file.` : null,
    given > 0 ? `${given === 1 ? '1 got its' : `${given.toLocaleString('en-US')} got their`} edit again: look at ${given === 1 ? 'it' : 'them'} before you export.` : null,
    added > 0 ? `${photos(added)} came in as new.` : null,
  ].filter((part) => part !== null).join(' '),
  lookAt: 'Got its edit again. Look at it.',
  none: 'Nothing was changed.',
  noRedo: 'Choose again in Files That Were Replaced.',
  refused: {
    changed: 'The photo or its file changed meanwhile',
    open: 'Is open in the editor. Close it first',
    kind: 'This kind of file cannot be read here',
    unreadable: 'Its file could not be read',
  },
  undoFailed: 'The change could not be undone.',
} as const;
