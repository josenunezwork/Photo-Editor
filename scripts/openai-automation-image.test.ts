import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { chromium, type Browser } from 'playwright';
import { afterAll, afterEach, describe, expect, it } from 'vitest';

import { createProviderImageDecoder, imageContextFromPath, MAX_PROVIDER_IMAGE_BYTES, readStableBoundedFile, readStableBoundedSnapshot, validateProviderImage } from './openai-automation-image';

const directories: string[] = [];
afterEach(() => directories.splice(0).forEach((directory) => rmSync(directory, { force: true, recursive: true })));
let browser: Browser | undefined;
let browserPromise: Promise<Browser> | undefined;
async function fixtureBrowser(): Promise<Browser> {
  browserPromise ??= chromium.launch({ headless: true });
  browser = await browserPromise;
  return browser;
}
afterAll(async () => { await browser?.close(); });
function crc32(bytes: Buffer): number { let crc = 0xffffffff; for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit += 1) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); } return (crc ^ 0xffffffff) >>> 0; }
function pngChunk(type: string, payload: Buffer): Buffer { const chunk = Buffer.alloc(12 + payload.length); chunk.writeUInt32BE(payload.length, 0); chunk.write(type, 4, 4, 'ascii'); payload.copy(chunk, 8); chunk.writeUInt32BE(crc32(chunk.subarray(4, 8 + payload.length)), 8 + payload.length); return chunk; }
function dataBytes(context: Awaited<ReturnType<typeof imageContextFromPath>>): Buffer { return Buffer.from(context.imageUrl.split(',')[1] ?? '', 'base64'); }
function webpChunk(type: string, payload: Buffer): Buffer { const chunk = Buffer.alloc(8 + payload.length + (payload.length % 2)); chunk.write(type, 0, 4, 'ascii'); chunk.writeUInt32LE(payload.length, 4); payload.copy(chunk, 8); return chunk; }
function riffWithChunk(webp: Buffer, type: string, payload: Buffer): Buffer { const body = Buffer.concat([webp.subarray(8), webpChunk(type, payload)]); const header = Buffer.alloc(8); header.write('RIFF', 0, 4, 'ascii'); header.writeUInt32LE(body.length, 4); return Buffer.concat([header, body]); }
function extendedWebpWithExif(webp: Buffer, payload: Buffer): Buffer { const existing = Buffer.from(webp); const vp8x = existing.indexOf(Buffer.from('VP8X')); if (vp8x >= 0) { existing[vp8x + 8] = existing[vp8x + 8]! | 0x08; return riffWithChunk(existing, 'EXIF', payload); } const header = Buffer.alloc(8); const body = Buffer.concat([Buffer.from('WEBP'), webpChunk('VP8X', Buffer.from([0x08, 0, 0, 0, 2, 0, 0, 1, 0, 0])), webp.subarray(12), webpChunk('EXIF', payload)]); header.write('RIFF', 0, 4, 'ascii'); header.writeUInt32LE(body.length, 4); return Buffer.concat([header, body]); }
function exifOrientation(orientation: number): Buffer { const tiff = Buffer.alloc(26); tiff.write('MM', 0, 2, 'ascii'); tiff.writeUInt16BE(42, 2); tiff.writeUInt32BE(8, 4); tiff.writeUInt16BE(1, 8); tiff.writeUInt16BE(0x0112, 10); tiff.writeUInt16BE(3, 12); tiff.writeUInt32BE(1, 14); tiff.writeUInt16BE(orientation, 18); return Buffer.concat([Buffer.from('Exif\0\0'), tiff]); }
async function browserFixture(type: 'image/jpeg' | 'image/png' | 'image/webp', transparent = false): Promise<Buffer> { const context = await (await fixtureBrowser()).newContext(); try { const page = await context.newPage(); const dataUrl = await page.evaluate(({ mime, transparent }) => { const canvas = document.createElement('canvas'); canvas.width = 3; canvas.height = 2; const context = canvas.getContext('2d')!; if (transparent) { context.clearRect(0, 0, 3, 2); context.fillStyle = '#1a73e8'; context.fillRect(0, 0, 2, 2); } else { context.fillStyle = '#1a73e8'; context.fillRect(0, 0, 3, 2); } return canvas.toDataURL(mime); }, { mime: type, transparent }); return Buffer.from(dataUrl.split(',')[1]!, 'base64'); } finally { await context.close(); } }

