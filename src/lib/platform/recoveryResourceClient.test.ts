import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  RECOVERY_RESOURCE_IDLE_MS,
  decodeRecoveryPixelResourceAsync,
  decodeRecoveryPixelResourceOutcomeAsync,
  encodeRecoveryPixelResourceAsync,
  resetRecoveryResourceWorkerClient,
  setRecoveryResourceWorkerFactoryForTests,
  verifyRecoveryPixelResourceAsync,
  type RecoveryResourceWorkerLike,
} from './recoveryResourceClient';
import { getRecoveryResourcePoolSize } from './recoveryResourcePoolSize';
import {
  decodeRecoveryPixelResource,
  encodeRecoveryPixelResource,
} from './recoveryResourceCodec';
import type {
  RecoveryResourceWorkerRequest,
  RecoveryResourceWorkerResponse,
} from './recoveryResourceWorkerProtocol';

function runPureWorkerRequest(
  message: RecoveryResourceWorkerRequest,
): { response: RecoveryResourceWorkerResponse; transfer: Transferable[] } {
  if (message.type === 'encode') {
    const pixels = new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
    const encoded = encodeRecoveryPixelResource({
      kind: message.kind,
      width: message.width,
      height: message.height,
      pixels,
      knownHashes: message.knownHashes.length > 0 ? new Set(message.knownHashes) : undefined,
    });
    const buffer = encoded.compressed ? (encoded.compressed.buffer as ArrayBuffer) : null;
    return {
      response: {
        type: 'encoded',
        requestId: message.requestId,
        contentHash: encoded.contentHash,
        format: encoded.format,
        width: encoded.width,
        height: encoded.height,
        rawByteLength: encoded.rawByteLength,
        alreadyStored: encoded.alreadyStored,
        compression: encoded.compression,
        byteLength: encoded.byteLength,
        compressedChecksum: encoded.compressedChecksum,
        buffer,
      },
      transfer: buffer ? [buffer] : [],
    };
  }

  const compressed = new Uint8Array(message.buffer, message.byteOffset, message.byteLength);
  const decoded = decodeRecoveryPixelResource({
    contentHash: message.contentHash,
    format: message.format,
    width: message.width,
    height: message.height,
    rawByteLength: message.rawByteLength,
    compression: message.compression,
    compressedChecksum: message.compressedChecksum,
    compressed,
  });
  if (!decoded) {
    return {
      response: { type: 'decoded', requestId: message.requestId, ok: false },
      transfer: [],
    };
  }
  const rawBuffer = decoded.data.buffer as ArrayBuffer;
  return {
    response: {
      type: 'decoded',
      requestId: message.requestId,
      ok: true,
      format: decoded.format,
      width: decoded.width,
      height: decoded.height,
      buffer: rawBuffer,
      byteLength: decoded.data.byteLength,
      byteOffset: decoded.data.byteOffset,
    },
    transfer: [rawBuffer],
  };
}

function makeSyntheticRgba(width: number, height: number, seed: number): Uint8Array {
  const pixels = new Uint8Array(width * height * 4);
  for (let i = 0; i < pixels.length; i += 4) {
    pixels[i] = ((i >> 2) + seed * 17) & 0xff;
    pixels[i + 1] = (seed * 31) & 0xff;
    pixels[i + 2] = ((i >> 4) ^ seed) & 0xff;
    pixels[i + 3] = 255;
  }
  return pixels;
}

function makePureWorker(onPost?: () => void, holdFirst = false): RecoveryResourceWorkerLike {
  let held = holdFirst;
  const worker: RecoveryResourceWorkerLike = {
    onmessage: null,
    onerror: null,
    postMessage(request, transfer = []) {
      onPost?.();
      const cloned = structuredClone(request, { transfer });
      if (held) { held = false; return; } // keep the first request in flight
      const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
      const clonedResponse = structuredClone(response, { transfer: resTransfer });
      queueMicrotask(() => worker.onmessage?.({ data: clonedResponse } as MessageEvent<RecoveryResourceWorkerResponse>));
    },
    terminate: vi.fn(),
  };
  return worker;
}

