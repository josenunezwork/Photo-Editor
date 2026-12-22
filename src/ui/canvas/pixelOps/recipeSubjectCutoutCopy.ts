export const RECIPE_SUBJECT_CUTOUT_COPY = {
  label: 'Isolate subject',
  needsCheck: 'Needs a check: no confident subject cutout was found. No catalog exports were made for this photo.',
  moreThanOneProduct: 'Needs a check: more than one product was found. Select the intended product before making catalog exports.',
  person: 'Needs a check: this photo includes a person. Review the intended product before making catalog exports.',
  unsupported: 'Needs a check: subject isolation requires one unlocked, full-frame pixel layer without an existing mask.',
  unavailable: 'Needs a check: the local subject cutout is unavailable. No catalog exports were made for this photo.',
} as const;
