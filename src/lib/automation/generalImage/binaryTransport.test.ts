import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeImagePacket, encodeImagePacket, ImagePacketCache, IMAGE_PACKET_VERSION } from './binaryTransport';
import { decodeGeneralImageBytes, encodeGeneralImagePixels, isValidGeneralImageBase64 } from './pixels';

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
  it('round-trips both opaque frames and hidden-RGB zero-alpha frames and still decodes legacy PNG slices', async () => {
    const opaqueRaw = Uint8Array.from({ length: 64 * 48 * 4 }, (_, index) => index % 4 === 3 ? 255 : (index * 37) & 255);
    const opaquePixels = encodeGeneralImagePixels(64, 48, opaqueRaw)!;
    const alphaRaw = Uint8Array.from({ length: 16 * 16 * 4 }, (_, index) => index % 4 === 3 ? (index % 8 === 3 ? 0 : 129) : (index * 53 + 19) & 255);
    const alphaPixels = encodeGeneralImagePixels(16, 16, alphaRaw)!;
    const cache = new ImagePacketCache();
    const packet = await encodeImagePacket({ opaque: opaquePixels, alpha: alphaPixels });
    expect(await decodeImagePacket(packet.bytes, cache)).toEqual({ opaque: opaquePixels, alpha: alphaPixels });

    // Legacy PNG raster slices remain accepted when their SHA-256 matches the descriptor id.
    const png = encodeRgba8Png({ width: 16, height: 16, data: alphaRaw });
    const id = await sha256Bytes(alphaRaw);
    const meta = new TextEncoder().encode(JSON.stringify({
      version: IMAGE_PACKET_VERSION,
      body: { alpha: { width: 16, height: 16, rgbaBase64: { $rgba: id } } },
      rasters: [{ id, offset: 0, length: png.length, width: 16, height: 16 }],
    }));
    const legacyPacket = new Uint8Array(4 + meta.length + png.length);
    new DataView(legacyPacket.buffer).setUint32(0, meta.length);
    legacyPacket.set(meta, 4);
    legacyPacket.set(png, 4 + meta.length);
    expect(await decodeImagePacket(legacyPacket, new ImagePacketCache())).toEqual({ alpha: alphaPixels });
  });
  it('validates canonical base64 shape identically to full byte decoding without allocating buffers', () => {
    for (let len = 1; len <= 12; len += 1) {
      const sample = Uint8Array.from({ length: len }, (_, i) => (i * 71 + 13) & 255);
      const b64 = Buffer.from(sample).toString('base64');
      expect(isValidGeneralImageBase64(b64, len)).toBe(true);
      expect(isValidGeneralImageBase64(b64, len + 1)).toBe(false);
    }
    for (const [bad, len] of [['AB==', 1], ['AAB=', 2], ['AAAA=', 3], ['AAA*', 3], ['', 1]] as const) {
      expect(isValidGeneralImageBase64(bad, len)).toBe(decodeGeneralImageBytes(bad, len) !== null);
      expect(isValidGeneralImageBase64(bad, len)).toBe(false);
    }
  });
});
