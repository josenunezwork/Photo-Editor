export const GUIDE_WORKFLOW_LAUNCHER_COPY = {
  launch: 'Guides…',
  /** The button is an icon, so its tooltip opens with its name. */
  tooltip: 'Guides: add, move, or delete',
  noDocument: 'Open or create a document to use guides',
  loading: 'Opening guides…',
  cancelLoading: 'Cancel',
  cancelLoadingLabel: 'Cancel Opening Guides',
  unavailable: 'Finish the current edit first.',
  retired: 'Something changed while this was open. Choose Review Current Guides.',
  /** While still loading there is no guides window, so no Review Current Guides to choose; Cancel is the way out. */
  retiredLoading: 'Something changed while guides were opening. Choose Cancel, then try again.',
  failed: 'Guides could not open. Try again.',
} as const;
