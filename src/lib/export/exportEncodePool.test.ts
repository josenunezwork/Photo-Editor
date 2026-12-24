import { createHash } from 'node:crypto';
import { afterEach, describe, expect, it, vi } from 'vitest';

import type { EncodeOptions, PixelBuffer } from './exportFormats';
import type { EncoderRequest, EncoderResponse } from './encoderWorker';
import {
  batchExportPrepareWindow,
  ExportEncodeStalledError,
  createExportEncodePool,
  encodeStallTimeoutMs,
  exportEncodeByteBudget,
  exportEncodePoolSize,
  type ExportEncodeWorkerLike,
} from './exportEncodePool';

type Respond = (worker: TimedWorker, request: EncoderRequest) => void;

class TimedWorker implements ExportEncodeWorkerLike {
  onmessage: ((event: MessageEvent<EncoderResponse>) => void) | null = null;
  onerror: ((event: ErrorEvent) => void) | null = null;
  onmessageerror: ((event: MessageEvent) => void) | null = null;
  terminated = false;
  readonly received: EncoderRequest[] = [];
  constructor(private readonly respond: Respond) {}
  postMessage(message: EncoderRequest): void {
    this.received.push(message);
    this.respond(this, message);
  }
  terminate(): void { this.terminated = true; }
  reply(data: EncoderResponse): void { if (!this.terminated) this.onmessage?.({ data } as MessageEvent<EncoderResponse>); }
  crash(): void { if (!this.terminated) this.onerror?.({} as ErrorEvent); }
}

const pixels = (width = 2, height = 2): PixelBuffer => ({ width, height, data: new Uint8Array(width * height * 4) });
const job = (label: string, extra: { bytes?: number; signal?: AbortSignal; transfer?: Transferable[] } = {}) => ({
  request: { pixels: pixels(), options: { format: 'png', metadata: { description: label } } as EncodeOptions },
  bytes: extra.bytes ?? 1,
  crashMessage: 'crashed',
  ...(extra.signal ? { signal: extra.signal } : {}),
  ...(extra.transfer ? { transfer: extra.transfer } : {}),
});
const labelOf = (request: EncoderRequest) => request.options.metadata?.description ?? '';

afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('export encode pool scheduling', () => {
  it('runs 12 jobs on 4 workers with at most 4 in flight, each result reaching its own caller faster than serial', async () => {
    vi.useFakeTimers();
    let inFlight = 0;
    let peak = 0;
    const workers: TimedWorker[] = [];
    const pool = createExportEncodePool({
      size: 4, byteBudget: Number.MAX_SAFE_INTEGER, idleMs: 1000,
      createWorker: () => {
        const worker = new TimedWorker((self, request) => {
          inFlight += 1;
          peak = Math.max(peak, inFlight);
          // Later jobs finish sooner, so completion order differs from submission order.
          const label = labelOf(request);
          setTimeout(() => { inFlight -= 1; self.reply({ id: request.id, blob: new Blob([label]) }); }, 100 - Number(label) * 5);
        });
        workers.push(worker);
        return worker;
      },
    });
    const start = Date.now();
    const settled: string[] = [];
    const results = Array.from({ length: 12 }, (_, index) => pool.run(job(String(index))).then(async blob => {
      settled.push(await blob.text());
      return blob.text();
    }));
    await vi.runAllTimersAsync();
    expect(await Promise.all(results)).toEqual(Array.from({ length: 12 }, (_, index) => String(index)));
    expect(settled).not.toEqual([...settled].sort((a, b) => Number(a) - Number(b)));
    expect(peak).toBe(4);
    expect(workers).toHaveLength(4);
    const serial = Array.from({ length: 12 }, (_, index) => 100 - index * 5).reduce((sum, ms) => sum + ms, 0);
    // The last idle timer is part of runAllTimers; the encode work itself ended well before serial time.
    expect(Date.now() - start - 1000).toBeLessThan(serial / 2);
    expect(pool.state()).toMatchObject({ workers: 0, busy: 0, queued: 0, idleTimers: 0, bytesInFlight: 0 });
  });

  it('keeps two very large encodes apart while small ones share the budget', async () => {
    const replies: Array<() => void> = [];
    const started: string[] = [];
    const pool = createExportEncodePool({
      size: 4, byteBudget: 100,
      createWorker: () => new TimedWorker((self, request) => {
        started.push(labelOf(request));
        replies.push(() => self.reply({ id: request.id, blob: new Blob([labelOf(request)]) }));
      }),
    });
    const big1 = pool.run(job('big1', { bytes: 80 }));
    const big2 = pool.run(job('big2', { bytes: 80 }));
    const small = pool.run(job('small', { bytes: 10 }));
    await Promise.resolve();
    expect(started).toEqual(['big1']);
    replies.shift()!();
    await big1;
    // FIFO: the small job does not pass the large one waiting at the head.
    expect(started).toEqual(['big1', 'big2', 'small']);
    replies.splice(0).forEach(reply => reply());
    await Promise.all([big2, small]);
    pool.dispose();
  });
});

