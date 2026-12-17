import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  TILE_ENCODE_IDLE_MS,
  configureTileEncodeClientForTests,
  encodeTilesInWorker,
  tileEncodePoolSize,
  type TileEncodeWorkerLike,
} from './tileEncodeClient';
import {
  encodeTilesInline,
  tileAddressKey,
  type RasterTile,
} from './tileStore';

function makeTiles(count: number, size = 32): RasterTile[] {
  const tiles: RasterTile[] = [];
  let seed = 42;
  for (let i = 0; i < count; i += 1) {
    const data = new Uint8Array(size * size * 4);
    const kind = i % 3;
    for (let p = 0; p < data.length; p += 4) {
      if (kind === 0) {
        data[p] = (i * 17) & 255;
        data[p + 1] = 80;
        data[p + 2] = 160;
        data[p + 3] = 255;
      } else if (kind === 1) {
        seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
        data[p] = seed >>> 24;
        data[p + 1] = (seed >>> 16) & 255;
        data[p + 2] = (seed >>> 8) & 255;
        data[p + 3] = 255;
      } else {
        const stripe = ((p >> 6) + i) & 1;
        data[p] = stripe ? 220 : 10;
        data[p + 1] = stripe ? 120 : 20;
        data[p + 2] = stripe ? 40 : 30;
        data[p + 3] = stripe ? 255 : 128;
      }
    }
    tiles.push({ column: i % 8, row: Math.floor(i / 8), width: size, height: size, data });
  }
  return tiles;
}

interface TileRequestPayload {
  requestId: number;
  tiles: Array<RasterTile & { previousFingerprint: string | null }>;
}

interface MockWorker extends TileEncodeWorkerLike {
  readonly id: number;
  readonly requests: Array<{ payload: TileRequestPayload; transfer: Transferable[] | undefined }>;
  terminated: boolean;
}

function createMockWorker(
  id: number,
  handler: (worker: MockWorker, payload: TileRequestPayload, transfer: Transferable[] | undefined) => void,
): MockWorker {
  const worker: MockWorker = {
    id,
    requests: [],
    terminated: false,
    onmessage: null,
    onerror: null,
    onmessageerror: null,
    postMessage(message, transfer) {
      const payload = message as TileRequestPayload;
      worker.requests.push({ payload, transfer });
      handler(worker, payload, transfer);
    },
    terminate() {
      worker.terminated = true;
    },
  };
  return worker;
}

function encodePayload(payload: TileRequestPayload) {
  const previous: Record<string, string> = {};
  for (const tile of payload.tiles) {
    if (tile.previousFingerprint !== null) {
      previous[tileAddressKey(tile)] = tile.previousFingerprint;
    }
  }
  return encodeTilesInline(
    payload.tiles.map(({ column, row, width, height, data }) => ({ column, row, width, height, data })),
    previous,
  );
}

describe('tileEncodePoolSize', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('scales from hardwareConcurrency (1..4) and caps at 1 when deviceMemory <= 2', () => {
    expect(tileEncodePoolSize({ hardwareConcurrency: undefined })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 0 })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 1 })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 2 })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 3 })).toBe(2);
    expect(tileEncodePoolSize({ hardwareConcurrency: 4 })).toBe(3);
    expect(tileEncodePoolSize({ hardwareConcurrency: 5 })).toBe(4);
    expect(tileEncodePoolSize({ hardwareConcurrency: 16 })).toBe(4);

    expect(tileEncodePoolSize({ hardwareConcurrency: 16, deviceMemory: 0.5 })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 16, deviceMemory: 1 })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 16, deviceMemory: 2 })).toBe(1);
    expect(tileEncodePoolSize({ hardwareConcurrency: 16, deviceMemory: 4 })).toBe(4);
    expect(tileEncodePoolSize({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe(3);
  });

  it('reads navigator.hardwareConcurrency and navigator.deviceMemory by default', () => {
    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 8 });
    expect(tileEncodePoolSize()).toBe(4);

    vi.stubGlobal('navigator', { hardwareConcurrency: 8, deviceMemory: 2 });
    expect(tileEncodePoolSize()).toBe(1);
  });
});

