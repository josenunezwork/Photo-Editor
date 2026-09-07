import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import type { CreativePartnerNativeCaptureV1 } from '@/engine/gl/creativePartnerCaptureLease';
import { createCreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { createCreativePartnerRawSha256V1, digestCreativePartnerNativeSourceV1 } from './nativeSourceDigest';

describe('exact native raw SHA-256', () => {
  it.each(['', 'abc', 'abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq', 'a'.repeat(1000000)].map(text => ({ text, length: text.length })))('matches the standard SHA byte stream (length $length)', ({ text }) => {
    const bytes = new TextEncoder().encode(text), expected = createHash('sha256').update(bytes).digest('hex');
    for (const chunk of [1, 55, 64, 129, 65536]) {
      // The million-byte vector needs only large chunks; tiny chunk boundaries are covered by the other vectors.
      if (bytes.length > 1000 && chunk < 129) continue;
      const hash = createCreativePartnerRawSha256V1();
      for (let at = 0; at < bytes.length; at += chunk) expect(hash.update(bytes.subarray(at, at + chunk))).toBe(true);
      expect(hash.finish()).toBe(expected); expect(hash.finish()).toBeNull();
    }
  });
  it('matches independent SHA for every padding boundary and detached input chunks', () => {
    for (let length = 1; length < 260; length += 1) {
      const bytes = Uint8Array.from({ length }, (_, index) => index * 17 & 255), hash = createCreativePartnerRawSha256V1();
      const expected = createHash('sha256').update(bytes).digest('hex');
      const first = bytes.slice(0, Math.min(length, 37)); hash.update(first); first.fill(0);
      if (length > 37) hash.update(bytes.subarray(37)); expect(hash.finish()).toBe(expected);
    }
  });
  it('rejects shared aliases and prevents an invalid update from being finalized', () => {
    const hash = createCreativePartnerRawSha256V1(); expect(hash.update(new Uint8Array(new SharedArrayBuffer(4)))).toBe(false); expect(hash.finish()).toBeNull();
  });
});

function fixture(storage: 'rgba8' | 'rgba16f-float32', width = 257, height = 259) {
  const capture: CreativePartnerNativeCaptureV1 = { token: {}, width, height, storage, retainedBytes: width * height * (storage === 'rgba8' ? 4 : 8) };
  const raw = storage === 'rgba8' ? new Uint8Array(width * height * 4) : new Float32Array(width * height * 4);
  for (let i = 0; i < raw.length; i += 1) raw[i] = i % 4 === 3 ? storage === 'rgba8' ? 255 : 1 : storage === 'rgba8' ? i % 251 : (i % 251 - 125) / 127;
  const pool = createCreativePartnerProofBufferPoolV1()!, controller = new AbortController(); let live = true;
  const tiles: number[] = [];
  const input = { capture, pool, signal: controller.signal, isCurrent: () => live, yieldTask: async () => undefined,
    readTileInto: async (tile: { index: number; x: number; glY: number; width: number; height: number }, target: Uint8Array | Float32Array) => {
      tiles.push(tile.index);
      for (let row = 0; row < tile.height; row += 1) for (let x = 0; x < tile.width; x += 1) for (let c = 0; c < 4; c += 1)
        target[(row * tile.width + x) * 4 + c] = raw[((tile.glY + row) * width + tile.x + x) * 4 + c]!;
      return true;
    } };
  return { input, raw, tiles, pool, controller, stale: () => { live = false; } };
}
describe('bounded native-order source digest', () => {
  it.each(['rgba8', 'rgba16f-float32'] as const)('matches an independent full raw SHA for partial tiles in %s', async storage => {
    const h = fixture(storage), expected = createHash('sha256').update(new Uint8Array(h.raw.buffer)).digest('hex');
    const result = await digestCreativePartnerNativeSourceV1(h.input);
    expect(result?.sourceDigest).toBe(expected); expect(result?.sourceDigestAlgorithm).toBe('sha256-native-source-v1');
    expect(h.tiles).toEqual([2, 3, 0, 1]); expect(result?.examinedChannels).toBe(257 * 259 * 4);
    expect(result?.examinedBytes).toBe(h.raw.byteLength); expect(h.pool.snapshot().reservedBytes).toBe(0);
  });
  it('refuses insufficient reservations, incomplete reads, nonopaque and nonfinite carriers', async () => {
    const capacity = fixture('rgba8'); expect(await digestCreativePartnerNativeSourceV1({ ...capacity.input, pool: createCreativePartnerProofBufferPoolV1(100)! })).toBeNull();
    const read = fixture('rgba8'); expect(await digestCreativePartnerNativeSourceV1({ ...read.input, readTileInto: async () => false })).toBeNull(); expect(read.pool.snapshot().reservedBytes).toBe(0);
    for (const [index, value] of [[3, 0.5], [0, NaN], [0, Infinity]]) {
      const h = fixture('rgba16f-float32'); h.raw[index!] = value!; expect(await digestCreativePartnerNativeSourceV1(h.input)).toBeNull(); expect(h.pool.snapshot().reservedBytes).toBe(0);
    }
  });
  it('rechecks source drift after native capture and releases cancelled pending reads', async () => {
    const stale = fixture('rgba8'); expect(await digestCreativePartnerNativeSourceV1({ ...stale.input, readTileInto: async () => { stale.stale(); return true; } })).toBeNull();
    const cancelled = fixture('rgba8'); const pending = digestCreativePartnerNativeSourceV1({ ...cancelled.input, readTileInto: () => new Promise<boolean>(() => undefined) });
    cancelled.controller.abort(); expect(await pending).toBeNull(); expect(cancelled.pool.snapshot().reservedBytes).toBe(0);
  });
});
