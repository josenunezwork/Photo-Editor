export const menuCommandsCopy = {
  returnToEditor: 'Return to the editor first',
  openOrCreateDocument: 'Open or create a document first',
  projectBusy: 'This project is busy right now',
  nothingToUndoInProject: 'Nothing to undo here',
  nothingToRedoInProject: 'Nothing to redo here',
  // Five Layer commands refuse on the same `selectedLayerIds.length <= 1`; four of
  // them are adjacent rows, and four different 52-59 character sentences all cut
  // mid-word inside Dropdown's 200px reason chip. One short sentence fits whole.
  selectMultipleLayers: 'Select multiple layers first',
  // Window's Collapse All Panels and Expand All Panels are disabled by the same
  // `essentialsFocusDock` boolean and said it twice, at 210px and 230px against
  // the same 200px chip - the only two truncations in the Window menu.
  essentialsFocusesOnePanel: 'Essentials focuses one panel',
} as const;
