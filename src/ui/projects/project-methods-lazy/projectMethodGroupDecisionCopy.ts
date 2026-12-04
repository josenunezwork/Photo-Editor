import { countNoun } from '@/lib/shell/copyFormat';

const photos = (count: number) => countNoun(count, 'photo');

export const PROJECT_METHOD_GROUP_DECISION_COPY = {
  original: (count: number) => `Use Input Originals (${count})`,
  omit: (count: number) => `Leave Out of This Delivery (${count})`,
  originalEffect: (count: number) => `Include ${photos(count)} unedited in this delivery. ${count === 1
    ? 'This photo was flagged' : 'These photos were flagged'} by the Look’s checks.`,
  omitEffect: (count: number) => `Leave ${photos(count)} out of this delivery. They stay in the project.`,
  decisionsSection: 'Delivery decisions',
  goToResolved: 'Resolved Decisions',
  resolved: (count: number) => `Resolved (${count})`,
  unedited: 'Unedited original',
  leftOut: 'Left out of this delivery',
  notCurrent: (count: number) => `${photos(count)} still ${count === 1 ? 'needs' : 'need'} a check. The Look’s input could not be verified.`,
  stale: 'The photos in this group changed. Close this confirmation and review the group again.',
  storage: 'The decision could not be saved on this device. Try again.',
  unreadable: 'Saved delivery decisions could not be read on this device.',
  cancel: 'Cancel',
  undo: 'Undo',
  undoChanged: 'That delivery decision changed. Review the current decisions and try again.',
  exportReviewed: 'Export Reviewed Selection…',
  exportScope: (name: string, originals: number) => originals
    ? `Reviewed selection from “${name}” · ${countNoun(originals, 'unedited original')}`
    : `Reviewed selection from “${name}”`,
  exportChanged: 'The reviewed photos changed. Open Review and choose the photos again.',
} as const;
