import { describe, expect, it } from 'vitest';
import type { StoredBrushTip } from '@/lib/shell/brushTipLibrary';
import type { BrushTip } from '@/tools/paint/brushTip';
import { createBrushTipLibrarySlice, type BrushTipSliceState } from './brushTipSlice';

const stored: StoredBrushTip = { id: 'custom:one', name: 'One', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' };
const decoded: BrushTip = { id: stored.id, name: stored.name, width: 1, height: 1, mask: new Float32Array([1]) };
function harness(persist = () => true) {
  let state: BrushTipSliceState = { customBrushTips: [], decodedBrushTips: {} };
  const set = (partial: Partial<BrushTipSliceState> | ((current: BrushTipSliceState) => Partial<BrushTipSliceState>)) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }; };
  const slice = createBrushTipLibrarySlice({ set, get: () => state, load: () => [], persist });
  state = { ...state, ...slice };
  return { get: () => state, slice };
}
describe('brush tip library slice', () => {
  it('adds, caches, and deletes a decoded custom tip', () => {
    const { get, slice } = harness();
    expect(slice.addCustomBrushTip(stored, decoded)).toBe('added');
    expect(get().customBrushTips).toEqual([stored]);
    expect(get().decodedBrushTips[stored.id]).toBe(decoded);
    expect(slice.deleteCustomBrushTip(stored.id)).toBe('deleted');
    expect(get()).toMatchObject({ customBrushTips: [], decodedBrushTips: {} });
  });
  it('does not mutate state when persistence fails', () => {
    const { get, slice } = harness(() => false);
    expect(slice.addCustomBrushTip(stored, decoded)).toBe('storage-error');
    expect(get()).toMatchObject({ customBrushTips: [], decodedBrushTips: {} });
  });
});