describe('recoveryResourceClient worker pool', () => {
  afterEach(() => {
    vi.useRealTimers();
    resetRecoveryResourceWorkerClient();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it('sizes the pool as max(1, min(4, floor(hardwareConcurrency / 2)))', () => {
    for (const [cores, expected] of [
      [1, 1],
      [2, 1],
      [3, 1],
      [4, 2],
      [6, 3],
      [8, 4],
      [16, 4],
      [32, 4],
    ] as const) {
      vi.stubGlobal('navigator', { hardwareConcurrency: cores });
      expect(getRecoveryResourcePoolSize(), `cores=${cores}`).toBe(expected);
    }
    vi.stubGlobal('navigator', {});
    expect(getRecoveryResourcePoolSize()).toBe(2);
  });

  it('creates workers lazily (1 for serial work, up to poolSize for concurrent work) with least-loaded dispatch', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    expect(getRecoveryResourcePoolSize()).toBe(4);

    let created = 0;
    const dispatchedPerWorker: number[] = [];
    const deferredCompletions: Array<() => void> = [];

    setRecoveryResourceWorkerFactoryForTests(() => {
      const workerIndex = created;
      created += 1;
      dispatchedPerWorker[workerIndex] = 0;
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          dispatchedPerWorker[workerIndex] = (dispatchedPerWorker[workerIndex] ?? 0) + 1;
          const cloned = structuredClone(request, { transfer });
          deferredCompletions.push(() => {
            const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
            const clonedResponse = structuredClone(response, { transfer: resTransfer });
            worker.onmessage?.({ data: clonedResponse } as MessageEvent<RecoveryResourceWorkerResponse>);
          });
        },
        terminate: vi.fn(),
      };
      return worker;
    });

    // Serial calls reuse the single lazily-created worker.
    const serialA = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 1) });
    await vi.waitFor(() => expect(deferredCompletions.length).toBe(1));
    deferredCompletions.shift()!();
    await serialA;

    const serialB = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 2) });
    await vi.waitFor(() => expect(deferredCompletions.length).toBe(1));
    deferredCompletions.shift()!();
    await serialB;
    expect(created).toBe(1);

    // 8 concurrent calls expand the pool up to the cap of 4 and balance load across workers.
    const concurrent = Array.from({ length: 8 }, (_, idx) =>
      encodeRecoveryPixelResourceAsync({
        kind: 'rgba8',
        width: 8,
        height: 8,
        pixels: makeSyntheticRgba(8, 8, 10 + idx),
      }),
    );
    await vi.waitFor(() => expect(deferredCompletions.length).toBe(8));
    expect(created).toBe(4);
    // Every worker received work (least-loaded dispatch).
    expect(dispatchedPerWorker.every((count) => count >= 2)).toBe(true);

    // Resolve in reverse order and confirm bit-identical results against pure codec.
    while (deferredCompletions.length > 0) {
      deferredCompletions.pop()!();
    }
    const results = await Promise.all(concurrent);
    results.forEach((encoded, idx) => {
      const expected = encodeRecoveryPixelResource({
        kind: 'rgba8',
        width: 8,
        height: 8,
        pixels: makeSyntheticRgba(8, 8, 10 + idx),
      });
      expect(encoded.contentHash).toBe(expected.contentHash);
      expect(encoded.compressed).toEqual(expected.compressed);
    });

    // Decode all 8 concurrently through the same 4-worker pool and verify bit-identical pixels.
    const decodePromises = results.map((encoded) =>
      decodeRecoveryPixelResourceAsync({
        contentHash: encoded.contentHash,
        format: encoded.format,
        width: encoded.width,
        height: encoded.height,
        rawByteLength: encoded.rawByteLength,
        compression: encoded.compression,
        compressedChecksum: encoded.compressedChecksum,
        compressed: encoded.compressed!,
      }),
    );
    await vi.waitFor(() => expect(deferredCompletions.length).toBe(8));
    expect(created).toBe(4);
    while (deferredCompletions.length > 0) {
      deferredCompletions.pop()!();
    }
    const decodedAll = await Promise.all(decodePromises);
    decodedAll.forEach((decoded, idx) => {
      expect(decoded?.data).toEqual(makeSyntheticRgba(8, 8, 10 + idx));
    });
  });

  it('isolates non-transferring buffers before async worker init so concurrent transferInput cannot detach them', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    let factoryCalls = 0;
    let releaseFirstWorker!: () => void;

    setRecoveryResourceWorkerFactoryForTests(async () => {
      const idx = factoryCalls;
      factoryCalls += 1;
      if (idx === 0) {
        await new Promise<void>((resolve) => { releaseFirstWorker = resolve; });
      }
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          const cloned = structuredClone(request, { transfer });
          const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
          const clonedResponse = structuredClone(response, { transfer: resTransfer });
          queueMicrotask(() => worker.onmessage?.({ data: clonedResponse } as MessageEvent<RecoveryResourceWorkerResponse>));
        },
        terminate: vi.fn(),
      };
      return worker;
    });

    const sharedPixels = makeSyntheticRgba(16, 16, 42);
    const expected = encodeRecoveryPixelResource({ kind: 'rgba8', width: 16, height: 16, pixels: sharedPixels });

    // Caller 1 does not transfer (awaits slow worker 0 init); Caller 2 transfers the same buffer on fast worker 1.
    const p1 = encodeRecoveryPixelResourceAsync({
      kind: 'rgba8',
      width: 16,
      height: 16,
      pixels: sharedPixels,
      transferInput: false,
    });
    const p2 = encodeRecoveryPixelResourceAsync({
      kind: 'rgba8',
      width: 16,
      height: 16,
      pixels: sharedPixels,
      transferInput: true,
    });

    const r2 = await p2;
    expect(sharedPixels.byteLength).toBe(0); // Detached by caller 2's transfer.
    releaseFirstWorker();
    const r1 = await p1;

    expect(r1.contentHash).toBe(expected.contentHash);
    expect(r2.contentHash).toBe(expected.contentHash);
    expect(r1.compressed).toEqual(expected.compressed);
    expect(r2.compressed).toEqual(expected.compressed);
  });

  it('falls back inline from the isolated payload when worker init fails and a sibling transfer detached the shared buffer', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    let calls = 0;
    let rejectFirst!: () => void;
    const install = () => {
      calls = 0;
      setRecoveryResourceWorkerFactoryForTests(() => {
        const idx = calls;
        calls += 1;
        if (idx === 0) {
          return new Promise<RecoveryResourceWorkerLike>((_, reject) => { rejectFirst = () => reject(new Error('init failed')); });
        }
        return makePureWorker();
      });
    };
    install();
    const pixels = makeSyntheticRgba(16, 16, 9);
    const original = pixels.slice();
    const expected = encodeRecoveryPixelResource({ kind: 'rgba8', width: 16, height: 16, pixels: original.slice() });
    const p1 = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 16, height: 16, pixels, transferInput: false });
    const p2 = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 16, height: 16, pixels, transferInput: true });
    await p2;
    rejectFirst();
    const r1 = await p1;
    expect(r1.contentHash).toBe(expected.contentHash);
    expect(r1.compressed).toEqual(expected.compressed);

    // Decode path shares the same hazard.
    resetRecoveryResourceWorkerClient();
    install();
    const sharedCompressed = expected.compressed!.slice();
    const decodeInput = {
      contentHash: expected.contentHash,
      format: expected.format,
      width: expected.width,
      height: expected.height,
      rawByteLength: expected.rawByteLength,
      compression: expected.compression,
      compressedChecksum: expected.compressedChecksum,
    };
    const d1 = decodeRecoveryPixelResourceAsync({ ...decodeInput, compressed: sharedCompressed, transferInput: false });
    const d2 = decodeRecoveryPixelResourceAsync({ ...decodeInput, compressed: sharedCompressed, transferInput: true });
    await d2;
    rejectFirst();
    const decoded = await d1;
    expect(decoded).not.toBeNull();
    expect(decoded!.data).toEqual(original);
  });

  it('decode returns null (never throws) when the compressed buffer is already detached', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    setRecoveryResourceWorkerFactoryForTests(() => makePureWorker());
    const pixels = makeSyntheticRgba(16, 16, 5);
    const expected = encodeRecoveryPixelResource({ kind: 'rgba8', width: 16, height: 16, pixels });
    const compressed = expected.compressed!.slice();
    structuredClone(compressed, { transfer: [compressed.buffer] }); // detaches the caller's buffer
    expect(compressed.buffer.byteLength).toBe(0);
    const decoded = await decodeRecoveryPixelResourceAsync({
      contentHash: expected.contentHash,
      format: expected.format,
      width: expected.width,
      height: expected.height,
      rawByteLength: expected.rawByteLength,
      compression: expected.compression,
      compressedChecksum: expected.compressedChecksum,
      compressed,
      transferInput: true,
    });
    expect(decoded).toBeNull();
  });

  it('does not leak a disposed slot when the worker factory throws synchronously (pool size 1)', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
    let attempts = 0;
    const posted = vi.fn();
    setRecoveryResourceWorkerFactoryForTests(() => {
      attempts += 1;
      if (attempts === 1) throw new Error('sync factory failure');
      return makePureWorker(posted);
    });
    const input = () => ({ kind: 'rgba8' as const, width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 3) });
    await encodeRecoveryPixelResourceAsync(input());
    await encodeRecoveryPixelResourceAsync(input());
    expect(attempts).toBe(2);
    expect(posted).toHaveBeenCalledTimes(1);
  });

  it('falls back inline for a queued job whose slot was torn down by an unrelated worker error before dispatch', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 2 });
    const workers: RecoveryResourceWorkerLike[] = [];
    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker = makePureWorker(undefined, /* holdFirst */ workers.length === 0);
      workers.push(worker);
      return worker;
    });
    const pixels = makeSyntheticRgba(16, 16, 5);
    const enc = encodeRecoveryPixelResource({ kind: 'rgba8', width: 16, height: 16, pixels: pixels.slice() });
    const first = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 16, height: 16, pixels: pixels.slice() }).catch(() => undefined);
    for (let i = 0; i < 5; i += 1) await Promise.resolve();
    const second = decodeRecoveryPixelResourceAsync({
      contentHash: enc.contentHash,
      format: enc.format,
      width: enc.width,
      height: enc.height,
      rawByteLength: enc.rawByteLength,
      compression: enc.compression,
      compressedChecksum: enc.compressedChecksum,
      compressed: enc.compressed!.slice(),
    });
    workers[0]!.onerror?.({ message: 'unrelated crash' } as ErrorEvent);
    const decoded = await second;
    expect(decoded).not.toBeNull();
    expect(decoded!.data).toEqual(pixels);
    await first;
  });

  it('isolates a crashed worker slot so healthy sibling workers finish and later calls spawn a replacement', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    let created = 0;
    const terminated: number[] = [];
    let failSlot0: (() => void) | null = null;
    let finishSlot1: (() => void) | null = null;

    setRecoveryResourceWorkerFactoryForTests(() => {
      const idx = created;
      created += 1;
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          const cloned = structuredClone(request, { transfer });
          if (idx === 0 && failSlot0 === null) {
            failSlot0 = () => worker.onerror?.({ message: 'slot 0 crashed' } as ErrorEvent);
            return;
          }
          if (idx === 1 && finishSlot1 === null) {
            finishSlot1 = () => {
              const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
              worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
            };
            return;
          }
          const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
          queueMicrotask(() => {
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          });
        },
        terminate() {
          terminated.push(idx);
        },
      };
      return worker;
    });

    const p0 = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 1) });
    const p1 = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 2) });

    await vi.waitFor(() => expect(failSlot0).toBeTypeOf('function'));
    await vi.waitFor(() => expect(finishSlot1).toBeTypeOf('function'));

    failSlot0!();
    await expect(p0).rejects.toThrow(/slot 0 crashed/u);
    expect(terminated).toEqual([0]);

    // Sibling worker 1 is still alive and finishes its in-flight job.
    finishSlot1!();
    const res1 = await p1;
    expect(res1.contentHash).toBe(encodeRecoveryPixelResource({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 2) }).contentHash);

    // Subsequent concurrent work lazily spawns replacement workers without issue.
    const [rA, rB] = await Promise.all([
      encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 3) }),
      encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 4) }),
    ]);
    expect(rA.compressed).not.toBeNull();
    expect(rB.compressed).not.toBeNull();
    expect(created).toBe(3);
  });

  it('terminates late-resolving async workers created before resetRecoveryResourceWorkerClient', async () => {
    let resolveFactory!: (worker: RecoveryResourceWorkerLike) => void;
    const lateTerminate = vi.fn();
    setRecoveryResourceWorkerFactoryForTests(() => new Promise<RecoveryResourceWorkerLike>((resolve) => {
      resolveFactory = resolve;
    }));

    const pixels = makeSyntheticRgba(8, 8, 7);
    const pending = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels });
    await vi.waitFor(() => expect(resolveFactory).toBeTypeOf('function'));

    resetRecoveryResourceWorkerClient();
    resolveFactory({
      onmessage: null,
      onerror: null,
      postMessage: vi.fn(),
      terminate: lateTerminate,
    });

    // Falls back cleanly to pure JS codec and terminates the orphaned late worker.
    const encoded = await pending;
    expect(lateTerminate).toHaveBeenCalledTimes(1);
    expect(encoded.contentHash).toBe(encodeRecoveryPixelResource({ kind: 'rgba8', width: 8, height: 8, pixels }).contentHash);
  });

  it('retires idle slots after 15 s without dropping in-flight or initializing jobs, and respawns cleanly', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const flushMicrotasks = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
    const workers: Array<{
      worker: RecoveryResourceWorkerLike;
      terminate: ReturnType<typeof vi.fn>;
      pendingCount: () => number;
      flush: () => void;
    }> = [];
    let releaseInit!: (worker: RecoveryResourceWorkerLike) => void;
    let factoryCalls = 0;

    setRecoveryResourceWorkerFactoryForTests(() => {
      factoryCalls += 1;
      const makeTracked = () => {
        const pending: Array<() => void> = [];
        const terminate = vi.fn();
        const worker: RecoveryResourceWorkerLike = {
          onmessage: null,
          onerror: null,
          postMessage(request, transfer = []) {
            const cloned = structuredClone(request, { transfer });
            pending.push(() => {
              const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
              worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
            });
          },
          terminate,
        };
        const entry = {
          worker,
          terminate,
          pendingCount: () => pending.length,
          flush: () => { while (pending.length > 0) pending.shift()!(); },
        };
        workers.push(entry);
        return worker;
      };
      if (factoryCalls === 2) {
        return new Promise<RecoveryResourceWorkerLike>((resolve) => {
          releaseInit = resolve;
        });
      }
      return makeTracked();
    });

    const p0Pixels = makeSyntheticRgba(8, 8, 1);
    const p1Pixels = makeSyntheticRgba(8, 8, 2);
    const p0 = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: p0Pixels });
    const p1 = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: p1Pixels });
    await flushMicrotasks();

    // Finish slot 0 so it becomes idle while slot 1 is still in pendingInit.
    expect(workers[0]!.pendingCount()).toBe(1);
    workers[0]!.flush();
    const res0 = await p0;
    expect(workers[0]!.terminate).not.toHaveBeenCalled();

    // Advance 14.999 s -> slot 0 still alive; +1 ms -> slot 0 retires, slot 1 pendingInit untouched.
    vi.advanceTimersByTime(RECOVERY_RESOURCE_IDLE_MS - 1);
    expect(workers[0]!.terminate).not.toHaveBeenCalled();
    vi.advanceTimersByTime(1);
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();

    // Resolve slot 1's init and verify its queued job completes intact.
    const slowWorker = makePureWorker();
    releaseInit(slowWorker);
    const res1 = await p1;
    expect(res1.contentHash).toBe(encodeRecoveryPixelResource({ kind: 'rgba8', width: 8, height: 8, pixels: p1Pixels }).contentHash);

    // Slot 1 retires 15 s after completing.
    vi.advanceTimersByTime(RECOVERY_RESOURCE_IDLE_MS);
    expect(slowWorker.terminate).toHaveBeenCalledOnce();

    // Next encode/decode respawns a fresh worker and matches bit-for-bit.
    const respawned = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: p0Pixels });
    await flushMicrotasks();
    expect(workers).toHaveLength(2);
    expect(workers[1]!.pendingCount()).toBe(1);
    workers[1]!.flush();
    const res2 = await respawned;
    expect(res2.contentHash).toBe(res0.contentHash);
    expect(res2.compressed).toEqual(res0.compressed);

    const decodedPromise = decodeRecoveryPixelResourceAsync({
      contentHash: res2.contentHash,
      format: res2.format,
      width: res2.width,
      height: res2.height,
      rawByteLength: res2.rawByteLength,
      compression: res2.compression,
      compressedChecksum: res2.compressedChecksum,
      compressed: res2.compressed!,
    });
    await flushMicrotasks();
    expect(workers[1]!.pendingCount()).toBe(1);
    workers[1]!.flush();
    const decoded = await decodedPromise;
    expect(decoded?.data).toEqual(p0Pixels);
  });

  it('retires idle slots immediately on visibility hidden and pagehide without touching busy slots', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const flushMicrotasks = async () => { for (let i = 0; i < 10; i += 1) await Promise.resolve(); };
    const fakeDocument = Object.assign(new EventTarget(), { visibilityState: 'visible' });
    const fakeWindow = new EventTarget();
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', fakeWindow);

    const workers: Array<{ terminate: ReturnType<typeof vi.fn>; pendingCount: () => number; flush: () => void }> = [];
    setRecoveryResourceWorkerFactoryForTests(() => {
      const pending: Array<() => void> = [];
      const terminate = vi.fn();
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          const cloned = structuredClone(request, { transfer });
          pending.push(() => {
            const { response, transfer: resTransfer } = runPureWorkerRequest(cloned);
            worker.onmessage?.({ data: structuredClone(response, { transfer: resTransfer }) } as MessageEvent<RecoveryResourceWorkerResponse>);
          });
        },
        terminate,
      };
      workers.push({
        terminate,
        pendingCount: () => pending.length,
        flush: () => { while (pending.length > 0) pending.shift()!(); },
      });
      return worker;
    });

    const busy = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 1) });
    const idleJob = encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 2) });
    await flushMicrotasks();

    // Finish slot 1 only, keeping slot 0 busy.
    expect(workers[0]!.pendingCount()).toBe(1);
    expect(workers[1]!.pendingCount()).toBe(1);
    workers[1]!.flush();
    await idleJob;

    fakeDocument.visibilityState = 'hidden';
    fakeDocument.dispatchEvent(new Event('visibilitychange'));
    expect(workers[1]!.terminate).toHaveBeenCalledOnce();
    expect(workers[0]!.terminate).not.toHaveBeenCalled();

    // Return visible, finish slot 0, then verify pagehide terminates it immediately.
    fakeDocument.visibilityState = 'visible';
    fakeDocument.dispatchEvent(new Event('visibilitychange'));
    workers[0]!.flush();
    await busy;
    expect(workers[0]!.terminate).not.toHaveBeenCalled();

    fakeWindow.dispatchEvent(new Event('pagehide'));
    expect(workers[0]!.terminate).toHaveBeenCalledOnce();
  });

  it('reuses a worker across serial background encodes while hidden instead of respawning per layer, then retires after 15 s', async () => {
    vi.useFakeTimers();
    vi.stubGlobal('navigator', { hardwareConcurrency: 8 });
    const fakeDocument = Object.assign(new EventTarget(), { visibilityState: 'hidden' });
    const fakeWindow = new EventTarget();
    vi.stubGlobal('document', fakeDocument);
    vi.stubGlobal('window', fakeWindow);

    const created: RecoveryResourceWorkerLike[] = [];
    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker = makePureWorker();
      created.push(worker);
      return worker;
    });

    await encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 1) });
    await encodeRecoveryPixelResourceAsync({ kind: 'rgba8', width: 8, height: 8, pixels: makeSyntheticRgba(8, 8, 2) });
    expect(created).toHaveLength(1);
    expect(created[0]!.terminate).not.toHaveBeenCalled();

    vi.advanceTimersByTime(RECOVERY_RESOURCE_IDLE_MS);
    expect(created[0]!.terminate).toHaveBeenCalledOnce();
  });

  it('distinguishes a dead worker from a corrupt row and falls back inline when bytes were not transferred', async () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
    const pixels = makeSyntheticRgba(16, 16, 19);
    const encoded = encodeRecoveryPixelResource({ kind: 'rgba8', width: 16, height: 16, pixels });

    setRecoveryResourceWorkerFactoryForTests(() => {
      const worker: RecoveryResourceWorkerLike = {
        onmessage: null,
        onerror: null,
        postMessage(request, transfer = []) {
          structuredClone(request, { transfer });
          queueMicrotask(() => worker.onerror?.({ message: 'worker crashed mid-decode' } as ErrorEvent));
        },
        terminate: vi.fn(),
      };
      return worker;
    });

    // Transferred buffer was handed to the dying worker: reports worker-failed rather than corrupt.
    const transferredOutcome = await decodeRecoveryPixelResourceOutcomeAsync({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: encoded.compressed!.slice(),
      transferInput: true,
    });
    expect(transferredOutcome).toEqual({ status: 'worker-failed' });

    // Non-transferred buffer stays intact on the caller: retries inline and returns the pixels.
    const keptOutcome = await decodeRecoveryPixelResourceOutcomeAsync({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: encoded.compressed!.slice(),
    });
    expect(keptOutcome.status).toBe('ok');
    if (keptOutcome.status === 'ok') expect(keptOutcome.decoded.data).toEqual(pixels);

    // Live worker rejecting a bit-flipped payload reports corrupt (not worker-failed).
    resetRecoveryResourceWorkerClient();
    setRecoveryResourceWorkerFactoryForTests(() => makePureWorker());
    const bad = encoded.compressed!.slice();
    bad[0]! ^= 0x01;
    const corruptOutcome = await decodeRecoveryPixelResourceOutcomeAsync({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: bad.slice(),
      transferInput: true,
    });
    expect(corruptOutcome).toEqual({ status: 'corrupt' });
    expect(await verifyRecoveryPixelResourceAsync({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: encoded.compressed!.slice(),
      transferInput: true,
    })).toBe('ok');
    expect(await verifyRecoveryPixelResourceAsync({
      contentHash: encoded.contentHash,
      format: encoded.format,
      width: encoded.width,
      height: encoded.height,
      rawByteLength: encoded.rawByteLength,
      compression: encoded.compression,
      compressedChecksum: encoded.compressedChecksum,
      compressed: bad.slice(),
      transferInput: true,
    })).toBe('corrupt');
  });
});
