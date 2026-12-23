import { countNoun } from '@/lib/shell/copyFormat';

const photos = (count: number) => countNoun(count, 'photo');

export const PROJECT_METHOD_GROUP_DECISION_COPY = {
  original: (count: number) => `Use the Originals (${count})`,
  omit: (count: number) => `Leave Out (${count})`,
  originalEffect: (count: number) => `Keep ${photos(count)} unedited. ${count === 1
    ? 'This photo was flagged' : 'These photos were flagged'} by the look’s checks.`,
  omitEffect: (count: number) => `Leave ${photos(count)} out of Export, Export Photos and Destinations. ${count === 1 ? 'It stays' : 'They stay'} in the project.`,
  saving: 'Saving…',
  savingStatus: (count: number) => `Saving the decision for ${photos(count)}…`,
  waitingBusy: 'Another change to this Review is still saving. This choice will be ready when it finishes.',
  decisionsSection: 'Decisions',
  goToResolved: 'Resolved Decisions',
  resolved: (count: number) => `Resolved (${count})`,
  unedited: 'Unedited original',
  leftOut: 'Left out',
  notCurrent: (count: number) => `${photos(count)} still ${count === 1 ? 'needs' : 'need'} a check. These photos could not be checked against the look.`,
  stale: 'The photos in this group changed. Close this confirmation and review the group again.',
  storage: 'The decision could not be saved on this device. Try again.',
  unreadable: 'Saved decisions could not be read on this device.',
  cancel: 'Cancel',
  undo: 'Undo',
  undoChanged: 'That decision changed. Review the current decisions and try again.',
  exportReviewed: 'Export Reviewed Selection…',
  exportScope: (name: string, originals: number) => originals
    ? `Reviewed selection from “${name}” · ${countNoun(originals, 'unedited original')}`
    : `Reviewed selection from “${name}”`,
  exportChanged: 'The reviewed photos changed. Open Review and choose the photos again.',
} as const;
