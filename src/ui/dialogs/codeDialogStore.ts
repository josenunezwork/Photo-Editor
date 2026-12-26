import { create } from 'zustand';

interface CodeDialogState {
  readonly open: boolean;
  /** The layer of the code to change; null for a new code. */
  readonly layerId: string | null;
  readonly openNew: () => void;
  readonly openEdit: (layerId: string) => void;
  readonly close: () => void;
}

/** The window for QR codes and barcodes opens from the Layer menu, the Layers panel and the photo. */
export const useCodeDialogStore = create<CodeDialogState>((set) => ({
  open: false,
  layerId: null,
  openNew: () => set({ open: true, layerId: null }),
  openEdit: (layerId) => set({ open: true, layerId }),
  close: () => set({ open: false, layerId: null }),
}));
