import { create } from 'zustand';

/** Whether the Badges sheet is asked for: the menu, Search Commands and the Shape options open it without loading it. */
export const useBadgePanelStore = create<{ readonly open: boolean; readonly setOpen: (open: boolean) => void }>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
