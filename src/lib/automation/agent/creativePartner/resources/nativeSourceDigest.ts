import type { CreativePartnerNativeCaptureV1 } from '@/engine/gl/creativePartnerCaptureLease';
import { inspectCreativePartnerNativePixelsV1, type CreativePartnerBufferLeaseV1, type CreativePartnerNativePixelsV1, type CreativePartnerProofBufferPoolV1 } from './proofBufferPool';
import { creativePartnerProofExtentIsValidV1, CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, type CreativePartnerTileRectV1 } from './tileCoverage';

/** CP-METAL temporary diagnostic: no hook is installed by the application; production removes this branch. */
export function diagnoseCreativePartnerProofV1(guard: string, values: Readonly<Record<string, unknown>> = {}): null {
  if (import.meta.env.DEV) {
    const hook = (globalThis as typeof globalThis & { __CP_METAL_DIAGNOSTIC__?: (event: Readonly<Record<string, unknown>>) => void }).__CP_METAL_DIAGNOSTIC__;
    hook?.({ guard, ...values });
    if (import.meta.env.VITE_CP_METAL_DIAGNOSTIC === '1') console.debug('CP-METAL', JSON.stringify({ guard, ...values }));
  }
  return null;
}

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
export function createCreativePartnerRawSha256V1() {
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
      if (!inspected || total + inspected.byteLength > 24_000_000 * 16) { finished = true; return false; }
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
}

/** Reassembles native lower-left row order exactly; the caller keeps the private capture alive.
 * Storage, placement and complete channel validity are checked without a full-frame CPU carrier. */
