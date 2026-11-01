import { afterEach, describe, expect, it, vi } from 'vitest';
import * as writer from '@/lib/export/pngWriter';
import { decodeRgba8Png } from '@/lib/image/pngDecoder';
import { encodeCenteredRasterThumbnailPng, opaqueStillWebp } from './rasterPreparation';

function webp(chunks: readonly Readonly<{ kind: string; data: Uint8Array }>[]): Uint8Array {
  const bytes = new Uint8Array(12 + chunks.reduce((size, chunk) => size + 8 + chunk.data.length + (chunk.data.length & 1), 0));
  const view = new DataView(bytes.buffer); bytes.set(new TextEncoder().encode('RIFF'), 0); bytes.set(new TextEncoder().encode('WEBP'), 8); view.setUint32(4, bytes.length - 8, true);
  let offset = 12;
  for (const chunk of chunks) { bytes.set(new TextEncoder().encode(chunk.kind), offset); view.setUint32(offset + 4, chunk.data.length, true); bytes.set(chunk.data, offset + 8); offset += 8 + chunk.data.length + (chunk.data.length & 1); }
  return bytes;
}
afterEach(() => vi.restoreAllMocks());

describe('shared exact raster preparation primitives', () => {
  it('retains RIFF length, chunk padding, WebP alpha and animation refusals', () => {
    const frame = { kind: 'VP8 ', data: Uint8Array.from([1]) };
    const accepted = webp([frame]); expect(opaqueStillWebp(accepted)).toBe(true);
    const padded = new Uint8Array(accepted.length + 8); padded.set(accepted, 3);
    expect(opaqueStillWebp(padded.subarray(3, 3 + accepted.length))).toBe(true);
    for (const kind of ['ANIM', 'ANMF', 'ALPH']) expect(opaqueStillWebp(webp([frame, { kind, data: new Uint8Array(0) }]))).toBe(false);
    for (const flag of [0x02, 0x10, 0x12]) {
      const extended = new Uint8Array(10); extended[0] = flag;
      expect(opaqueStillWebp(webp([{ kind: 'VP8X', data: extended }, frame]))).toBe(false);
    }
    const lossless = new Uint8Array(5); expect(opaqueStillWebp(webp([{ kind: 'VP8L', data: lossless }]))).toBe(true);
    lossless[4] = 0x10; expect(opaqueStillWebp(webp([{ kind: 'VP8L', data: lossless }]))).toBe(false);
    expect(opaqueStillWebp(webp([{ kind: 'VP8L', data: new Uint8Array(4) }]))).toBe(false);
    expect(opaqueStillWebp(webp([{ kind: 'VP8X', data: new Uint8Array(10) }]))).toBe(false);
    expect(opaqueStillWebp(webp([{ kind: 'VP8X', data: new Uint8Array(9) }, frame]))).toBe(false);
    const truncated = accepted.slice(0, -1); new DataView(truncated.buffer).setUint32(4, truncated.length - 8, true);
    expect(opaqueStillWebp(truncated)).toBe(false);
    const wrongLength = accepted.slice(); new DataView(wrongLength.buffer).setUint32(4, accepted.length, true); expect(opaqueStillWebp(wrongLength)).toBe(false);
    const wrongChunk = accepted.slice(); new DataView(wrongChunk.buffer).setUint32(16, 100, true); expect(opaqueStillWebp(wrongChunk)).toBe(false);
  });
  it('keeps the center-sampled convention on odd downscales rather than sampling the image origin', async () => {
    const data = new Uint8Array(515 * 3 * 4);
    for (let y = 0; y < 3; y += 1) for (let x = 0; x < 515; x += 1) data.set([x & 255, x >> 8, y, (x + y) % 2], (y * 515 + x) * 4);
    const result = await decodeRgba8Png(encodeCenteredRasterThumbnailPng({ width: 515, height: 3, data }));
    expect([result.width, result.height]).toEqual([256, 1]);
    expect(Array.from(result.data.subarray(0, 4))).toEqual([1, 0, 1, 0]);
    expect(Array.from(result.data.subarray(128 * 4, 129 * 4))).toEqual([2, 1, 1, 1]);
    expect(Array.from(result.data.subarray(255 * 4))).toEqual([1, 2, 1, 0]);
  });
  it('preserves exact small PNG bytes and input pixels while clearing the owned thumbnail scratch', () => {
    const data = Uint8Array.from([222, 8, 3, 0, 17, 220, 90, 1]); const before = data.slice();
    const expected = writer.encodeRgba8Png({ width: 2, height: 1, data });
    const encode = vi.spyOn(writer, 'encodeRgba8Png');
    const actual = encodeCenteredRasterThumbnailPng({ width: 2, height: 1, data });
    expect(actual).toEqual(expected); expect(data).toEqual(before);
    const scratch = encode.mock.calls[0]?.[0].data;
    expect(scratch).not.toBe(data); expect(scratch?.every(value => value === 0)).toBe(true);
  });
});
