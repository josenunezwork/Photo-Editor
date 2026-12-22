import { deflateSync } from 'fflate';
import { afterEach, describe, expect, it, vi, beforeEach } from 'vitest';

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
  quantizeSelectionToMask8, RECOVERY_RESOURCE_RECORD_VERSION,
} from './recoveryResourceCodec';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from './recoveryResourceWorkerProtocol';
import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { createDocument } from '@/model/Document';
import type { SavedSelection } from '@/model/SavedSelection';
import { captureRecoverySavedSelections, hydrateRecoverySavedSelections, recoverySavedSelectionsBytes } from './recoverySavedSelections';
import { isTiledRecoverySession, loadRecoverySession, loadTiledRecoverySnapshot, saveTiledRecoverySession } from './sessionRecovery';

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

describe('recoveryResourceWorker.version', () => {
  type ScopeHandler = ((event: MessageEvent<RecoveryResourceWorkerRequest>) => void) | null;

  /** Loads the real `recoveryResource.worker.ts` against a fake worker scope and bridges it with structured clones. */
  async function mountRealWorker(): Promise<RecoveryResourceWorkerLike> {
    const scope: { onmessage: ScopeHandler; postMessage: (message: RecoveryResourceWorkerResponse, transfer?: Transferable[]) => void } = {
      onmessage: null,
      postMessage: () => undefined,
    };
    vi.stubGlobal('self', scope);
    vi.resetModules();
    await import('./recoveryResource.worker');
    const handler = scope.onmessage;
    if (!handler) throw new Error('worker did not install onmessage');
    const worker: RecoveryResourceWorkerLike = {
      onmessage: null,
      onerror: null,
      postMessage(request, transfer = []) {
        const cloned = structuredClone(request, { transfer });
        scope.postMessage = (response, responseTransfer = []) => {
          const clonedResponse = structuredClone(response, { transfer: responseTransfer });
          queueMicrotask(() => worker.onmessage?.({ data: clonedResponse } as MessageEvent<RecoveryResourceWorkerResponse>));
        };
        handler({ data: cloned } as MessageEvent<RecoveryResourceWorkerRequest>);
      },
      terminate: vi.fn(),
    };
    return worker;
  }

  function halfPixels(width: number, height: number): Uint8Array {
    const data = new Uint16Array(width * height * 4);
    for (let i = 0; i < data.length; i += 1) data[i] = 0x3000 + i * 7;
    return new Uint8Array(data.buffer);
  }

  describe('recovery resource worker bridge keeps recordVersion (review F3)', () => {
    afterEach(() => {
      resetRecoveryResourceWorkerClient();
      vi.unstubAllGlobals();
    });

    it('encode through the worker stamps rgba16f-half with recordVersion 1 and leaves rgba8 unversioned', async () => {
      const worker = await mountRealWorker();
      setRecoveryResourceWorkerFactoryForTests(() => worker);
      const deep = await encodeRecoveryPixelResourceAsync({ kind: 'rgba16f-half', width: 4, height: 2, pixels: halfPixels(4, 2) });
      expect(deep.format).toBe('rgba16f-half');
      expect(deep.recordVersion).toBe(RECOVERY_RESOURCE_RECORD_VERSION);
      const legacy = await encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 4, height: 2, pixels: new Uint8Array(32).fill(7) });
      expect('recordVersion' in legacy).toBe(false);
      expect(legacy).toEqual(encodeRecoveryPixelResource({ kind: 'rgba8', width: 4, height: 2, pixels: new Uint8Array(32).fill(7) }));
    });

    it('decode through the worker refuses an unknown recordVersion and accepts v1 and legacy rows', async () => {
      const worker = await mountRealWorker();
      setRecoveryResourceWorkerFactoryForTests(() => worker);
      const encoded = encodeRecoveryPixelResource({ kind: 'rgba16f-half', width: 4, height: 2, pixels: halfPixels(4, 2) });
      const row = {
        contentHash: encoded.contentHash,
        format: encoded.format,
        width: encoded.width,
        height: encoded.height,
        rawByteLength: encoded.rawByteLength,
        compression: encoded.compression,
        compressedChecksum: encoded.compressedChecksum,
      };
      expect(await decodeRecoveryPixelResourceAsync({ ...row, recordVersion: 2, compressed: encoded.compressed!.slice() })).toBeNull();
      const ok = await decodeRecoveryPixelResourceAsync({ ...row, recordVersion: 1, compressed: encoded.compressed!.slice() });
      expect(ok?.data).toEqual(halfPixels(4, 2));
      const legacy = encodeRecoveryPixelResource({ kind: 'rgba8', width: 4, height: 2, pixels: new Uint8Array(32).fill(9) });
      const legacyDecoded = await decodeRecoveryPixelResourceAsync({
        contentHash: legacy.contentHash, format: legacy.format, width: 4, height: 2, rawByteLength: legacy.rawByteLength,
        compression: legacy.compression, compressedChecksum: legacy.compressedChecksum, compressed: legacy.compressed!.slice(),
      });
      expect(legacyDecoded?.data).toEqual(new Uint8Array(32).fill(9));
    });
  });
});

