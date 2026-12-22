import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises';
import { join, resolve } from 'node:path';
import { afterEach, describe, expect, it, beforeEach, vi } from 'vitest';
import { folderOf, scanCatalogueFolder, NO_ORIGINALS } from './catalogueFolderInput';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import {
  existsSync,
  readFileSync,
  mkdtempSync,
  mkdirSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { fileURLToPath } from 'node:url';
import { PNG } from 'pngjs';
import { writeSyntheticDng } from '@/lib/image/rawDng.testFixture';
import { decodeRawImage, RAW_WASM_SHA256 } from '@/lib/image/rawImageDecode';
import { decodeSourceSrgb, decodeSource } from '../marketplaceBatch/decode';
import {
  decodedSourceKey,
  decodeRawSource,
  decodeSourceSrgbCached,
  createDecodedSourceCache,
  joinDecodedSourceCache,
  sweepDeadDecodedSourceCaches,
  type DecodedSourceCache,
} from './localMethod';
import { heldReleaseSources } from './release';
import jpeg from 'jpeg-js';
import { decodeSourceSrgbOrRaw } from './rawSource';
import * as decode from '../marketplaceBatch/decode';
import { tmpdir } from 'node:os';

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });

async function tree(files: readonly string[]) {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/folder-input-test-')); roots.push(root);
  for (const file of files) {
    await mkdir(join(root, folderOf(file)), { recursive: true });
    if (!file.endsWith('/')) await writeFile(join(root, file), file);
  }
  return root;
}

describe('catalogue folder scan', () => {
  it('admits each extension the batch CLI decodes, in any case, and lists every other photo format as skipped', async () => {
    const root = await tree(['a.png', 'b.PNG', 'c.jpg', 'd.JPEG', 'e.jpe', 'f.webp', 'g.WEBP',
      'h.heic', 'i.HEIF', 'j.avif', 'k.tif', 'l.tiff', 'm.gif', 'n.bmp', 'o.psd', 'z-notes.txt', '.DS_Store']);
    const scan = await scanCatalogueFolder(root);
    expect(scan.images).toEqual(['a.png', 'b.PNG', 'c.jpg', 'd.JPEG', 'e.jpe', 'f.webp', 'g.WEBP', 'h.heic', 'i.HEIF']);
    expect(scan.skipped).toEqual([
      ...['j.avif', 'k.tif', 'l.tiff', 'm.gif', 'n.bmp', 'o.psd'].map(source => ({ source, reason: 'unsupported-format', photo: true })),
      { source: 'z-notes.txt', reason: 'not-an-image', photo: false },
    ]);
  });

  it('reads subfolders only when recursive, naming entries by relative path', async () => {
    const root = await tree(['a.jpg', 'sub/b.webp', 'sub/deep/c.png', 'sub/deep/d.avif', 'sub/deep/g.heic', 'only-avif/e.avif', 'empty/', '.hidden/f.jpg']);
    expect(await scanCatalogueFolder(root)).toEqual({
      images: ['a.jpg'],
      skipped: [{ source: 'empty/', reason: 'subfolder-not-read', photo: true }, { source: 'only-avif/', reason: 'subfolder-not-read', photo: true },
        { source: 'sub/', reason: 'subfolder-not-read', photo: true }],
    });
    expect(await scanCatalogueFolder(root, { recursive: true })).toEqual({
      images: ['a.jpg', 'sub/b.webp', 'sub/deep/c.png', 'sub/deep/g.heic'],
      skipped: [{ source: 'only-avif/e.avif', reason: 'unsupported-format', photo: true }, { source: 'sub/deep/d.avif', reason: 'unsupported-format', photo: true }],
    });
  });

  it('refuses held-out names, nested fixture banks and linked originals while walking', async () => {
    await expect(scanCatalogueFolder(await tree(['a.jpg', 'sub/heldout/b.jpg']), { recursive: true })).rejects.toThrow(/held-out/u);
    await expect(scanCatalogueFolder(await tree(['a.jpg', 'sub/fixtures/b.jpg']), { recursive: true })).rejects.toThrow(/fixture/u);
    const linked = await tree(['a.jpg']);
    await symlink(join(linked, 'a.jpg'), join(linked, 'b.jpg'));
    await expect(scanCatalogueFolder(linked)).rejects.toThrow(/regular files/u);
  });

  it('folderOf gives the folder part of a relative path', () => {
    expect([folderOf('a.jpg'), folderOf('sub/a.jpg'), folderOf('sub/deep/a.jpg')]).toEqual(['', 'sub', 'sub/deep']);
  });
});

