import { describe, expect, it, vi } from 'vitest';

import type { PixelBuffer } from '@/lib/export/encode';

import { CullPreviewCache } from './cullPreviewCache';

function pixels(bytes: number): PixelBuffer {
  return { width: 1, height: bytes / 4, data: new Uint8Array(bytes) };
}

function deferred<T>() {
  let resolve: (value: T) => void = () => undefined;
  const promise = new Promise<T>((settle) => {
    resolve = settle;
  });
  return { promise, resolve };
}

describe('CullPreviewCache', () => {
  it('uses backing-buffer bytes, evicts least-recent previews, and never retains an over-cap view', async () => {
    const cache = new CullPreviewCache(8);
    const first = pixels(4);
    const second = pixels(4);
    const third = pixels(4);

    await cache.load('first', async () => first);
    await cache.load('second', async () => second);
    expect(cache.get('first')).toBe(first); // first is now most-recent.
    await cache.load('third', async () => third);

    expect(cache.get('second')).toBeNull();
    expect(cache.get('first')).toBe(first);
    expect(cache.get('third')).toBe(third);
    expect(cache.retainedByteLength).toBe(8);

    const largeBacking = new Uint8Array(16);
    const smallView: PixelBuffer = { width: 1, height: 1, data: largeBacking.subarray(0, 4) };
    await cache.load('small-view', async () => smallView);
    expect(cache.get('small-view')).toBeNull();
    expect(cache.retainedByteLength).toBe(8);
  });

  it('keeps the next photo when a farther one arrives and there is no room for both', async () => {
    const cache = new CullPreviewCache(8);
    cache.cancelOutside(new Set(['current', 'next', 'after-next', 'previous']));
    await cache.load('previous', async () => pixels(4));
    await cache.load('next', async () => pixels(4));
    await cache.load('current', async () => pixels(4));
    expect(cache.get('previous')).toBeNull();
    await cache.load('after-next', async () => pixels(4));
    expect(cache.get('current')).not.toBeNull();
    expect(cache.get('next')).not.toBeNull();
    expect(cache.get('after-next')).toBeNull();
    expect(cache.retainedByteLength).toBe(8);
  });

  it('returns a cached preview and coalesces a current load with its prefetch', async () => {
    const cache = new CullPreviewCache();
    const value = pixels(4);
    const cachedLoader = vi.fn(async () => value);
    await cache.load('snapshot:one', cachedLoader);
    expect(await cache.load('snapshot:one', cachedLoader)).toBe(value);
    expect(cachedLoader).toHaveBeenCalledTimes(1);

    const pending = deferred<PixelBuffer | null>();
    const loader = vi.fn(() => pending.promise);
    const current = cache.load('snapshot:two', loader);
    const prefetch = cache.load('snapshot:two', loader);
    expect(loader).toHaveBeenCalledTimes(1);
    pending.resolve(value);
    await expect(current).resolves.toBe(value);
    await expect(prefetch).resolves.toBe(value);
  });

  it('retires a removed document and ignores its late load completion', async () => {
    const cache = new CullPreviewCache();
    const pending = deferred<PixelBuffer | null>();
    const request = cache.load('snapshot:removed', () => pending.promise);

    cache.prune(new Set());
    pending.resolve(pixels(4));
    await request;

    expect(cache.get('snapshot:removed')).toBeNull();
    expect(cache.retainedByteLength).toBe(0);
  });

  it('does not let an invalidated same-key request overwrite its replacement', async () => {
    const cache = new CullPreviewCache();
    const oldLoad = deferred<PixelBuffer | null>();
    const replacementLoad = deferred<PixelBuffer | null>();
    const oldPixels = pixels(4);
    const replacementPixels = pixels(4);
    replacementPixels.data[0] = 7;

    const oldRequest = cache.load('snapshot:reused-key', () => oldLoad.promise);
    cache.prune(new Set());
    const replacementRequest = cache.load('snapshot:reused-key', () => replacementLoad.promise);
    replacementLoad.resolve(replacementPixels);
    await replacementRequest;
    oldLoad.resolve(oldPixels);
    await oldRequest;

    expect(cache.get('snapshot:reused-key')).toBe(replacementPixels);
    expect(cache.retainedByteLength).toBe(4);
  });

  it('retires every cached value on dispose and ignores later completions', async () => {
    const cache = new CullPreviewCache();
    await cache.load('snapshot:shown', async () => pixels(4));
    const pending = deferred<PixelBuffer | null>();
    const request = cache.load('snapshot:closing', () => pending.promise);

    cache.dispose();
    pending.resolve(pixels(4));
    await request;

    expect(cache.retainedByteLength).toBe(0);
    expect(cache.get('snapshot:shown')).toBeNull();
    expect(cache.get('snapshot:closing')).toBeNull();
  });

  it('keys desktop folder-linked sources by grantId and path', () => {
    const cache = new CullPreviewCache();
    expect(cache.keyFor({ source: { kind: 'folder', grantId: 'g1', path: 'a/b.jpg' } })).toBe('folder:g1:a/b.jpg');
    expect(cache.keyFor({ source: { kind: 'folder', grantId: 'g1', path: 'a/c.jpg' } })).toBe('folder:g1:a/c.jpg');
    expect(cache.keyFor({ source: { kind: 'placeholder', reason: 'remote-handle' } })).toBeNull();
  });
});

it('cancels work outside the navigation window and does not retain a stale completion', async () => {
  const cache = new CullPreviewCache();
  let signal: AbortSignal | undefined;
  let finish: (value: { width: number; height: number; data: Uint8Array }) => void = () => undefined;
  const pending = cache.load('old', abort => {
    signal = abort;
    return new Promise(resolve => { finish = resolve; });
  });
  cache.cancelOutside(new Set(['current', 'next', 'previous']));
  expect(signal?.aborted).toBe(true);
  finish({ width: 1, height: 1, data: new Uint8Array(4) });
  await pending;
  expect(cache.get('old')).toBeNull();
});
