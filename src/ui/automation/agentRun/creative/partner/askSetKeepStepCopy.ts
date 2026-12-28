/** What Undo on the project page says about a Keep of Ask's drafts, beside the words every Keep shares (`KEEP_UNDO_COPY`). */
export const ASK_KEEP_STEP_COPY = {
  step: 'Keep',
  noRedo: 'Nothing redone: Undo of a Keep is not redone here. To make the change again, ask for it again.',
  busy: 'Nothing undone: Ask is still working on these photos. Undo again when it is done.',
  draftsOpen: 'Nothing undone: Ask has new drafts in this project. Keep or discard them, then undo again.',
  noWayBack: 'This Keep cannot be undone here. The photo stays as it is.',
  refused: {
    'unsaved-open': 'It is open with unsaved changes. Save or close it, then undo again.',
    'slots-full': 'It has no free version slot. Delete an old version, then undo again.',
    'text-edit': 'Text is being edited. Finish it, then undo again.',
    busy: 'It is busy in the editor or in another tab. Undo again in a moment.',
    failed: 'Undo could not be saved. The photo is still kept. You can undo again.',
  },
} as const;
