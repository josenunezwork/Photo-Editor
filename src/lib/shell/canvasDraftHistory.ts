import { create } from 'zustand';

/** What Undo and Redo do while a canvas draft with steps of its own is open: a Pen path, a clicked lasso, or text. */
export interface CanvasDraftHistory {
  /** One step of the draft as the menu names it: `Undo Pen anchor`. */
  readonly stepLabel: string;
  readonly canUndo: boolean;
  readonly canRedo: boolean;
  readonly step: (intent: 'undo' | 'redo') => void;
}

/** Published by the canvas and read by Edit ▸ Undo and the History panel's buttons, so each does what the key does. */
export const useCanvasDraftHistoryStore = create<{ draft: CanvasDraftHistory | null }>(() => ({ draft: null }));

/** Returns the release. A draft that closes late takes back only its own publication, never its successor's. */
export function publishCanvasDraftHistory(draft: CanvasDraftHistory): () => void {
  useCanvasDraftHistoryStore.setState({ draft });
  return () => {
    if (useCanvasDraftHistoryStore.getState().draft === draft) useCanvasDraftHistoryStore.setState({ draft: null });
  };
}
