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
      return tile.width * tile.height;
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
    const nonsense = fixture('rgba8'); expect(await digestCreativePartnerNativeSourceV1({ ...nonsense.input,
      readTileInto: async (tile, target) => { await nonsense.input.readTileInto(tile, target); return 1.5; } })).toBeNull();
    for (const [index, value] of [[3, 0.5], [0, NaN], [0, Infinity]]) {
      const h = fixture('rgba16f-float32'); h.raw[index!] = value!; expect(await digestCreativePartnerNativeSourceV1(h.input)).toBeNull(); expect(h.pool.snapshot().reservedBytes).toBe(0);
    }
  });
  /**
   * R81/R88. The completeness tally at the end of `digestCreativePartnerNativeSourceV1` is the fence
   * that a partially covered source can never produce a digest. These cases pin the coverage contract
   * it enforces across every tile shape the edge produces — exact tile counts, exact examined bytes
   * and channels, strict bottom-up row order — so a loop that stopped covering the frame changes an
   * asserted number rather than only a hash.
   *
   * `examinedBytes` and `tileCount` are still summed by the same loop that the guard compares them
   * against, so they remain a structural fence against a future loop refactor rather than a
   * seam-reachable check. The `readPixels` term added for R88 is different: the read port reports
   * what it wrote, and the two cases below drive both halves of that report red.
   */
  it.each([[1, 1], [256, 256], [257, 1], [1, 257], [300, 260], [512, 513]])('tallies complete bottom-up coverage at %ix%i', async (width, height) => {
    for (const storage of ['rgba8', 'rgba16f-float32'] as const) {
      const h = fixture(storage, width!, height!);
      const bytesPerPixel = storage === 'rgba8' ? 4 : 16;
      const columns = Math.ceil(width! / 256), rows = Math.ceil(height! / 256);
      const result = await digestCreativePartnerNativeSourceV1(h.input);
      expect(result?.sourceDigest).toBe(createHash('sha256').update(new Uint8Array(h.raw.buffer)).digest('hex'));
      expect(result?.tileCount).toBe(rows * columns);
      expect(result?.examinedBytes).toBe(width! * height! * bytesPerPixel);
      expect(result?.examinedChannels).toBe(width! * height! * 4);
      // Strict bottom-up rows, left to right inside each row, every tile exactly once.
      expect(h.tiles).toEqual(Array.from({ length: rows }, (_, row) => rows - 1 - row)
        .flatMap(tileRow => Array.from({ length: columns }, (_, column) => tileRow * columns + column)));
      expect(h.pool.snapshot().reservedBytes).toBe(0);
    }
  });

  it('separates what the digest itself refuses from what only the caller\'s SHA comparison can catch', async () => {
    const honestDigest = (await digestCreativePartnerNativeSourceV1(fixture('rgba8', 300, 260).input))?.sourceDigest;
    expect(honestDigest).toEqual(expect.any(String));
    // A read that reports a complete tile without writing leaves an unwritten carrier, and the alpha
    // fence — not the digest's own comparison — is what refuses it.
    const unwritten = fixture('rgba8', 300, 260);
    expect(await digestCreativePartnerNativeSourceV1({ ...unwritten.input, readTileInto: async tile => tile.width * tile.height })).toBeNull();
    expect(unwritten.pool.snapshot().reservedBytes).toBe(0);
    // A read that succeeds with complete, opaque, finite bytes from the WRONG place is not detectable
    // here at all: coverage is nominally complete and every channel is valid. It produces a different
    // digest, and only the caller comparing that digest against an independent oracle rejects it.
    // Recording that boundary keeps the streamed digest from being read as a placement proof.
    type Read = ReturnType<typeof fixture>['input']['readTileInto'];
    for (const build of [
      (honest: Read): Read => async (tile, target) => honest({ ...tile, x: 0, glY: 0 }, target),
      (honest: Read): Read => async (tile, target) => {
        await honest(tile, target);
        for (let index = 0; index < target.length; index += 4) target[index] = (target[index]! + 1) & 255;
        return tile.width * tile.height;
      },
    ]) {
      const h = fixture('rgba8', 300, 260);
      const result = await digestCreativePartnerNativeSourceV1({ ...h.input, readTileInto: build(h.input.readTileInto) });
      expect(result?.tileCount).toBe(4);
      expect(result?.examinedBytes).toBe(300 * 260 * 4);
      expect(result?.sourceDigest).not.toBe(honestDigest);
      expect(h.pool.snapshot().reservedBytes).toBe(0);
    }
  });

  /**
   * R88's red path, which R81 could not reach. The read port now reports the pixels it wrote, so the
   * two ways that report can be wrong are separately refusable, and each is refused by its own term:
   * a read claiming more than the tile holds is caught on the spot, and a read that quietly covers
   * less than it should leaves the frame short and is caught by the completeness tally.
   */
  it('refuses a read that succeeds while covering fewer pixels than the frame', async () => {
    const short = fixture('rgba8', 300, 260);
    const honest = short.input.readTileInto;
    // Every tile is filled honestly and reported one pixel short: the per-tile check does not fire
    // (nothing is over-claimed), the alpha fence does not fire (the bytes are complete and opaque),
    // and only `readPixels !== width * height` refuses.
    expect(await digestCreativePartnerNativeSourceV1({ ...short.input,
      readTileInto: async (tile, target) => await honest(tile, target) && tile.width * tile.height - 1 })).toBeNull();
    expect(short.pool.snapshot().reservedBytes).toBe(0);
  });

  it('refuses a read reporting more pixels than the tile it was handed', async () => {
    const over = fixture('rgba8', 300, 260);
    const honest = over.input.readTileInto;
    // Reporting a whole extra row claims storage the digest never allocated. It is refused per tile,
    // before the frame total could be made to add up by under-reporting somewhere else.
    expect(await digestCreativePartnerNativeSourceV1({ ...over.input,
      readTileInto: async (tile, target) => await honest(tile, target) && tile.width * (tile.height + 1) })).toBeNull();
    expect(over.pool.snapshot().reservedBytes).toBe(0);
    // Compensating reports still refuse, and only the per-tile term can refuse them: one tile over by
    // a pixel and the next under by a pixel leaves the frame total exact, so the completeness tally
    // sees nothing wrong. Without the per-tile check this digest would be returned.
    const compensating = fixture('rgba8', 300, 260);
    const source = compensating.input.readTileInto;
    let index = 0;
    expect(await digestCreativePartnerNativeSourceV1({ ...compensating.input,
      readTileInto: async (tile, target) => await source(tile, target)
        && tile.width * tile.height + [1, -1, 0, 0][index++]! })).toBeNull();
    expect(compensating.pool.snapshot().reservedBytes).toBe(0);
  });

  it('rechecks source drift after native capture and releases cancelled pending reads', async () => {
    const stale = fixture('rgba8'); expect(await digestCreativePartnerNativeSourceV1({ ...stale.input, readTileInto: async tile => { stale.stale(); return tile.width * tile.height; } })).toBeNull();
    const cancelled = fixture('rgba8'); const pending = digestCreativePartnerNativeSourceV1({ ...cancelled.input, readTileInto: () => new Promise<number | false>(() => undefined) });
    cancelled.controller.abort(); expect(await pending).toBeNull(); expect(cancelled.pool.snapshot().reservedBytes).toBe(0);
  });
});
