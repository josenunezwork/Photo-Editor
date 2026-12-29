/** The words the menus use for copying adjustments between photos. */
export const ADJUSTMENT_CLIPBOARD_COPY = {
  copy: 'Copy Adjustments',
  paste: 'Paste Adjustments…',
  give: 'Give This Edit to…',
  pasteOthers: 'Paste Adjustments to Other Photos…',
  nothingToCopy: 'There are no adjustments on this photo',
  nothingToGive: 'There are no adjustments, words or placed pictures on this photo',
  nothingOnLayer: 'This layer has no adjustments',
  nothingCopied: 'Copy the adjustments of a photo first',
  noOthers: 'Open another photo first',
} as const;

export const pasteToOthersLabel = (others: number): string => (others < 1 ? ADJUSTMENT_CLIPBOARD_COPY.pasteOthers
  : `Paste Adjustments to ${others.toString()} Other ${others === 1 ? 'Photo' : 'Photos'}…`);
