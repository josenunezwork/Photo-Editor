import { describe, expect, it } from 'vitest';
import { MAX_CUSTOM_BRUSH_TIPS, type StoredBrushTip } from '@/lib/shell/brushTipLibrary';
import type { BrushTip } from '@/tools/paint/brushTip';
import { createBrushTipLibrarySlice, type BrushTipSliceState } from './brushTipSlice';

const stored: StoredBrushTip = { id: 'custom:one', name: 'One', width: 1, height: 1, dataUrl: 'data:image/png;base64,AA==' };
const decoded: BrushTip = { id: stored.id, name: stored.name, width: 1, height: 1, mask: new Float32Array([1]) };
function harness(persist = () => true, initial: StoredBrushTip[] = []) {
  let state: BrushTipSliceState = { customBrushTips: initial, decodedBrushTips: {} };
  const set = (partial: Partial<BrushTipSliceState> | ((current: BrushTipSliceState) => Partial<BrushTipSliceState>)) => { state = { ...state, ...(typeof partial === 'function' ? partial(state) : partial) }; };
  const slice = createBrushTipLibrarySlice({ set, get: () => state, load: () => initial, persist });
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
  it('replaces a tip with the same id in a full library instead of refusing it as full', () => {
    const full = Array.from({ length: MAX_CUSTOM_BRUSH_TIPS }, (_, index) => ({ ...stored, id: index === 0 ? stored.id : 'custom:' + index }));
    const { get, slice } = harness(() => true, full);
    const renamed = { ...stored, name: 'Renamed' };
    expect(slice.addCustomBrushTip(renamed, decoded)).toBe('added');
    expect(get().customBrushTips).toHaveLength(MAX_CUSTOM_BRUSH_TIPS);
    expect(get().customBrushTips.at(-1)).toEqual(renamed);
    expect(slice.addCustomBrushTip({ ...stored, id: 'custom:new' }, { ...decoded, id: 'custom:new' })).toBe('full');
  });
});