describe('catalogueFolderInput.raw', () => {
/**
 * Camera RAW (DNG) and `.hif` on the catalogue CLI: admitted by the folder scan, taken over by Method on release,
 * developed by the editor's RAW decoder in `decodeSourceSrgbCached`, and reported (never dropped) by the callers that
 * still read through `decodeSourceSrgb` alone. Inputs are synthetic, written to `.tmp/` by the test.
 */

const roots: string[] = [];
afterEach(async () => { for (const root of roots.splice(0)) await rm(root, { recursive: true, force: true }); });
async function folder(): Promise<string> {
  await mkdir('.tmp', { recursive: true });
  const root = resolve(await mkdtemp('.tmp/raw-input-test-')); roots.push(root);
  return root;
}

const PATCHES: [number, number, number][] = [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]];
const dng = () => writeSyntheticDng({ patches: PATCHES, columns: 2, patchSize: 16 }).bytes;
const HEIF_ENC = '/opt/homebrew/bin/heif-enc';

describe('camera RAW and .hif on the catalogue CLI', () => {
  it('admits the RAW kinds the decoder reads and .hif, and lists the others as skipped photos', async () => {
    const root = await folder();
    for (const name of ['a.dng', 'b.DNG', 'c.hif', 'd.nef', 'e.cr2', 'f.cr3', 'g.arw', 'h.orf', 'i.rw2', 'j.raf', 'k.jpg']) await writeFile(join(root, name), name);
    const scan = await scanCatalogueFolder(root);
    expect(scan.images).toEqual(['a.dng', 'b.DNG', 'c.hif', 'd.nef', 'g.arw', 'k.jpg']);
    expect(scan.skipped).toEqual(['e.cr2', 'f.cr3', 'h.orf', 'i.rw2', 'j.raf']
      .map(source => ({ source, reason: 'unsupported-format', photo: true })));
    expect(NO_ORIGINALS).toMatch(/PNG, JPEG, WebP or HEIC/u);
  });

  it('hands DNG and .hif originals to Method on release, as it does every format Prepare cannot read', () => {
    const row = (source: string) => ({ sourceImage: source, listingId: source, imageId: source, status: 'prepared' as const,
      complete: true, approvedForRelease: false, sourceSha256: 'a'.repeat(64), outputs: [], exceptions: [] });
    expect(heldReleaseSources([row('a.dng'), row('c.hif'), row('k.jpg')])).toEqual(['a.dng', 'c.hif']);
  });

  it('develops a DNG to upright sRGB pixels through decodeSourceSrgbCached, with or without the run cache', async () => {
    const decoded = await decodeSourceSrgbCached(dng(), undefined, 'consume', null);
    if (!decoded.ok) throw new Error(decoded.reason);
    const { width, height, rgba, orientation, alphaInput } = decoded.source;
    expect([width, height, orientation, alphaInput]).toEqual([32, 32, 1, false]);
    // Developed as the editor opens it, so a photo looks the same in both.
    const wasm = new Uint8Array(readFileSync(new URL('../../native/raw-wasm/raw_decoder.wasm', import.meta.url)));
    expect(rgba).toEqual((await decodeRawImage(dng(), { maxPixels: 1024, wasm, demosaic: 'rcd' })).data);
    expect(await decodeRawSource(new Uint8Array([0xff, 0xd8, 0xff, 0xe0, ...new Array(64).fill(0)]))).toBeNull();
    const damaged = await decodeRawSource(dng().slice(0, 400));
    expect(damaged && !damaged.ok ? damaged.reason : '').toMatch(/^decode-failed: /u);
  });

  it('reports a DNG as unreadable with a reason where only decodeSourceSrgb reads (audit-set, the reference photo)', async () => {
    const decoded = await decodeSourceSrgb(dng());
    expect(decoded.ok).toBe(false);
    expect(decoded.ok ? '' : decoded.reason).toMatch(/^unsupported-format: /u);
  });

  it('keys the decode cache on the file guard, the RAW decoder sources (rawSource.ts, rawImageDecode.ts) and its pinned binary, and nothing else new', () => {
    const bytes = new Uint8Array([1, 2, 3]);
    const hash = createHash('sha256').update('decodeSourceSrgb-v1\0').update(process.version);
    for (const name of ['../marketplaceBatch/decode.ts', '../marketplaceBatch/iccConvert.ts', '../marketplaceBatch/sourceGuard.ts', './rawSource.ts', '../../src/lib/image/rawImageDecode.ts']) {
      hash.update('\0').update(readFileSync(fileURLToPath(new URL(name, import.meta.url))));
    }
    hash.update('\0').update(RAW_WASM_SHA256);
    const identity = hash.digest('hex');
    expect(decodedSourceKey(bytes)).toBe(createHash('sha256').update(identity).update('\0').update(bytes).digest('hex'));
  });

  it('decodes a .hif written by heif-enc', async (context) => {
    if (!existsSync(HEIF_ENC)) { context.skip(`${HEIF_ENC} is not installed; the .hif decode cell is skipped`); return; }
    const root = await folder();
    const png = new PNG({ width: 16, height: 16 });
    for (let i = 0; i < 16 * 16; i += 1) png.data.set([40, 120, 200, 255], i * 4);
    await writeFile(join(root, 'in.png'), PNG.sync.write(png));
    execFileSync(HEIF_ENC, ['--quality', '95', '-o', join(root, 'shot.hif'), join(root, 'in.png')], { stdio: 'ignore' });
    const scan = await scanCatalogueFolder(root);
    expect(scan.images).toEqual(['in.png', 'shot.hif']);
    const decoded = await decodeSourceSrgbCached(new Uint8Array(readFileSync(join(root, 'shot.hif'))), undefined, 'consume', null);
    if (!decoded.ok) throw new Error(decoded.reason);
    expect([decoded.source.format, decoded.source.width, decoded.source.height]).toEqual(['heic', 16, 16]);
    expect(Math.abs(decoded.source.rgba[2]! - 200)).toBeLessThan(12);
  });
});
});

