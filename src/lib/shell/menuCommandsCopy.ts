export const menuCommandsCopy = {
  returnToEditor: 'Return to the editor to use this command',
  openOrCreateDocument: 'Open or create a document to use this command',
  // Five Layer commands refuse on the same `selectedLayerIds.length <= 1`; four of
  // them are adjacent rows, and four different 52-59 character sentences all cut
  // mid-word inside Dropdown's 200px reason chip. One short sentence fits whole.
  selectMultipleLayers: 'Select multiple layers first',
} as const;
