import { deflateSync } from 'fflate';
import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  decodeRecoveryPixelResourceAsync,
  encodeRecoveryPixelResourceAsync,
  resetRecoveryResourceWorkerClient,
  setRecoveryResourceWorkerFactoryForTests,
  type RecoveryResourceWorkerLike,
} from './recoveryResourceClient';
import {
  computeRecoveryResourceHash,
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
  expandMask8ToRgba8,
  mask8ToFloat32,
  quantizeSelectionToMask8,
} from './recoveryResourceCodec';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from './recoveryResourceWorkerProtocol';

describe('recoveryResourceCodec', () => {
  afterEach(() => {
    resetRecoveryResourceWorkerClient();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('computes identical content hashes across aligned and unaligned views and detects 1-bit changes', () => {
    const raw = new Uint8Array(67);
    for (let i = 0; i < raw.length; i += 1) raw[i] = (i * 37 + 11) & 0xff;
    const unalignedBacking = new Uint8Array(raw.length + 3);
    unalignedBacking.set(raw, 3);
    const unaligned = unalignedBacking.subarray(3, 3 + raw.length);

    const hAligned = computeRecoveryResourceHash('mask8', 67, 1, raw);
    const hUnaligned = computeRecoveryResourceHash('mask8', 67, 1, unaligned);
    expect(hUnaligned).toBe(hAligned);

    raw[66]! ^= 1;
    expect(computeRecoveryResourceHash('mask8', 67, 1, raw)).not.toBe(hAligned);
  });

  it('stores opaque greyscale masks as 8-bit single-channel records and round-trips bit-identically', () => {
    const width = 128;
    const height = 64;
    const rgbaMask = new Uint8Array(width * height * 4);
    for (let i = 0; i < width * height; i += 1) {
      const v = i < 4096 ? 255 : (i * 5) & 0xff;
      const off = i * 4;
      rgbaMask[off] = v;
      rgbaMask[off + 1] = v;
      rgbaMask[off + 2] = v;
      rgbaMask[off + 3] = 255;
    }

    const encoded = encodeRecoveryPixelResource({
      kind: 'mask-rgba8',
      width,
      height,
      pixels: rgbaMask,
    });
    expect(encoded.format).toBe('mask8');
    expect(encoded.rawByteLength).toBe(width * height);
    expect(encoded.alreadyStored).toBe(false);
    expect(encoded.byteLength).toBeLessThan(width * height);
    expect(encoded.compressed).not.toBeNull();

    const decoded = decodeRecoveryPixelResource({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: encoded.compressed!,
    });
    expect(decoded).not.toBeNull();
    expect(decoded!.format).toBe('mask8');
    expect(decoded!.data.byteLength).toBe(width * height);
    expect(expandMask8ToRgba8(decoded!.data)).toEqual(rgbaMask);

    const floatMask = mask8ToFloat32(decoded!.data);
    expect(quantizeSelectionToMask8(width, height, floatMask)).toEqual(decoded!.data);
  });

  it('skips deflate compression when contentHash is already present in knownHashes', () => {
    const width = 64;
    const height = 64;
    const pixels = new Uint8Array(width * height * 4).fill(120);
    const first = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels });
    expect(first.alreadyStored).toBe(false);
    expect(first.compressed).not.toBeNull();

    const second = encodeRecoveryPixelResource({
      kind: 'rgba8',
      width,
      height,
      pixels,
      knownHashes: new Set([first.contentHash]),
    });
    expect(second.contentHash).toBe(first.contentHash);
    expect(second.alreadyStored).toBe(true);
    expect(second.byteLength).toBe(0);
    expect(second.compressed).toBeNull();
  });

  it('fails closed on corrupted bytes, wrong contentHash, or overlong deflate payloads', () => {
    const width = 16;
    const height = 16;
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < pixels.length; i += 1) pixels[i] = (i * 3) & 0xff;
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels });
    const compressed = encoded.compressed!;

    const mutated = compressed.slice();
    mutated[0]! ^= 0xff;
    expect(decodeRecoveryPixelResource({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width,
      height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: mutated,
    })).toBeNull();

    // Even without compressedChecksum, contentHash rejects decoded bit changes.
    const otherPixels = pixels.slice();
    otherPixels[10]! ^= 1;
    const otherEncoded = encodeRecoveryPixelResource({ kind: 'rgba8', width, height, pixels: otherPixels });
    expect(decodeRecoveryPixelResource({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width,
      height,
      rawByteLength: encoded.rawByteLength,
      compression: otherEncoded.compression,
      compressed: otherEncoded.compressed!,
    })).toBeNull();

    // Sentinel rejects a deflate stream expanding past expectedRawBytes.
    const oversizedStream = deflateSync(new Uint8Array(width * height * 4 + 16), { level: 1 });
    expect(decodeRecoveryPixelResource({
      contentHash: encoded.contentHash,
      format: 'rgba8',
      width,
      height,
      rawByteLength: width * height * 4,
      compression: 'deflate',
      compressed: oversizedStream,
    })).toBeNull();
  });

  it('round-trips encode and decode through the Worker message protocol', async () => {
    let workerOnMessage: ((event: MessageEvent<RecoveryResourceWorkerRequest>) => void) | null = null;
    let clientWorker: RecoveryResourceWorkerLike | null = null;
    const transfersSeen: number[] = [];

    vi.stubGlobal('self', {
      set onmessage(handler: ((event: MessageEvent<RecoveryResourceWorkerRequest>) => void) | null) {
        workerOnMessage = handler;
      },
      get onmessage() {
        return workerOnMessage;
      },
      postMessage(response: RecoveryResourceWorkerResponse, transfer?: Transferable[]) {
        transfersSeen.push(transfer?.length ?? 0);
        clientWorker?.onmessage?.({ data: response } as MessageEvent<RecoveryResourceWorkerResponse>);
      },
    });
    await import('./recoveryResource.worker');

    setRecoveryResourceWorkerFactoryForTests(() => {
      const instance: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer) {
          transfersSeen.push(transfer?.length ?? 0);
          workerOnMessage?.({ data: request } as MessageEvent<RecoveryResourceWorkerRequest>);
        },
        terminate: vi.fn(),
      };
      clientWorker = instance;
      return instance;
    });

    const width = 32;
    const height = 32;
    const pixels = new Uint8Array(width * height * 4);
    for (let i = 0; i < pixels.length; i += 4) {
      pixels[i] = (i >> 2) & 0xff;
      pixels[i + 1] = 80;
      pixels[i + 2] = 160;
      pixels[i + 3] = 255;
    }

    const encoded = await encodeRecoveryPixelResourceAsync({
      kind: 'rgba8',
      width,
      height,
      pixels: pixels.slice(),
      transferInput: true,
    });
    expect(encoded.alreadyStored).toBe(false);
    expect(encoded.compressed).not.toBeNull();

    const decoded = await decodeRecoveryPixelResourceAsync({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: encoded.compressed!,
      transferInput: true,
    });
    expect(decoded?.data).toEqual(pixels);
    expect(transfersSeen).toEqual([1, 1, 1, 1]);
  });
});