describe('rawSource', () => {
  const W = 37, H = 23;

  function raster(alpha: boolean): Buffer {
    const data = Buffer.alloc(W * H * 4);
    for (let i = 0; i < W * H; i++) data.set([(i * 7) & 255, (i * 13) & 255, (i * 29) & 255, alpha ? (i * 3) & 255 : 255], i * 4);
    return data;
  }

  function png(alpha: boolean, colorType: 0 | 2 | 6): Uint8Array {
    const image = new PNG({ width: W, height: H });
    image.data = raster(alpha);
    return new Uint8Array(PNG.sync.write(image, { colorType }));
  }

  function jpegWithOrientation(orientation: number): Uint8Array {
    const base = new Uint8Array(jpeg.encode({ width: W, height: H, data: raster(false) }, 90).data);
    const tiff = [0x4d, 0x4d, 0, 42, 0, 0, 0, 8, 0, 1, 0x01, 0x12, 0, 3, 0, 0, 0, 1, 0, orientation, 0, 0, 0, 0, 0, 0];
    const payload = [0x45, 0x78, 0x69, 0x66, 0, 0, ...tiff];
    const length = payload.length + 2;
    return new Uint8Array([...base.subarray(0, 2), 0xff, 0xe1, length >> 8, length & 255, ...payload, ...base.subarray(2)]);
  }

  describe('decodeSourceSrgbOrRaw on PNG and JPEG', () => {
    // Review, proof-sheet and --hero moved from decodeSource to this reader: what decoded before must decode identically.
    const cases: [string, Uint8Array][] = [
      ['PNG with alpha', png(true, 6)],
      ['RGB PNG', png(false, 2)],
      ['grey PNG', png(false, 0)],
      ...[1, 2, 3, 4, 5, 6, 7, 8].map(orientation => [`JPEG orientation ${orientation}`, jpegWithOrientation(orientation)] as [string, Uint8Array]),
    ];
    it.each(cases)('%s keeps the size, orientation, alpha and pixels decodeSource gives, without a browser', async (_name, bytes) => {
      const before = decodeSource(bytes);
      expect(before.ok).toBe(true);
      const after = await decodeSourceSrgbOrRaw(bytes, () => { throw new Error('browser decoder requested'); });
      expect(after.ok).toBe(true);
      if (!before.ok || !after.ok) return;
      const { rgba: beforeRgba, ...beforeFacts } = before.source;
      const { rgba: afterRgba, ...afterFacts } = after.source;
      expect(afterFacts).toEqual(beforeFacts);
      expect(Buffer.compare(Buffer.from(afterRgba), Buffer.from(beforeRgba))).toBe(0);
    });
  });
});

describe('decodedSourceCache', () => {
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
});
