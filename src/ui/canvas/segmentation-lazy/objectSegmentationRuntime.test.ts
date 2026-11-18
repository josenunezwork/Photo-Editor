import { describe, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LOCAL_MODEL_CACHE, LocalObjectModelCorruptError, loadSalientObjectModelBytes } from './objectSegmentationRuntime';

function fakeCaches(entry?: Uint8Array<ArrayBuffer>) {
  const stored = new Map<string, Response>(entry ? [[SALIENT_OBJECT_MODEL.url, new Response(entry)]] : []);
  const cache = {
    match: vi.fn(async (url: string) => stored.get(url)),
    put: vi.fn(async (url: string, response: Response) => { stored.set(url, response); }),
    delete: vi.fn(async (url: string) => stored.delete(url)),
  };
  return { caches: { open: vi.fn(async () => cache as unknown as Cache) }, cache, stored };
}

describe('the browser model download', () => {
  it('fetches the pinned URL without credentials or referrer and never caches bytes that fail the hash', async () => {
    const { caches, cache } = fakeCaches();
    const fetch = vi.fn(async () => new Response(new Uint8Array(32)));
    await expect(loadSalientObjectModelBytes({ caches, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(caches.open).toHaveBeenCalledWith(LOCAL_MODEL_CACHE);
    expect(fetch).toHaveBeenCalledWith(SALIENT_OBJECT_MODEL.url, expect.objectContaining({ credentials: 'omit', referrerPolicy: 'no-referrer' }));
    expect(cache.put).not.toHaveBeenCalled();
  });

  it('drops a cached copy that fails the hash before downloading again', async () => {
    const { caches, cache, stored } = fakeCaches(new Uint8Array(16));
    const fetch = vi.fn(async () => new Response('gone', { status: 503 }));
    await expect(loadSalientObjectModelBytes({ caches, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toThrow('(503)');
    expect(cache.delete).toHaveBeenCalledWith(SALIENT_OBJECT_MODEL.url);
    expect(stored.size).toBe(0);
  });

  it('still works without Cache Storage', async () => {
    const fetch = vi.fn(async () => new Response(new Uint8Array(8)));
    await expect(loadSalientObjectModelBytes({ caches: null, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(fetch).toHaveBeenCalledOnce();
  });
});
