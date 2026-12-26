import { create } from 'zustand';

interface WordsOnPhotoState {
  readonly open: boolean;
  readonly setOpen: (open: boolean) => void;
}

/** Whether the Words on Photo dialog is asked for: Layer menu and Search Commands open it without loading it eagerly. */
export const useWordsOnPhotoStore = create<WordsOnPhotoState>((set) => ({
  open: false,
  setOpen: (open) => set({ open }),
}));
