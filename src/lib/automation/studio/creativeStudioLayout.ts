import { create } from 'zustand';

let terminalPublicationRecoveryRequired = false;

/** Tiny eager seam: the sizeable Studio UI stays behind its own lazy boundary. */
export interface CreativeStudioLayoutState {
  open: boolean;
  focusRequest: number;
  returnFocus: HTMLElement | null;
  publicationRecoveryRequired: boolean;
  openWorkspace: (returnFocus?: HTMLElement | null) => void;
  closeWorkspace: () => void;
  requirePublicationRecovery: () => void;
}

export const useCreativeStudioLayoutStore = create<CreativeStudioLayoutState>((set) => ({
  open: false,
  focusRequest: 0,
  returnFocus: null,
  publicationRecoveryRequired: false,
  openWorkspace: (returnFocus) => set((state) => ({ open: true, focusRequest: state.focusRequest + 1, returnFocus: returnFocus ?? state.returnFocus })),
  closeWorkspace: () => set({ open: false }),
  requirePublicationRecovery: () => {
    terminalPublicationRecoveryRequired = true;
    set({ publicationRecoveryRequired: true, open: false });
  },
}));

export function openCreativeStudio(returnFocus?: HTMLElement | null): void {
  useCreativeStudioLayoutStore.getState().openWorkspace(returnFocus);
}

/** UI-only terminal signal. Reload is the sole clearing operation. */
export function requireCreativeStudioPublicationRecovery(): void {
  useCreativeStudioLayoutStore.getState().requirePublicationRecovery();
}

/** Closure-held terminal witness; Zustand state alone is externally writable. */
export function isCreativeStudioPublicationRecoveryRequired(): boolean {
  return terminalPublicationRecoveryRequired;
}
