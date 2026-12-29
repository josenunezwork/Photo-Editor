import { constants, deflateRawSync } from 'node:zlib';
import { initializeCanvas } from 'ag-psd';
import { zlibSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';

import { openDecodeReason } from '@/ui/canvas/hooks/openImportCopy';
import { PhotoshopLimitError } from '@/lib/project/photoshop';
import { assertReadableColorMode } from '@/lib/project/photoshopColorModes';
import { PhotoshopBackdrop, placedPixels } from '@/lib/project/photoshopMixing';
import { unpackLayer } from '@/lib/project/photoshopUnpacking';
import { beginPsdInflate, inflate } from '@/lib/project/psdCompressionAdapter';
import { createRasterLayer } from '@/model/Layer';
import { buildPng, pngChunk } from '@/test/pngFixtures';

import { extractColorProfileFromBytes, inflateWithin } from './colorProfile';
import { toBrowserDecodableImageFile } from './foreignImageFormat';
import { diagnoseImageFailure } from './openDiagnosis';
import { decodePngPixels } from './pngDecoder';

/** 3 MB of zlib data holding 3 GB of zeros: 15 s of unpacking, or 6 GB of memory, for a reader without a limit. */
const bomb = (() => {
  const block = deflateRawSync(Buffer.alloc(1 << 24), { finishFlush: constants.Z_SYNC_FLUSH });
  return new Uint8Array(Buffer.concat([Buffer.from([0x78, 0x9c]), ...Array<Buffer>(192).fill(block), Buffer.from([3, 0, 0, 0, 0, 0])]));
})();
const elapsed = (run: () => void): number => { const from = performance.now(); run(); return performance.now() - from; };

const segment = (marker: number, body: number[]) => [0xff, marker, 0, body.length + 2, ...body];
const oneCode = [1, ...Array<number>(15).fill(0)];
/** One grey block: a DC scan, then `count` AC scans that each say "nothing to add". */
const jpeg = (sof: number, count: number) => new File([Uint8Array.from([
  0xff, 0xd8, ...segment(0xdb, [0, ...Array<number>(64).fill(8)]), ...segment(sof, [8, 0, 8, 0, 8, 1, 1, 0x11, 0]),
  ...segment(0xc4, [0, ...oneCode, 0]), ...segment(0xc4, [0x10, ...oneCode, 0]), ...segment(0xda, [1, 1, 0, 0, 0, 0]), 0x7f,
  ...Array.from({ length: count }, () => [...segment(0xda, [1, 1, 0, 1, 63, 0]), 0x7f]).flat(), 0xff, 0xd9,
])], 'photo.jpg', { type: 'image/jpeg' });

describe('image files built to exhaust the editor', () => {
  it('drops a PNG colour profile that unpacks without end, and still opens the picture', () => {
    const plain = buildPng({ width: 4, height: 4, bitDepth: 8, colorType: 2, sample: () => 7 });
    const profile = pngChunk('iCCP', Uint8Array.from([0x78, 0, 0, ...bomb]));
    const bytes = new Uint8Array(Buffer.concat([plain.subarray(0, 33), profile, plain.subarray(33)]));
    expect(elapsed(() => { expect(extractColorProfileFromBytes(bytes).data).toBeNull(); })).toBeLessThan(5_000);
  });

  it('never holds much more than the limit while it finds out that a stream is too long', () => {
    let largest = 0;
    const set = Uint8Array.prototype.set;
    const spy = vi.spyOn(Uint8Array.prototype, 'set').mockImplementation(function (this: Uint8Array, ...args) {
      largest = Math.max(largest, this.byteLength);
      set.apply(this, args);
    });
    try { expect(inflateWithin(bomb, 1 << 24, true).length).toBe((1 << 24) + 1); } finally { spy.mockRestore(); }
    expect(largest).toBeLessThan(48 << 20);
  });

  it('reports a Photoshop file over the memory limit as too large, not damaged', () => {
    expect(openDecodeReason(new PhotoshopLimitError('Unable to read PSD: Exceeded memory limit'), 'a.psd')).toBe('too-large');
  });

  it('reports a Photoshop file in a color mode it cannot read as that, not damaged', () => {
    let refusal: unknown;
    try { assertReadableColorMode(7, 8); } catch (error) { refusal = error; }
    expect(openDecodeReason(refusal, 'a.psd')).toBe('color-mode');
  });

  it('stops a Photoshop channel at the memory limit', () => {
    beginPsdInflate();
    expect(() => inflate(bomb)).toThrow('Exceeded memory limit');
    beginPsdInflate();
    expect(inflate(zlibSync(Uint8Array.of(1, 2, 3)))).toEqual(Uint8Array.of(1, 2, 3));
  });

  it('counts every channel of a Photoshop layer that says it is its mask: each one is unpacked', () => {
    initializeCanvas(() => { throw new Error('No canvas here.'); }, (width, height) => ({ width, height, data: new Uint8ClampedArray(width * height * 4) }) as ImageData);
    const layer = (channels: number) => ({
      left: 0, top: 0, right: 1, bottom: 1, mask: { left: 0, top: 0, right: 5, bottom: 5 },
      rawData: { bitsPerChannel: 8, colorMode: 3, large: false, channels: Array.from({ length: channels }, () => ({ id: -2, compression: 0, data: new Uint8Array(25) })) },
    });
    const budget = () => ({ maxDecodedBytes: 400, outputBytes: 0, largestPixelBytes: 0, unpackedBytes: 0 });
    expect(unpackLayer(layer(1), 'Honest', budget()).mask?.imageData?.data).toHaveLength(100);
    expect(() => unpackLayer(layer(8), 'Hostile', budget())).toThrow(PhotoshopLimitError);
  });

  it('unpacks a Photoshop layer once to see what it covers, however many groups lie around it', () => {
    let readings = 0;
    const asset = { width: 2, height: 1, get data() { readings += 1; return Uint8Array.of(0, 0, 0, 255, 0, 0, 0, 0); } };
    const [ground, over] = ['normal', 'multiply'].map((blendMode, at) => ({ ...createRasterLayer({ id: `layer-${at.toString()}`, name: 'Layer', width: 2, height: 1 }), blendMode: blendMode as 'normal' | 'multiply' }));
    for (let group = 0; group < 5; group += 1) {
      const backdrop = new PhotoshopBackdrop({ width: 2, height: 1 });
      const part = placedPixels(ground!, asset);
      backdrop.add(ground!, [part], [part]);
      expect(backdrop.add(over!, [part], [])).toEqual({ mode: 'multiply' });
      expect(backdrop.add(over!, [{ ...part, x: 1 }], []).loss?.code).toBe('blend-beyond-backdrop');
    }
    expect(readings).toBe(1);
  });

  it('unpacks honest data larger than one slice exactly, and refuses a cut-off stream', () => {
    let seed = 1;
    const data = Uint8Array.from({ length: 300_000 }, () => (seed = (seed * 48_271) % 2_147_483_647) & 255);
    const packed = zlibSync(data);
    expect(inflateWithin(packed, data.length, true)).toEqual(data);
    expect(() => inflateWithin(packed.subarray(0, 200_000), data.length, true)).toThrow();
  });

  it('refuses a JPEG with a thousand scans in plain words before any decoder has it, and takes ordinary ones', async () => {
    for (const sof of [0xc0, 0xc2]) await expect(toBrowserDecodableImageFile(jpeg(sof, 10))).resolves.toBeInstanceOf(File);
    const hostile = jpeg(0xc2, 1_000);
    const error: unknown = await toBrowserDecodableImageFile(hostile).catch((reason: unknown) => reason);
    expect(error).toMatchObject({ name: 'JpegScanLimitError' });
    expect((await diagnoseImageFailure(hostile, error)).message).toContain('far more passes');
  });

  it('refuses interlaced image data that outgrows its header, and decodes an ordinary interlaced PNG', async () => {
    const fixture = { width: 13, height: 9, bitDepth: 8, colorType: 2, interlace: 1 as const, sample: (x: number, y: number) => x * 9 + y };
    const good = buildPng(fixture);
    expect([...(await decodePngPixels(good)).data.subarray(4, 8)]).toEqual([9, 9, 9, 255]);
    const bad = new Uint8Array(Buffer.concat([good.subarray(0, 33), pngChunk('IDAT', bomb), pngChunk('IEND', new Uint8Array(0))]));
    await expect(decodePngPixels(bad)).rejects.toThrow('exceeds its dimensions');
  });
});
