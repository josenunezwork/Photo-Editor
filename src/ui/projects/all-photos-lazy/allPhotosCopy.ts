import { countNoun, shortenName } from '@/lib/shell/copyFormat';

/** What a run can do to the thing in each photo. */
export type AllPhotosWork = 'recolor' | 'blur' | 'cut-out';

const left = (photos: number): string => (photos === 0 ? '' : `. ${countNoun(photos, 'photo')} left as ${photos === 1 ? 'it was' : 'they were'}`);

export const ALL_PHOTOS_COPY = {
  title: 'In All Photos',
  from: (photo: string, project: string): string => `Marked in ${shortenName(photo, 32)}, in “${shortenName(project, 32)}”`,
  what: 'What to do with it',
  /** The buttons' words, and the step's name in Edit > Undo and in each photo's History. */
  work: { recolor: 'Recolor', blur: 'Blur', 'cut-out': 'Cut Out' } satisfies Record<AllPhotosWork, string>,
  color: 'New color',
  same: 'Looks the same',
  notFound: 'Not found',
  /** The same list while the search goes on. */
  others: 'Other photos',
  notYet: 'Not looked at yet',
  notHere: 'Not found here',
  /** Under the second list: the finder misses some, and a person sees them at once. */
  pointItOut: 'Is it in one of these? Click it in the picture.',
  correct: 'If an outline is wrong, click the right thing in the picture.',
  marked: 'Marked here',
  isThisIt: 'Is this the same?',
  nothingThere: 'Nothing to outline there',
  unopened: 'Could not be opened',
  looking: 'Looking…',
  lookedAt: (done: number, all: number): string => `${done.toString()} of ${countNoun(all, 'photo')} looked at`,
  noFinder: 'The finder did not answer. Try again in a moment.',
  notSearched: 'Files with layers are not searched',
  changed: 'Has changed since it was marked',
  noColor: 'Its color cannot be changed here',
  notCut: 'Could not be cut out. It may be cut out already',
  start: (work: AllPhotosWork, photos: number): string => (photos === 0 ? ALL_PHOTOS_COPY.work[work] : `${ALL_PHOTOS_COPY.work[work]} in ${countNoun(photos, 'Photo')}`),
  done: {
    recolor: (photos: number, others: number): string => `Recolored in ${countNoun(photos, 'photo')}${left(others)}`,
    blur: (photos: number, others: number): string => `Blurred in ${countNoun(photos, 'photo')}${left(others)}`,
    'cut-out': (photos: number, others: number): string => `Cut out in ${countNoun(photos, 'photo')}${left(others)}`,
  } satisfies Record<AllPhotosWork, (photos: number, others: number) => string>,
  none: 'No photo was changed',
  failed: 'It could not go on. Photos already done keep the change.',
} as const;
