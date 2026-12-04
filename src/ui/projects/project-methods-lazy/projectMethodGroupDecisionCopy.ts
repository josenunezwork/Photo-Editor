import { countNoun } from '@/lib/shell/copyFormat';

const photos = (count: number) => countNoun(count, 'photo');

export const PROJECT_METHOD_GROUP_DECISION_COPY = {
  original: (count: number) => `Use Input Originals (${count})`,
  omit: (count: number) => `Leave Out of This Delivery (${count})`,
  originalEffect: (count: number) => `Include ${photos(count)} unedited in this delivery. They did not pass this Look’s checks.`,
  omitEffect: (count: number) => `Leave ${photos(count)} out of this delivery. They stay in the project.`,
  resolved: (count: number) => `Resolved (${count})`,
  unedited: 'Unedited original',
  leftOut: 'Left out of this delivery',
  notCurrent: (count: number) => `${photos(count)} could not be matched to their current inputs and still need a check.`,
  stale: 'The photos in this group changed. Close this confirmation and review the group again.',
  storage: 'The decision could not be saved on this device. Try again.',
  unreadable: 'Saved delivery decisions could not be read on this device.',
  cancel: 'Cancel',
  undo: 'Undo',
  exportReviewed: 'Export Reviewed Selection…',
  exportChanged: 'The reviewed photos changed. Open Review and choose the photos again.',
} as const;
