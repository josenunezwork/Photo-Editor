export const LAYER_CLIPPING_WORKFLOW_COPY = {
  launcher: 'Clipping Relationships…',
  tooltip: 'Review clipping bases and adjustment scope before changing one layer',
  loading: 'Loading clipping relationships…',
  loadFailed: 'Clipping review could not load. Close and open it again when available.',
  close: 'Close',
  unavailable: 'Open or create a document to review clipping relationships',
  retired: 'This review has retired because its document, editing context or presentation changed. Review current relationships before another edit.',
  refused: 'The clipping change was refused. No confirmed change was made through this review.',
  uncertain: 'The clipping outcome could not be confirmed. Inspect the document and History before reviewing current relationships. Do not repeat the change on the basis of this result.',
  applied: 'The reviewed clipping relationships and one native History command were confirmed. Undo is available in History.',
  unchanged: 'These relationships are already current. No command was dispatched.',
} as const;
