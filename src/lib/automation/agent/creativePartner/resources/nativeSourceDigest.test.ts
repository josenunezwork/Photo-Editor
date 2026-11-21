import { createHash } from 'node:crypto';
import { describe, expect, it, vi } from 'vitest';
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

/**
 * MAGIC1 S2. The native hash, the batched reads and the latched currentness make the same check
 * cheaper; none of them may change what is examined or what the digest says.
 */
describe('native hash, batched reads and resume-point currentness', () => {
  type Tile = Parameters<ReturnType<typeof fixture>['input']['readTileInto']>[0];
  const batchOf = (read: (tile: Tile, target: Uint8Array | Float32Array) => Promise<number | false>, calls: number[][]) =>
    async (reads: readonly { tile: Tile; target: Uint8Array | Float32Array }[], _lease?: unknown): Promise<readonly number[] | false> => {
      calls.push(reads.map(entry => entry.tile.index));
      const written: number[] = [];
      for (const { tile, target } of reads) { const value = await read(tile, target); if (value === false) return false; written.push(value); }
      return written;
    };
  it.each([
    ['rgba8', 2, 1, Uint8Array.from([1, 2, 3, 255, 4, 5, 6, 255]), '043369a1d536171531a9b02417019e6eddf51e5305eba1e7269aaa9593030754'],
    ['rgba16f-float32', 2, 1, new Float32Array([0.25, -0.5, 1.5, 1, 0, 0.125, 2, 1]), 'b78a112e4d29a57ea93a6a11eedceacbd2e2781242827761b206076160edf59e'],
  ] as const)('pins one digest value for fixed %s bytes, native or streamed', async (storage, width, height, bytes, expected) => {
    for (const subtle of [undefined, null] as const) {
      const h = fixture(storage, width, height); h.raw.set(bytes as never);
      const result = await digestCreativePartnerNativeSourceV1({ ...h.input, subtle });
      expect(result?.sourceDigest).toBe(expected);
    }
  });
  it.each(['rgba8', 'rgba16f-float32'] as const)('hashes natively only through WebCrypto and agrees with the streamed hash in %s', async storage => {
    const native = fixture(storage, 300, 260), streamed = fixture(storage, 300, 260);
    const digest = vi.fn((algorithm: string, data: BufferSource) => globalThis.crypto.subtle.digest(algorithm, data));
    const nativeResult = await digestCreativePartnerNativeSourceV1({ ...native.input, subtle: { digest } as unknown as SubtleCrypto });
    const streamedResult = await digestCreativePartnerNativeSourceV1({ ...streamed.input, subtle: null });
    expect(digest).toHaveBeenCalledTimes(1);
    expect((digest.mock.calls[0]![1] as Uint8Array).byteLength).toBe(native.raw.byteLength);
    expect(nativeResult?.sourceDigest).toBe(createHash('sha256').update(new Uint8Array(native.raw.buffer)).digest('hex'));
    expect(nativeResult?.sourceDigest).toBe(streamedResult?.sourceDigest);
    expect(nativeResult?.examinedBytes).toBe(streamedResult?.examinedBytes); expect(nativeResult?.tileCount).toBe(streamedResult?.tileCount);
    // The native path charges the frame and WebCrypto's copy; the stream charges one strip.
    const bytesPerPixel = storage === 'rgba8' ? 4 : 16;
    expect(nativeResult?.reservedWorkingBytes).toBe(300 * 260 * bytesPerPixel * 2 + 256 * 256 * bytesPerPixel + 1024);
    expect(streamedResult?.reservedWorkingBytes).toBe(300 * 256 * bytesPerPixel + 256 * 256 * bytesPerPixel + 1024);
    expect(native.pool.snapshot().reservedBytes).toBe(0); expect(streamed.pool.snapshot().reservedBytes).toBe(0);
  });
  it('falls back to the streamed hash when the pool cannot hold the frame, and refuses when it cannot hold a strip either', async () => {
    const h = fixture('rgba8', 300, 260), digest = vi.fn(() => Promise.resolve(new ArrayBuffer(32)));
    // Room for one strip and one tile, not for the frame twice.
    const pool = createCreativePartnerProofBufferPoolV1(300 * 256 * 4 + 256 * 256 * 4 + 1024)!;
    const result = await digestCreativePartnerNativeSourceV1({ ...h.input, pool, subtle: { digest } as unknown as SubtleCrypto });
    expect(digest.mock.calls.length).toBe(0);
    expect(result?.sourceDigest).toBe(createHash('sha256').update(new Uint8Array(h.raw.buffer)).digest('hex'));
    expect(pool.snapshot().reservedBytes).toBe(0);
  });
  it('a WebCrypto that refuses the digest yields the same value through the streamed hash', async () => {
    const h = fixture('rgba16f-float32', 300, 260);
    const result = await digestCreativePartnerNativeSourceV1({ ...h.input, subtle: { digest: () => Promise.reject(new Error('no')) } as unknown as SubtleCrypto });
    expect(result?.sourceDigest).toBe(createHash('sha256').update(new Uint8Array(h.raw.buffer)).digest('hex'));
  });
  it('keeps the streamed hash above 3 MP even when WebCrypto is offered', async () => {
    const width = 1733, height = 1732; // 3,001,556 pixels
    const h = fixture('rgba8', width, height), digest = vi.fn(() => Promise.resolve(new ArrayBuffer(32)));
    const result = await digestCreativePartnerNativeSourceV1({ ...h.input, subtle: { digest } as unknown as SubtleCrypto });
    expect(digest.mock.calls.length).toBe(0);
    expect(result?.sourceDigest).toBe(createHash('sha256').update(new Uint8Array(h.raw.buffer)).digest('hex'));
    expect(result!.reservedWorkingBytes).toBeLessThan(width * 256 * 4 * 2 + 1024);
  });
  it.each([[300, 260], [257 * 9, 3], [512, 513]])('batched reads cover the same tiles in the same order at %ix%i', async (width, height) => {
    const single = fixture('rgba8', width!, height!), batched = fixture('rgba8', width!, height!), batches: number[][] = [];
    const expected = await digestCreativePartnerNativeSourceV1(single.input);
    const result = await digestCreativePartnerNativeSourceV1({ ...batched.input, readTilesInto: batchOf(batched.input.readTileInto, batches) });
    // Everything but the scratch charge, which holds a batch of tiles instead of one.
    expect({ ...result, reservedWorkingBytes: 0 }).toEqual({ ...expected, reservedWorkingBytes: 0 });
    expect(result?.sourceDigest).toEqual(expect.any(String));
    expect(batched.tiles).toEqual(single.tiles);
    const columns = Math.ceil(width! / 256);
    // One tile row per batch, never more than eight tiles.
    expect(batches.every(batch => batch.length <= 8 && batch.length >= 1)).toBe(true);
    expect(batches.length).toBe(Math.ceil(height! / 256) * Math.ceil(columns / 8));
    expect(batched.pool.snapshot().reservedBytes).toBe(0);
  });
  it('refuses a batch that fails, reports the wrong number of reads, or over- or under-reports a tile', async () => {
    type Batch = NonNullable<Parameters<typeof digestCreativePartnerNativeSourceV1>[0]['readTilesInto']>;
    const variants: ((honest: Batch) => Batch)[] = [
      () => async () => false,
      honest => async (reads, lease) => { const value = await honest(reads, lease); return value && value.slice(1); },
      honest => async (reads, lease) => { const value = await honest(reads, lease); return value && [...value, 1]; },
      honest => async (reads, lease) => { const value = await honest(reads, lease); return value && value.map((count, index) => index === 0 ? count + 1 : count); },
      honest => async (reads, lease) => { const value = await honest(reads, lease); return value && value.map((count, index) => index === 0 ? count - 1 : count); },
      // Compensating reports inside one batch: only the per-tile bound can refuse them.
      honest => async (reads, lease) => { const value = await honest(reads, lease); return value && value.map((count, index) => count + (index === 0 ? 1 : index === 1 ? -1 : 0)); },
      honest => async (reads, lease) => { const value = await honest(reads, lease); return value && value.map(count => count + 0.5); },
    ];
    for (const variant of variants) {
      const h = fixture('rgba8', 300, 260);
      expect(await digestCreativePartnerNativeSourceV1({ ...h.input, readTilesInto: variant(batchOf(h.input.readTileInto, [])) })).toBeNull();
      expect(h.pool.snapshot().reservedBytes).toBe(0);
    }
  });
  it('rechecks the complete currentness after every awaited batch and stops at the first stale one', async () => {
    const h = fixture('rgba8', 300, 260); let complete = true, revalidations = 0;
    const result = await digestCreativePartnerNativeSourceV1({ ...h.input, readTilesInto: async (reads, lease) => {
      const value = await batchOf(h.input.readTileInto, [])(reads, lease); complete = false; return value;
    }, revalidate: () => { revalidations++; return complete; } });
    expect(result).toBeNull();
    // Entry, then the first batch: the second tile row is never read.
    expect(revalidations).toBe(2); expect(h.tiles).toEqual([2, 3]); expect(h.pool.snapshot().reservedBytes).toBe(0);
    const late = fixture('rgba8', 300, 260); let checks = 0;
    // Stale only at the very end: still no digest.
    expect(await digestCreativePartnerNativeSourceV1({ ...late.input, readTilesInto: batchOf(late.input.readTileInto, []),
      revalidate: () => ++checks < 4 })).toBeNull();
    expect(late.tiles).toEqual([2, 3, 0, 1]);
  });
});

