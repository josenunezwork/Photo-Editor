/**
 * Camera RAW (DNG) on the editor's open path: sniffed ahead of TIFF routing, handed to the decode worker like a
 * HEIC, and answered by the worker job with the same reply shapes. The decoder binary is served to the test the way
 * the page gets it (a fetch of the file the build emits), so the loader's real path runs.
 */
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { ForeignImageDecodeRequest } from './decodeWorkerClient';
import { writeSyntheticDng } from './rawDng.testFixture';

const repo = (path: string) => resolve(import.meta.dirname, '../../..', path);
const wasm = new Uint8Array(readFileSync(repo('native/raw-wasm/raw_decoder.wasm')));
const PATCHES: [number, number, number][] = [[200, 60, 40], [60, 160, 80], [50, 80, 190], [128, 128, 128]];
const dngFile = () => new File([writeSyntheticDng({ patches: PATCHES, columns: 2, patchSize: 16 }).bytes as Uint8Array<ArrayBuffer>], 'shot.dng', { lastModified: 7 });
const formatFile = (name: string) => new File([new Uint8Array(readFileSync(repo(`tests/fixtures/formats/${name}`)))], name);

function serveDecoder(response: () => Promise<Response>) {
  vi.stubGlobal('location', new URL('http://127.0.0.1/'));
  return vi.spyOn(globalThis, 'fetch').mockImplementation(response);
}

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
  vi.doUnmock('./decodeWorkerClient');
  vi.resetModules();
});

describe('camera RAW routing', () => {
  it('sniffs a DNG as raw ahead of TIFF routing, and leaves plain TIFF, HEIC and JPEG as they were', async () => {
    const { sniffForeignImageFile } = await import('./foreignImageFormat');
    expect(await sniffForeignImageFile(dngFile())).toBe('raw');
    // Renamed, it is still a DNG: the content decides, so the TIFF decoder never opens its IFD0 preview.
    expect(await sniffForeignImageFile(new File([await dngFile().arrayBuffer()], 'shot.tif'))).toBe('raw');
    expect(await sniffForeignImageFile(formatFile('tiff-lzw.tif'))).toBeNull();
    // Under a RAW name a TIFF container goes to the RAW decoder, which refuses what it does not know; the TIFF decoder
    // would open the thumbnail.
    expect(await sniffForeignImageFile(new File([await formatFile('tiff-lzw.tif').arrayBuffer()], 'shot.CR2'))).toBe('raw');
    expect(await sniffForeignImageFile(new File([await formatFile('jpeg-srgb.jpg').arrayBuffer()], 'shot.nef'))).toBeNull();
    expect(await sniffForeignImageFile(formatFile('heic.heic'))).toBe('heic');
    expect(await sniffForeignImageFile(formatFile('jpeg-srgb.jpg'))).toBeNull();
  });

  it('hands a DNG to the decode worker, never decoding it on the page thread', async () => {
    const requests: ForeignImageDecodeRequest[] = [];
    const png = new File([new Uint8Array([1])], 'shot.dng', { type: 'image/png' });
    vi.doMock('./decodeWorkerClient', () => ({
      decodeForeignImageInWorker: async (request: ForeignImageDecodeRequest) => {
        requests.push(request);
        return request.foreign === 'png' ? { png, width: 32, height: 32 } : { pixels: { width: 32, height: 32, data: new Uint8Array(32 * 32 * 4) }, foreign: { width: 32, height: 32, iccProfile: null } };
      },
    }));
    const inPlace = vi.fn();
    vi.doMock('./rawImageDecode', () => ({ decodeRawImage: inPlace }));
    vi.stubGlobal('document', {});
    vi.stubGlobal('Worker', function Worker() { /* stand-in: the client is mocked */ });
    const { decodeForeignImageSurface, toBrowserDecodableImageFile } = await import('./foreignImageFormat');
    const file = dngFile();
    const surface = await decodeForeignImageSurface(file, undefined);
    expect(surface && 'pixels' in surface ? surface.pixels.width : null).toBe(32);
    expect(await toBrowserDecodableImageFile(dngFile())).toBe(png);
    expect(requests.map(each => each.foreign)).toEqual(['surface', 'png']);
    expect(requests[0]!.file).toBe(file);
    expect(inPlace).not.toHaveBeenCalled();
    vi.doUnmock('./rawImageDecode');
  });

  it('takes the worker\'s refusal of a RAW as the answer, without decoding it again on the page', async () => {
    const refusal = Object.assign(new Error('This camera RAW file could not be decoded.'), { name: 'RawImageDecodeError', code: 'damaged' });
    vi.doMock('./decodeWorkerClient', () => ({ decodeForeignImageInWorker: async () => { throw refusal; } }));
    vi.stubGlobal('document', {});
    vi.stubGlobal('Worker', function Worker() { /* stand-in: the client is mocked */ });
    const { decodeForeignImageSurface, toBrowserDecodableImageFile } = await import('./foreignImageFormat');
    await expect(decodeForeignImageSurface(dngFile(), undefined)).rejects.toBe(refusal);
    await expect(toBrowserDecodableImageFile(dngFile())).rejects.toBe(refusal);
  });

  it('the worker job answers a DNG with upright sRGB pixels and no profile, or the lossless PNG', async () => {
    const fetch = serveDecoder(async () => new Response(wasm as Uint8Array<ArrayBuffer>));
    const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
    const reply = await decodeForeignImageForOpen({ foreign: 'surface', file: dngFile() });
    if (!('pixels' in reply)) throw new Error('expected pixels');
    expect(reply.foreign).toEqual({ width: 32, height: 32, iccProfile: null });
    // The finished rendering, with the sharper demosaic.
    const { decodeRawImage } = await import('./rawImageDecode');
    const developed = await decodeRawImage(new Uint8Array(await dngFile().arrayBuffer()), { maxPixels: 1024, wasm, demosaic: 'rcd', rendering: 'photo' });
    expect(reply.pixels.data).toEqual(developed.data);
    const png = await decodeForeignImageForOpen({ foreign: 'png', file: dngFile() });
    if (!('png' in png)) throw new Error('expected a PNG');
    expect([png.png.name, png.png.type, png.png.lastModified, png.width, png.height]).toEqual(['shot.dng', 'image/png', 7, 32, 32]);
    expect(String(fetch.mock.calls[0]![0])).toMatch(/native\/raw-wasm\/raw_decoder\.wasm$/u);
    expect(fetch).toHaveBeenCalledTimes(1);
  });

  it('an offline first use refuses the DNG with a plain reason instead of hanging', async () => {
    serveDecoder(async () => { throw new TypeError('Failed to fetch'); });
    const { decodeForeignImageForOpen } = await import('./foreignImageDecode');
    const opened = decodeForeignImageForOpen({ foreign: 'surface', file: dngFile() });
    await expect(opened).rejects.toMatchObject({ name: 'RawDecoderUnavailableError', code: 'unavailable' });
    await expect(opened).rejects.toThrow('The camera RAW decoder could not be loaded: it is downloaded on first use and the network is unavailable.');
  });
});
