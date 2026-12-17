import { afterEach, describe, expect, it, vi } from 'vitest';

import { probeImageDimensionsFast } from '@/lib/image/fastHeaderProbe';
import { toBrowserDecodableImageFile } from '@/lib/image/foreignImageFormat';
import { readHandleMeta } from './bulkIngestRead';

const latin1 = (t: string) => Array.from(t, c => c.charCodeAt(0));
const seg = (m: number, p: readonly number[]) => [0xff, m, (p.length + 2) >> 8, (p.length + 2) & 0xff, ...p];
const xmp = (v: number) => seg(0xe1, latin1(`http://ns.adobe.com/xap/1.0/\0<x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:Description xmlns:tiff="http://ns.adobe.com/tiff/1.0/" tiff:Orientation="${v}"/></x:xmpmeta>`));
// stored 2400 wide x 1600 high
const frame = [...seg(0xc0, [8, 0x06, 0x40, 0x09, 0x60, 1, 1, 0x11, 0]), ...seg(0xda, [1, 1, 0, 0, 63, 0]), 1, 2, 3, 0xff, 0xd9];
const jpeg = (...s: number[][]) => Uint8Array.from([0xff, 0xd8, ...s.flat(), ...frame]);

afterEach(() => { vi.unstubAllGlobals(); });

describe('handle ingest of a large XMP-only-oriented JPEG', () => {
  it('records the same size the open path decodes', async () => {
    // Chromium ignores XMP orientation: ImageDecoder on the ORIGINAL bytes gives the stored (landscape) frame.
    vi.stubGlobal('ImageDecoder', class {
      async decode() { return { image: { displayWidth: 600, displayHeight: 400, rotation: 0, flip: false, close: () => undefined } }; }
      close() { return undefined; }
    });
    vi.stubGlobal('createImageBitmap', async (_s: unknown, o: { resizeWidth: number; resizeHeight: number }) => ({ width: o.resizeWidth, height: o.resizeHeight, close: () => undefined }));
    vi.stubGlobal('document', { createElement: () => { const c = { width: 0, height: 0, getContext: () => ({ drawImage: () => undefined, getImageData: () => ({ data: new Uint8ClampedArray(c.width * c.height * 4) }) }) }; return c; } });
    const file = new File([jpeg(xmp(6))], 'big.jpg', { type: 'image/jpeg' });
    const opened = await probeImageDimensionsFast(await toBrowserDecodableImageFile(file));
    expect(opened).toEqual({ width: 1600, height: 2400 });
    const meta = await readHandleMeta(file, 'raster');
    expect({ width: meta.width, height: meta.height }).toEqual(opened);
  });
});

