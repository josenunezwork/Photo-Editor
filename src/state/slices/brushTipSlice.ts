import { brushTipLibrary, MAX_CUSTOM_BRUSH_TIPS, type StoredBrushTip } from '@/lib/shell/brushTipLibrary';
import type { BrushTip } from '@/tools/paint/brushTip';

type SetState<State> = (partial: Partial<BrushTipSliceState> | ((state: State) => Partial<BrushTipSliceState>)) => void;
export type BrushTipLibraryMutationResult = 'added' | 'deleted' | 'full' | 'not-found' | 'storage-error';
export interface BrushTipSliceState { customBrushTips: StoredBrushTip[]; decodedBrushTips: Record<string, BrushTip> }
export interface BrushTipLibrarySlice extends BrushTipSliceState {
  addCustomBrushTip(stored: StoredBrushTip, tip: BrushTip): BrushTipLibraryMutationResult;
  cacheDecodedBrushTip(tip: BrushTip): void;
  deleteCustomBrushTip(id: string): BrushTipLibraryMutationResult;
}
export interface BrushTipSlicePorts<State extends BrushTipSliceState> {
  set: SetState<State>; get: () => State;
}

export function createBrushTipLibrarySlice<State extends BrushTipSliceState>(ports: BrushTipSlicePorts<State>): BrushTipLibrarySlice {
  const show = () => ports.set({ customBrushTips: [...brushTipLibrary.read()] });
  brushTipLibrary.subscribe(show);
  return {
    customBrushTips: [...brushTipLibrary.read()], decodedBrushTips: {},
    addCustomBrushTip: (stored, tip) => {
      // Re-adding a stored id replaces it, so only a tip that grows the library can be refused.
      if (brushTipLibrary.read().filter((entry) => entry.id !== stored.id).length >= MAX_CUSTOM_BRUSH_TIPS) return 'full';
      if (!brushTipLibrary.change((tips) => [...tips.filter((entry) => entry.id !== stored.id), stored]).stored) return 'storage-error';
      ports.set((state) => ({ decodedBrushTips: { ...state.decodedBrushTips, [tip.id]: tip } }));
      return 'added';
    },
    cacheDecodedBrushTip: (tip) => ports.set((state) => state.decodedBrushTips[tip.id] === tip ? {} : { decodedBrushTips: { ...state.decodedBrushTips, [tip.id]: tip } }),
    deleteCustomBrushTip: (id) => {
      if (!ports.get().customBrushTips.some((entry) => entry.id === id)) return 'not-found';
      if (!brushTipLibrary.change((tips) => tips.filter((entry) => entry.id !== id)).stored) return 'storage-error';
      ports.set((state) => { const decodedBrushTips = { ...state.decodedBrushTips }; delete decodedBrushTips[id]; return { decodedBrushTips }; });
      return 'deleted';
    },
  };
}
