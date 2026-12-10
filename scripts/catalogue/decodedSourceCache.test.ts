import { mkdtempSync, mkdirSync, readdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import jpeg from 'jpeg-js';
import { PNG } from 'pngjs';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import * as decode from '../marketplaceBatch/decode';
import {
  createDecodedSourceCache, decodedSourceKey, decodeSourceSrgbCached, joinDecodedSourceCache, sweepDeadDecodedSourceCaches,
  type DecodedSourceCache,
} from './decodedSourceCache';

function exifSegment(orientation: number): Buffer {
  const tiff = Buffer.alloc(26);
  tiff.write('MM', 0, 2, 'ascii');
  tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4);
  tiff.writeUInt16BE(1, 8); tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12);
  tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18);
  const payload = Buffer.concat([Buffer.from('Exif\0\0'), tiff]);
  const head = Buffer.from([0xff, 0xe1, 0, 0]);
  head.writeUInt16BE(payload.length + 2, 2);
  return Buffer.concat([head, payload]);
}

function pixels(width: number, height: number, seed: number, alpha = false): Buffer {
  const data = Buffer.alloc(width * height * 4);
  for (let i = 0; i < width * height; i++) {
    data[i * 4] = (i * 7 + seed) & 255; data[i * 4 + 1] = (i * 13 + 5 * seed) & 255; data[i * 4 + 2] = (i * 29 + 11) & 255;
    data[i * 4 + 3] = alpha ? (i * 3) & 255 : 255;
  }
  return data;
}

function syntheticJpeg(width: number, height: number, orientation: number, seed = 1): Uint8Array {
  const encoded = jpeg.encode({ data: pixels(width, height, seed), width, height }, 90).data;
  return new Uint8Array(Buffer.concat([encoded.subarray(0, 2), exifSegment(orientation), encoded.subarray(2)]));
}

function syntheticPng(width: number, height: number, alpha: boolean, seed = 1): Uint8Array {
  const png = new PNG({ width, height });
  pixels(width, height, seed, alpha).copy(png.data);
  return new Uint8Array(PNG.sync.write(png));
}

let root = '';
let cache = null as DecodedSourceCache | null;
beforeEach(() => { root = mkdtempSync(join(tmpdir(), 'decoded-cache-test-')); });
afterEach(() => {
  cache?.close();
  cache = null;
  vi.restoreAllMocks();
  rmSync(root, { recursive: true, force: true });
});

function open(capBytes = 1024 ** 3): DecodedSourceCache {
  const opened = createDecodedSourceCache({ root, capBytes });
  if (!opened) throw new Error('cache did not open');
  return cache = opened;
}

const sizes: readonly (readonly [number, number])[] = [[17, 9], [64, 48], [301, 157]];

