import { describe, expect, it, vi } from 'vitest';

import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { LOCAL_BAND_FILTERS, planFilterBands, WHOLE_LAYER_WORKER_IDLE_MS, WholeLayerFilterWorkerHost } from './wholeLayerFilterWorkerHost';
import {
  PHOTO_NOISE_METHOD,
  type WholeLayerFilterJobIdentity,
  type WholeLayerFilterWorkerKind,
  type WholeLayerFilterWorkerResponse,
} from './wholeLayerFilterWorkerProtocol';

/**
 * A scriptable stand-in for a dedicated Worker.
 *
 * It records every posted message and every transfer list, and lets a test deliver a reply at an
 * exact moment — which is the only way to reproduce the races this host exists to lose safely: a
 * reply that arrives after a cancel, after a document switch, or carrying somebody else's
 * identity.
 */
class FakeWorker {
  static instances: FakeWorker[] = [];

  readonly posted: { message: unknown; transfer: readonly Transferable[] }[] = [];

  terminated = 0;

  readonly #listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor() {
    FakeWorker.instances.push(this);
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.#listeners.get(type) ?? new Set();
    set.add(listener);
    this.#listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown, transfer: readonly Transferable[] = []): void {
    this.posted.push({ message, transfer });
  }

  terminate(): void {
    this.terminated += 1;
  }

  /** How many listeners the host currently holds. Zero after a settled job is the leak check. */
  listenerCount(): number {
    let total = 0;
    for (const set of this.#listeners.values()) total += set.size;
    return total;
  }

  deliver(response: WholeLayerFilterWorkerResponse | unknown): void {
    for (const listener of [...(this.#listeners.get('message') ?? [])]) listener({ data: response });
  }

  raise(): void {
    for (const listener of [...(this.#listeners.get('error') ?? [])]) listener({});
  }
}

function makeHost(): { host: WholeLayerFilterWorkerHost; created: () => FakeWorker[] } {
  FakeWorker.instances = [];
  const host = new WholeLayerFilterWorkerHost(() => new FakeWorker() as unknown as Worker);
  return { host, created: () => FakeWorker.instances };
}

function makeInput(identity: WholeLayerFilterJobIdentity, width = 2, height = 2) {
  return {
    height,
    identity,
    method: 'equalizeImage',
    params: {},
    pixels: new Uint8ClampedArray(width * height * 4),
    width,
  };
}

function okReply(identity: WholeLayerFilterJobIdentity, width = 2, height = 2): WholeLayerFilterWorkerResponse {
  return { kind: 'ok', identity, width, height, pixels: new ArrayBuffer(width * height * 4) };
}

describe('WholeLayerFilterWorkerHost identity', () => {
  it('accepts only a reply echoing the pending job exactly', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));
    const worker = created()[0];

    // Each of these differs from the pending identity in exactly one scalar.
    worker.deliver(okReply({ ...identity, requestId: identity.requestId + 1 }));
    worker.deliver(okReply({ ...identity, documentId: 'doc-b' }));
    worker.deliver(okReply({ ...identity, layerId: 'layer-2' }));
    worker.deliver(okReply({ ...identity, revision: 5 }));
    worker.deliver(okReply({ ...identity, generation: identity.generation + 1 }));
    worker.deliver({ kind: 'ok', width: 2, height: 2, pixels: new ArrayBuffer(16) });
    worker.deliver('not a response at all');

    const raced = await Promise.race([settled, Promise.resolve('still-pending' as const)]);
    expect(raced).toBe('still-pending');

    worker.deliver(okReply(identity));
    await expect(settled).resolves.toMatchObject({ kind: 'ok', width: 2, height: 2 });
  });

  it('rejects a reply whose dimensions or byte length do not match the request', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));
    created()[0].deliver({ kind: 'ok', identity, width: 2, height: 2, pixels: new ArrayBuffer(4) });

    await expect(settled).resolves.toEqual({
      kind: 'failed',
      reason: PIXEL_EDIT_FAILURE_COPY.failed,
    });
  });

  it('transfers the copy and never the request object itself', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const input = makeInput(identity);
    const buffer = input.pixels.buffer;
    void host.run(input);

    const [post] = created()[0].posted;
    expect(post.transfer).toEqual([buffer]);
    const message = post.message as Record<string, unknown>;
    // Nothing callable, and nothing that could carry authority, may cross.
    for (const value of Object.values(message)) {
      expect(typeof value).not.toBe('function');
    }
    expect(Object.keys(message).sort())
      .toEqual(['height', 'identity', 'kind', 'method', 'params', 'pixels', 'width']);
  });
});

