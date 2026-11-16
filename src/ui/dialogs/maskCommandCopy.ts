export const MASK_COMMAND_COPY = {
  feather: 'Feather Mask…', density: 'Mask Density…', copyTo: 'Copy Mask to Layer…',
  copy: 'Copy Mask', paste: 'Paste Mask', refine: 'Select and Mask…',
  selection: 'Mask to Selection', add: 'Add Mask to Selection', subtract: 'Subtract Mask from Selection', intersect: 'Intersect Mask with Selection',
  noLayer: 'Select a layer first', noMask: 'Add a layer mask first', noClipboard: 'Copy a mask first',
  locked: 'Unlock the destination layer first', noDestination: 'Add another unlocked layer first',
  noSelection: 'Make a selection first', keep: 'Keep', cancel: 'Cancel',
  featherLabel: 'Mask feather (px)', densityLabel: 'Mask density (%)', destination: 'Destination layer',
  unavailable: 'The mask changed. Close this dialog and try again.',
} as const;