describe('float channel validation on bit patterns', () => {
  it.each([[1, -Infinity], [2, NaN], [6, Infinity], [7, 0.9999999], [3, -1], [3, 0], [3, Infinity]])('refuses sample %i = %d', async (index, value) => {
    const h = fixture('rgba16f-float32', 3, 2); h.raw[index!] = value!;
    expect(await digestCreativePartnerNativeSourceV1(h.input)).toBeNull();
    expect(await digestCreativePartnerNativeSourceV1({ ...fixture('rgba16f-float32', 3, 2).input })).not.toBeNull();
  });
  it('accepts every finite colour value, signed zero and subnormals included', async () => {
    const h = fixture('rgba16f-float32', 3, 2);
    h.raw.set([-0, 1e-40, -65504, 1, 65504, -1e-40, 0, 1, 3.5, -2.25, 1e30, 1]);
    const result = await digestCreativePartnerNativeSourceV1(h.input);
    expect(result?.sourceDigest).toBe(createHash('sha256').update(new Uint8Array(h.raw.buffer)).digest('hex'));
  });
});

it('respects explicit bounded hash lengths independently of the legacy default', () => {
  const hash = createCreativePartnerRawSha256V1(3);
  expect(hash.update(new Uint8Array([1, 2, 3]))).toBe(true);
  expect(hash.finish()).toBe(createHash('sha256').update(new Uint8Array([1, 2, 3])).digest('hex'));
  const overflow = createCreativePartnerRawSha256V1(2);
  expect(overflow.update(new Uint8Array([1, 2, 3]))).toBe(false);
  expect(overflow.finish()).toBeNull();
});

it('admits valid translucent cutouts with visible interior and refuses empty layers when requireVisibleAlpha is set', async () => {
  const cutout = fixture('rgba8', 8, 8);
  for (let i = 3; i < cutout.raw.length; i += 4) cutout.raw[i] = i < 32 ? 0 : 255;
  expect(await digestCreativePartnerNativeSourceV1({ ...cutout.input, allowTranslucent: true, requireVisibleAlpha: true })).not.toBeNull();

  const empty = fixture('rgba8', 8, 8);
  for (let i = 3; i < empty.raw.length; i += 4) empty.raw[i] = 0;
  expect(await digestCreativePartnerNativeSourceV1({ ...empty.input, allowTranslucent: true, requireVisibleAlpha: true })).toBeNull();

  const emptyFloat = fixture('rgba16f-float32', 4, 4);
  for (let i = 3; i < emptyFloat.raw.length; i += 4) emptyFloat.raw[i] = 0;
  expect(await digestCreativePartnerNativeSourceV1({ ...emptyFloat.input, allowTranslucent: true, requireVisibleAlpha: true })).toBeNull();
});
