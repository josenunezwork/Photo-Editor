import { loadBrushTipLibrary, persistBrushTipLibrary, MAX_CUSTOM_BRUSH_TIPS, type StoredBrushTip } from '@/lib/shell/brushTipLibrary';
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
  set: SetState<State>; get: () => State; load?: () => StoredBrushTip[]; persist?: (tips: readonly StoredBrushTip[]) => boolean;
}

export function createBrushTipLibrarySlice<State extends BrushTipSliceState>(ports: BrushTipSlicePorts<State>): BrushTipLibrarySlice {
  const load = ports.load ?? loadBrushTipLibrary;
  const persist = ports.persist ?? persistBrushTipLibrary;
  return {
    customBrushTips: load(), decodedBrushTips: {},
    addCustomBrushTip: (stored, tip) => {
      const current = ports.get().customBrushTips;
      const retained = current.filter((entry) => entry.id !== stored.id);
      // Re-adding a stored id replaces it, so only a tip that grows the library can be refused.
      if (retained.length >= MAX_CUSTOM_BRUSH_TIPS) return 'full';
      const next = [...retained, stored];
      if (!persist(next)) return 'storage-error';
      ports.set((state) => ({ customBrushTips: next, decodedBrushTips: { ...state.decodedBrushTips, [tip.id]: tip } }));
      return 'added';
    },
    cacheDecodedBrushTip: (tip) => ports.set((state) => state.decodedBrushTips[tip.id] === tip ? {} : { decodedBrushTips: { ...state.decodedBrushTips, [tip.id]: tip } }),
    deleteCustomBrushTip: (id) => {
      const current = ports.get().customBrushTips;
      if (!current.some((entry) => entry.id === id)) return 'not-found';
      const next = current.filter((entry) => entry.id !== id);
      if (!persist(next)) return 'storage-error';
      ports.set((state) => { const decodedBrushTips = { ...state.decodedBrushTips }; delete decodedBrushTips[id]; return { customBrushTips: next, decodedBrushTips }; });
      return 'deleted';
    },
  };
}