describe('WholeLayerFilterWorkerHost cancellation', () => {
  it('terminates the worker, settles exactly once, and drops the late reply', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));
    const worker = created()[0];

    host.cancel('The filter was cancelled.');

    // A cancel MESSAGE would still be sitting behind the synchronous kernel. Terminating is the
    // only thing that actually stops it.
    expect(worker.terminated).toBe(1);
    expect(worker.listenerCount()).toBe(0);
    await expect(settled).resolves.toEqual({ kind: 'cancelled', reason: 'The filter was cancelled.' });

    // The reply that raced the terminate must not resurrect the job.
    const onLate = vi.fn();
    settled.then(onLate, onLate);
    worker.deliver(okReply(identity));
    await Promise.resolve();
    expect(onLate).toHaveBeenCalledTimes(1);
  });

  it('is idempotent, and safe when idle', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));

    host.cancel('one');
    host.cancel('two');
    host.cancel('three');

    await expect(settled).resolves.toEqual({ kind: 'cancelled', reason: 'one' });
    expect(created()[0].terminated).toBe(1);
    expect(() => { host.cancel('idle'); }).not.toThrow();
  });

  it('builds a FRESH worker for the next job, because the old one is gone', async () => {
    const { host, created } = makeHost();
    const first = host.nextIdentity('doc-a', 'layer-1', 4);
    void host.run(makeInput(first));
    host.cancel('cancelled');

    const second = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(second));
    expect(created()).toHaveLength(2);

    created()[1].deliver(okReply(second));
    await expect(settled).resolves.toMatchObject({ kind: 'ok' });
  });

  it('refuses an identity minted before a cancel', async () => {
    const { host } = makeHost();
    const stale = host.nextIdentity('doc-a', 'layer-1', 4);
    host.cancel('cancelled');

    await expect(host.run(makeInput(stale)))
      .resolves.toEqual({ kind: 'cancelled', reason: PIXEL_EDIT_FAILURE_COPY.cancelled });
  });

  it('honours an AbortSignal that fires mid-flight', async () => {
    const { host, created } = makeHost();
    const controller = new AbortController();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity), controller.signal);

    controller.abort();

    await expect(settled).resolves.toMatchObject({ kind: 'cancelled' });
    expect(created()[0].terminated).toBe(1);
  });

  it('refuses a job whose signal is already aborted, without constructing a worker', async () => {
    const { host, created } = makeHost();
    const controller = new AbortController();
    controller.abort();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);

    await expect(host.run(makeInput(identity), controller.signal)).resolves.toMatchObject({ kind: 'cancelled' });
    expect(created()).toHaveLength(0);
  });
});

describe('WholeLayerFilterWorkerHost admission and failure', () => {
  it('admits one job at a time', async () => {
    const { host } = makeHost();
    const first = host.nextIdentity('doc-a', 'layer-1', 4);
    void host.run(makeInput(first));
    expect(host.busy).toBe(true);

    const second = host.nextIdentity('doc-a', 'layer-1', 4);
    await expect(host.run(makeInput(second))).resolves.toEqual({
      kind: 'failed',
      reason: PIXEL_EDIT_FAILURE_COPY.busy,
    });
  });

  it('reuses the warm worker for a second job once the first settles', async () => {
    const { host, created } = makeHost();
    const first = host.nextIdentity('doc-a', 'layer-1', 4);
    const firstSettled = host.run(makeInput(first));
    created()[0].deliver(okReply(first));
    await firstSettled;
    expect(created()[0].listenerCount()).toBe(0);

    const second = host.nextIdentity('doc-a', 'layer-1', 5);
    void host.run(makeInput(second));
    expect(created()).toHaveLength(1);
  });

  it('turns a closed worker failure reason into its own wording, never the worker\'s', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));
    created()[0].deliver({ kind: 'failed', identity, reason: 'kernel-threw' });

    await expect(settled).resolves.toEqual({
      kind: 'failed',
      reason: PIXEL_EDIT_FAILURE_COPY.failed,
    });
  });

  it('discards a worker that raised an error, and invalidates its generation', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));
    const generationBefore = host.generation;
    created()[0].raise();

    await expect(settled).resolves.toMatchObject({ kind: 'failed' });
    expect(created()[0].terminated).toBe(1);
    expect(host.generation).not.toBe(generationBefore);
  });

  it('refuses honestly when the browser cannot construct a worker at all', async () => {
    const host = new WholeLayerFilterWorkerHost(() => { throw new Error('no Worker'); });
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);

    await expect(host.run(makeInput(identity))).resolves.toEqual({
      kind: 'failed',
      reason: PIXEL_EDIT_FAILURE_COPY.couldNotStart,
    });
  });

  it('disposes on teardown', async () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(identity));

    host.dispose();

    expect(created()[0].terminated).toBe(1);
    await expect(settled).resolves.toMatchObject({ kind: 'cancelled' });
  });
});

