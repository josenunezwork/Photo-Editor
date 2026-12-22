export const ADJUSTMENT_BEFORE_COPY = {
  selectedStatus: (label: string) => 'Showing Before, without ' + label + '. Release Backslash to return to After.',
  /** After the word Before on the photo's pill: only this adjustment is left out. */
  selectedDetail: (label: string) => 'without ' + label,
};
