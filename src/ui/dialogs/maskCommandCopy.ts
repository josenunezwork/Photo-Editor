export const MASK_COMMAND_COPY = {
  feather: 'Feather Mask…', density: 'Mask Density…', copyTo: 'Copy Mask to Layer…',
  copy: 'Copy Mask', paste: 'Paste Mask', refine: 'Feather Selection…',
  /** The registered title of `refine`; saved recipes and Ask read it. */
  refineCommand: 'Select and Mask…',
  selection: 'Mask to Selection', add: 'Add Mask to Selection', subtract: 'Subtract Mask from Selection', intersect: 'Intersect Mask with Selection',
  noLayer: 'Select a layer first', noMask: 'Add a layer mask first', noClipboard: 'Copy a mask first',
  locked: 'Unlock the destination layer first', noDestination: 'Add another unlocked layer first',
  allDestinationsLocked: 'Every other layer is locked or in a locked group. Unlock one first',
  noSelection: 'Make a selection first', cancel: 'Cancel',
  setFeather: 'Set Feather', setDensity: 'Set Density', copyMask: 'Copy Mask',
  featherRange: 'Enter 0 to 1,000 px', densityRange: 'Enter 0 to 100%',
  featherLabel: 'Mask feather (px)', densityLabel: 'Mask density (%)', destination: 'Destination layer',
  unavailable: 'The mask changed. Close this dialog and try again.',
} as const;
