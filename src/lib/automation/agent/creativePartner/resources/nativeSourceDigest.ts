import type { CreativePartnerNativeCaptureV1 } from '@/engine/gl/creativePartnerCaptureLease';
import { isAskUserTyping, shouldYieldAskSlice, yieldToAskInput } from '@/lib/shell/askIdleScheduler';
import { inspectCreativePartnerNativePixelsV1, type CreativePartnerBufferLeaseV1, type CreativePartnerNativePixelsV1, type CreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { creativePartnerProofExtentIsValidV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerTileRectV1 } from './tileCoverage';
import { CREATIVE_MAX_SOURCE_PIXELS_V1 } from '@/lib/automation/agent/creative/regions/regionalPreservationBudget';

const ROUND_CONSTANTS = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5,
  0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174,
  0xe49b69c1, 0xefbe4786, 0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967,
  0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13, 0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85,
  0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a, 0x5b9cca4f, 0x682e6ff3,
  0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);
const rotate = (value: number, bits: number) => value >>> bits | value << 32 - bits;

/** Standard incremental SHA-256 over raw bytes. No tile framing, metadata prefix or new digest domain. */
export function createCreativePartnerRawSha256V1(maximumBytes = 24_000_000 * 16) {
  const state = new Uint32Array([0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19]);
  const words = new Uint32Array(64), tail = new Uint8Array(64);
  let total = 0, buffered = 0, finished = false;
  const compress = (bytes: Uint8Array, offset: number) => {
    for (let i = 0; i < 16; i += 1) { const at = offset + i * 4; words[i] = bytes[at]! << 24 | bytes[at + 1]! << 16 | bytes[at + 2]! << 8 | bytes[at + 3]!; }
    for (let i = 16; i < 64; i += 1) {
      const x = words[i - 15]!, y = words[i - 2]!;
      words[i] = (rotate(x, 7) ^ rotate(x, 18) ^ x >>> 3) + words[i - 16]! + (rotate(y, 17) ^ rotate(y, 19) ^ y >>> 10) + words[i - 7]!;
    }
    let a = state[0]!, b = state[1]!, c = state[2]!, d = state[3]!, e = state[4]!, f = state[5]!, g = state[6]!, h = state[7]!;
    for (let i = 0; i < 64; i += 1) {
      const first = h + (rotate(e, 6) ^ rotate(e, 11) ^ rotate(e, 25)) + (e & f ^ ~e & g) + ROUND_CONSTANTS[i]! + words[i]!;
      const second = (rotate(a, 2) ^ rotate(a, 13) ^ rotate(a, 22)) + (a & b ^ a & c ^ b & c);
      h = g; g = f; f = e; e = d + first >>> 0; d = c; c = b; b = a; a = first + second >>> 0;
    }
    state[0] = state[0]! + a; state[1] = state[1]! + b; state[2] = state[2]! + c; state[3] = state[3]! + d;
    state[4] = state[4]! + e; state[5] = state[5]! + f; state[6] = state[6]! + g; state[7] = state[7]! + h;
  };
  return Object.freeze({
    update(value: Uint8Array): boolean {
      if (finished) return false;
      const inspected = inspectCreativePartnerNativePixelsV1(value, 'rgba8');
      if (!inspected || total + inspected.byteLength > maximumBytes) { finished = true; return false; }
      const bytes = new Uint8Array(inspected.buffer, inspected.byteOffset, inspected.byteLength); total += bytes.length;
      let offset = 0;
      if (buffered) {
        const count = Math.min(64 - buffered, bytes.length); tail.set(bytes.subarray(0, count), buffered); buffered += count; offset += count;
        if (buffered === 64) { compress(tail, 0); buffered = 0; }
      }
      while (offset + 64 <= bytes.length) { compress(bytes, offset); offset += 64; }
      if (offset < bytes.length) { tail.set(bytes.subarray(offset)); buffered = bytes.length - offset; }
      return true;
    },
    finish(): string | null {
      if (finished) return null; finished = true;
      tail[buffered] = 0x80; tail.fill(0, buffered + 1);
      if (buffered >= 56) { compress(tail, 0); tail.fill(0); }
      const length = new DataView(tail.buffer); length.setUint32(56, Math.floor(total / 0x20000000), false); length.setUint32(60, total * 8 >>> 0, false);
      compress(tail, 0);
      const digest = Array.from(state, word => word.toString(16).padStart(8, '0')).join(''); state.fill(0); words.fill(0); tail.fill(0); return digest;
    },
  });
}

