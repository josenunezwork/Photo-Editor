export const RECIPE_SUBJECT_CUTOUT_COPY = {
  label: 'Isolate subject',
  needsCheck: 'Needs a check: no confident subject cutout was found. No catalogue exports were made for this photo.',
  moreThanOneProduct: 'Needs a check: more than one product was found. Select the intended product before making catalogue exports.',
  person: 'Needs a check: this photo includes a person. Review the intended product before making catalogue exports.',
  unsupported: 'Needs a check: subject isolation requires one unlocked, full-frame pixel layer without an existing mask.',
  unavailable: 'Needs a check: the local subject cutout is unavailable. No catalogue exports were made for this photo.',
} as const;
