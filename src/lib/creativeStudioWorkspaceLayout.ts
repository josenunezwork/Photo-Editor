/**
 * Eager, presentation-only state for the Creative Studio entry point.
 *
 * This leaf deliberately has no dependency on the Studio contracts or any UI.
 * MenuBar and AppShell can therefore open the optional workspace without
 * pulling its renderer, references, or publication controller into boot.
 */
import { create } from 'zustand';

interface CreativeStudioWorkspaceLayoutState {
  readonly open: boolean;
  /** Set only by the checked Studio host once a controller is available. */
  readonly hostReady: boolean;
  readonly focusRequest: number;
  readonly launcher: HTMLElement | null;
  openWorkspace: (launcher: HTMLElement | null) => void;
  closeWorkspace: () => void;
  setHostReady: (ready: boolean) => void;
}

export const useCreativeStudioWorkspaceStore = create<CreativeStudioWorkspaceLayoutState>((set) => ({
  open: false,
  hostReady: false,
  focusRequest: 0,
  launcher: null,
  openWorkspace: (launcher) => set((state) => ({ open: true, focusRequest: state.focusRequest + 1, launcher })),
  closeWorkspace: () => set({ open: false }),
  setHostReady: (hostReady) => set({ hostReady }),
}));

/** Opens only the Studio surface; it never changes document, dock, or mode state. */
export function openCreativeStudioWorkspace(launcher: HTMLElement | null = typeof document === 'undefined' ? null : document.activeElement instanceof HTMLElement ? document.activeElement : null): void {
  useCreativeStudioWorkspaceStore.getState().openWorkspace(launcher);
}

export function closeCreativeStudioWorkspace(): void {
  useCreativeStudioWorkspaceStore.getState().closeWorkspace();
}

/** Host integration registers readiness separately from opening the UI. */
export function setCreativeStudioHostReady(ready: boolean): void {
  useCreativeStudioWorkspaceStore.getState().setHostReady(ready);
}