export async function digestCreativePartnerNativeSourceV1(input: Readonly<{
  capture: CreativePartnerNativeCaptureV1;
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
  yieldTask?: () => Promise<void>;
}>): Promise<CreativePartnerNativeSourceDigestV1 | null> {
  const { capture, pool, signal, isCurrent, readTileInto } = input;
  const { width, height, storage } = capture;
  if (!creativePartnerProofExtentIsValidV1(width, height) || !['rgba8', 'rgba16f-float32'].includes(storage)) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:extent-storage', { width, height, storage }); return null; }
  const edge = CREATIVE_PARTNER_PROOF_TILE_EDGE_V1, bytesPerPixel = storage === 'rgba8' ? 4 : 16;
  const columns = Math.ceil(width / edge), rows = Math.ceil(height / edge);
  const stripBytes = width * Math.min(height, edge) * bytesPerPixel;
  const tileBytes = Math.min(width, edge) * Math.min(height, edge) * bytesPerPixel;
  // Includes SHA state, schedule, tail and constants; reservations are not process RSS.
  const workingBytes = stripBytes + tileBytes + 1024;
  const stripLease = pool.reserve(stripBytes + 1024), tileLease = pool.reserve(tileBytes);
  if (!stripLease || !tileLease) { if (stripLease) pool.release(stripLease); if (tileLease) pool.release(tileLease); { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:reservation', { width, height, storage }); return null; } }
  let channel: MessageChannel | null = null;
  const customYield = input.yieldTask;
  let cancelPending: () => void = () => undefined;
  const cancelled = new Promise<null>(resolve => { cancelPending = () => resolve(null); });
  signal.addEventListener('abort', cancelPending, { once: true });
  if (signal.aborted) cancelPending();
  const yieldTask = customYield ?? (() => new Promise<void>(resolve => {
    if (!channel) { setTimeout(resolve, 0); return; }
    channel.port1.onmessage = () => resolve(); channel.port2.postMessage(0);
  }));
  const current = () => isCurrent() && !signal.aborted && pool.isCurrent(stripLease) && pool.isCurrent(tileLease);
  try {
    if (!current()) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:initial-currency', { width, height, storage }); return null; }
    channel = customYield || typeof MessageChannel === 'undefined' ? null : new MessageChannel();
    const strip = new Uint8Array(stripBytes), tileBuffer = new ArrayBuffer(tileBytes), sha = createCreativePartnerRawSha256V1();
    let examinedBytes = 0, examinedChannels = 0, tileCount = 0, readPixels = 0, deadline = performance.now() + 8;
    for (let tileRow = rows - 1; tileRow >= 0; tileRow -= 1) {
      const y = tileRow * edge, rowHeight = Math.min(edge, height - y), usedBytes = width * rowHeight * bytesPerPixel;
      for (let column = 0; column < columns; column += 1) {
        if (!current()) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:tile-currency', { width, height, storage }); return null; }
        const x = column * edge, tileWidth = Math.min(edge, width - x);
        const tile = Object.freeze({ index: tileRow * columns + column, x, y, width: tileWidth, height: rowHeight, glY: height - y - rowHeight });
        const target = storage === 'rgba8' ? new Uint8Array(tileBuffer, 0, tileWidth * rowHeight * 4) : new Float32Array(tileBuffer, 0, tileWidth * rowHeight * 4);
        const written = await Promise.race([readTileInto(tile, target, tileLease), cancelled]);
        if (written === false || written === null || !Number.isSafeInteger(written) || written < 0
          || written > tile.width * tile.height || !current()) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:tile-read', { width, height, storage }); return null; }
        readPixels += written;
        const bytes = new Uint8Array(tileBuffer, 0, tileWidth * rowHeight * bytesPerPixel), rowBytes = tileWidth * bytesPerPixel;
        for (let row = 0; row < rowHeight; row += 1) strip.set(bytes.subarray(row * rowBytes, (row + 1) * rowBytes), (row * width + x) * bytesPerPixel);
        tileCount += 1;
        if (performance.now() >= deadline) { await Promise.race([yieldTask(), cancelled]); if (!current()) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:tile-yield-currency', { width, height, storage }); return null; } deadline = performance.now() + 8; }
      }
      for (let offset = 0; offset < usedBytes; offset += 128 * 1024) {
        const count = Math.min(128 * 1024, usedBytes - offset);
        if (storage === 'rgba8') { for (let i = offset + 3; i < offset + count; i += 4) if (strip[i] !== 255) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:rgba8-alpha', { width, height, storage }); return null; } }
        else {
          const values = new Float32Array(strip.buffer, offset, count / 4);
          const describeSample = (i: number) => {
            const channelIndex = offset / 4 + i, pixelIndex = Math.floor(channelIndex / 4);
            const x = pixelIndex % width, row = Math.floor(pixelIndex / width), column = Math.floor(x / edge);
            return { width, height, storage, value: values[i], index: i, channelIndex, channel: i % 4,
              tile: { index: tileRow * columns + column, x: column * edge, y, width: Math.min(edge, width - column * edge), height: rowHeight, glY: height - y - rowHeight },
              pixel: { x, glY: height - y - rowHeight + row }, current: current() };
          };
          if (import.meta.env.DEV && offset === 0) diagnoseCreativePartnerProofV1('source:alpha-sample', describeSample(3));
          for (let i = 0; i < values.length; i += 1) if (!Number.isFinite(values[i]) || i % 4 === 3 && values[i] !== 1)
            { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1(i % 4 === 3 ? 'source:exact-alpha' : 'source:nonfinite', describeSample(i)); return null; }
        }
        if (!current() || !sha.update(strip.subarray(offset, offset + count))) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:hash-update', { width, height, storage }); return null; }
        examinedBytes += count; examinedChannels += count / (storage === 'rgba8' ? 1 : 4);
        if (performance.now() >= deadline) { await Promise.race([yieldTask(), cancelled]); if (!current()) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:hash-yield-currency', { width, height, storage }); return null; } deadline = performance.now() + 8; }
      }
    }
    if (!current() || readPixels !== width * height
      || examinedBytes !== width * height * bytesPerPixel || tileCount !== rows * columns) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:completeness', { width, height, storage, readPixels, examinedBytes, tileCount, expectedTiles: rows * columns }); return null; }
    const sourceDigest = sha.finish();
    return sourceDigest && current() ? Object.freeze({ sourceDigestAlgorithm: 'sha256-native-source-v1', sourceDigest, examinedBytes, examinedChannels, tileCount, reservedWorkingBytes: workingBytes }) : null;
  } catch (error) { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:exception', { error: String(error) }); { if (import.meta.env.DEV) diagnoseCreativePartnerProofV1('source:catch', { width, height, storage }); return null; } }
  finally { signal.removeEventListener('abort', cancelPending); channel?.port1.close(); channel?.port2.close(); pool.release(tileLease); pool.release(stripLease); }
}
