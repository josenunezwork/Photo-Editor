/** Steps an unfinished canvas draft (crop, transform, path, lasso) back once; false when there is none. */
type DraftUndo = () => boolean;

let draftUndo = null as DraftUndo | null;

/** The canvas owns its drafts and the global keymap owns Undo; the canvas offers its step here. */
export function registerCanvasDraftUndo(undo: DraftUndo): () => void {
  draftUndo = undo;
  return () => {
    if (draftUndo === undo) draftUndo = null;
  };
}

export function undoCanvasDraft(): boolean {
  return draftUndo?.() ?? false;
}