describe('trusted provider image ingestion', () => {
  it('decodes metadata-bearing PNG, JPEG, and static WebP into fresh metadata-free PNGs with matching dimensions', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-image-')); directories.push(directory); const sentinel = 'private-exif-xmp-text-path-1001';
    const png = await browserFixture('image/png'); const iend = png.lastIndexOf(Buffer.from('IEND')); const pngMetadata = Buffer.concat([png.subarray(0, iend - 4), pngChunk('tEXt', Buffer.from('Comment\0' + sentinel)), png.subarray(iend - 4)]);
    const jpeg = await browserFixture('image/jpeg'); const jpegMetadata = Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, sentinel.length + 2]), Buffer.from(sentinel), jpeg.subarray(2)]);
    const webp = extendedWebpWithExif(await browserFixture('image/webp'), Buffer.from(sentinel));
    for (const [name, bytes] of [['private-' + sentinel + '.png', pngMetadata], ['private-' + sentinel + '.jpg', jpegMetadata], ['private-' + sentinel + '.webp', webp]] as const) {
      const path = join(directory, name); writeFileSync(path, bytes); const context = await imageContextFromPath(path); const output = dataBytes(context);
      expect(context.imageUrl).toMatch(/^data:image\/png;base64,/); expect(output.toString('utf8')).not.toContain(sentinel); expect(validateProviderImage(output, 'image/png')).toEqual({ height: 2, width: 3 });
    }
  }, 30_000);

  it('accepts EXIF orientations 6 and 8 and bakes their 90-degree rotation into fresh PNG pixels', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-orientation-')); directories.push(directory); const jpeg = await browserFixture('image/jpeg');
    for (const orientation of [6, 8]) { const path = join(directory, 'orientation-' + orientation.toString() + '.jpg'); const exif = exifOrientation(orientation); writeFileSync(path, Buffer.concat([jpeg.subarray(0, 2), Buffer.from([0xff, 0xe1, 0, exif.length + 2]), exif, jpeg.subarray(2)])); const output = dataBytes(await imageContextFromPath(path)); expect(validateProviderImage(output, 'image/png')).toEqual({ height: 3, width: 2 }); }
  }, 30_000);

  it('accepts a valid extended-alpha WebP only when its VP8X flags match its chunks', async () => {
    const alpha = await browserFixture('image/webp', true);
    expect(validateProviderImage(alpha, 'image/webp')).toEqual({ height: 2, width: 3 });
    const mismatch = Buffer.from(alpha); const vp8x = mismatch.indexOf(Buffer.from('VP8X')); if (vp8x >= 0) { mismatch[vp8x + 8] = mismatch[vp8x + 8]! & ~0x10; expect(() => validateProviderImage(mismatch, 'image/webp')).toThrow('inconsistent'); }
  }, 30_000);

  it('rejects VP8X reserved flags and non-zero odd RIFF padding in the direct validator', async () => {
    const alpha = await browserFixture('image/webp', true); const reserved = Buffer.from(alpha); const vp8x = reserved.indexOf(Buffer.from('VP8X'));
    if (vp8x >= 0) { reserved[vp8x + 8] = reserved[vp8x + 8]! | 0x40; expect(() => validateProviderImage(reserved, 'image/webp')).toThrow('extended header'); }
    const padded = riffWithChunk(extendedWebpWithExif(await browserFixture('image/webp'), Buffer.from([1])), 'XMP ', Buffer.from([1])); padded[padded.length - 1] = 1;
    expect(() => validateProviderImage(padded, 'image/webp')).toThrow('padding');
  }, 30_000);

  it('rejects animation markers, unknown critical/ambiguous chunks, corrupt payloads, and trailing bytes before decode', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-image-')); directories.push(directory); const png = await browserFixture('image/png'); const iend = png.lastIndexOf(Buffer.from('IEND'));
    const corruptWebp = Buffer.from(await browserFixture('image/webp')); const vp8 = corruptWebp.indexOf(Buffer.from('VP8 ')); corruptWebp[vp8 + 11] = corruptWebp[vp8 + 11]! ^ 1;
    const cases: Array<[string, Buffer]> = [
      ['animated.png', Buffer.concat([png.subarray(0, iend - 4), pngChunk('acTL', Buffer.alloc(8)), png.subarray(iend - 4)])],
      ['critical.png', Buffer.concat([png.subarray(0, iend - 4), pngChunk('ABCD', Buffer.from([1])), png.subarray(iend - 4)])],
      ['trailing.png', Buffer.concat([png, Buffer.from('trailing')])],
      ['corrupt.png', Buffer.concat([png.subarray(0, 40), Buffer.from([png[40]! ^ 1]), png.subarray(41)])],
      ['animated.webp', riffWithChunk(await browserFixture('image/webp'), 'ANIM', Buffer.alloc(6))],
      ['ambiguous.webp', riffWithChunk(await browserFixture('image/webp'), 'ZZZZ', Buffer.from([1]))],
      ['corrupt.webp', corruptWebp],
      ['corrupt.jpg', (await browserFixture('image/jpeg')).subarray(0, 12)],
    ];
    for (const [name, bytes] of cases) { const path = join(directory, name); writeFileSync(path, bytes); await expect(imageContextFromPath(path)).rejects.toThrow('rejected before provider upload'); }
  }, 30_000);

  it('uses a descriptor-stable bounded read and rejects a growth race without oversized allocation', () => {
    let closed = false; const before = { dev: 1, ino: 2, isFile: () => true, mtimeMs: 1, size: 4 }; const after = { ...before, mtimeMs: 2 };
    const fs = { closeSync: () => { closed = true; }, fstatSync: (() => { let calls = 0; return () => (++calls === 1 ? before : after); })(), openSync: () => 7, readSync: (_fd: number, buffer: Buffer, offset: number) => { Buffer.from('test').copy(buffer, offset); return 4; } };
    expect(() => readStableBoundedFile('race', MAX_PROVIDER_IMAGE_BYTES, fs)).toThrow('input changed'); expect(closed).toBe(true);
  });

  it('returns final descriptor identity from the same stable bounded snapshot', () => {
    const stat = { dev: 3, ino: 4, isFile: () => true, mtimeMs: 1234.9, size: 2 }; let reads = 0;
    const fs = { closeSync: () => undefined, fstatSync: () => stat, openSync: () => 7, readSync: (_fd: number, buffer: Buffer, offset: number) => { if (reads++ > 0) return 0; Buffer.from('ok').copy(buffer, offset); return 2; } };
    expect(readStableBoundedSnapshot('stable', MAX_PROVIDER_IMAGE_BYTES, fs)).toMatchObject({ byteLength: 2, bytes: Buffer.from('ok'), dev: 3, ino: 4, lastModified: 1234 });
  });

  it('closes a launched browser when page creation fails, then rethrows', async () => {
    let closed = false; const failure = new Error('new page failed');
    await expect(createProviderImageDecoder({ launch: async () => ({ close: async () => { closed = true; }, newPage: async () => { throw failure; } }) as never })).rejects.toBe(failure);
    expect(closed).toBe(true);
  });

  it('canonicalizes an already-read snapshot through the same bytes path without reopening it', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'gimpshop-bytes-')); directories.push(directory); const source = await browserFixture('image/png'); const path = join(directory, 'source.png'); writeFileSync(path, source);
    const decoder = await createProviderImageDecoder();
    try {
      const fromBytes = await decoder.canonicalImageFromBytes(source, 'image/png');
      const fromPath = await decoder.canonicalImageFromPath(path);
      expect(fromBytes).toMatchObject({ dimensions: { height: 2, width: 3 }, sourceByteLength: source.length });
      expect(fromPath).toMatchObject({ dimensions: fromBytes.dimensions, sourceByteLength: source.length });
      expect(fromBytes.dataUrl).toBe(fromPath.dataUrl);
      await expect(decoder.canonicalImageFromBytes(source.subarray(0, 12), 'image/png')).rejects.toThrow('rejected before provider upload');
    } finally { await decoder.close(); }
  }, 30_000);
});
