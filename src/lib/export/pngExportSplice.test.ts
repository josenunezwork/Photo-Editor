import { PNG_WASM_EXPORT_MODE, encodePngWasm } from './pngWasmEncode';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { encodePixelsToBlob } from './encoding';
import { embedExportSrgbProfile, embedPngExportMetadata, embedPngPixelDensity, normalizeExportMetadata, pngExportBlobParts } from './metadata';
import { encodeRgba8PngFastBytes } from './pngWriter';

function pixels(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  for (let i = 0; i < data.length; i += 4) {
    data[i] = (i >> 5) & 255; data[i + 1] = (i >> 9) & 255; data[i + 2] = 90; data[i + 3] = i % 61 === 0 ? 128 : 255;
  }
  return { width, height, data };
}

/** Counts the bytes handed to Blob constructors and read back out of a Blob: each is a full copy. */
function countBlobCopies() {
  const RealBlob = globalThis.Blob;
  const counts = { built: 0, readBack: 0 };
  class CountingBlob extends RealBlob {
    constructor(parts?: BlobPart[], options?: BlobPropertyBag) {
      super(parts, options);
      counts.built += this.size;
    }
    override async arrayBuffer() { const buffer = await super.arrayBuffer(); counts.readBack += buffer.byteLength; return buffer; }
  }
  vi.stubGlobal('Blob', CountingBlob);
  return counts;
}

describe('PNG export tags are spliced in one pass', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('copies the finished file once, not once per tag step, and reads nothing back', async () => {
    const source = pixels(300, 200);
    const counts = countBlobCopies();
    const blob = await encodePixelsToBlob(source, { format: 'png', resolution: 300, metadata: { author: 'A', copyright: 'C' } });
    // Before: encoder Blob (N) + arrayBuffer read (N) + final Blob (N) = 2N built, N read back.
    expect(counts.readBack).toBe(0);
    expect(counts.built).toBe(blob.size);
  });

  it('writes the same bytes as chaining the three embeds', async () => {
    const source = pixels(64, 48);
    const metadata = { author: 'A B', description: 'd' };
    const options = { format: 'png' as const, resolution: 144, metadata };
    const bytes = new Uint8Array(await (await encodePixelsToBlob(source, options)).arrayBuffer());
    // The export now writes through the png-wasm encoder, so the chain starts from those same bytes.
    const raw = (await encodePngWasm(source.data, source.width, source.height, PNG_WASM_EXPORT_MODE)) ?? encodeRgba8PngFastBytes(source);
    const chained = await embedExportSrgbProfile(
      embedPngExportMetadata(embedPngPixelDensity(raw, 144), normalizeExportMetadata(metadata)), 'png');
    expect(Buffer.from(bytes).equals(Buffer.from(chained))).toBe(true);
  });

  it('leaves a PNG that already has chunks before its first IDAT to the chained embeds', async () => {
    const raw = encodeRgba8PngFastBytes(pixels(8, 8));
    const gama = new Uint8Array([0, 0, 0, 4, 0x67, 0x41, 0x4d, 0x41, 0, 0, 0, 0, 0, 0, 0, 0]);
    const odd = new Uint8Array([...raw.subarray(0, 33), ...gama, ...raw.subarray(33)]);
    expect(await pngExportBlobParts(odd, { resolution: 300, metadata: null, profile: true })).toBeNull();
    expect(await pngExportBlobParts(raw, { resolution: 300, metadata: null, profile: true })).not.toBeNull();
  });
});
