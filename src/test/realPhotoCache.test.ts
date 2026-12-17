import { mkdir, mkdtemp, rm, writeFile, utimes } from 'node:fs/promises';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import { clearRealPhotoCache, readRealPhoto, realPhotoCacheStats, REAL_PHOTO_CACHE_MAX_BYTES, setRealPhotoCacheMaxBytes } from './realPhotoCache';

function syntheticJpeg(width: number, height: number, seed: number): Uint8Array {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i + seed) & 255; data[i + 1] = (i * 3 + seed) & 255; data[i + 2] = seed; data[i + 3] = 255;
  }
  return new Uint8Array(jpeg.encode({ width, height, data }, 90).data);
}

describe('realPhotoCache', () => {
  let dir = '';
  beforeAll(async () => {
    await mkdir('.tmp', { recursive: true });
    dir = await mkdtemp(join('.tmp', 'real-photo-cache-'));
  });
  afterAll(async () => { await rm(dir, { recursive: true, force: true }); });
  beforeEach(() => clearRealPhotoCache());

  it('decodes once per file and counts hits and misses', async () => {
    const path = join(dir, 'a.jpg');
    await writeFile(path, syntheticJpeg(16, 16, 1));
    const first = await readRealPhoto(path);
    const second = await readRealPhoto(path);
    expect(first).toMatchObject({ width: 16, height: 16 });
    expect(Array.from(second.rgba)).toEqual(Array.from(first.rgba));
    expect(realPhotoCacheStats()).toMatchObject({ hits: 1, misses: 1, entries: 1 });
  });

  it('hands each caller its own pixels: mutating one read does not change the next', async () => {
    const path = join(dir, 'b.jpg');
    await writeFile(path, syntheticJpeg(8, 8, 2));
    const first = await readRealPhoto(path);
    const before = first.rgba[0]!;
    first.rgba[0] = (before + 1) & 255;
    const second = await readRealPhoto(path);
    expect(second.rgba[0]).toBe(before);
    expect(second.rgba.buffer).not.toBe(first.rgba.buffer);
  });

  it('re-decodes when the file changes (size or mtime)', async () => {
    const path = join(dir, 'c.jpg');
    await writeFile(path, syntheticJpeg(8, 8, 3));
    await readRealPhoto(path);
    await writeFile(path, syntheticJpeg(8, 8, 3));
    await utimes(path, new Date(1_000_000), new Date(2_000_000));
    await readRealPhoto(path);
    expect(realPhotoCacheStats().misses).toBe(2);
  });

  it('caps cached bytes and evicts the least recently used file', async () => {
    expect(REAL_PHOTO_CACHE_MAX_BYTES).toBe(512 * 1024 * 1024);
    const one = 32 * 32 * 4;
    const previous = setRealPhotoCacheMaxBytes(2 * one);
    try {
      const [p1, p2, p3] = ['d1.jpg', 'd2.jpg', 'd3.jpg'].map(n => join(dir, n)) as [string, string, string];
      for (const [i, p] of [p1, p2, p3].entries()) await writeFile(p, syntheticJpeg(32, 32, 10 + i));
      await readRealPhoto(p1);
      await readRealPhoto(p2);
      await readRealPhoto(p1); // p1 is now the most recently used; p2 is the eviction candidate.
      await readRealPhoto(p3);
      expect(realPhotoCacheStats()).toMatchObject({ hits: 1, misses: 3, evictions: 1, entries: 2, bytes: 2 * one });
      await readRealPhoto(p1);
      await readRealPhoto(p3);
      expect(realPhotoCacheStats()).toMatchObject({ hits: 3, misses: 3 });
      await readRealPhoto(p2);
      expect(realPhotoCacheStats()).toMatchObject({ misses: 4, evictions: 2, entries: 2, bytes: 2 * one });
      // A file larger than the whole cap is decoded and returned but never cached.
      setRealPhotoCacheMaxBytes(one - 1);
      expect(realPhotoCacheStats()).toMatchObject({ entries: 0, bytes: 0 });
      await readRealPhoto(p1);
      expect(realPhotoCacheStats()).toMatchObject({ entries: 0, bytes: 0 });
    } finally {
      setRealPhotoCacheMaxBytes(previous);
    }
  });

  it('refuses held-out paths without touching the disk', async () => {
    await expect(readRealPhoto('tests/fixtures/photos/smb/holdout/x.jpg')).rejects.toThrow(/held-out/);
    await expect(readRealPhoto('/x/Held_Out/y.jpg')).rejects.toThrow(/held-out/);
    expect(realPhotoCacheStats()).toMatchObject({ hits: 0, misses: 0 });
  });
});
