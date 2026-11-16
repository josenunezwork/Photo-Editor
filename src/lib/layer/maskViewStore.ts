import { create } from 'zustand';

export type MaskViewMode = 'alone' | 'overlay';
interface MaskViewState {
  documentId: string | null;
  layerId: string | null;
  mode: MaskViewMode | null;
  clear: () => void;
  toggle: (documentId: string, layerId: string, mode: MaskViewMode) => void;
}

/** Display inspection never changes document resources or History. */
export const useMaskViewStore = create<MaskViewState>((set) => ({
  documentId: null, layerId: null, mode: null,
  clear: () => set({ documentId: null, layerId: null, mode: null }),
  toggle: (documentId, layerId, mode) => set(state => ({ documentId, layerId,
    mode: state.documentId === documentId && state.layerId === layerId && state.mode === mode ? null : mode })),
}));
