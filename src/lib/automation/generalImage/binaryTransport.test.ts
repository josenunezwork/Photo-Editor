import { describe, expect, it, vi } from 'vitest';
import { decodeImagePacket, encodeImagePacket, ImagePacketCache } from './binaryTransport';
import { encodeGeneralImagePixels } from './pixels';

const source = () => encodeGeneralImagePixels(512, 512, Uint8Array.from({ length: 512 * 512 * 4 }, (_, index) => index % 256))!;
describe('versioned binary raster packets', () => {
  it('round trips exact pixels and unchanged sharing fields, then reuses acknowledged rasters', async () => {
    const pixels = source(); const cache = new ImagePacketCache();
    const body = { assets: [{ ...pixels, id: 'source' }], shareEvidence: false, maxCostMicros: 0, taskId: 'task' };
    const first = await encodeImagePacket(body);
    expect(first.bytes.length).toBeLessThan(JSON.stringify(body).length);
    expect(await decodeImagePacket(first.bytes, cache)).toEqual(body);
    const next = await encodeImagePacket(body, first.ids);
    expect(next.bytes.length).toBeLessThan(JSON.stringify(body).length / 5);
    expect(await decodeImagePacket(next.bytes, cache)).toEqual(body);
    cache.clear();
    await expect(decodeImagePacket(next.bytes, cache)).rejects.toThrow('image-cache-miss');
  });
  it('rejects changed binary bytes and unknown versions before returning any request', async () => {
    const first = await encodeImagePacket({ source: source() });
    const bad = first.bytes.slice(); bad[bad.length - 1] ^= 1;
    await expect(decodeImagePacket(bad, new ImagePacketCache())).rejects.toThrow('invalid-image-packet');
    const metadata = new TextEncoder().encode(JSON.stringify({ version: 'binary-rgba-cache-v2', body: {}, rasters: [] }));
    const bytes = new Uint8Array(4 + metadata.length); new DataView(bytes.buffer).setUint32(0, metadata.length); bytes.set(metadata, 4);
    await expect(decodeImagePacket(bytes, new ImagePacketCache())).rejects.toThrow('image-transport-mismatch');
  });
  it('expires memory-only source references and refuses truncated or trailing data', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const cache = new ImagePacketCache(); const body = { source: source() };
      const first = await encodeImagePacket(body); await decodeImagePacket(first.bytes, cache);
      const reference = await encodeImagePacket(body, first.ids);
      now.mockReturnValue(60_101);
      await expect(decodeImagePacket(reference.bytes, cache)).rejects.toThrow('image-cache-miss');
      await expect(decodeImagePacket(first.bytes.subarray(0, first.bytes.length - 1), cache)).rejects.toThrow('invalid-image-packet');
      const extra = new Uint8Array(first.bytes.length + 1); extra.set(first.bytes);
      await expect(decodeImagePacket(extra, cache)).rejects.toThrow('invalid-image-packet');
    } finally { now.mockRestore(); }
  });
});