describe('the A→B→A document switch', () => {
  it('does not revive a job merely because its document became current again', async () => {
    const { host, created } = makeHost();
    // A job admitted against document A, at revision 4.
    const inFlight = host.nextIdentity('doc-a', 'layer-1', 4);
    const settled = host.run(makeInput(inFlight));
    const workerA = created()[0];

    // The user switches to B. The canvas cancels — which is what bumps the generation.
    host.cancel('The filter was cancelled.');
    await expect(settled).resolves.toMatchObject({ kind: 'cancelled' });

    // ...and back to A, at the same revision, so every scalar in the old identity is current
    // again. The stale reply still must not be accepted: it is addressed to a generation that no
    // longer exists, and its buffer was computed from pixels nobody has re-verified.
    const revived = host.nextIdentity('doc-a', 'layer-1', 4);
    expect(revived.generation).not.toBe(inFlight.generation);
    const secondSettled = host.run(makeInput(revived));

    workerA.deliver(okReply(inFlight));
    const raced = await Promise.race([secondSettled, Promise.resolve('still-pending' as const)]);
    expect(raced).toBe('still-pending');

    created()[1].deliver(okReply(revived));
    await expect(secondSettled).resolves.toMatchObject({ kind: 'ok' });
  });
});

describe('WholeLayerFilterWorkerHost idle retirement and worker-side coverage', () => {
  it('terminates the idle primary worker after WHOLE_LAYER_WORKER_IDLE_MS and respawns cleanly', async () => {
    vi.useFakeTimers();
    try {
      const { host, created } = makeHost();
      const first = host.nextIdentity('doc-a', 'layer-1', 1);
      const p1 = host.run(makeInput(first));
      created()[0].deliver(okReply(first));
      await p1;

      expect(host.liveWorkerCount).toBe(1);
      expect(created()[0].terminated).toBe(0);

      // Still warm just before the idle window expires.
      vi.advanceTimersByTime(WHOLE_LAYER_WORKER_IDLE_MS - 1);
      expect(host.liveWorkerCount).toBe(1);
      expect(created()[0].terminated).toBe(0);

      // An identity minted before idle retirement stays valid because retiring an idle worker does
      // not cancel any job or bump the generation.
      const second = host.nextIdentity('doc-a', 'layer-1', 2);
      vi.advanceTimersByTime(1);
      expect(host.liveWorkerCount).toBe(0);
      expect(created()[0].terminated).toBe(1);

      const p2 = host.run(makeInput(second));
      expect(created()).toHaveLength(2);
      expect(host.liveWorkerCount).toBe(1);
      created()[1].deliver(okReply(second));
      await expect(p2).resolves.toMatchObject({ kind: 'ok', width: 2, height: 2 });
      host.dispose();
    } finally {
      vi.useRealTimers();
    }
  });

  it('retires idle workers on visibilitychange to hidden while leaving active jobs untouched', async () => {
    const listeners = new Map<string, Set<() => void>>();
    let state: DocumentVisibilityState = 'visible';
    const fakeDocument = {
      get visibilityState() { return state; },
      addEventListener(type: string, fn: () => void) {
        const set = listeners.get(type) ?? new Set();
        set.add(fn);
        listeners.set(type, set);
      },
      removeEventListener(type: string, fn: () => void) {
        listeners.get(type)?.delete(fn);
      },
    };
    const fireVisibility = (next: DocumentVisibilityState) => {
      state = next;
      for (const fn of [...(listeners.get('visibilitychange') ?? [])]) fn();
    };
    vi.stubGlobal('document', fakeDocument);
    try {
      const { host, created } = makeHost();

      // Active job stays alive when the tab hides, then retires as soon as it finishes while hidden.
      const id1 = host.nextIdentity('doc-a', 'layer-1', 1);
      const p1 = host.run(makeInput(id1));
      fireVisibility('hidden');
      expect(created()[0].terminated).toBe(0);
      expect(host.liveWorkerCount).toBe(1);

      created()[0].deliver(okReply(id1));
      await expect(p1).resolves.toMatchObject({ kind: 'ok' });
      expect(created()[0].terminated).toBe(1);
      expect(host.liveWorkerCount).toBe(0);
      expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);

      // Visible again: idle worker stays warm until visibility transitions to hidden.
      fireVisibility('visible');
      const id2 = host.nextIdentity('doc-a', 'layer-1', 2);
      const p2 = host.run(makeInput(id2));
      created()[1].deliver(okReply(id2));
      await p2;
      expect(host.liveWorkerCount).toBe(1);
      expect(created()[1].terminated).toBe(0);

      fireVisibility('hidden');
      expect(created()[1].terminated).toBe(1);
      expect(host.liveWorkerCount).toBe(0);
      expect(listeners.get('visibilitychange')?.size ?? 0).toBe(0);
    } finally {
      vi.unstubAllGlobals();
    }
  });

  it('forwards selection coverage to the worker without detaching the caller mask buffer', async () => {
    const { host, created } = makeHost();
    const id = host.nextIdentity('doc-a', 'layer-1', 1);
    const mask = Uint8Array.from([128, 255]);
    const settled = host.run({
      ...makeInput(id, 2, 2),
      coverage: { rect: { x: 0, y: 0, w: 2, h: 1 }, bytes: mask },
    });

    const [post] = created()[0].posted;
    const message = post.message as { coverage?: { rect: unknown; bytes: ArrayBuffer } };
    expect(message.coverage?.rect).toEqual({ x: 0, y: 0, w: 2, h: 1 });
    expect(message.coverage?.bytes).toBeInstanceOf(ArrayBuffer);
    expect(message.coverage?.bytes).not.toBe(mask.buffer);
    expect(post.transfer).toContain(message.coverage?.bytes);
    expect(Array.from(mask)).toEqual([128, 255]);

    created()[0].deliver(okReply(id, 2, 2));
    await expect(settled).resolves.toMatchObject({ kind: 'ok' });
    host.dispose();
  });

  it('cancels cleanly mid-measure-noise without spawning extra band workers or reviving late replies', async () => {
    FakeWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeWorker() as unknown as Worker, {
      hardwareConcurrency: 8,
      minBandPixels: 100,
    });
    const id = host.nextIdentity('doc-a', 'layer-1', 1);
    const settled = host.run({
      identity: id,
      method: 'denoiseImage',
      params: { patchRadius: 1, searchRadius: 2, h: 32 },
      width: 40,
      height: 40,
      pixels: new Uint8ClampedArray(40 * 40 * 4),
    });

    // Only Worker 0 is created during measurement.
    expect(FakeWorker.instances).toHaveLength(1);
    const worker0 = FakeWorker.instances[0]!;
    expect((worker0.posted[0]!.message as { kind: string }).kind).toBe('measure-noise');

    host.cancel('Cancelled during noise analysis.');
    await expect(settled).resolves.toEqual({ kind: 'cancelled', reason: 'Cancelled during noise analysis.' });
    expect(worker0.terminated).toBe(1);
    expect(host.liveWorkerCount).toBe(0);

    // Late noise-ok reply must be dropped.
    worker0.deliver({
      kind: 'noise-ok',
      identity: id,
      noise: '0',
      pixels: new ArrayBuffer(40 * 40 * 4),
    });
    expect(FakeWorker.instances).toHaveLength(1);
  });

  it('fails cleanly on measure-noise error, worker error, or truncated buffer without spawning extra workers', async () => {
    const cases: readonly {
      readonly name: string;
      readonly trigger: (worker0: FakeWorker, id: WholeLayerFilterJobIdentity) => void;
      readonly expectedReason: string;
    }[] = [
      {
        name: 'kernel-threw reply',
        trigger: (w, id) => { w.deliver({ kind: 'failed', identity: id, reason: 'kernel-threw' }); },
        expectedReason: PIXEL_EDIT_FAILURE_COPY.failed,
      },
      {
        name: 'worker error event',
        trigger: (w) => { w.raise(); },
        expectedReason: PIXEL_EDIT_FAILURE_COPY.failed,
      },
      {
        name: 'truncated noise-ok buffer',
        trigger: (w, id) => { w.deliver({ kind: 'noise-ok', identity: id, noise: '0', pixels: new ArrayBuffer(8) }); },
        expectedReason: PIXEL_EDIT_FAILURE_COPY.failed,
      },
    ];

    for (const c of cases) {
      FakeWorker.instances = [];
      const host = new WholeLayerFilterWorkerHost(() => new FakeWorker() as unknown as Worker, {
        hardwareConcurrency: 8,
        minBandPixels: 100,
      });
      const genBefore = host.generation;
      const id = host.nextIdentity('doc-a', 'layer-1', 1);
      const settled = host.run({
        identity: id,
        method: 'denoiseImage',
        params: { patchRadius: 1, searchRadius: 2, h: 32 },
        width: 40,
        height: 40,
        pixels: new Uint8ClampedArray(40 * 40 * 4),
      });

      expect(FakeWorker.instances, c.name).toHaveLength(1);
      const worker0 = FakeWorker.instances[0]!;
      c.trigger(worker0, id);
      await expect(settled, c.name).resolves.toEqual({ kind: 'failed', reason: c.expectedReason });
      expect(worker0.terminated, c.name).toBe(1);
      expect(host.busy, c.name).toBe(false);
      expect(host.liveWorkerCount, c.name).toBe(0);
      expect(host.generation, c.name).not.toBe(genBefore);
      expect(FakeWorker.instances, c.name).toHaveLength(1);
    }
  });

  it('falls back to single-worker execution on Worker 0 when extra band workers fail after measure-noise', async () => {
    FakeWorker.instances = [];
    let calls = 0;
    const host = new WholeLayerFilterWorkerHost(() => {
      calls += 1;
      if (calls > 1) throw new Error('worker quota exceeded');
      return new FakeWorker() as unknown as Worker;
    }, {
      hardwareConcurrency: 8,
      minBandPixels: 100,
    });

    const id = host.nextIdentity('doc-a', 'layer-1', 1);
    const pixels = new Uint8ClampedArray(40 * 40 * 4);
    const mask = Uint8Array.from({ length: 10 * 10 }, () => 128);
    const settled = host.run({
      identity: id,
      method: 'denoiseImage',
      params: { patchRadius: 1, searchRadius: 2, h: 32 },
      width: 40,
      height: 40,
      pixels,
      coverage: { rect: { x: 5, y: 5, w: 10, h: 10 }, bytes: mask },
    });

    expect(FakeWorker.instances).toHaveLength(1);
    const worker0 = FakeWorker.instances[0]!;
    expect((worker0.posted[0]!.message as { kind: string }).kind).toBe('measure-noise');

    const returnedBuffer = new ArrayBuffer(40 * 40 * 4);
    worker0.deliver({
      kind: 'noise-ok',
      identity: id,
      noise: '1.250',
      pixels: returnedBuffer,
    });

    // Fallback posts a single `run` message on Worker 0 carrying the measured noise and coverage.
    expect(worker0.posted).toHaveLength(2);
    const fallbackMsg = worker0.posted[1]!.message as {
      kind: string;
      params: Record<string, unknown>;
      coverage?: { rect: unknown; bytes: ArrayBuffer };
    };
    expect(fallbackMsg.kind).toBe('run');
    expect(fallbackMsg.params.noise).toBe('1.250');
    expect(fallbackMsg.coverage?.rect).toEqual({ x: 5, y: 5, w: 10, h: 10 });

    worker0.deliver(okReply(id, 40, 40));
    await expect(settled).resolves.toMatchObject({ kind: 'ok', width: 40, height: 40 });
    expect(host.liveWorkerCount).toBe(1);
    host.dispose();
  });

  it('restores clear pixels RGBA byte-exact after a banded resampled filter with preserveAlpha and no selection', async () => {
    FakeWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeWorker() as unknown as Worker, {
      hardwareConcurrency: 4,
      minBandPixels: 100,
    });
    // Exceeds oilPaintImage workingEdge (1200) so the host runs downsample -> filter -> upsample bands.
    const width = 1204;
    const height = 8;
    const original = new Uint8ClampedArray(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        const clear = x % 2 === 0;
        original[i] = clear ? 17 : 200;
        original[i + 1] = clear ? 83 : 120;
        original[i + 2] = clear ? 211 : 40;
        original[i + 3] = clear ? 0 : (y % 2 === 0 ? 255 : 128);
      }
    }
    const id = host.nextIdentity('doc-a', 'layer-1', 1);
    const settled = host.run({
      identity: id,
      method: 'oilPaintImage',
      params: { radius: 2, tensorRadius: 1, anisotropy: 1 },
      width,
      height,
      pixels: original.slice(),
      preserveAlpha: true,
    });

    const replyStage = (stage: number, fillByte: number) => {
      for (const worker of FakeWorker.instances) {
        for (const post of worker.posted) {
          const msg = post.message as { kind: string; stage?: number; bandIndex?: number; dstWidth?: number; dstRowCount?: number; width?: number; keepHeight?: number };
          if (msg.stage !== stage) continue;
          const w = msg.kind === 'resample-band' ? msg.dstWidth! : msg.width!;
          const h = msg.kind === 'resample-band' ? msg.dstRowCount! : msg.keepHeight!;
          const out = new Uint8ClampedArray(w * h * 4).fill(fillByte);
          worker.deliver({ kind: 'band-ok', identity: id, stage, bandIndex: msg.bandIndex!, width: w, height: h, pixels: out.buffer });
        }
      }
    };

    replyStage(0, 99);
    replyStage(1, 77);
    replyStage(2, 250);

    const outcome = await settled;
    expect(outcome.kind).toBe('ok');
    if (outcome.kind !== 'ok') throw new Error('Expected ok outcome');
    for (let i = 0; i < original.length; i += 4) {
      expect(outcome.data[i + 3]).toBe(original[i + 3]);
      if (original[i + 3] === 0) {
        expect([outcome.data[i], outcome.data[i + 1], outcome.data[i + 2]]).toEqual([original[i], original[i + 1], original[i + 2]]);
      } else {
        expect([outcome.data[i], outcome.data[i + 1], outcome.data[i + 2]]).toEqual([250, 250, 250]);
      }
    }
    host.dispose();
  });
});

