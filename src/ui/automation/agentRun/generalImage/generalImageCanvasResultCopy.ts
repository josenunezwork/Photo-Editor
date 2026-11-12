/** Copy for the result layer shown over the photo. */
export const GENERAL_IMAGE_CANVAS_RESULT_COPY = Object.freeze({
  region: 'Result on your photo',
  resultAlt: 'The result, shown over your photo',
  before: 'Before',
  after: 'After',
  slider: 'Drag to compare before and after',
  tryAgain: 'Try Again',
  discard: 'Discard',
  reasons: 'What should change',
  reasonsMeaning: 'Choose what was wrong, or type your own correction in the panel.',
});

/** One-tap corrections. Each sends its sentence as a direction, exactly as typing it would. */
export const GENERAL_IMAGE_TRY_AGAIN_REASONS: readonly Readonly<{ id: string; label: string; text: string }>[] = Object.freeze([
  Object.freeze({ id: 'edges', label: 'Edges Look Rough', text: 'The edges of the changed area look rough or have a fringe. Clean them up and keep everything else as it is.' }),
  Object.freeze({ id: 'colour', label: 'Colour Is Off', text: 'The colour is not right. Match what I asked for more closely and keep the shading and texture.' }),
  Object.freeze({ id: 'strong', label: 'Too Strong', text: 'The change is too strong. Make it subtler.' }),
  Object.freeze({ id: 'subtle', label: 'Too Subtle', text: 'The change is too subtle. Make it clearly visible.' }),
  Object.freeze({ id: 'collateral', label: 'Changed Too Much', text: 'Something I did not ask to change was changed. Restore everything outside the requested change.' }),
]);