describe('export encode pool crash recovery', () => {
  it('replaces a crashed worker and retries the job once; a second crash rejects only that job', async () => {
    const crashes = new Map<string, number>([['4', 1], ['7', 2]]);
    const created: TimedWorker[] = [];
    const pool = createExportEncodePool({
      size: 4, byteBudget: Number.MAX_SAFE_INTEGER,
      createWorker: () => {
        const worker = new TimedWorker((self, request) => {
          const label = labelOf(request);
          const left = crashes.get(label) ?? 0;
          queueMicrotask(() => {
            if (left > 0) { crashes.set(label, left - 1); self.crash(); }
            else self.reply({ id: request.id, blob: new Blob([label]) });
          });
        });
        created.push(worker);
        return worker;
      },
    });
    const results = await Promise.allSettled(Array.from({ length: 10 }, (_, index) => pool.run(job(String(index)))));
    // Job 5 (index 4) crashed once and succeeded on its retry; index 7 crashed twice.
    expect(results.map(result => result.status === 'fulfilled' ? 'ok' : (result.reason as Error).message))
      .toEqual(['ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'ok', 'crashed', 'ok', 'ok']);
    expect(await (results[4] as PromiseFulfilledResult<Blob>).value.text()).toBe('4');
    expect(created.filter(worker => worker.terminated).length).toBe(3);
    pool.dispose();
  });

  it('does not resend a transferred payload, whose buffer the page no longer holds', async () => {
    const pool = createExportEncodePool({
      size: 1, byteBudget: Number.MAX_SAFE_INTEGER,
      createWorker: () => new TimedWorker(self => queueMicrotask(() => self.crash())),
    });
    const buffer = new ArrayBuffer(16);
    await expect(pool.run(job('owned', { transfer: [buffer] }))).rejects.toThrow('crashed');
    pool.dispose();
  });
});

describe('export encode pool cancellation', () => {
  it('aborts queued and running jobs, frees their workers and leaves no timers', async () => {
    vi.useFakeTimers();
    const workers: TimedWorker[] = [];
    const pool = createExportEncodePool({
      size: 2, byteBudget: Number.MAX_SAFE_INTEGER, idleMs: 1000,
      createWorker: () => {
        const worker = new TimedWorker(() => {});
        workers.push(worker);
        return worker;
      },
    });
    const controller = new AbortController();
    const runs = Array.from({ length: 5 }, (_, index) => pool.run(job(String(index), { signal: controller.signal })));
    expect(pool.state()).toMatchObject({ busy: 2, queued: 3 });
    controller.abort();
    const results = await Promise.allSettled(runs);
    expect(results.every(result => result.status === 'rejected' && (result.reason as Error).message === 'Export canceled.')).toBe(true);
    expect(workers.every(worker => worker.terminated)).toBe(true);
    // Only the two running jobs ever reached a worker.
    expect(workers.flatMap(worker => worker.received)).toHaveLength(2);
    expect(pool.state()).toMatchObject({ workers: 0, busy: 0, queued: 0, idleTimers: 0, bytesInFlight: 0 });
    expect(vi.getTimerCount()).toBe(0);
    await expect(pool.run(job('late', { signal: controller.signal }))).rejects.toThrow('Export canceled.');
    expect(workers).toHaveLength(2);
  });

  it('retires idle workers after the idle time and disposes cleanly', async () => {
    vi.useFakeTimers();
    const workers: TimedWorker[] = [];
    const pool = createExportEncodePool({
      size: 2, byteBudget: Number.MAX_SAFE_INTEGER, idleMs: 500,
      createWorker: () => {
        const worker = new TimedWorker((self, request) => queueMicrotask(() => self.reply({ id: request.id, blob: new Blob(['x']) })));
        workers.push(worker);
        return worker;
      },
    });
    await Promise.all([pool.run(job('a')), pool.run(job('b'))]);
    expect(pool.state()).toMatchObject({ workers: 2, idleTimers: 2 });
    await vi.advanceTimersByTimeAsync(499);
    expect(workers.some(worker => worker.terminated)).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    expect(workers.every(worker => worker.terminated)).toBe(true);
    await pool.run(job('c'));
    pool.dispose();
    expect(vi.getTimerCount()).toBe(0);
    await expect(pool.run(job('d'))).rejects.toThrow();
  });
});

describe('export encode pool sizing', () => {
  it('sizes from cores and memory, with one worker on low-memory devices', () => {
    expect(exportEncodePoolSize({ hardwareConcurrency: 16, deviceMemory: 8 })).toBe(14);
    expect(exportEncodePoolSize({ hardwareConcurrency: 4, deviceMemory: 8 })).toBe(3);
    expect(exportEncodePoolSize({ hardwareConcurrency: 16, deviceMemory: 2 })).toBe(1);
    expect(exportEncodePoolSize({ hardwareConcurrency: 1 })).toBe(1);
    expect(exportEncodePoolSize({})).toBe(1);
    expect(exportEncodeByteBudget({ deviceMemory: 8 })).toBe(2 * 1024 ** 3);
    expect(exportEncodeByteBudget({})).toBe(1024 ** 3);
  });

  it('prepares ahead at full size only when memory holds two full-size photos', () => {
    expect(batchExportPrepareWindow(2048, { hardwareConcurrency: 2, deviceMemory: 2 })).toBe(3);
    expect(batchExportPrepareWindow(1200, { hardwareConcurrency: 16, deviceMemory: 8 })).toBe(14);
    expect(batchExportPrepareWindow(null, { hardwareConcurrency: 16, deviceMemory: 8 })).toBe(3);
    expect(batchExportPrepareWindow(4000, { hardwareConcurrency: 16, deviceMemory: 8 })).toBe(3);
    expect(batchExportPrepareWindow(null, { hardwareConcurrency: 16, deviceMemory: 4 })).toBe(0);
    expect(batchExportPrepareWindow(null, { hardwareConcurrency: 16 })).toBe(0);
  });
});

describe('pooled encodes are byte-identical to one worker', () => {
  /** A stand-in for the browser encoders: output is a pure function of the pixels and settings it receives. */
  function installBrowserCodecStub() {
    class StubImageData {
      readonly colorSpace = 'srgb' as const;
      constructor(readonly data: Uint8ClampedArray, readonly width: number, readonly height: number) {}
    }
    class StubCanvas {
      private pixels = new Uint8ClampedArray();
      constructor(readonly width: number, readonly height: number) {}
      getContext() {
        return {
          putImageData: (image: StubImageData) => { this.pixels = new Uint8ClampedArray(image.data); },
          drawImage: () => {},
          getImageData: () => new StubImageData(this.pixels, this.width, this.height),
          imageSmoothingEnabled: false,
          imageSmoothingQuality: 'low',
        };
      }
      async convertToBlob(options?: ImageEncodeOptions): Promise<Blob> {
        const digest = createHash('sha256').update(this.pixels).update(`${options?.type}:${options?.quality}`).digest();
        // Minimal well-formed containers carrying the digest: a VP8 frame header, or a JPEG comment segment.
        const head = options?.type === 'image/webp'
          ? Uint8Array.of(82, 73, 70, 70, 54, 0, 0, 0, 87, 69, 66, 80, 86, 80, 56, 32, 42, 0, 0, 0,
            0, 0, 0, 0x9d, 0x01, 0x2a, this.width, 0, this.height, 0)
          : Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 0x00, 0x04, 0x01, 0x02, 0xff, 0xfe, 0x00, 0x22);
        const tail = options?.type === 'image/webp' ? new Uint8Array() : Uint8Array.of(0xff, 0xd9);
        return new Blob([head, digest, tail], { type: options?.type });
      }
    }
    vi.stubGlobal('CompressionStream', undefined);
    vi.stubGlobal('ImageData', StubImageData);
    vi.stubGlobal('OffscreenCanvas', StubCanvas);
  }

  /** Runs the worker's own encoder, copying the request as postMessage would. */
  const encodingWorker = () => new TimedWorker((self, request) => {
    const copy = structuredClone(request);
    void import('./exportEncoders').then(async ({ encodePixelsToBlob }) => {
      try { self.reply({ id: copy.id, blob: await encodePixelsToBlob(copy.pixels!, copy.options) }); }
      catch (error) { self.reply({ id: copy.id, error: (error as Error).message }); }
    });
  });

  it.each<[string, EncodeOptions]>([
    ['JPEG 90', { format: 'jpeg', quality: 0.9 }],
    ['JPEG 80', { format: 'jpeg', quality: 0.8 }],
    ['PNG', { format: 'png' }],
    ['WebP 85', { format: 'webp', quality: 0.85 }],
    ['WebP lossless', { format: 'webp', quality: 1 }],
  ])('%s', async (_name, options) => {
    installBrowserCodecStub();
    const images = Array.from({ length: 6 }, (_, seed) => {
      const image = pixels(9, 7);
      for (let index = 0; index < image.data.length; index += 1) {
        image.data[index] = index % 4 === 3 ? 255 : (index * 37 + seed * 101) % 256;
      }
      return image;
    });
    const hash = async (blob: Blob) => createHash('sha256').update(new Uint8Array(await blob.arrayBuffer())).digest('hex');
    const single = createExportEncodePool({ size: 1, byteBudget: Number.MAX_SAFE_INTEGER, createWorker: encodingWorker });
    const wide = createExportEncodePool({ size: 4, byteBudget: Number.MAX_SAFE_INTEGER, createWorker: encodingWorker });
    const encodeAll = (pool: typeof single) => Promise.all(images.map(image => pool.run({
      request: { pixels: image, options }, bytes: 1, crashMessage: 'crashed',
    }).then(hash)));
    const [one, four] = await Promise.all([encodeAll(single), encodeAll(wide)]);
    const { encodePixelsToBlob } = await import('./exportEncoders');
    const direct = await Promise.all(images.map(async image => hash(await encodePixelsToBlob(image, options))));
    expect(four).toEqual(one);
    expect(four).toEqual(direct);
    expect(new Set(four).size).toBe(images.length);
    single.dispose();
    wide.dispose();
  });
});

describe('an encode worker that stops answering', () => {
  const silentThenAnswering = () => {
    const workers: TimedWorker[] = [];
    let answer = false;
    const pool = createExportEncodePool({
      size: 1, byteBudget: Number.MAX_SAFE_INTEGER, idleMs: 1000,
      createWorker: () => {
        const worker = new TimedWorker((self, request) => {
          if (answer) queueMicrotask(() => self.reply({ id: request.id, blob: new Blob(['file']) }));
        });
        workers.push(worker);
        return worker;
      },
    });
    return { pool, workers, answerFromNowOn: () => { answer = true; } };
  };

  it('settles with a retryable stall after the size-scaled silence, then a fresh worker produces the next file', async () => {
    vi.useFakeTimers();
    const { pool, workers, answerFromNowOn } = silentThenAnswering();
    const outcome = pool.run({ ...job('big'), megapixels: 48 }).then(() => 'resolved', (error: unknown) => error);
    const budget = encodeStallTimeoutMs(48);
    await vi.advanceTimersByTimeAsync(budget - 1);
    expect(await Promise.race([outcome, Promise.resolve('pending')])).toBe('pending');
    await vi.advanceTimersByTimeAsync(1);
    const error = await outcome;
    expect(error).toBeInstanceOf(ExportEncodeStalledError);
    expect(error).toMatchObject({ retryable: true, waitedMs: budget });
    expect(workers[0]?.terminated).toBe(true);
    expect(pool.state()).toMatchObject({ workers: 0, busy: 0, queued: 0, bytesInFlight: 0 });
    answerFromNowOn();
    const retry = pool.run(job('again'));
    await vi.advanceTimersByTimeAsync(0);
    expect(await (await retry).text()).toBe('file');
    expect(workers).toHaveLength(2);
  });

  it('treats an unreadable reply as a crash and retries on a fresh worker', async () => {
    const workers: TimedWorker[] = [];
    let first = true;
    const pool = createExportEncodePool({
      size: 1, byteBudget: Number.MAX_SAFE_INTEGER, idleMs: 1000,
      createWorker: () => {
        const worker = new TimedWorker((self, request) => {
          if (first) { first = false; queueMicrotask(() => self.onmessageerror?.({} as MessageEvent)); }
          else queueMicrotask(() => self.reply({ id: request.id, blob: new Blob(['file']) }));
        });
        workers.push(worker);
        return worker;
      },
    });
    expect(await (await pool.run(job('x'))).text()).toBe('file');
    expect(workers).toHaveLength(2);
    expect(workers[0]?.terminated).toBe(true);
    pool.dispose();
  });

  it('allows a 100 MP encode at least twenty times its measured 3.5 s before calling it stalled', () => {
    expect(encodeStallTimeoutMs(100)).toBeGreaterThanOrEqual(20 * 3_500);
    expect(encodeStallTimeoutMs(12)).toBeGreaterThanOrEqual(20 * 3_500 / 8);
  });

  it('lets a queued job run on a fresh worker after the stalled one settles', async () => {
    vi.useFakeTimers();
    const { pool } = silentThenAnswering();
    const first = pool.run(job('a')).then(() => 'ok', (error: unknown) => error);
    const second = pool.run(job('b')).then(() => 'ok', (error: unknown) => error);
    await vi.advanceTimersByTimeAsync(encodeStallTimeoutMs(0.01));
    expect(await first).toBeInstanceOf(ExportEncodeStalledError);
    expect(pool.state().busy).toBe(1);
    await vi.advanceTimersByTimeAsync(encodeStallTimeoutMs(0.01));
    expect(await second).toBeInstanceOf(ExportEncodeStalledError);
  });
});

describe('export encode pool core scaling', () => {
  it('keeps 8-core results, grows with cores when memory allows, and ignores cores when memory is low', () => {
    const size = (hardwareConcurrency: number, deviceMemory?: number) =>
      exportEncodePoolSize({ hardwareConcurrency, ...(deviceMemory === undefined ? {} : { deviceMemory }) });
    expect([4, 8, 16, 30].map(c => size(c, 8))).toEqual([3, 6, 14, 14]); // before: 3, 4, 4, 4
    expect(size(8, 8)).toBeGreaterThanOrEqual(4);
    expect(size(30, 8)).toBeGreaterThan(4);
    expect(size(30, 2)).toBe(1);
    expect(size(30, 4)).toBe(Math.floor(exportEncodeByteBudget({ deviceMemory: 4 }) / (12_000_000 * 4 * 3)));
    expect(size(30)).toBe(Math.floor(exportEncodeByteBudget({}) / (12_000_000 * 4 * 3)));
  });
});
