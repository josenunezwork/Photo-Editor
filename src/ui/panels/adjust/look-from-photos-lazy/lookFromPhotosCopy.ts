import { countNoun } from '@/lib/shell/copyFormat';

export const LOOK_FROM_PHOTOS_COPY = {
  title: 'Make a Look from Photos',
  emptySubtitle: '1 to 10 samples',
  dropPrompt: 'Drop photos that have the look you want',
  choosePhotos: 'Choose Photos…',
  samples: 'Samples',
  addPhotos: 'Add Photos…',
  clearAll: 'Clear',
  maxReached: 'Only the first 10 photos were kept.',
  unreadable: (names: readonly string[]) => (
    names.length === 1 ? `${names[0]} could not be read.` : `${countNoun(names.length, 'file')} could not be read.`
  ),
  leaveOut: 'Leave out',
  include: 'Include',
  leftOut: (name: string, reason: string) => `${name} is left out because it is ${reason}.`,
  countsLess: (name: string, reason: string) => `${name} counts less because it is ${reason}.`,
  mixed: 'These photos look quite different from one another, so the Look stays gentle.',
  strength: 'Strength',
  name: 'Name',
  defaultName: 'My Look',
  builtFrom: 'Adjustments',
  neutralNotice: 'These photos have no clear look. Try some with a stronger mood.',
  allExcludedNotice: 'Include at least one sample.',
  groupPreviewNotice: 'Select a photo or adjustment layer to see the Look on it.',
  save: 'Save',
  cancel: 'Cancel',
  stopMeasuring: 'Stop',
  measuring: (done: number, total: number) =>
    `Reading photo ${Math.min(total, done + 1).toString()} of ${total.toString()}…`,
  subtitle: (used: number, total: number) =>
    used === total ? `${countNoun(total, 'sample')}` : `${used.toString()} of ${countNoun(total, 'sample')} used`,
  leaveOutAria: (name: string) => `Leave out ${name}`,
  includeAria: (name: string) => `Include ${name}`,
  removeAria: (name: string) => `Remove ${name}`,
  saveFailed: 'The look was not saved.',
} as const;