export interface CreativePartnerNativeSourceDigestV1 {
  readonly sourceDigestAlgorithm: 'sha256-native-source-v1';
  readonly sourceDigest: string;
  readonly examinedBytes: number;
  readonly examinedChannels: number;
  readonly tileCount: number;
  readonly reservedWorkingBytes: number;
  /** Some pixel is not fully opaque. Only looked for with `allowTranslucent`. */
  readonly seeThrough: boolean;
}

/** One tile read within a batch: the tile rectangle and the caller-owned destination it fills. */
export interface CreativePartnerTileReadV1 {
  readonly tile: CreativePartnerTileRectV1;
  readonly target: CreativePartnerNativePixelsV1;
}

/**
 * MAGIC1 S2. The most tiles one batched read issues in one synchronous engine call. A batch is one
 * GL error scope (one `getError` before, one after), so it is bounded to keep the stall short: eight
 * float tiles are about 8 MB of readback.
 */
export const CREATIVE_PARTNER_TILE_BATCH_LIMIT_V1 = 8;

/**
 * MAGIC1 S2. At or below this many pixels every other admitted path already holds a full-resolution
 * carrier (CP2 §10), so the stream may too: it assembles the exact native frame it has examined and
 * hashes it once with the platform's native SHA-256. Above it, the streamed incremental hash stays,
 * because that shape exists precisely so no full-resolution CPU carrier is ever held.
 */
export const CREATIVE_PARTNER_NATIVE_HASH_MAX_PIXELS_V1 = CREATIVE_MAX_SOURCE_PIXELS_V1;

function nativeSubtle(value: SubtleCrypto | null | undefined): SubtleCrypto | null {
  if (value === null) return null;
  try {
    const subtle = value ?? globalThis.crypto?.subtle;
    return subtle && typeof subtle.digest === 'function' ? subtle : null;
  } catch { return null; }
}

function hexDigest(bytes: ArrayBuffer): string | null {
  const view = new Uint8Array(bytes);
  if (view.length !== 32) return null;
  let result = '';
  for (let index = 0; index < view.length; index += 1) result += view[index]!.toString(16).padStart(2, '0');
  return result;
}

/** Reassembles native lower-left row order exactly; the caller keeps the private capture alive.
 * Storage, placement and complete channel validity are checked without a full-frame CPU carrier
 * above `CREATIVE_PARTNER_NATIVE_HASH_MAX_PIXELS_V1`.
 *
 * MAGIC1 S2. The digest VALUE is one function of one byte sequence — the frame's native bytes in
 * lower-left row order — whichever hash computes it. At or below the native-hash bound, when the
 * platform offers WebCrypto and the pool admits the frame, the examined strips are assembled in
 * place into one frame and hashed once natively; otherwise every strip goes through the incremental
 * raw SHA-256 above. Both produce the same hex for the same bytes, and every byte, alpha sample and
 * completeness term is examined identically on both paths. */
