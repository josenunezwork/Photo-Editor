import { create } from 'zustand';

/** Whether Help > Manual is open. */
export const useManualStore = create<{ readonly open: boolean; readonly setOpen: (open: boolean) => void }>((set) => ({ open: false, setOpen: (open) => set({ open }) }));
