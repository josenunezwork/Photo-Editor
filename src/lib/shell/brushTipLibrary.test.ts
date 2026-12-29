import { afterEach, describe, expect, it, vi } from 'vitest';
import { BRUSH_TIP_LIBRARY_STORAGE_KEY, loadBrushTipLibrary, persistBrushTipLibrary, type BrushTipStorage, type StoredBrushTip } from './brushTipLibrary';
import { decodeStoredBrushTip } from './brushTipImages';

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
  it('keeps a tip or a whole list that only a newer version can read', () => {
    const storage = memoryStorage();
    const newer = { id: 'custom:newer', name: 'Newer', format: 'svg', paths: [1.50] };
    storage.setItem(BRUSH_TIP_LIBRARY_STORAGE_KEY, JSON.stringify([tip(), newer]));
    expect(persistBrushTipLibrary([...loadBrushTipLibrary(storage), tip('custom:two')], storage)).toBe(true);
    expect(JSON.parse(storage.getItem(BRUSH_TIP_LIBRARY_STORAGE_KEY)!)).toEqual([tip(), tip('custom:two'), newer]);

    const envelope = JSON.stringify({ version: 2, tips: [newer] });
    storage.setItem(BRUSH_TIP_LIBRARY_STORAGE_KEY, envelope);
    expect(persistBrushTipLibrary([tip()], storage)).toBe(false);
    expect(storage.getItem(BRUSH_TIP_LIBRARY_STORAGE_KEY)).toBe(envelope);
  });
  it('fails soft when storage quota rejects a write', () => {
    const storage: BrushTipStorage = { getItem: () => null, setItem: () => { throw new DOMException('Quota exceeded', 'QuotaExceededError'); } };
    expect(persistBrushTipLibrary([tip()], storage)).toBe(false);
  });
});

// Regression guard for the shipped `connect-src 'self'` policy: fetching our own
// `data:` URL is refused in every built artifact, so the stored-tip decode path
// must never reach the network stack.
describe('stored brush tip decoding', () => {
  afterEach(() => { vi.unstubAllGlobals(); });

  it('decodes the stored data URL without calling fetch', async () => {
    const fetchSpy = vi.fn(() => Promise.reject(new Error('fetch must not be used')));
    const decoded: Blob[] = [];
    vi.stubGlobal('fetch', fetchSpy);
    vi.stubGlobal('createImageBitmap', (blob: Blob) => { decoded.push(blob); return Promise.reject(new Error('stop after decode')); });

    await expect(decodeStoredBrushTip(tip())).rejects.toThrow('stop after decode');
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(decoded).toHaveLength(1);
    expect(decoded[0]?.type).toBe('image/png');
    expect(decoded[0]?.size).toBe(8);
  });

  it('rejects a data URL with no base64 payload separator', async () => {
    vi.stubGlobal('fetch', vi.fn(() => Promise.reject(new Error('fetch must not be used'))));
    vi.stubGlobal('createImageBitmap', () => Promise.reject(new Error('must not be reached')));
    await expect(decodeStoredBrushTip({ ...tip(), dataUrl: 'data:image/png;base64' })).rejects.toThrow('could not decode the brush tip image');
  });
});
