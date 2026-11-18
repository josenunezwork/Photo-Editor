import { mkdtemp, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SALIENT_OBJECT_MODEL } from '@/lib/segmentation/salientObjectModel';
import { LocalObjectModelCorruptError, ensureSalientObjectModel, localModelCacheDirectory } from './localObjectModel';

const roots: string[] = [];
afterEach(async () => { await Promise.all(roots.splice(0).map(path => rm(path, { recursive: true, force: true }))); });
async function cacheDirectory() { const path = await mkdtemp(join(tmpdir(), 'gimpshop-models-')); roots.push(path); return path; }

describe('the command-line model cache', () => {
  it('lives under ~/.cache/gimpshop/models unless GIMPSHOP_MODEL_CACHE moves it', () => {
    expect(localModelCacheDirectory({ HOME: '/home/a' } as NodeJS.ProcessEnv)).toMatch(/\.cache\/gimpshop\/models$/);
    expect(localModelCacheDirectory({ GIMPSHOP_MODEL_CACHE: '/tmp/m' } as NodeJS.ProcessEnv)).toBe('/tmp/m');
  });

  it('downloads only the pinned URL, without credentials, and never caches bytes that fail the hash', async () => {
    const directory = await cacheDirectory();
    const fetch = vi.fn(async (_url: string, _init: RequestInit) => new Response(new Uint8Array(1024)));
    await expect(ensureSalientObjectModel({ directory, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toBeInstanceOf(LocalObjectModelCorruptError);
    expect(fetch).toHaveBeenCalledOnce();
    const [url, init] = fetch.mock.calls[0]!;
    const request = new Request(url, init);
    expect(request.url).toBe(SALIENT_OBJECT_MODEL.url);
    expect(new URL(request.url).search).toBe('');
    expect(request.method).toBe('GET');
    expect(request.body).toBeNull();
    expect([...request.headers]).toEqual([]);
    expect(request.credentials).toBe('omit');
    expect(request.referrerPolicy).toBe('no-referrer');
    expect(await readdir(directory)).toEqual([]);
  });

  it('deletes a tampered cached copy and fetches again', async () => {
    const directory = await cacheDirectory();
    await writeFile(join(directory, SALIENT_OBJECT_MODEL.fileName), new Uint8Array(64));
    const fetch = vi.fn(async () => new Response('missing', { status: 404 }));
    await expect(ensureSalientObjectModel({ directory, fetch: fetch as unknown as typeof globalThis.fetch })).rejects.toThrow('could not be downloaded (404)');
    expect(fetch).toHaveBeenCalledOnce();
    expect(await readdir(directory)).toEqual([]);
  });
});
