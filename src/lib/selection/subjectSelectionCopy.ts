export const SUBJECT_SELECTION_COPY = {
  subject: 'Select Subject',
  background: 'Select Background',
  /** The options bar's visible words; the full names stay the accessible names. */
  subjectShort: 'Subject',
  backgroundShort: 'Background',
  noSubject: 'No subject was found. Try the manual selection tools.',
  moreThanOneProduct: 'Needs a check: more than one product was found. Select the one you want with Rectangle or Color Range.',
  unavailable: 'Could not select a subject on this device. Try the manual selection tools.',
  stale: 'The photo changed. Select the subject again.',
  progress: 'Selecting subject',
  cancelled: 'Subject selection canceled.',
  busy: 'Finish the current edit before selecting a subject.',
  subjectHint: 'Select the subject on this device.',
  backgroundHint: 'Select the background on this device.',
  /** Follows either hint while there is a selection to combine with. `alt` is the key as this keyboard prints it. */
  combineHint: (alt: string) => ' Shift adds, ' + alt + ' subtracts, both together intersect.',
  keep: {
    replace: 'Keep Selection',
    add: 'Add to Selection',
    subtract: 'Subtract from Selection',
    intersect: 'Intersect with Selection',
  },
  mend: 'Mend by Brush',
  mendHint: 'Paint in what the selection missed, or brush away what it should not hold.',
  mendHistory: 'Mend selection',
  mendClosed: 'Mending stopped. The photo has not changed.',
  mendBack: 'Go On',
} as const;
