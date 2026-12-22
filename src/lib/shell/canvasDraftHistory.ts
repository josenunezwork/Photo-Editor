import { create } from 'zustand';

/** What Undo and Redo do while a canvas draft built one click at a time is open. */
export interface CanvasDraftHistory {
  /** One step of the draft as the menu names it: `Undo Pen anchor`. */
  readonly stepLabel: string;
  readonly canRedo: boolean;
  readonly step: (intent: 'undo' | 'redo') => void;
}

/** Published by the canvas and read by Edit ▸ Undo, so the menu row and the key do the same thing. */
export const useCanvasDraftHistoryStore = create<{ draft: CanvasDraftHistory | null }>(() => ({ draft: null }));
