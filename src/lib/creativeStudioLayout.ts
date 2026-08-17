import { create } from "zustand";

/** Tiny eager seam: the sizeable Studio UI stays behind its own lazy boundary. */
interface CreativeStudioLayoutState {
  open: boolean;
  focusRequest: number;
  returnFocus: HTMLElement | null;
  openWorkspace: (returnFocus?: HTMLElement | null) => void;
  closeWorkspace: () => void;
}

export const useCreativeStudioLayoutStore = create<CreativeStudioLayoutState>((set) => ({
  open: false,
  focusRequest: 0,
  returnFocus: null,
  openWorkspace: (returnFocus) => set((state) => ({ open: true, focusRequest: state.focusRequest + 1, returnFocus: returnFocus ?? state.returnFocus })),
  closeWorkspace: () => set({ open: false }),
}));

export function openCreativeStudio(returnFocus?: HTMLElement | null): void {
  useCreativeStudioLayoutStore.getState().openWorkspace(returnFocus);
}
