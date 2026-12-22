import { altKeyName } from '@/lib/shell/shortcutLabels';

export const SUBJECT_SELECTION_COPY = {
  subject: 'Select Subject',
  background: 'Select Background',
  /** The options bar prints these two under the caption "Select"; the full names stay the accessible names. */
  selectCaption: 'Select',
  subjectShort: 'Subject',
  backgroundShort: 'Background',
  noSubject: 'No subject was found. Try the manual selection tools.',
  moreThanOneProduct: 'Needs a check: more than one product was found. Try the manual selection tools.',
  unavailable: 'Could not select a subject on this device. Try the manual selection tools.',
  stale: 'The photo changed. Select the subject again.',
  progress: 'Selecting subject',
  cancelled: 'Subject selection canceled.',
  busy: 'Finish the current edit before selecting a subject.',
  subjectHint: `Select the subject on this device. Shift adds, ${altKeyName()} subtracts, Shift+${altKeyName()} intersects.`,
  backgroundHint: `Select the background on this device. Shift adds, ${altKeyName()} subtracts, Shift+${altKeyName()} intersects.`,
  partsTitle: 'Separate parts found',
  partsHint: 'Choose which parts of the subject to use.',
  allParts: 'All Parts',
  largestPart: 'Largest Part Only',
  cancelReview: 'Cancel',
  keep: {
    replace: 'Keep Selection',
    add: 'Add to Selection',
    subtract: 'Subtract from Selection',
    intersect: 'Intersect with Selection',
  },
} as const;