export async function digestCreativePartnerNativeSourceV1(input: Readonly<{
  capture: CreativePartnerNativeCaptureV1;
  localPreview?: boolean;
  /** Admits translucent alpha samples in [0, 1] for a proven transparent background cutout. */
  allowTranslucent?: boolean;
  /** When `allowTranslucent` is true, refuses empty or near-empty layers (`maxAlpha < 16/255`). */
  requireVisibleAlpha?: boolean;
  pool: CreativePartnerProofBufferPoolV1;
  signal: AbortSignal;
  isCurrent: () => boolean;
  /**
   * Resolves the number of pixels the read actually wrote into `target`, or `false` when it failed.
   * R88: the coverage tally below is a cross-check between this report and the extent the capture
   * declared, not a restatement of the loop's own arithmetic. A read reporting more than the tile
   * holds is refused on the spot (it is claiming storage the digest never allocated), and a read
   * reporting less leaves the total short, which the completeness tally refuses.
   * R106: in production the report is the engine's own — `Compositor.readCreativeNativeCaptureTileInto`
   * returns the extent its readback issued to `readPixels`, recomputed from the capture texture's grid
   * — so both terms above are live on the shipped path, not only behind a test double.
   */
  readTileInto: (tile: CreativePartnerTileRectV1, target: CreativePartnerNativePixelsV1, lease: CreativePartnerBufferLeaseV1) => Promise<number | false>;
  /**
   * MAGIC1 S2. Optional batched form of `readTileInto`: up to `CREATIVE_PARTNER_TILE_BATCH_LIMIT_V1`
   * tiles of one tile row in one engine call and one GL error scope. It reports one written count per
   * read, in order, under exactly the per-tile terms above, or `false` for the whole batch. When it is
   * present it is used instead of `readTileInto`.
   */
  readTilesInto?: (reads: readonly CreativePartnerTileReadV1[], lease: CreativePartnerBufferLeaseV1) => Promise<readonly number[] | false>;
  /**
   * MAGIC1 S2. The complete currentness check, called after every await — the only points at which
   * other work can run — and once more before a digest is returned. `isCurrent` is then free to be a
   * cheap latch between those points. Absent, `isCurrent` alone decides, as before.
   */
  revalidate?: () => boolean;
  /** Native SHA-256 provider; `undefined` is the platform's WebCrypto and `null` forces the streamed hash. */
  subtle?: SubtleCrypto | null;
  yieldTask?: () => Promise<void>;
}>): Promise<CreativePartnerNativeSourceDigestV1 | null> {
  const { capture, pool, signal, isCurrent, readTileInto, readTilesInto } = input;
  const revalidate = input.revalidate ?? (() => true);
  const { width, height, storage } = capture;
  if (!creativePartnerProofExtentIsValidV1(width, height, input.localPreview ? width * height : undefined) || !['rgba8', 'rgba16f-float32'].includes(storage)) return null;
  const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, bytesPerPixel = storage === 'rgba8' ? 4 : 16;
  const columns = Math.ceil(width / edge), rows = Math.ceil(height / edge);
  const stripBytes = width * Math.min(height, edge) * bytesPerPixel;
  const tileBytes = Math.min(width, edge) * Math.min(height, edge) * bytesPerPixel;
  const frameBytes = width * height * bytesPerPixel;
  const batchTiles = readTilesInto ? Math.min(columns, CREATIVE_PARTNER_TILE_BATCH_LIMIT_V1) : 1;
  // The batch scratch holds `batchTiles` tiles side by side; one tile when reads are single.
  const scratchBytes = tileBytes * batchTiles;
  const subtle = width * height <= CREATIVE_PARTNER_NATIVE_HASH_MAX_PIXELS_V1 ? nativeSubtle(input.subtle) : null;
  // The native path holds the assembled frame and, for the duration of `digest`, the copy WebCrypto
  // takes of it: both are charged. Refused, the stream falls back to the bounded incremental hash.
  let frameLease = subtle ? pool.reserve(frameBytes * 2) : null;
  const native = frameLease !== null;
  // Includes SHA state, schedule, tail and constants; reservations are not process RSS.
  const workingBytes = (native ? frameBytes * 2 : stripBytes) + scratchBytes + 1024;
  const stripLease = native ? pool.reserve(1024) : pool.reserve(stripBytes + 1024), tileLease = pool.reserve(scratchBytes);
  if (!stripLease || !tileLease) {
    if (frameLease) pool.release(frameLease); if (stripLease) pool.release(stripLease); if (tileLease) pool.release(tileLease);
    return null;
  }
  let channel: MessageChannel | null = null;
  const customYield = input.yieldTask;
  let cancelPending: () => void = () => undefined;
  const cancelled = new Promise<null>(resolve => { cancelPending = () => resolve(null); });
  signal.addEventListener('abort', cancelPending, { once: true });
  if (signal.aborted) cancelPending();
  const yieldTask = customYield ?? (async () => {
    if (isAskUserTyping()) {
      await yieldToAskInput(signal, { background: true });
      return;
    }
    await new Promise<void>(resolve => {
      if (!channel) { setTimeout(resolve, 0); return; }
      channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0);
    });
  });
  const current = () => isCurrent() && !signal.aborted && pool.isCurrent(stripLease) && pool.isCurrent(tileLease)
    && (frameLease === null || pool.isCurrent(frameLease));
  const resumed = () => current() && revalidate() && current();
  try {
    if (!resumed()) return null;
    channel = customYield || typeof MessageChannel === 'undefined' ? null : new MessageChannel();
    const frame = native ? new Uint8Array(frameBytes) : null;
    const stripStorage = frame ? null : new Uint8Array(stripBytes);
    const tileBuffer = new ArrayBuffer(scratchBytes), sha = frame ? null : createCreativePartnerRawSha256V1(input.localPreview ? frameBytes : undefined);
    let examinedBytes = 0, examinedChannels = 0, tileCount = 0, readPixels = 0, frameOffset = 0, sliceStart = performance.now();
    let seeThrough = false;
    let hasVisibleAlpha = !input.allowTranslucent || !input.requireVisibleAlpha;
    for (let tileRow = rows - 1; tileRow >= 0; tileRow -= 1) {
      const y = tileRow * edge, rowHeight = Math.min(edge, height - y), usedBytes = width * rowHeight * bytesPerPixel;
      const strip = frame ? frame.subarray(frameOffset, frameOffset + usedBytes) : stripStorage!;
      for (let first = 0; first < columns; first += batchTiles) {
        if (!current()) return null;
        const reads: CreativePartnerTileReadV1[] = [];
        let scratchOffset = 0;
        for (let column = first; column < Math.min(columns, first + batchTiles); column += 1) {
          const x = column * edge, tileWidth = Math.min(edge, width - x);
          const tile = Object.freeze({ index: tileRow * columns + column, x, y, width: tileWidth, height: rowHeight, glY: height - y - rowHeight });
          const elements = tileWidth * rowHeight * 4;
          const target = storage === 'rgba8' ? new Uint8Array(tileBuffer, scratchOffset, elements) : new Float32Array(tileBuffer, scratchOffset, elements);
          reads.push(Object.freeze({ tile, target })); scratchOffset += elements * (storage === 'rgba8' ? 1 : 4);
        }
        let reported: readonly (number | false)[] | false | null;
        if (readTilesInto) reported = await Promise.race([readTilesInto(Object.freeze(reads), tileLease), cancelled]);
        else {
          const single = await Promise.race([readTileInto(reads[0]!.tile, reads[0]!.target, tileLease), cancelled]);
          reported = single === null ? null : [single];
        }
        // Yield (when due) before the one complete recheck, so a batch costs one recheck however it
        // ended: nothing is accepted from the read until currentness has been confirmed after both.
        if (reported && shouldYieldAskSlice(sliceStart, { budgetMs: 8, typingBudgetMs: 4 })) {
          if (await Promise.race([yieldTask(), cancelled]) === null) return null;
          sliceStart = performance.now();
        }
        if (!reported || !Array.isArray(reported) || reported.length !== reads.length || !resumed()) return null;
        for (let index = 0; index < reads.length; index += 1) {
          const { tile, target } = reads[index]!, written = reported[index];
          if (written === false || written === undefined || !Number.isSafeInteger(written) || written < 0 || written > tile.width * tile.height) return null;
          readPixels += written;
          const bytes = new Uint8Array(target.buffer, target.byteOffset, tile.width * tile.height * bytesPerPixel), rowBytes = tile.width * bytesPerPixel;
          for (let row = 0; row < rowHeight; row += 1) strip.set(bytes.subarray(row * rowBytes, (row + 1) * rowBytes), (row * width + tile.x) * bytesPerPixel);
          tileCount += 1;
        }
      }
      for (let offset = 0; offset < usedBytes; offset += 128 * 1024) {
        const count = Math.min(128 * 1024, usedBytes - offset);
        if (storage === 'rgba8') {
          if (!input.allowTranslucent) {
            for (let i = offset + 3; i < offset + count; i += 4) if (strip[i] !== 255) return null;
          } else if (!hasVisibleAlpha || !seeThrough) {
            for (let i = offset + 3; i < offset + count; i += 4) {
              if (strip[i]! >= 16) hasVisibleAlpha = true;
              if (strip[i] !== 255) seeThrough = true;
            }
          }
        } else {
          // The same test on the float32 bit patterns, a pixel at a time: a value is finite exactly
          // when its exponent bits are not all ones, and 1.0 has exactly one encoding. Chunks start on
          // pixel boundaries, so every fourth word is an alpha sample.
          const words = new Uint32Array(strip.buffer, strip.byteOffset + offset, count / 4);
          const floats = input.allowTranslucent ? new Float32Array(strip.buffer, strip.byteOffset + offset, count / 4) : null;
          for (let i = 0; i < words.length; i += 4) {
            if ((words[i]! & 0x7f800000) === 0x7f800000 || (words[i + 1]! & 0x7f800000) === 0x7f800000
              || (words[i + 2]! & 0x7f800000) === 0x7f800000
              || (floats
                ? ((words[i + 3]! & 0x7f800000) === 0x7f800000 || floats[i + 3]! < 0 || floats[i + 3]! > 1)
                : words[i + 3] !== 0x3f800000)) return null;
            if (floats && floats[i + 3]! < 1) seeThrough = true;
            if (floats && !hasVisibleAlpha && floats[i + 3]! >= 16 / 255) hasVisibleAlpha = true;
          }
        }
        // No await separates these chunks from the reads above or from each other, so nothing else can
        // run between them: currentness is rechecked where work can interleave (`resumed`), not here.
        if (sha && !sha.update(strip.subarray(offset, offset + count))) return null;
        examinedBytes += count; examinedChannels += count / (storage === 'rgba8' ? 1 : 4);
        if (shouldYieldAskSlice(sliceStart, { budgetMs: 8, typingBudgetMs: 4 })) {
          await Promise.race([yieldTask(), cancelled]);
          if (!resumed()) return null;
          sliceStart = performance.now();
        }
      }
      frameOffset += usedBytes;
    }
    if (!resumed() || !hasVisibleAlpha || readPixels !== width * height || frameOffset !== frameBytes
      || examinedBytes !== width * height * bytesPerPixel || tileCount !== rows * columns) return null;
    let sourceDigest: string | null;
    if (frame) {
      // A platform that offers WebCrypto but refuses this digest is not a proof failure: the same
      // bytes go through the incremental hash, which yields the same value.
      const digested = await Promise.race([subtle!.digest('SHA-256', frame).catch(() => undefined), cancelled]);
      if (digested === null) return null;
      if (digested) sourceDigest = hexDigest(digested);
      else { const fallback = createCreativePartnerRawSha256V1(input.localPreview ? frameBytes : undefined); sourceDigest = fallback.update(frame) ? fallback.finish() : null; }
    } else sourceDigest = sha!.finish();
    return sourceDigest && resumed() ? Object.freeze({ sourceDigestAlgorithm: 'sha256-native-source-v1', sourceDigest, examinedBytes, examinedChannels, tileCount, reservedWorkingBytes: workingBytes, seeThrough }) : null;
  } catch { return null; }
  finally {
    signal.removeEventListener('abort', cancelPending); channel?.port1.close(); channel?.port2.close();
    pool.release(tileLease); pool.release(stripLease); if (frameLease) { pool.release(frameLease); frameLease = null; }
  }
}