describe('decodeSourceSrgbCached', () => {
  const cases = [
    ...sizes.flatMap(([w, h]) => [1, 6].map(orientation => ({ name: `jpeg ${w}x${h} orientation ${orientation}`, bytes: () => syntheticJpeg(w, h, orientation) }))),
    ...sizes.map(([w, h]) => ({ name: `png ${w}x${h}`, bytes: () => syntheticPng(w, h, false) })),
    ...sizes.map(([w, h]) => ({ name: `png ${w}x${h} alpha`, bytes: () => syntheticPng(w, h, true) })),
  ];
  for (const sample of cases) it(`a hit equals a fresh decode byte for byte: ${sample.name}`, async () => {
    const store = open();
    const bytes = sample.bytes();
    const fresh = await decode.decodeSourceSrgb(bytes);
    if (!fresh.ok) throw new Error(fresh.reason);
    const spy = vi.spyOn(decode, 'decodeSourceSrgb');
    const first = await decodeSourceSrgbCached(bytes, undefined, 'share', store);
    expect(spy).toHaveBeenCalledTimes(1);
    const hit = await decodeSourceSrgbCached(bytes, undefined, 'share', store);
    const consumed = await decodeSourceSrgbCached(bytes, undefined, 'consume', store);
    expect(spy).toHaveBeenCalledTimes(1);
    for (const result of [first, hit, consumed]) expect(result).toStrictEqual(fresh);
    if (!hit.ok || !consumed.ok || !first.ok) throw new Error('decode failed');
    // Each hit owns a fresh buffer: no shared memory with any other result.
    expect(hit.source.rgba.buffer).not.toBe(consumed.source.rgba.buffer);
    expect(hit.source.rgba.byteOffset).toBe(0);
    expect(hit.source.rgba.buffer.byteLength).toBe(hit.source.rgba.byteLength);
    hit.source.rgba.fill(0);
    expect(consumed.source.rgba).toStrictEqual(fresh.source.rgba);
    // Consume removed the entry, so the next read decodes again.
    await decodeSourceSrgbCached(bytes, undefined, 'consume', store);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('a consume miss is not stored, and a failed decode is never cached', async () => {
    const store = open();
    const spy = vi.spyOn(decode, 'decodeSourceSrgb');
    const bytes = syntheticJpeg(20, 10, 1);
    await decodeSourceSrgbCached(bytes, undefined, 'consume', store);
    await decodeSourceSrgbCached(bytes, undefined, 'consume', store);
    expect(spy).toHaveBeenCalledTimes(2);
    const broken = new Uint8Array([1, 2, 3, 4]);
    expect((await decodeSourceSrgbCached(broken, undefined, 'share', store)).ok).toBe(false);
    expect((await decodeSourceSrgbCached(broken, undefined, 'share', store)).ok).toBe(false);
    expect(spy).toHaveBeenCalledTimes(4);
    expect(readdirSync(store.directory)).toEqual([]);
  });

  it('a corrupted entry, a torn entry and a missing file all fall back to decoding', async () => {
    const store = open();
    const bytes = syntheticJpeg(40, 30, 6);
    const fresh = await decode.decodeSourceSrgb(bytes);
    const spy = vi.spyOn(decode, 'decodeSourceSrgb');
    const entry = join(store.directory, `${decodedSourceKey(bytes)}.bin`);
    const corruptions: ((file: Buffer) => Buffer)[] = [
      file => { const copy = Buffer.from(file); copy[copy.length - 5] ^= 0xff; return copy; },
      file => file.subarray(0, file.length - 100),
      file => { const copy = Buffer.from(file); copy[0] = 0; return copy; },
      () => Buffer.alloc(0),
    ];
    let decodes = 0;
    for (const corrupt of corruptions) {
      await decodeSourceSrgbCached(bytes, undefined, 'share', store);
      decodes += 1;
      writeFileSync(entry, corrupt(readFileSync(entry)));
      expect(await decodeSourceSrgbCached(bytes, undefined, 'share', store)).toStrictEqual(fresh);
      decodes += 1;
      expect(spy).toHaveBeenCalledTimes(decodes);
      rmSync(entry, { force: true });
    }
    expect(await decodeSourceSrgbCached(bytes, undefined, 'consume', store)).toStrictEqual(fresh);
    expect(spy).toHaveBeenCalledTimes(decodes + 1);
  });

  it('the sha check is what rejects a pixel-level corruption (break and restore)', async () => {
    const store = open();
    const bytes = syntheticPng(32, 32, false);
    await decodeSourceSrgbCached(bytes, undefined, 'share', store);
    const entry = join(store.directory, `${decodedSourceKey(bytes)}.bin`);
    const file = readFileSync(entry);
    file[file.length - 1] ^= 0x01;
    writeFileSync(entry, file);
    const fresh = await decode.decodeSourceSrgb(bytes);
    expect(await decodeSourceSrgbCached(bytes, undefined, 'share', store)).toStrictEqual(fresh);
  });

  it('a full cap decodes as today and evicts already-read entries oldest first, never unread ones', async () => {
    const photos = [1, 2, 3, 4].map(seed => syntheticJpeg(50, 50, 1, seed));
    const entryBytes = 50 * 50 * 4 + 400;
    const store = open(entryBytes * 2 + 100);
    const key = (bytes: Uint8Array) => `${decodedSourceKey(bytes)}.bin`;
    const present = () => readdirSync(store.directory).sort();
    for (const photo of photos.slice(0, 2)) await decodeSourceSrgbCached(photo, undefined, 'share', store);
    expect(present()).toEqual([key(photos[0]!), key(photos[1]!)].sort());
    // Full of unread entries: the third photo still decodes and is not stored; nothing is evicted.
    const fresh = await decode.decodeSourceSrgb(photos[2]!);
    expect(await decodeSourceSrgbCached(photos[2]!, undefined, 'share', store)).toStrictEqual(fresh);
    expect(present()).toEqual([key(photos[0]!), key(photos[1]!)].sort());
    // Read photo 1, then photo 0: both become evictable, photo 1 read first, so it goes first.
    await decodeSourceSrgbCached(photos[1]!, undefined, 'share', store);
    await new Promise(resolve => setTimeout(resolve, 20));
    await decodeSourceSrgbCached(photos[0]!, undefined, 'share', store);
    await decodeSourceSrgbCached(photos[2]!, undefined, 'share', store);
    expect(present()).toEqual([key(photos[0]!), key(photos[2]!)].sort());
    await decodeSourceSrgbCached(photos[3]!, undefined, 'share', store);
    expect(present()).toEqual([key(photos[2]!), key(photos[3]!)].sort());
  });

  it('an I/O error while writing is a miss, never a failed photo', async () => {
    const store = open();
    const bytes = syntheticJpeg(30, 30, 1);
    rmSync(store.directory, { recursive: true });
    const fresh = await decode.decodeSourceSrgb(bytes);
    expect(await decodeSourceSrgbCached(bytes, undefined, 'share', store)).toStrictEqual(fresh);
    expect(await decodeSourceSrgbCached(bytes, undefined, 'consume', store)).toStrictEqual(fresh);
  });
});

describe('cache directory lifecycle', () => {
  it('is private, shared with a joined worker, and removed on close by its owner only', async () => {
    const store = open();
    expect(statSync(store.directory).mode & 0o777).toBe(0o700);
    expect(store.directory.startsWith(root)).toBe(true);
    const worker = joinDecodedSourceCache(store.directory);
    if (!worker) throw new Error('join failed');
    const bytes = syntheticJpeg(24, 16, 6);
    const spy = vi.spyOn(decode, 'decodeSourceSrgb');
    await decodeSourceSrgbCached(bytes, undefined, 'share', worker);
    await decodeSourceSrgbCached(bytes, undefined, 'consume', store);
    expect(spy).toHaveBeenCalledTimes(1);
    worker.close();
    expect(statSync(store.directory).isDirectory()).toBe(true);
    store.close();
    expect(readdirSync(root)).toEqual([]);
  });

  it('refuses to join a directory others can read', () => {
    const open = join(root, 'shared');
    mkdirSync(open, { mode: 0o755 });
    expect(joinDecodedSourceCache(open)).toBeNull();
  });

  it('sweeps a dead parent directory at the next start and keeps a live one', () => {
    const live = join(root, `gimpshop-decoded-${process.pid}-ab12`);
    const dead = join(root, 'gimpshop-decoded-999999-cd34');
    const unrelated = join(root, 'gimpshop-decoded-notes');
    for (const path of [live, dead, unrelated]) mkdirSync(path, { mode: 0o700 });
    expect(sweepDeadDecodedSourceCaches(root)).toBe(1);
    expect(readdirSync(root).sort()).toEqual([live, unrelated].map(path => path.slice(root.length + 1)).sort());
    open();
    expect(readdirSync(root)).toHaveLength(3);
  });
});
