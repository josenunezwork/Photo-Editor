/**
 * What the menu says when a selection-building command cannot build one.
 *
 * Three commands derive a selection from pixels the user cannot see the shape
 * of in advance — the layer's alpha, its layer mask, its luminance — so each of
 * them can legitimately produce nothing. Alpha to Selection has reported that
 * since it shipped; Mask to Selection and Luminosity used to commit the empty
 * result instead, destroying the selection the user already had, dropping the
 * HUD and leaving a History entry, in silence.
 *
 * The store answers with an `AlphaToSelectionResult`; the menu is the only
 * surface that can speak, because the store never toasts. Two registers per
 * command: `empty` names what was looked at and found nothing in, and
 * `unavailable` covers a document, layer or compositor that could not be read.
 *
 * Standalone toasts, so each is a complete sentence ending in a period.
 */
export const MENU_BAR_SELECTION_COPY = {
  /** Reasons on disabled rows, so no period. */
  nothingSelected: 'Nothing is selected',
  noSavedSelection: 'Save a selection first',
  /** For the commands that also run by themselves: a program goes on from the command this names. */
  makeSelectionFirst: 'Make a selection first, for example with Select ▸ Subject',
  alphaEmpty: 'This layer has no opaque pixels to select.',
  alphaUnavailable: 'Alpha to Selection is unavailable for this layer.',
  maskEmpty: 'This layer mask is fully black — there is nothing to select.',
  maskUnavailable: 'Mask to Selection is unavailable for this layer.',
  /** A disabled row's reason, not a toast. */
  nothingToReselect: 'No earlier selection to bring back',
  luminosityEmpty: 'This layer has no light pixels to select.',
  luminosityUnavailable: 'Luminosity selection is unavailable for this layer.',
} as const;