describe('tileEncodeClient worker pool', () => {
  afterEach(() => {
    configureTileEncodeClientForTests();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('splits a batch evenly across pool workers in parallel, transfers sliced buffers, and reassembles exact input order even on out-of-order replies', async () => {
    const tiles = makeTiles(10, 32);
    const originals = tiles.map((t) => t.data.slice());
    const initial = encodeTilesInline(tiles.slice(0, 3), null);
    const previousFingerprints: Record<string, string> = {};
    for (let i = 0; i < 3; i += 1) {
      previousFingerprints[tileAddressKey(tiles[i]!)] = initial[i]!.fingerprint;
    }

    const workers: MockWorker[] = [];
    let inFlight = 0;
    let peakInFlight = 0;
    const completionOrder: number[] = [];

    configureTileEncodeClientForTests({
      poolSize: 4,
      factory: () => {
        const id = workers.length;
        const worker = createMockWorker(id, (self, payload) => {
          inFlight += 1;
          peakInFlight = Math.max(peakInFlight, inFlight);
          // Reverse completion delays: worker 3 finishes first, worker 0 finishes last.
          setTimeout(() => {
            inFlight -= 1;
            completionOrder.push(self.id);
            const results = encodePayload(payload);
            self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
          }, (4 - self.id) * 10);
        });
        workers.push(worker);
        return worker;
      },
    });

    const result = await encodeTilesInWorker(tiles, previousFingerprints);
    const expected = encodeTilesInline(tiles, previousFingerprints);

    expect(workers).toHaveLength(4);
    expect(peakInFlight).toBe(4);
    expect(completionOrder).toEqual([3, 2, 1, 0]);
    expect(workers.map((w) => w.requests[0]!.payload.tiles.length)).toEqual([3, 3, 2, 2]);
    expect(result).toEqual(expected);

    // Every transferred ArrayBuffer is a distinct copy (never the caller's buffer and never shared).
    const callerBuffers = new Set(tiles.map((t) => t.data.buffer));
    const transferredBuffers = new Set<Transferable>();
    for (const worker of workers) {
      const { payload, transfer } = worker.requests[0]!;
      expect(transfer).toHaveLength(payload.tiles.length);
      for (const buf of transfer!) {
        expect(callerBuffers.has(buf as ArrayBuffer)).toBe(false);
        expect(transferredBuffers.has(buf)).toBe(false);
        transferredBuffers.add(buf);
      }
    }
    expect(transferredBuffers.size).toBe(tiles.length);
    tiles.forEach((tile, i) => expect(tile.data).toEqual(originals[i]));
  });

  it('spawns workers lazily up to min(poolSize, batch.length) and reuses warm workers', async () => {
    const workers: MockWorker[] = [];
    configureTileEncodeClientForTests({
      poolSize: 4,
      factory: () => {
        const worker = createMockWorker(workers.length, (self, payload) => {
          queueMicrotask(() => {
            const results = encodePayload(payload);
            self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
          });
        });
        workers.push(worker);
        return worker;
      },
    });

    await encodeTilesInWorker(makeTiles(2, 16), null);
    expect(workers).toHaveLength(2);

    await encodeTilesInWorker(makeTiles(8, 16), null);
    expect(workers).toHaveLength(4);

    await encodeTilesInWorker(makeTiles(8, 16), null);
    expect(workers).toHaveLength(4);
  });

  it('retires idle workers after 15 s and lazily respawns them on later work', async () => {
    vi.useFakeTimers();
    expect(TILE_ENCODE_IDLE_MS).toBe(15_000);

    const workers: MockWorker[] = [];
    configureTileEncodeClientForTests({
      poolSize: 3,
      factory: () => {
        const worker = createMockWorker(workers.length, (self, payload) => {
          setTimeout(() => {
            const results = encodePayload(payload);
            self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
          }, 5);
        });
        workers.push(worker);
        return worker;
      },
    });

    const first = encodeTilesInWorker(makeTiles(6, 16), null);
    await vi.advanceTimersByTimeAsync(5);
    await first;
    expect(workers).toHaveLength(3);
    expect(workers.every((w) => !w.terminated)).toBe(true);

    // Just before 15 s: still alive.
    await vi.advanceTimersByTimeAsync(TILE_ENCODE_IDLE_MS - 1);
    expect(workers.every((w) => !w.terminated)).toBe(true);

    // Reusing before timeout cancels and restarts the 15 s idle window.
    const second = encodeTilesInWorker(makeTiles(6, 16), null);
    await vi.advanceTimersByTimeAsync(5);
    await second;
    expect(workers).toHaveLength(3);
    await vi.advanceTimersByTimeAsync(TILE_ENCODE_IDLE_MS - 1);
    expect(workers.every((w) => !w.terminated)).toBe(true);

    // Crossing 15 s idle terminates every worker.
    await vi.advanceTimersByTimeAsync(1);
    expect(workers.every((w) => w.terminated)).toBe(true);

    // Next save lazily spawns fresh workers.
    const third = encodeTilesInWorker(makeTiles(3, 16), null);
    await vi.advanceTimersByTimeAsync(5);
    const thirdOut = await third;
    expect(thirdOut).toHaveLength(3);
    expect(workers).toHaveLength(6);
    expect(workers.slice(3).every((w) => !w.terminated)).toBe(true);
  });

  it('keeps total raw bytes in flight across all workers bounded by chunkRawBytes', async () => {
    const tiles = makeTiles(16, 256); // 16 * 256 KiB = 4 MiB
    const chunkCap = 1024 * 1024; // 1 MiB -> 4 tiles per batch -> 4 sequential batches
    let bytesInFlight = 0;
    let peakBytesInFlight = 0;
    let maxWorkersInFlight = 0;
    let activeWorkers = 0;
    const workers: MockWorker[] = [];

    configureTileEncodeClientForTests({
      poolSize: 4,
      chunkRawBytes: chunkCap,
      factory: () => {
        const worker = createMockWorker(workers.length, (self, payload) => {
          const batchBytes = payload.tiles.reduce((sum, t) => sum + t.data.byteLength, 0);
          bytesInFlight += batchBytes;
          activeWorkers += 1;
          peakBytesInFlight = Math.max(peakBytesInFlight, bytesInFlight);
          maxWorkersInFlight = Math.max(maxWorkersInFlight, activeWorkers);
          setTimeout(() => {
            bytesInFlight -= batchBytes;
            activeWorkers -= 1;
            const results = encodePayload(payload);
            self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
          }, 2);
        });
        workers.push(worker);
        return worker;
      },
    });

    const out = await encodeTilesInWorker(tiles, null);
    expect(out).toEqual(encodeTilesInline(tiles, null));
    expect(peakBytesInFlight).toBeLessThanOrEqual(chunkCap);
    expect(maxWorkersInFlight).toBe(4);
    expect(workers.every((w) => w.requests.length === 4)).toBe(true);
  });

  it('terminates a worker that errors, crashes, throws on postMessage, or returns a bad count, rejects cleanly, and replaces it on the next call', async () => {
    const failureModes = ['error-reply', 'onerror', 'postMessage-throw', 'bad-count'] as const;

    for (const mode of failureModes) {
      let failOnce = true;
      const workers: MockWorker[] = [];

      configureTileEncodeClientForTests({
        poolSize: 4,
        factory: () => {
          const id = workers.length;
          const worker = createMockWorker(id, (self, payload) => {
            if (self.id === 1 && failOnce) {
              failOnce = false;
              if (mode === 'postMessage-throw') {
                throw new Error('postMessage exploded');
              }
              queueMicrotask(() => {
                if (mode === 'error-reply') {
                  self.onmessage?.({ data: { type: 'error', requestId: payload.requestId, message: 'worker fail' } } as MessageEvent);
                } else if (mode === 'onerror') {
                  self.onerror?.({ message: 'worker crashed' } as ErrorEvent);
                } else {
                  const truncated = encodePayload(payload).slice(0, Math.max(0, payload.tiles.length - 1));
                  self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results: truncated } } as MessageEvent);
                }
              });
              return;
            }
            queueMicrotask(() => {
              const results = encodePayload(payload);
              self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
            });
          });
          workers.push(worker);
          return worker;
        },
      });

      const tiles = makeTiles(8, 16);
      await expect(encodeTilesInWorker(tiles, null)).rejects.toThrow();
      expect(workers[1]!.terminated).toBe(true);

      // Next call replaces the retired slot and succeeds with exact parity.
      const recovered = await encodeTilesInWorker(tiles, null);
      expect(recovered).toEqual(encodeTilesInline(tiles, null));
      expect(workers).toHaveLength(5);
      expect(workers[4]!.terminated).toBe(false);
    }
  });

  it('stays compatible with a legacy test factory that returns the same worker instance every time', async () => {
    const single = createMockWorker(0, (self, payload) => {
      queueMicrotask(() => {
        const results = encodePayload(payload);
        self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
      });
    });
    let factoryCalls = 0;

    configureTileEncodeClientForTests({
      poolSize: 4,
      factory: () => {
        factoryCalls += 1;
        return single;
      },
    });

    const tiles = makeTiles(8, 16);
    const out1 = await encodeTilesInWorker(tiles, null);
    const out2 = await encodeTilesInWorker(tiles, null);

    expect(out1).toEqual(encodeTilesInline(tiles, null));
    expect(out2).toEqual(encodeTilesInline(tiles, null));
    expect(single.requests).toHaveLength(2);
    expect(single.requests[0]!.payload.tiles).toHaveLength(8);
    expect(factoryCalls).toBe(2); // 1st creates slot 0, 2nd detects duplicate singleton, then cached.
  });

  it('caps total spawned workers at poolSize across concurrent encodeTilesInWorker calls', async () => {
    const workers: MockWorker[] = [];
    configureTileEncodeClientForTests({
      poolSize: 3,
      factory: async () => {
        await Promise.resolve();
        const worker = createMockWorker(workers.length, (self, payload) => {
          setTimeout(() => {
            const results = encodePayload(payload);
            self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
          }, 5);
        });
        workers.push(worker);
        return worker;
      },
    });

    const a = makeTiles(6, 16);
    const b = makeTiles(6, 16);
    const c = makeTiles(6, 16);

    const [ra, rb, rc] = await Promise.all([
      encodeTilesInWorker(a, null),
      encodeTilesInWorker(b, null),
      encodeTilesInWorker(c, null),
    ]);

    expect(workers).toHaveLength(3);
    expect(ra).toEqual(encodeTilesInline(a, null));
    expect(rb).toEqual(encodeTilesInline(b, null));
    expect(rc).toEqual(encodeTilesInline(c, null));
  });

  it('terminates a worker whose async factory resolves after reconfiguration', async () => {
    let resolveFactory = null as ((worker: TileEncodeWorkerLike) => void) | null;
    configureTileEncodeClientForTests({
      poolSize: 2,
      factory: () => new Promise<TileEncodeWorkerLike>((resolve) => { resolveFactory = resolve; }),
    });

    const pending = encodeTilesInWorker(makeTiles(4, 16), null);
    // Allow acquire to enter the factory.
    await Promise.resolve();

    // Reconfigure while factory is still pending.
    configureTileEncodeClientForTests({ factory: () => { throw new Error('disabled'); } });

    const lateWorker = createMockWorker(99, () => {});
    resolveFactory!(lateWorker);
    const res = await pending;

    expect(res).toBeNull();
    expect(lateWorker.terminated).toBe(true);
  });

  it('falls back to available workers on partial spawn failure and returns null when none spawn', async () => {
    let attempts = 0;
    configureTileEncodeClientForTests({
      poolSize: 4,
      factory: () => {
        attempts += 1;
        if (attempts > 2) throw new Error('spawn limit');
        return createMockWorker(attempts, (self, payload) => {
          queueMicrotask(() => {
            const results = encodePayload(payload);
            self.onmessage?.({ data: { type: 'encoded', requestId: payload.requestId, results } } as MessageEvent);
          });
        });
      },
    });

    const tiles = makeTiles(8, 16);
    const partial = await encodeTilesInWorker(tiles, null);
    expect(partial).toEqual(encodeTilesInline(tiles, null));

    configureTileEncodeClientForTests({
      poolSize: 4,
      factory: () => { throw new Error('no workers'); },
    });
    expect(await encodeTilesInWorker(tiles, null)).toBeNull();
  });
});