describe('recoverySavedSelections', () => {
  function selection(id = 'selection'): SavedSelection {
    return { id, name: 'Subject', width: 3, height: 2, bounds: { x: 1, y: 0, w: 2, h: 2 }, feather: 1.5,
      encoding: 'raw8', data: new Uint8Array([1, 127, 254, 255]) };
  }

  describe('named selection recovery contracts', () => {
    it('round-trips exact descriptors and bytes without retaining mutable native coverage', async () => {
      const original = selection();
      const payload = captureRecoverySavedSelections([original]);
      expect(recoverySavedSelectionsBytes(payload)).toBe(4);
      original.data.fill(0);
      const restored = await hydrateRecoverySavedSelections({ savedSelections: payload });
      expect(restored).toEqual([{ ...selection(), data: new Uint8Array([1, 127, 254, 255]) }]);
      expect(restored[0]?.data).not.toBe(original.data);
    });

    it('preserves RLE bytes and ordering, including dimensions predating a resize', async () => {
      const first = { ...selection('first'), encoding: 'rle8' as const, data: new Uint8Array([128, 4]) };
      const second = selection('second');
      const restored = await hydrateRecoverySavedSelections({ savedSelections: captureRecoverySavedSelections([first, second]) });
      expect(restored).toEqual([first, second]);
    });

    it('treats only absent payload as legacy and rejects present undefined or null', async () => {
      await expect(hydrateRecoverySavedSelections({})).resolves.toEqual([]);
      await expect(hydrateRecoverySavedSelections({ savedSelections: undefined })).rejects.toThrow();
      await expect(hydrateRecoverySavedSelections({ savedSelections: null })).rejects.toThrow();
    });

    it.each(['duplicate', 'bounds', 'capacity'] as const)('rejects invalid %s before materializing any Blob', async kind => {
      const payload = captureRecoverySavedSelections([selection()]);
      const read = vi.spyOn(payload[0]!.coverage, 'arrayBuffer');
      const invalid = kind === 'duplicate' ? [payload[0], payload[0]]
        : kind === 'capacity' ? Array.from({ length: 9 }, (_, index) => ({ ...payload[0], id: String(index) }))
          : [payload[0], { ...payload[0], id: 'bad', bounds: { x: 3, y: 0, w: 2, h: 2 } }];
      await expect(hydrateRecoverySavedSelections({ savedSelections: invalid })).rejects.toThrow();
      expect(read).not.toHaveBeenCalled();
    });

    it('rejects corrupt RLE coverage after descriptor admission', async () => {
      const descriptor = { ...selection(), encoding: 'rle8', coverage: new Blob([new Uint8Array([128, 3])]) };
      await expect(hydrateRecoverySavedSelections({ savedSelections: [descriptor] })).rejects.toThrow();
    });
  });

  describe('named selections in coherent checkpoints', () => {
    beforeEach(() => { vi.stubGlobal('indexedDB', new IDBFactory()); vi.stubGlobal('IDBKeyRange', IDBKeyRange); });
    afterEach(() => { vi.restoreAllMocks(); vi.unstubAllGlobals(); });

    it('saves changed named metadata on the same native document and hydrates only the captured checkpoint', async () => {
      const document = createDocument({ name: 'Selection source', width: 3, height: 2 });
      const records = [selection()];
      const options = { document, tabId: 'named-cache', viewport: { zoom: 1, panX: 0, panY: 0 },
        readLayerPixels: () => null, readMaskPixels: () => null, savedSelections: records };
      expect((await saveTiledRecoverySession(options)).status).toBe('saved');
      const offer = await loadRecoverySession(options.tabId);
      if (!offer || !isTiledRecoverySession(offer)) throw new Error('Expected tiled offer.');
      const snapshot = await loadTiledRecoverySnapshot(offer);
      if (!snapshot) throw new Error('Expected snapshot.');
      const changed = [{ ...records[0]!, name: 'Renamed subject' }];
      expect((await saveTiledRecoverySession({ ...options, savedSelections: changed })).status).toBe('saved');
      expect(await hydrateRecoverySavedSelections(snapshot.session)).toEqual(records);
      const newer = await loadRecoverySession(options.tabId);
      if (!newer || !isTiledRecoverySession(newer)) throw new Error('Expected updated tiled offer.');
      expect(newer.checkpointId).not.toBe(offer.checkpointId);
      expect(await hydrateRecoverySavedSelections(newer)).toEqual(changed);
      snapshot.release();
    });
  });
});
