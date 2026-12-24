import { create } from 'zustand';

/** What Undo and Redo do while text is being typed on the canvas. Every other draft is timed in canvasDraftUndo. */
export interface CanvasDraftHistory {
  /** One step of the draft as the menu names it: `Undo Text edit`. */
  readonly stepLabel: string;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly step: (intent: 'undo' | 'redo') => void;
  /** Set by an open text edit alone: it commits against the exact document it opened on. Says to finish it first. */
  readonly refuseDocumentUndo?: () => void;
}

/** Published by the canvas and read by canvasDraftUndo, which the key, Edit ▸ Undo and the History panel all ask. */
export const useCanvasDraftHistoryStore = create<{ draft: CanvasDraftHistory | null }>(() => ({ draft: null }));

/**
 * Asked by every other control that undoes, redoes or steps one named change (Ask, a notice, the Adjust panel): true
 * while text is being edited on the canvas, and the person has been told why nothing moved.
 */
export function openTextEditRefusesUndo(): boolean {
  const refuse = useCanvasDraftHistoryStore.getState().draft?.refuseDocumentUndo;
  refuse?.();
  return refuse !== undefined;
}

/** Returns the release. A draft that closes late takes back only its own publication, never its successor's. */
export function publishCanvasDraftHistory(draft: CanvasDraftHistory): () => void {
  useCanvasDraftHistoryStore.setState({ draft });
  return () => {
    if (useCanvasDraftHistoryStore.getState().draft === draft) useCanvasDraftHistoryStore.setState({ draft: null });
  };
}