describe('WholeLayerFilterWorkerHost.measureNoise', () => {
  const start = () => {
    const { host, created } = makeHost();
    const identity = host.nextIdentity('d', 'l', 1);
    const answer = host.measureNoise({ height: 2, identity, pixels: new Uint8ClampedArray(16), width: 2 });
    return { answer, host, identity, worker: created()[0]! };
  };

  it('returns the worker\'s measurement, reuses it for photo noise, and switches cleanly to the other workers', async () => {
    FakeWorker.instances = [];
    const kinds: (WholeLayerFilterWorkerKind | undefined)[] = [];
    const host = new WholeLayerFilterWorkerHost((kind) => {
      kinds.push(kind);
      return new FakeWorker() as unknown as Worker;
    });
    const identity = host.nextIdentity('d', 'l', 1);
    const answer = host.measureNoise({ height: 2, identity, pixels: new Uint8ClampedArray(16), width: 2 });
    const noiseWorker = FakeWorker.instances[0]!;
    expect(kinds).toEqual(['noise']);
    expect(noiseWorker.posted[0]!.message).toMatchObject({ kind: 'measure-noise', width: 2, height: 2 });
    expect(noiseWorker.posted[0]!.transfer).toHaveLength(1);
    expect(host.busy).toBe(true);
    noiseWorker.deliver({ kind: 'noise-ok', identity, noise: '1,2', pixels: new ArrayBuffer(16) });
    await expect(answer).resolves.toBe('1,2');
    expect(host.busy).toBe(false);
    expect(noiseWorker.listenerCount()).toBe(0);

    // Same worker kind (`noise`) reuses the warm worker without respawning.
    const denoiseId = host.nextIdentity('d', 'l', 2);
    const denoiseJob = host.run({
      ...makeInput(denoiseId),
      method: 'denoiseImage',
      params: { patchRadius: 1, searchRadius: 2, h: 16, noise: '1,2', jpegRepair: '' },
    });
    expect(noiseWorker.posted).toHaveLength(2);
    expect(FakeWorker.instances).toHaveLength(1);
    noiseWorker.deliver(okReply(denoiseId));
    await expect(denoiseJob).resolves.toMatchObject({ kind: 'ok' });

    // Switching to a light-repair method (`photo`) retires the idle noise worker and starts the photo worker.
    const photoId = host.nextIdentity('d', 'l', 3);
    const photoJob = host.run({
      ...makeInput(photoId),
      method: 'dehazeImage',
      params: { patchRadius: 7, omega: 0.5, smoothRadius: 24 },
    });
    expect(noiseWorker.terminated).toBe(1);
    expect(kinds).toEqual(['noise', 'photo']);
    expect(FakeWorker.instances).toHaveLength(2);
    FakeWorker.instances[1]!.deliver(okReply(photoId));
    await expect(photoJob).resolves.toMatchObject({ kind: 'ok' });

    // Switching to a stylize method (`whole`) retires the idle photo worker and starts the whole worker.
    const wholeId = host.nextIdentity('d', 'l', 4);
    const wholeJob = host.run(makeInput(wholeId));
    expect(FakeWorker.instances[1]!.terminated).toBe(1);
    expect(kinds).toEqual(['noise', 'photo', 'whole']);
    expect(FakeWorker.instances).toHaveLength(3);
    FakeWorker.instances[2]!.deliver(okReply(wholeId));
    await expect(wholeJob).resolves.toMatchObject({ kind: 'ok' });
    host.dispose();
  });

  it('gives null when stopped, when the worker fails and while another job runs', async () => {
    const stopped = start();
    stopped.host.cancel('stop');
    await expect(stopped.answer).resolves.toBeNull();
    const failed = start();
    await expect(failed.host.measureNoise({ height: 2, identity: failed.host.nextIdentity('d', 'l', 1), pixels: new Uint8ClampedArray(16), width: 2 })).resolves.toBeNull();
    failed.worker.raise();
    await expect(failed.answer).resolves.toBeNull();
    expect(failed.host.busy).toBe(false);
  });

  it('aligns photo-noise bands to 8-row multiples and forwards whole-photo jpegRepair with additive serial halo', async () => {
    const plan = '0,0,1.5,1.5,2.0,1';
    const bands = planFilterBands(200, 4, 30, 8);
    expect(bands.every((b) => b.srcRowStart % 8 === 0 && b.trimTop >= (b.rowStart === 0 ? 0 : 30))).toBe(true);
    // Serial support radius: denoiseHalo (2*(1+2)=6) + JPEG_REPAIR_HALO_PX (24) = 30.
    expect(LOCAL_BAND_FILTERS[PHOTO_NOISE_METHOD]!.halo({ patchRadius: 1, searchRadius: 2, jpegRepair: plan })).toBe(30);
    expect(LOCAL_BAND_FILTERS[PHOTO_NOISE_METHOD]!.halo({ patchRadius: 1, searchRadius: 2, jpegRepair: '' })).toBe(6);

    FakeWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeWorker() as unknown as Worker, {
      hardwareConcurrency: 6,
      minBandPixels: 100,
    });
    // Passing `noise` without `jpegRepair` must still trigger whole-photo measurement.
    const id = host.nextIdentity('doc-jpeg', 'layer-1', 1);
    const settled = host.run({
      identity: id,
      method: 'denoiseImage',
      params: { patchRadius: 1, searchRadius: 2, h: 32, noise: 'preset' },
      width: 64,
      height: 240,
      pixels: new Uint8ClampedArray(64 * 240 * 4),
    });

    const worker0 = FakeWorker.instances[0]!;
    expect(worker0.posted[0]!.message).toMatchObject({ kind: 'measure-noise' });
    worker0.deliver({ kind: 'noise-ok', identity: id, noise: '0', jpegRepair: plan, pixels: new ArrayBuffer(64 * 240 * 4) });

    expect(FakeWorker.instances.length).toBeGreaterThan(1);
    for (const worker of FakeWorker.instances) {
      const bandMsg = worker.posted.find((p) => (p.message as { kind: string }).kind === 'run-band')!.message as {
        stage: number; bandIndex: number; width: number; keepHeight: number; trimTop: number; params: Record<string, unknown>;
      };
      expect(bandMsg.params.jpegRepair).toBe(plan);
      expect(bandMsg.params.noise).toBe('preset');
      if (bandMsg.bandIndex > 0) expect(bandMsg.trimTop).toBeGreaterThanOrEqual(30);
      worker.deliver({
        kind: 'band-ok', identity: id, stage: bandMsg.stage, bandIndex: bandMsg.bandIndex,
        width: bandMsg.width, height: bandMsg.keepHeight, pixels: new ArrayBuffer(bandMsg.width * bandMsg.keepHeight * 4),
      });
    }
    await expect(settled).resolves.toMatchObject({ kind: 'ok', width: 64, height: 240 });
    host.dispose();
  });
});
