import { afterEach, describe, expect, it, vi } from 'vitest';
import encodeJpeg from 'jpeg-js/lib/encoder.js';

import { encodePixelsToBlob } from './encoding';
import {
  embedExportSrgbProfile, embedJpegExportMetadata, embedJpegPixelDensity, normalizeExportMetadata,
  spliceJpegHeader, webpSrgbProfileParts,
} from './metadata';

function noisy(width: number, height: number) {
  const data = new Uint8Array(width * height * 4);
  let s = 99;
  for (let i = 0; i < data.length; i++) { s = (s * 1103515245 + 12345) & 0x7fffffff; data[i] = i % 4 === 3 ? 255 : (s >> 16) & 255; }
  return { width, height, data };
}
const jpegBytes = (quality = 92) => encodeJpeg(noisy(120, 90), quality).data as Uint8Array;
const segment = (marker: number, payload: Uint8Array) => {
  const out = new Uint8Array(payload.length + 4);
  out.set([0xff, marker, (payload.length + 2) >> 8, (payload.length + 2) & 255]); out.set(payload, 4);
  return out;
};
const join = (...parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let at = 0; for (const p of parts) { out.set(p, at); at += p.length; }
  return out;
};
const read = async (blob: Blob) => new Uint8Array(await blob.arrayBuffer());

describe('JPEG tags are spliced into the header, not the whole file', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('reads back only the marker header of a large JPEG export', async () => {
    const RealBlob = globalThis.Blob;
    const counts = { readBack: 0 };
    class CountingBlob extends RealBlob {
      override async arrayBuffer() { const buffer = await super.arrayBuffer(); counts.readBack += buffer.byteLength; return buffer; }
    }
    vi.stubGlobal('Blob', CountingBlob);
    const blob = await encodePixelsToBlob(noisy(600, 400), { format: 'jpeg', quality: 0.95, resolution: 300, metadata: { author: 'A' } });
    // Before: the whole file was read back (and copied again by each of the three embed steps).
    expect(blob.size).toBeGreaterThan(200_000);
    expect(counts.readBack).toBeLessThan(70_000);
  });

  it('writes the same bytes as chaining the edits over the whole file, including headers past 64 KB', async () => {
    const base = jpegBytes();
    const icc = new Uint8Array(300); icc.set(new TextEncoder().encode('ICC_PROFILE\0'));
    const exif = new Uint8Array(30); exif.set([0x45, 0x78, 0x69, 0x66, 0, 0]);
    const filler = new Uint8Array(65_000);
    const files = [
      base,
      join(base.subarray(0, 2), segment(0xe2, icc), base.subarray(2)),
      join(base.subarray(0, 2), segment(0xe1, exif), segment(0xe5, filler), segment(0xe6, filler), segment(0xe2, icc), base.subarray(2)),
    ];
    const metadata = normalizeExportMetadata({ author: 'A B', copyright: 'C' });
    const chain = async (source: Uint8Array) =>
      embedExportSrgbProfile(embedJpegExportMetadata(embedJpegPixelDensity(source, 300), metadata), 'jpeg');
    for (const file of files) {
      const spliced = await spliceJpegHeader(new Blob([file as BlobPart]), 'image/jpeg', chain);
      expect(spliced).not.toBeNull();
      expect(Buffer.from(await read(spliced!)).equals(Buffer.from(await chain(file)))).toBe(true);
    }
  });

  it('declines a JPEG it cannot prove clean, so the whole-file path runs', async () => {
    const base = jpegBytes();
    const tag = async (source: Uint8Array) => source;
    expect(await spliceJpegHeader(new Blob([base.subarray(0, base.length - 2) as BlobPart]), 'image/jpeg', tag)).toBeNull();
    expect(await spliceJpegHeader(new Blob([new Uint8Array([1, 2, 3, 4, 5, 6, 7])]), 'image/jpeg', tag)).toBeNull();
  });
});

describe('WebP profile tagging hands the pieces to the Blob', () => {
  it('returns pieces whose join is a valid tagged file with the RIFF size patched', () => {
    const chunk = (type: string, data: Uint8Array) => {
      const out = new Uint8Array(8 + data.length + (data.length % 2));
      out.set(new TextEncoder().encode(type)); new DataView(out.buffer).setUint32(4, data.length, true); out.set(data, 8);
      return out;
    };
    const vp8l = new Uint8Array(40); vp8l[0] = 0x2f;
    const body = chunk('VP8L', vp8l);
    const source = new Uint8Array(12 + body.length);
    source.set(new TextEncoder().encode('RIFF')); new DataView(source.buffer).setUint32(4, 4 + body.length, true);
    source.set(new TextEncoder().encode('WEBP'), 8); source.set(body, 12);
    const parts = webpSrgbProfileParts(source, new Uint8Array(100));
    const joined = join(...parts);
    expect(new DataView(joined.buffer).getUint32(4, true)).toBe(joined.length - 8);
    expect(new TextDecoder().decode(joined.subarray(12, 16))).toBe('VP8X');
    expect(new TextDecoder().decode(joined.subarray(30, 34))).toBe('ICCP');
    // The input is untouched: the size patch lands on a copy of the 12-byte header.
    expect(new DataView(source.buffer).getUint32(4, true)).toBe(4 + body.length);
  });
});
