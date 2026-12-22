import { IDBFactory } from 'fake-indexeddb';
import { describe, expect, it, vi } from 'vitest';

import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { createBrandKitLogoStore } from './brandKitLogoStore';
import { BRAND_KIT_LIMITS } from './brandKitStore';

const png = (width = 4, height = 2) => encodeRgba8Png({ width, height, data: new Uint8Array(width * height * 4).fill(200) });
const HOUR = 60 * 60_000;

async function saved(store: ReturnType<typeof createBrandKitLogoStore>, now?: number) {
  const result = await store.save(png(), now);
  if (result.status !== 'saved') throw new Error(result.status);
  return result.ref;
}

describe('brandKitLogoStore', () => {
  it('gives back the PNG it was given, and nothing once it is removed', async () => {
    const store = createBrandKitLogoStore(new IDBFactory());
    const ref = await saved(store);
    expect(ref).toMatchObject({ width: 4, height: 2, bytes: png().byteLength });
    expect(await store.read(ref)).toEqual(png());
    expect(await store.read({ ...ref, width: 5 })).toBeNull();
    expect(await store.remove([ref.id])).toBe(true);
    expect(await store.read(ref)).toBeNull();
  });

  it('refuses anything but a plain PNG inside the limits', async () => {
    const store = createBrandKitLogoStore(new IDBFactory());
    expect(await store.save(new Uint8Array(64))).toEqual({ status: 'invalid' });
    expect(await store.save(png(BRAND_KIT_LIMITS.maxLogoDimension + 1, 1))).toEqual({ status: 'invalid' });
  });

  it('sweeps rows no kit uses once they are an hour old, and only those', async () => {
    const store = createBrandKitLogoStore(new IDBFactory());
    const now = 10 * HOUR;
    const used = await saved(store, 0);
    const orphan = await saved(store, 0);
    const fresh = await saved(store, now - 1);
    await store.sweep([used.id], now);
    expect(await store.read(used)).not.toBeNull();
    expect(await store.read(orphan)).toBeNull();
    expect(await store.read(fresh)).not.toBeNull();
  });

  it('tells a full disk from any other failure', async () => {
    const failing = (name: string) => createBrandKitLogoStore({ open: () => { throw new DOMException('no', name); } } as unknown as IDBFactory);
    expect(await failing('QuotaExceededError').save(png())).toEqual({ status: 'full' });
    expect(await failing('UnknownError').save(png())).toEqual({ status: 'failed' });
    expect(await failing('UnknownError').remove(['bl-0123456789abcdef'])).toBe(false);
    vi.stubGlobal('indexedDB', undefined);
    try { expect(await createBrandKitLogoStore().save(png())).toEqual({ status: 'failed' }); } finally { vi.unstubAllGlobals(); }
  });
});
