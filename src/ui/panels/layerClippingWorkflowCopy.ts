export const LAYER_CLIPPING_WORKFLOW_COPY = {
  launcher: 'Review Clipping…',
  tooltip: 'See which layers clip to which before changing one',
  loading: 'Loading clipping relationships…',
  loadFailed: 'Review Clipping could not load. Check your connection, then close this and try again.',
  close: 'Close',
  unavailable: 'Open or create a document to review clipping relationships',
  retired: 'The layers changed while this was open. Review them again before another edit.',
  refused: 'The clipping change was not made.',
  uncertain: 'Could not confirm the clipping change. Check Layers and History before trying again.',
  applied: 'Clipping updated. You can undo it.',
  unchanged: 'Nothing to change.',
} as const;
