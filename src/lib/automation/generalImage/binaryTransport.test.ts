import { zlibSync } from 'fflate';
import { describe, expect, it, vi } from 'vitest';
import { encodeRgba8Png } from '@/lib/export/pngWriter';
import { sha256Bytes } from '@/lib/automation/core/digest';
import { decodeImagePacket, decodeRasterSlice, encodeImagePacket, encodeRasterSlice, ImagePacketCache, IMAGE_PACKET_VERSION } from './binaryTransport';
import { decodeGeneralImageBytes, encodeGeneralImagePixels, isValidGeneralImageBase64 } from './pixels';
import { GENERAL_IMAGE_LIMITS } from './types';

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
  it('retains cached rasters past 90 seconds through the task lifetime, expires them afterward, and refuses truncated or trailing data', async () => {
    const now = vi.spyOn(Date, 'now').mockReturnValue(100);
    try {
      const cache = new ImagePacketCache(); const body = { source: source() };
      const first = await encodeImagePacket(body); await decodeImagePacket(first.bytes, cache);
      const reference = await encodeImagePacket(body, first.ids);
      now.mockReturnValue(90_100);
      expect(await decodeImagePacket(reference.bytes, cache)).toEqual(body);
      now.mockReturnValue(100 + GENERAL_IMAGE_LIMITS.taskTimeoutMs + 1);
      await expect(decodeImagePacket(reference.bytes, cache)).rejects.toThrow('image-cache-miss');
      await expect(decodeImagePacket(first.bytes.subarray(0, first.bytes.length - 1), cache)).rejects.toThrow('invalid-image-packet');
      const extra = new Uint8Array(first.bytes.length + 1); extra.set(first.bytes);
      await expect(decodeImagePacket(extra, cache)).rejects.toThrow('invalid-image-packet');
    } finally { now.mockRestore(); }
  });
  it('bounds cached packet memory with LRU eviction and never grows without bound', () => {
    const cache = new ImagePacketCache({ maxBytes: 400 });
    const entry = (label: string) => label.repeat(50); // 50 chars = 100 bytes (UTF-16 estimate)
    for (let i = 0; i < 4; i += 1) cache.set(`id-${String(i)}`, entry(String(i)));
    expect(cache.byteSize).toBe(400);
    // Touch id-0 so id-1 becomes least-recently-used.
    expect(cache.get('id-0')).toBe(entry('0'));
    cache.set('id-4', entry('4'));
    expect(cache.byteSize).toBeLessThanOrEqual(400);
    expect(cache.get('id-1')).toBeUndefined();
    expect(cache.get('id-0')).toBe(entry('0'));
    expect(cache.get('id-4')).toBe(entry('4'));
    // Pushing many more entries never exceeds maxBytes.
    for (let i = 5; i < 50; i += 1) {
      cache.set(`id-${String(i)}`, entry('x'));
      expect(cache.byteSize).toBeLessThanOrEqual(400);
    }
    // A single entry larger than maxBytes is rejected without growing the cache or evicting existing live entries.
    const before = cache.byteSize;
    cache.set('oversized', 'z'.repeat(250));
    expect(cache.get('oversized')).toBeUndefined();
    expect(cache.byteSize).toBe(before);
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
  it('round-trips every byte for RGB, RGBA, odd widths, one pixel, all-transparent and large rasters', async () => {
    let state = 0x2545f491;
    const noise = () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return state & 255; };
    const shapes: [number, number, (index: number) => number][] = [
      [1, 1, () => noise()],
      [1, 1, index => index % 4 === 3 ? 255 : noise()],
      [3, 5, index => index % 4 === 3 ? 255 : noise()],
      [17, 9, () => noise()],
      [33, 2, index => index % 4 === 3 ? 0 : noise()],
      [7, 31, index => index % 4 === 3 ? (index % 12 === 3 ? 255 : 0) : 255 - (index & 255)],
      [2048, 1024, index => index % 4 === 3 ? 255 : noise()],
    ];
    for (const [width, height, fill] of shapes) {
      const raw = Uint8Array.from({ length: width * height * 4 }, (_, index) => fill(index));
      const slice = encodeRasterSlice(width, height, raw);
      expect(Buffer.compare(Buffer.from(await decodeRasterSlice(slice, width, height)), Buffer.from(raw))).toBe(0);
      const pixels = encodeGeneralImagePixels(width, height, raw)!;
      const packet = await encodeImagePacket({ pixels });
      expect(await decodeImagePacket(packet.bytes, new ImagePacketCache())).toEqual({ pixels });
    }
  });
  it('rejects malformed slices and packets with the packet error and never returns a body', async () => {
    const raw = Uint8Array.from({ length: 9 * 4 * 4 }, (_, index) => (index * 89 + 7) & 255);
    const slice = encodeRasterSlice(9, 4, raw);
    const variants: Uint8Array[] = [];
    const flags = slice.slice(); flags[12] = 2; variants.push(flags);
    const width = slice.slice(); new DataView(width.buffer).setUint32(4, 10); variants.push(width);
    const garbage = slice.slice(); garbage.fill(0x5a, 13); variants.push(garbage);
    variants.push(slice.subarray(0, 14), slice.subarray(0, slice.length - 3), new Uint8Array(0), Uint8Array.from([0x53, 0x47, 0x30, 0x31]));
    const zeros = zlibSync(new Uint8Array(1024 * 1024));
    const bomb = new Uint8Array(13 + zeros.length); bomb.set(slice.subarray(0, 13)); bomb.set(zeros, 13); variants.push(bomb);
    for (const variant of variants) await expect(decodeRasterSlice(variant, 9, 4)).rejects.toThrow('invalid-image-packet');

    const id = await sha256Bytes(raw);
    const wrapped = (descriptorId: string, payload: Uint8Array, widthValue = 9) => {
      const meta = new TextEncoder().encode(JSON.stringify({ version: IMAGE_PACKET_VERSION, body: { pixels: { width: 9, height: 4, rgbaBase64: { $rgba: descriptorId } } }, rasters: [{ id: descriptorId, offset: 0, length: payload.length, width: widthValue, height: 4 }] }));
      const bytes = new Uint8Array(4 + meta.length + payload.length);
      new DataView(bytes.buffer).setUint32(0, meta.length); bytes.set(meta, 4); bytes.set(payload, 4 + meta.length);
      return bytes;
    };
    expect(await decodeImagePacket(wrapped(id, slice), new ImagePacketCache())).toEqual({ pixels: encodeGeneralImagePixels(9, 4, raw) });
    const wrongId = id.replace(/^./, character => character === 'a' ? 'b' : 'a');
    for (const bytes of [wrapped(wrongId, slice), wrapped(id, garbage), wrapped(id, slice, 0), wrapped(id, slice, 4_194_305), Uint8Array.from([0, 0, 0, 9, 1, 2])]) {
      await expect(decodeImagePacket(bytes, new ImagePacketCache())).rejects.toThrow(/invalid-image-packet/);
    }
  });
  it('feeds a raster slice to the inflater in bounded pieces', async () => {
    const Native = globalThis.DecompressionStream;
    let largest = 0;
    class Recording {
      readonly readable: ReadableStream<Uint8Array>;
      readonly writable: WritableStream<Uint8Array>;
      constructor(format: CompressionFormat) {
        const inner = new Native(format);
        const writer = inner.writable.getWriter();
        this.readable = inner.readable;
        this.writable = new WritableStream<Uint8Array>({
          write: async chunk => { largest = Math.max(largest, chunk.byteLength); await writer.write(chunk as Uint8Array<ArrayBuffer>); },
          close: async () => { await writer.close(); },
          abort: async reason => { await writer.abort(reason); },
        });
      }
    }
    vi.stubGlobal('DecompressionStream', Recording);
    try {
      let state = 0x1234567;
      const raw = Uint8Array.from({ length: 512 * 512 * 4 }, () => { state ^= state << 13; state ^= state >>> 17; state ^= state << 5; return state & 255; });
      const slice = encodeRasterSlice(512, 512, raw);
      expect(slice.length).toBeGreaterThan(256 * 1024);
      expect(Buffer.compare(Buffer.from(await decodeRasterSlice(slice, 512, 512)), Buffer.from(raw))).toBe(0);
      expect(largest).toBeGreaterThan(0);
      expect(largest).toBeLessThanOrEqual(64 * 1024);
    } finally { vi.unstubAllGlobals(); }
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
