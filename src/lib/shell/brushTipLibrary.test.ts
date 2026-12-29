import { afterEach, describe, expect, it, vi } from 'vitest';
import type { StoredBrushTip } from './brushTipLibrary';
import { decodeStoredBrushTip } from './brushTipImages';

const tip = (id = 'custom:one'): StoredBrushTip => ({ id, name: 'One', width: 32, height: 16, dataUrl: 'data:image/png;base64,iVBORw0KGgo=' });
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
