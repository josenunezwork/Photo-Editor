import { create } from 'zustand';

interface CodeDialogState {
  readonly open: boolean;
  /** Layer being edited when opened by double-clicking an existing QR or barcode layer; null for a new code. */
  readonly editLayerId: string | null;
  readonly openNew: () => void;
  readonly openEdit: (layerId: string) => void;
  readonly setOpen: (open: boolean) => void;
}

/** Coordinates opening the QR/barcode sheet from Layer menu, Search Commands, Layers panel, or canvas double-click. */
export const useCodeDialogStore = create<CodeDialogState>((set) => ({
  open: false,
  editLayerId: null,
  openNew: () => set({ open: true, editLayerId: null }),
  openEdit: (editLayerId) => set({ open: true, editLayerId }),
  setOpen: (open) => set((state) => (open ? { open: true } : { open: false, editLayerId: state.open ? null : state.editLayerId })),
}));
