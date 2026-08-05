import { describe, expect, it } from 'vitest';
import { BRUSH_TIP_LIBRARY_STORAGE_KEY, loadBrushTipLibrary, persistBrushTipLibrary, type BrushTipStorage, type StoredBrushTip } from './brushTipLibrary';

const tip = (id = 'custom:one'): StoredBrushTip => ({ id, name: 'One', width: 32, height: 16, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
function memoryStorage(): BrushTipStorage & { values: Map<string, string> } {
  const values = new Map<string, string>();
  return { values, getItem: (key) => values.get(key) ?? null, setItem: (key, value) => { values.set(key, value); } };
}

describe('brush tip library persistence', () => {
  it('round-trips normalized entries through local storage', () => {
    const storage = memoryStorage();
    expect(persistBrushTipLibrary([tip()], storage)).toBe(true);
    expect(loadBrushTipLibrary(storage)).toEqual([tip()]);
    expect(storage.values.has(BRUSH_TIP_LIBRARY_STORAGE_KEY)).toBe(true);
  });
  it('ignores invalid and duplicate persisted entries', () => {
    const storage = memoryStorage();
    storage.setItem(BRUSH_TIP_LIBRARY_STORAGE_KEY, JSON.stringify([tip(), tip(), { ...tip('bad'), id: 'not-custom' }]));
    expect(loadBrushTipLibrary(storage)).toEqual([tip()]);
  });
  it('fails soft when storage quota rejects a write', () => {
    const storage: BrushTipStorage = { getItem: () => null, setItem: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); } };
    expect(persistBrushTipLibrary([tip()], storage)).toBe(false);
  });
});
