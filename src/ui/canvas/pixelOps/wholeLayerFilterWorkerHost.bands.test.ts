import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';

import { describe, expect, it, vi } from 'vitest';

import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { PHOTO_NOISE_FILTER, WHOLE_LAYER_FILTERS } from './wholeLayerFilterRegistry';
import { applyWholeLayerFilter } from './wholeLayerFilterRun';
import {
  LOCAL_BAND_FILTERS,
  planFilterBands,
  planResampleBands,
  resolveBandPoolSize,
  WHOLE_LAYER_BAND_MAX_WORKERS,
  WHOLE_LAYER_BAND_MIN_PIXELS,
  WholeLayerFilterWorkerHost,
} from './wholeLayerFilterWorkerHost';
import { PHOTO_NOISE_METHOD } from './wholeLayerFilterWorkerProtocol';
import type {
  WholeLayerFilterJobIdentity,
  WholeLayerFilterWorkerResponse,
} from './wholeLayerFilterWorkerProtocol';

const WASM_BYTES = new Uint8Array(
  readFileSync(fileURLToPath(new URL('../../../../native/filters-wasm/filters.wasm', import.meta.url))),
);

class FakeBandWorker {
  static instances: FakeBandWorker[] = [];

  readonly posted: { message: Record<string, unknown>; transfer: readonly Transferable[] }[] = [];

  terminated = 0;

  readonly #listeners = new Map<string, Set<(event: unknown) => void>>();

  constructor() {
    FakeBandWorker.instances.push(this);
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
    this.posted.push({ message: message as Record<string, unknown>, transfer });
  }

  terminate(): void {
    this.terminated += 1;
  }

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

/** Deterministic synthetic photo-like RGBA raster with optional alpha-0/partial-alpha regions. */
function makeSyntheticRaster(
  width: number,
  height: number,
  seed: number,
  alphaMode: 'opaque' | 'mixed' | 'top-only-alpha0' | 'high-contrast-then-flat' = 'mixed',
): Uint8ClampedArray {
  const out = new Uint8ClampedArray(width * height * 4);
  let s = seed >>> 0;
  const next = () => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s >>> 24;
  };
  for (let y = 0; y < height; y += 1) {
    const rowFlat = alphaMode === 'high-contrast-then-flat' && y >= Math.floor(height / 3);
    for (let x = 0; x < width; x += 1) {
      const i = (y * width + x) * 4;
      if (rowFlat) {
        out[i] = 128;
        out[i + 1] = 128;
        out[i + 2] = 128;
        out[i + 3] = 255;
        continue;
      }
      if (alphaMode === 'high-contrast-then-flat') {
        const hi = ((x + y) & 1) === 0 ? 255 : 0;
        out[i] = hi;
        out[i + 1] = (hi ^ 0x55) & 0xff;
        out[i + 2] = next();
        out[i + 3] = 255;
        continue;
      }
      // Smooth gradients + edge blocks + deterministic fine grain.
      const gx = Math.floor((x / width) * 180);
      const gy = Math.floor((y / height) * 140);
      const step = ((x >> 5) + (y >> 5)) % 2 === 0 ? 35 : -25;
      out[i] = Math.max(0, Math.min(255, gx + step + (next() & 31)));
      out[i + 1] = Math.max(0, Math.min(255, gy - step + (next() & 31)));
      out[i + 2] = Math.max(0, Math.min(255, ((gx + gy) >> 1) + (next() & 63)));
      if (alphaMode === 'opaque') {
        out[i + 3] = 255;
      } else if (alphaMode === 'top-only-alpha0') {
        out[i + 3] = y < 12 && (x % 7 === 0) ? 0 : 255;
      } else {
        const pick = next();
        out[i + 3] = pick < 20 ? 0 : pick < 52 ? next() : 255;
      }
    }
  }
  return out;
}

/**
 * Loads the real `wholeLayerFilter.worker.ts` module once and exposes an in-process Worker adapter
 * that dispatches messages through the exact production worker listener.
 *
 * Keeps `globalThis.postMessage` installed until `cleanup()` is called because the first WASM
 * filter awaits `loadFiltersWasm()` asynchronously before calling `scope.postMessage`.
 */
async function loadRealWorkerHandler(): Promise<{
  dispatch: (data: unknown, reply: (msg: unknown) => void) => void;
  setWasmEnabled: (enabled: boolean) => void;
  cleanup: () => void;
}> {
  const scope = globalThis as unknown as Record<string, unknown>;
  const origAdd = scope.addEventListener;
  const origPost = scope.postMessage;
  let listener = null as ((event: unknown) => void) | null;
  const replyQueue: ((msg: unknown) => void)[] = [];

  scope.addEventListener = (type: string, fn: (event: unknown) => void) => {
    if (type === 'message') listener = fn;
  };
  scope.postMessage = (message: unknown) => {
    const cb = replyQueue.shift();
    cb?.(message);
  };

  vi.resetModules();
  const workerWasm = await import('@/lib/pixelOps/filtersWasm');
  await import('./wholeLayerFilter.worker');

  if (!listener) {
    if (origAdd === undefined) delete scope.addEventListener; else scope.addEventListener = origAdd;
    if (origPost === undefined) delete scope.postMessage; else scope.postMessage = origPost;
    throw new Error('wholeLayerFilter.worker did not register a message listener');
  }
  const onMessage = listener;
  return {
    dispatch: (data: unknown, reply: (msg: unknown) => void) => {
      replyQueue.push(reply);
      onMessage({ data });
    },
    setWasmEnabled: (enabled: boolean) => { workerWasm.setFiltersWasmEnabled(enabled); },
    cleanup: () => {
      workerWasm.setFiltersWasmEnabled(true);
      if (origAdd === undefined) delete scope.addEventListener; else scope.addEventListener = origAdd;
      if (origPost === undefined) delete scope.postMessage; else scope.postMessage = origPost;
    },
  };
}

class InProcessRealWorker {
  readonly postedKinds: string[] = [];

  readonly #listeners = new Map<string, Set<(event: unknown) => void>>();

  readonly #handle: (data: unknown, reply: (msg: unknown) => void) => void;

  #terminated = false;

  constructor(handle: (data: unknown, reply: (msg: unknown) => void) => void) {
    this.#handle = handle;
  }

  addEventListener(type: string, listener: (event: unknown) => void): void {
    const set = this.#listeners.get(type) ?? new Set();
    set.add(listener);
    this.#listeners.set(type, set);
  }

  removeEventListener(type: string, listener: (event: unknown) => void): void {
    this.#listeners.get(type)?.delete(listener);
  }

  postMessage(message: unknown): void {
    if (this.#terminated) return;
    const kind = typeof message === 'object' && message !== null && 'kind' in message
      ? String((message as { kind: unknown }).kind)
      : 'unknown';
    this.postedKinds.push(kind);
    // Deliver asynchronously on a macrotask turn so all K bands are posted before replies arrive.
    queueMicrotask(() => {
      if (this.#terminated) return;
      this.#handle(message, (reply) => {
        if (this.#terminated) return;
        for (const fn of [...(this.#listeners.get('message') ?? [])]) fn({ data: reply });
      });
    });
  }

  terminate(): void {
    this.#terminated = true;
  }
}

function bandOkReply(
  identity: WholeLayerFilterJobIdentity,
  stage: number,
  bandIndex: number,
  width: number,
  height: number,
  fillByte = 0,
): WholeLayerFilterWorkerResponse {
  const bytes = new Uint8ClampedArray(width * height * 4);
  bytes.fill(fillByte);
  return { kind: 'band-ok', identity, stage, bandIndex, width, height, pixels: bytes.buffer };
}

function diffStats(a: Uint8ClampedArray, b: Uint8ClampedArray): { diffs: number; maxDiff: number; firstIdx: number } {
  let diffs = 0;
  let maxDiff = 0;
  let firstIdx = -1;
  const len = Math.min(a.length, b.length);
  for (let i = 0; i < len; i += 1) {
    const d = Math.abs(a[i]! - b[i]!);
    if (d !== 0) {
      diffs += 1;
      if (d > maxDiff) maxDiff = d;
      if (firstIdx < 0) firstIdx = i;
    }
  }
  return { diffs, maxDiff, firstIdx };
}

describe('band pool sizing & planning', () => {
  it('sizes the pool to min(8, hardwareConcurrency - 2) clamped to [1, 8]', () => {
    expect(resolveBandPoolSize(1)).toBe(1);
    expect(resolveBandPoolSize(2)).toBe(1);
    expect(resolveBandPoolSize(3)).toBe(1);
    expect(resolveBandPoolSize(4)).toBe(2);
    expect(resolveBandPoolSize(6)).toBe(4);
    expect(resolveBandPoolSize(8)).toBe(6);
    expect(resolveBandPoolSize(10)).toBe(8);
    expect(resolveBandPoolSize(16)).toBe(WHOLE_LAYER_BAND_MAX_WORKERS);
    expect(resolveBandPoolSize(Number.NaN)).toBe(1);
  });

  it('partitions heights cleanly with exact halos and zero row gaps', () => {
    const bands = planFilterBands(719, 6, 7);
    expect(bands).toHaveLength(6);
    let expectedRow = 0;
    for (const band of bands) {
      expect(band.rowStart).toBe(expectedRow);
      expect(band.srcRowStart).toBe(Math.max(0, band.rowStart - 7));
      expect(band.trimTop).toBe(band.rowStart - band.srcRowStart);
      expect(band.srcRowStart + band.srcRowCount).toBe(Math.min(719, band.rowStart + band.rowCount + 7));
      expectedRow += band.rowCount;
    }
    expect(expectedRow).toBe(719);
  });

  it('plans resample bands whose source ranges cover every bilinear neighbor', () => {
    for (const [srcH, dstH, k] of [[4000, 1067, 8], [1067, 4000, 8], [933, 400, 6], [400, 933, 6]]) {
      const bands = planResampleBands(srcH, dstH, k);
      const scaleY = srcH / dstH;
      let covered = 0;
      for (const band of bands) {
        expect(band.dstRowStart).toBe(covered);
        expect(band.srcRowStart).toBeGreaterThanOrEqual(0);
        expect(band.srcRowStart + band.srcRowCount).toBeLessThanOrEqual(srcH);
        for (let y = band.dstRowStart; y < band.dstRowStart + band.dstRowCount; y += 1) {
          const sy = Math.min(srcH - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
          const y0 = Math.floor(sy);
          const y1 = Math.min(srcH - 1, y0 + 1);
          expect(y0).toBeGreaterThanOrEqual(band.srcRowStart);
          expect(y1).toBeLessThan(band.srcRowStart + band.srcRowCount);
        }
        covered += band.dstRowCount;
      }
      expect(covered).toBe(dstH);
    }
  });

  it('keeps LOCAL_BAND_FILTERS workingEdge constants synced with WHOLE_LAYER_FILTERS', () => {
    const registry = WHOLE_LAYER_FILTERS as Record<string, { workingEdge?: number }>;
    expect(Object.keys(LOCAL_BAND_FILTERS).sort()).toEqual([
      'denoiseImage',
      'generateNormalMap',
      'inkSketch',
      'medianDenoise',
      'oilPaintImage',
      'reducePhotoNoise',
      'surfaceBlur',
    ]);
    for (const [method, spec] of Object.entries(LOCAL_BAND_FILTERS)) {
      if (method === PHOTO_NOISE_METHOD) {
        // Full size on both sides: a cap here is what made large photos blurry.
        expect([spec.workingEdge, PHOTO_NOISE_FILTER.workingEdge]).toEqual([undefined, undefined]);
        continue;
      }
      expect(registry[method], `${method} must exist in WHOLE_LAYER_FILTERS`).toBeDefined();
      expect(spec.workingEdge, `${method} workingEdge drift`).toBe(registry[method]!.workingEdge);
    }
  });
});

describe('WholeLayerFilterWorkerHost row-band pool routing & lifecycle', () => {
  it('stays single-worker at or below 500K pixels and splits above 500K pixels for local filters', async () => {
    FakeBandWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
      hardwareConcurrency: 6, // pool size 4
    });
    expect(host.maxBandWorkers).toBe(4);

    // Exactly 500,000 pixels (1000 x 500): must stay single-worker.
    const idSmall = host.nextIdentity('doc', 'layer', 1);
    const pSmall = host.run({
      identity: idSmall,
      method: 'medianDenoise',
      params: { radius: 1 },
      width: 1000,
      height: 500,
      pixels: new Uint8ClampedArray(WHOLE_LAYER_BAND_MIN_PIXELS * 4),
    });
    expect(FakeBandWorker.instances).toHaveLength(1);
    expect(FakeBandWorker.instances[0]!.posted[0]!.message.kind).toBe('run');
    FakeBandWorker.instances[0]!.deliver({
      kind: 'ok',
      identity: idSmall,
      width: 1000,
      height: 500,
      pixels: new ArrayBuffer(1000 * 500 * 4),
    });
    await expect(pSmall).resolves.toMatchObject({ kind: 'ok', width: 1000, height: 500 });

    // Above 500,000 pixels (1000 x 501): lazily spawns 3 more workers (4 total) and reuses worker 0.
    const idBig = host.nextIdentity('doc', 'layer', 2);
    const pBig = host.run({
      identity: idBig,
      method: 'medianDenoise',
      params: { radius: 1 },
      width: 1000,
      height: 501,
      pixels: new Uint8ClampedArray(1000 * 501 * 4),
    });
    expect(FakeBandWorker.instances).toHaveLength(4);
    for (let i = 0; i < 4; i += 1) {
      const worker = FakeBandWorker.instances[i]!;
      const post = worker.posted[worker.posted.length - 1]!;
      expect(post.message.kind).toBe('run-band');
      expect(post.message.bandIndex).toBe(i);
      expect(post.transfer).toEqual([post.message.pixels]);
      worker.deliver(bandOkReply(idBig, 0, i, 1000, post.message.keepHeight as number, i + 10));
    }
    const bigOutcome = await pBig;
    expect(bigOutcome.kind).toBe('ok');
    if (bigOutcome.kind === 'ok') {
      expect(bigOutcome.data[0]).toBe(10);
      expect(bigOutcome.data[bigOutcome.data.length - 1]).toBe(13);
    }
    for (const w of FakeBandWorker.instances) expect(w.listenerCount()).toBe(0);
    // Extra band workers terminate immediately after the banded job finishes; primary stays warm.
    expect(host.liveWorkerCount).toBe(1);
    expect(FakeBandWorker.instances[0]!.terminated).toBe(0);
    for (let i = 1; i < 4; i += 1) {
      expect(FakeBandWorker.instances[i]!.terminated).toBe(1);
    }

    // Second large job reuses warm Worker 0 and spawns 3 fresh extra band workers (7 total created).
    const idReuse = host.nextIdentity('doc', 'layer', 3);
    const pReuse = host.run({
      identity: idReuse,
      method: 'inkSketch',
      params: { sigma: 1.2, k: 1.6 },
      width: 1000,
      height: 501,
      pixels: new Uint8ClampedArray(1000 * 501 * 4),
    });
    expect(FakeBandWorker.instances).toHaveLength(7);
    const activeReuseWorkers = [FakeBandWorker.instances[0]!, ...FakeBandWorker.instances.slice(4, 7)];
    for (let i = 0; i < 4; i += 1) {
      const worker = activeReuseWorkers[i]!;
      const post = worker.posted[worker.posted.length - 1]!;
      worker.deliver(bandOkReply(idReuse, 0, i, 1000, post.message.keepHeight as number));
    }
    await expect(pReuse).resolves.toMatchObject({ kind: 'ok', width: 1000, height: 501 });
    expect(host.liveWorkerCount).toBe(1);
    for (let i = 4; i < 7; i += 1) {
      expect(FakeBandWorker.instances[i]!.terminated).toBe(1);
    }
    host.dispose();
  });

  it('keeps all global-statistics filters and match-color on a single worker above 500K pixels', async () => {
    const globalMethods = Object.keys(WHOLE_LAYER_FILTERS).filter((m) => !(m in LOCAL_BAND_FILTERS));
    expect(globalMethods).toContain('retinexImage');
    expect(globalMethods).toContain('superpixelMosaic');
    expect(globalMethods).toContain('tvDenoise');
    expect(globalMethods).toContain('anisotropicSmooth');
    expect(globalMethods).toContain('equalizeImage');

    FakeBandWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
      hardwareConcurrency: 12, // pool cap 8
      minBandPixels: 100, // low threshold so small buffers still prove allowlist filtering
    });

    for (const method of globalMethods) {
      const id = host.nextIdentity('doc', 'layer', 1);
      const p = host.run({
        identity: id,
        method,
        params: {},
        width: 20,
        height: 20,
        pixels: new Uint8ClampedArray(20 * 20 * 4),
      });
      expect(FakeBandWorker.instances, `${method} must use 1 worker`).toHaveLength(1);
      const lastPost = FakeBandWorker.instances[0]!.posted.at(-1)!;
      expect(lastPost.message.kind).toBe('run');
      FakeBandWorker.instances[0]!.deliver({
        kind: 'ok',
        identity: id,
        width: 20,
        height: 20,
        pixels: new ArrayBuffer(20 * 20 * 4),
      });
      await expect(p).resolves.toMatchObject({ kind: 'ok' });
    }

    // Match Color also stays on 1 worker.
    const mcId = host.nextIdentity('doc', 'layer', 2);
    const pMc = host.runMatchColor({
      identity: mcId,
      width: 20,
      height: 20,
      pixels: new Uint8ClampedArray(20 * 20 * 4),
      referenceWidth: 20,
      referenceHeight: 20,
      referencePixels: new Uint8ClampedArray(20 * 20 * 4),
    });
    expect(FakeBandWorker.instances).toHaveLength(1);
    FakeBandWorker.instances[0]!.deliver({
      kind: 'ok',
      identity: mcId,
      width: 20,
      height: 20,
      pixels: new ArrayBuffer(20 * 20 * 4),
    });
    await expect(pMc).resolves.toMatchObject({ kind: 'ok' });
  });

  it('falls back to single-worker on extreme aspect ratios or when extra workers fail to construct', async () => {
    // Extreme aspect ratio: height = 10, halo = 15 (inkSketch sigma=5) -> cannot split usefully.
    FakeBandWorker.instances = [];
    const host1 = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
      hardwareConcurrency: 10,
      minBandPixels: 100,
    });
    const id1 = host1.nextIdentity('doc', 'layer', 1);
    const p1 = host1.run({
      identity: id1,
      method: 'inkSketch',
      params: { sigma: 5, k: 3 },
      width: 100,
      height: 10,
      pixels: new Uint8ClampedArray(100 * 10 * 4),
    });
    expect(FakeBandWorker.instances).toHaveLength(1);
    expect(FakeBandWorker.instances[0]!.posted[0]!.message.kind).toBe('run');
    FakeBandWorker.instances[0]!.deliver({
      kind: 'ok',
      identity: id1,
      width: 100,
      height: 10,
      pixels: new ArrayBuffer(100 * 10 * 4),
    });
    await expect(p1).resolves.toMatchObject({ kind: 'ok' });

    // Auxiliary worker #1 throws on construction -> falls back to worker #0 single-worker run.
    FakeBandWorker.instances = [];
    let calls = 0;
    const host2 = new WholeLayerFilterWorkerHost(() => {
      calls += 1;
      if (calls > 1) throw new Error('worker quota exceeded');
      return new FakeBandWorker() as unknown as Worker;
    }, { hardwareConcurrency: 8, minBandPixels: 100 });
    const id2 = host2.nextIdentity('doc', 'layer', 1);
    const p2 = host2.run({
      identity: id2,
      method: 'medianDenoise',
      params: { radius: 1 },
      width: 40,
      height: 40,
      pixels: new Uint8ClampedArray(40 * 40 * 4),
    });
    expect(FakeBandWorker.instances).toHaveLength(1);
    expect(FakeBandWorker.instances[0]!.posted[0]!.message.kind).toBe('run');
    FakeBandWorker.instances[0]!.deliver({
      kind: 'ok',
      identity: id2,
      width: 40,
      height: 40,
      pixels: new ArrayBuffer(40 * 40 * 4),
    });
    await expect(p2).resolves.toMatchObject({ kind: 'ok' });
  });

  it('cancels and terminates ALL workers in the pool, drops late replies, and prevents A->B->A revival', async () => {
    FakeBandWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
      hardwareConcurrency: 6, // 4 workers
      minBandPixels: 100,
    });
    const firstId = host.nextIdentity('doc-a', 'layer-1', 4);
    const firstPromise = host.run({
      identity: firstId,
      method: 'medianDenoise',
      params: { radius: 1 },
      width: 40,
      height: 40,
      pixels: new Uint8ClampedArray(40 * 40 * 4),
    });
    const firstPool = [...FakeBandWorker.instances];
    expect(firstPool).toHaveLength(4);

    // Deliver band 0, then cancel mid-flight.
    const keep0 = firstPool[0]!.posted[0]!.message.keepHeight as number;
    firstPool[0]!.deliver(bandOkReply(firstId, 0, 0, 40, keep0));
    host.cancel('Cancelled by user.');

    await expect(firstPromise).resolves.toEqual({ kind: 'cancelled', reason: 'Cancelled by user.' });
    for (const w of firstPool) {
      expect(w.terminated).toBe(1);
      expect(w.listenerCount()).toBe(0);
    }

    // A->B->A: same doc/layer/revision on fresh pool; late replies from old pool are ignored.
    const secondId = host.nextIdentity('doc-a', 'layer-1', 4);
    expect(secondId.generation).not.toBe(firstId.generation);
    const secondPromise = host.run({
      identity: secondId,
      method: 'medianDenoise',
      params: { radius: 1 },
      width: 40,
      height: 40,
      pixels: new Uint8ClampedArray(40 * 40 * 4),
    });
    const secondPool = FakeBandWorker.instances.slice(4);
    expect(secondPool).toHaveLength(4);

    // Stale generation, wrong stage, out-of-range bandIndex, duplicate band 0.
    firstPool[1]!.deliver(bandOkReply(firstId, 0, 1, 40, 10));
    secondPool[0]!.deliver(bandOkReply({ ...secondId, generation: firstId.generation }, 0, 0, 40, 10));
    secondPool[0]!.deliver(bandOkReply(secondId, 9, 0, 40, 10));
    secondPool[0]!.deliver(bandOkReply(secondId, 0, 99, 40, 10));

    const keepSecond0 = secondPool[0]!.posted[0]!.message.keepHeight as number;
    secondPool[0]!.deliver(bandOkReply(secondId, 0, 0, 40, keepSecond0));
    // Duplicate band 0 must not decrement remaining twice.
    secondPool[0]!.deliver(bandOkReply(secondId, 0, 0, 40, keepSecond0));

    const raced = await Promise.race([secondPromise, Promise.resolve('still-pending' as const)]);
    expect(raced).toBe('still-pending');

    for (let i = 1; i < 4; i += 1) {
      const keep = secondPool[i]!.posted[0]!.message.keepHeight as number;
      secondPool[i]!.deliver(bandOkReply(secondId, 0, i, 40, keep));
    }
    await expect(secondPromise).resolves.toMatchObject({ kind: 'ok', width: 40, height: 40 });
    for (const w of secondPool) expect(w.listenerCount()).toBe(0);
  });

  it('terminates all pool workers and bumps generation on mid-flight error, closed failure, or bad band bytes', async () => {
    const cases: { name: string; trigger: (workers: FakeBandWorker[], id: WholeLayerFilterJobIdentity) => void; expectedReason: string }[] = [
      {
        name: 'worker error event',
        trigger: (workers) => { workers[2]!.raise(); },
        expectedReason: PIXEL_EDIT_FAILURE_COPY.failed,
      },
      {
        name: 'closed kernel-threw reply',
        trigger: (workers, id) => { workers[1]!.deliver({ kind: 'failed', identity: id, reason: 'kernel-threw' }); },
        expectedReason: PIXEL_EDIT_FAILURE_COPY.failed,
      },
      {
        name: 'bad band byteLength',
        trigger: (workers, id) => {
          workers[3]!.deliver({ kind: 'band-ok', identity: id, stage: 0, bandIndex: 3, width: 40, height: 10, pixels: new ArrayBuffer(4) });
        },
        expectedReason: PIXEL_EDIT_FAILURE_COPY.failed,
      },
    ];

    for (const c of cases) {
      FakeBandWorker.instances = [];
      const host = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
        hardwareConcurrency: 6, // 4 workers
        minBandPixels: 100,
      });
      const genBefore = host.generation;
      const id = host.nextIdentity('doc', 'layer', 1);
      const p = host.run({
        identity: id,
        method: 'medianDenoise',
        params: { radius: 1 },
        width: 40,
        height: 40,
        pixels: new Uint8ClampedArray(40 * 40 * 4),
      });
      c.trigger(FakeBandWorker.instances, id);
      await expect(p, c.name).resolves.toEqual({ kind: 'failed', reason: c.expectedReason });
      expect(host.generation, c.name).not.toBe(genBefore);
      expect(host.busy, c.name).toBe(false);
      for (const w of FakeBandWorker.instances) {
        expect(w.terminated, c.name).toBe(1);
        expect(w.listenerCount(), c.name).toBe(0);
      }
    }
  });

  it('honours AbortSignal across all pool workers', async () => {
    FakeBandWorker.instances = [];
    const host = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
      hardwareConcurrency: 6,
      minBandPixels: 100,
    });
    const controller = new AbortController();
    const id = host.nextIdentity('doc', 'layer', 1);
    const p = host.run({
      identity: id,
      method: 'medianDenoise',
      params: { radius: 1 },
      width: 40,
      height: 40,
      pixels: new Uint8ClampedArray(40 * 40 * 4),
    }, controller.signal);

    controller.abort();
    await expect(p).resolves.toMatchObject({ kind: 'cancelled' });
    expect(FakeBandWorker.instances).toHaveLength(4);
    for (const w of FakeBandWorker.instances) {
      expect(w.terminated).toBe(1);
      expect(w.listenerCount()).toBe(0);
    }
  });

  it('cancels or fails cleanly mid-stage-2 of a 3-stage resampled selection run without reviving late replies', async () => {
    for (const mode of ['cancel', 'error'] as const) {
      FakeBandWorker.instances = [];
      const host = new WholeLayerFilterWorkerHost(() => new FakeBandWorker() as unknown as Worker, {
        hardwareConcurrency: 6, // 4 workers
        minBandPixels: 100,
      });
      const id = host.nextIdentity('doc-resample', 'layer-1', 1);
      const width = 1700;
      const height = 400;
      const coverage = { rect: { x: 100, y: 20, w: 1200, h: 360 }, bytes: null };
      const p = host.run({
        identity: id,
        method: 'surfaceBlur',
        params: { radius: 2, rangeSigma: 30 },
        width,
        height,
        pixels: new Uint8ClampedArray(width * height * 4),
        coverage,
      });

      const pool = [...FakeBandWorker.instances];
      expect(pool).toHaveLength(4);

      // Complete stage 0 (downsample) and stage 1 (filter).
      for (let i = 0; i < pool.length; i += 1) {
        const msg = pool[i]!.posted[0]!.message;
        expect(msg.kind).toBe('resample-band');
        pool[i]!.deliver(bandOkReply(id, 0, i, msg.dstWidth as number, msg.dstRowCount as number));
      }
      for (let i = 0; i < pool.length; i += 1) {
        const msg = pool[i]!.posted[1]!.message;
        expect(msg.kind).toBe('run-band');
        pool[i]!.deliver(bandOkReply(id, 1, i, msg.width as number, msg.keepHeight as number));
      }

      // Stage 2 (upsample + worker-side coverage merge): deliver band 0, then abort or fail on band 1.
      const stage2Band0 = pool[0]!.posted[2]!.message;
      expect(stage2Band0.kind).toBe('resample-band');
      expect(stage2Band0.coverage).toBeDefined();
      pool[0]!.deliver(bandOkReply(id, 2, 0, stage2Band0.dstWidth as number, stage2Band0.dstRowCount as number));

      const genBefore = host.generation;
      if (mode === 'cancel') {
        host.cancel('Cancelled during final upsample.');
        await expect(p).resolves.toEqual({ kind: 'cancelled', reason: 'Cancelled during final upsample.' });
      } else {
        pool[1]!.deliver({ kind: 'failed', identity: id, reason: 'kernel-threw' });
        await expect(p).resolves.toEqual({ kind: 'failed', reason: PIXEL_EDIT_FAILURE_COPY.failed });
      }

      expect(host.generation).not.toBe(genBefore);
      expect(host.busy).toBe(false);
      expect(host.liveWorkerCount).toBe(0);
      for (const w of pool) {
        expect(w.terminated).toBe(1);
        expect(w.listenerCount()).toBe(0);
      }

      // Late replies from the remaining stage-2 bands must be ignored silently.
      for (let i = 1; i < pool.length; i += 1) {
        const msg = pool[i]!.posted[2]!.message;
        pool[i]!.deliver(bandOkReply(id, 2, i, msg.dstWidth as number, msg.dstRowCount as number));
      }
      expect(host.busy).toBe(false);
      expect(host.liveWorkerCount).toBe(0);
    }
  });
});

describe('bit-identical 1-worker vs K-worker parity through real worker entry', () => {
  it('matches 1-worker output bit-for-bit across all 5 local filters (WASM and JS paths, non-divisible heights, alpha-0, workingEdge)', async () => {
    const workerEnv = await loadRealWorkerHandler();
    try {
      const runWithPool = async (
        hardwareConcurrency: number,
        method: string,
        params: Record<string, boolean | number | string>,
        width: number,
        height: number,
        pixels: Uint8ClampedArray,
        minBandPixels = 100,
      ) => {
        const workers: InProcessRealWorker[] = [];
        const host = new WholeLayerFilterWorkerHost(
          () => {
            const w = new InProcessRealWorker(workerEnv.dispatch);
            workers.push(w);
            return w as unknown as Worker;
          },
          { hardwareConcurrency, minBandPixels },
        );
        const id = host.nextIdentity('doc-parity', 'layer-1', 1);
        const outcome = await host.run({
          identity: id,
          method,
          params,
          width,
          height,
          pixels: pixels.slice(),
        });
        host.dispose();
        return { outcome, workers };
      };

    const cases: {
      label: string;
      method: string;
      params: Record<string, boolean | number | string>;
      width: number;
      height: number;
      alphaMode: 'opaque' | 'mixed' | 'top-only-alpha0' | 'high-contrast-then-flat';
      wasm: boolean;
      expectResample: boolean;
    }[] = [
      {
        label: 'surfaceBlur default (within cap, WASM, mixed alpha)',
        method: 'surfaceBlur',
        params: { radius: 4, rangeSigma: 30 },
        width: 223,
        height: 197,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'surfaceBlur max radius=6 (JS fallback)',
        method: 'surfaceBlur',
        params: { radius: 6, rangeSigma: 45 },
        width: 113,
        height: 149,
        alphaMode: 'mixed',
        wasm: false,
        expectResample: false,
      },
      {
        label: 'oilPaintImage default (within cap, WASM, mixed alpha)',
        method: 'oilPaintImage',
        params: { radius: 6, tensorRadius: 2, anisotropy: 2 },
        width: 193,
        height: 181,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'oilPaintImage max params on high-contrast-then-flat raster (WASM)',
        method: 'oilPaintImage',
        params: { radius: 8, tensorRadius: 6, anisotropy: 6 },
        width: 179,
        height: 211,
        alphaMode: 'high-contrast-then-flat',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'oilPaintImage JS fallback',
        method: 'oilPaintImage',
        params: { radius: 4, tensorRadius: 3, anisotropy: 2.5 },
        width: 97,
        height: 131,
        alphaMode: 'mixed',
        wasm: false,
        expectResample: false,
      },
      {
        label: 'denoiseImage default (within cap, WASM, mixed alpha)',
        method: 'denoiseImage',
        params: { patchRadius: 2, searchRadius: 5, h: 32 },
        width: 157,
        height: 173,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'denoiseImage max searchRadius=6 (JS fallback)',
        method: 'denoiseImage',
        params: { patchRadius: 2, searchRadius: 6, h: 24 },
        width: 79,
        height: 127,
        alphaMode: 'mixed',
        wasm: false,
        expectResample: false,
      },
      {
        label: 'inkSketch default with alpha-0 restricted to top band only (WASM)',
        method: 'inkSketch',
        params: { sigma: 1.2, k: 1.6, sharpen: 18, epsilon: 0.5, phi: 12 },
        width: 191,
        height: 199,
        alphaMode: 'top-only-alpha0',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'inkSketch max sigma=5 k=3 with mixed alpha (JS fallback)',
        method: 'inkSketch',
        params: { sigma: 5, k: 3, sharpen: 40, epsilon: 0.5, phi: 50 },
        width: 120,
        height: 280,
        alphaMode: 'top-only-alpha0',
        wasm: false,
        expectResample: false,
      },
      {
        label: 'medianDenoise r=1 (WASM, mixed alpha)',
        method: 'medianDenoise',
        params: { radius: 1 },
        width: 211,
        height: 193,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'medianDenoise r=2 (JS path, mixed alpha)',
        method: 'medianDenoise',
        params: { radius: 2 },
        width: 173,
        height: 167,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'generateNormalMap (non-divisible height, mixed alpha with alpha-0 holes)',
        method: 'generateNormalMap',
        params: { strength: 2.5 },
        width: 197,
        height: 181,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'generateNormalMap (top-only alpha-0 holes, strength=5)',
        method: 'generateNormalMap',
        params: { strength: 5 },
        width: 163,
        height: 211,
        alphaMode: 'top-only-alpha0',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'denoiseImage at 1200x800 stays at full size (WASM, mixed alpha)',
        method: 'denoiseImage',
        params: { patchRadius: 1, searchRadius: 2, h: 28 },
        width: 1200,
        height: 800,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: false,
      },
      {
        label: 'denoiseImage from a saved recipe, above workingEdge (1200x800 > 1024, 3-stage parallel resample+filter+resample)',
        method: 'denoiseImage',
        params: { patchRadius: 1, searchRadius: 2, h: 28, savedKernel: 1 },
        width: 1200,
        height: 800,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: true,
      },
      {
        label: 'oilPaintImage above workingEdge (1350x900 > 1200, 3-stage parallel resample+filter+resample)',
        method: 'oilPaintImage',
        params: { radius: 3, tensorRadius: 2, anisotropy: 2 },
        width: 1350,
        height: 900,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: true,
      },
      {
        label: 'surfaceBlur above workingEdge (1700x400 > 1600, 3-stage parallel resample+filter+resample)',
        method: 'surfaceBlur',
        params: { radius: 2, rangeSigma: 30 },
        width: 1700,
        height: 400,
        alphaMode: 'mixed',
        wasm: true,
        expectResample: true,
      },
    ];

      for (let idx = 0; idx < cases.length; idx += 1) {
        const c = cases[idx]!;
        workerEnv.setWasmEnabled(c.wasm);
        const src = makeSyntheticRaster(c.width, c.height, 1009 + idx * 37, c.alphaMode);

        // 1-worker reference (`hardwareConcurrency: 3` -> pool size 1 -> single-worker `kind: 'run'`).
        const single = await runWithPool(3, c.method, c.params, c.width, c.height, src, 100);
        expect(single.workers).toHaveLength(1);
        expect(single.workers[0]!.postedKinds).toEqual(['run']);
        expect(single.outcome.kind, `${c.label} single`).toBe('ok');

        // K-worker banded run (`hardwareConcurrency: 8` -> up to 6 workers).
        const banded = await runWithPool(8, c.method, c.params, c.width, c.height, src, 100);
        expect(banded.workers.length, `${c.label} spawned >1 worker`).toBeGreaterThan(1);
        if (c.expectResample) {
          expect(banded.workers[0]!.postedKinds).toEqual(['resample-band', 'run-band', 'resample-band']);
        } else if (c.method === 'denoiseImage' && c.params.savedKernel === undefined) {
          expect(banded.workers[0]!.postedKinds).toEqual(['measure-noise', 'run-band']);
        } else {
          expect(banded.workers[0]!.postedKinds).toEqual(['run-band']);
        }
        expect(banded.outcome.kind, `${c.label} banded`).toBe('ok');

        if (single.outcome.kind === 'ok' && banded.outcome.kind === 'ok') {
          const stats = diffStats(single.outcome.data, banded.outcome.data);
          expect(stats, c.label).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
        }
      }
    } finally {
      workerEnv.cleanup();
    }
  }, 30_000);

  it('worker-side mergeInsideSelection matches main-thread merge bit-for-bit across solid and feathered selections (single, banded, and resampled)', async () => {
    const workerEnv = await loadRealWorkerHandler();
    try {
      workerEnv.setWasmEnabled(true);
      const runReal = async (
        hardwareConcurrency: number,
        method: string,
        params: Record<string, boolean | number | string>,
        width: number,
        height: number,
        pixels: Uint8ClampedArray,
        coverage?: { readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }; readonly bytes: Uint8Array | null },
      ) => {
        const host = new WholeLayerFilterWorkerHost(
          () => new InProcessRealWorker(workerEnv.dispatch) as unknown as Worker,
          { hardwareConcurrency, minBandPixels: 100 },
        );
        const outcome = await host.run({
          identity: host.nextIdentity('doc-sel', 'layer-1', 1),
          method,
          params,
          width,
          height,
          pixels: pixels.slice(),
          coverage,
        });
        host.dispose();
        return outcome;
      };

      const makeFeatheredMask = (w: number, h: number): Uint8Array => {
        const mask = new Uint8Array(w * h);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            const edge = Math.min(x, y, w - 1 - x, h - 1 - y);
            mask[y * w + x] = edge === 0 ? 0 : edge < 5 ? edge * 51 : 255;
          }
        }
        return mask;
      };

      const cases = [
        {
          label: 'denoiseImage (measure-noise + banded, partial rows)',
          method: 'denoiseImage',
          params: { patchRadius: 1, searchRadius: 2, h: 28 },
          width: 193,
          height: 179,
          rect: { x: 25, y: 40, w: 120, h: 85 },
        },
        {
          label: 'medianDenoise (banded, narrow subset of bands)',
          method: 'medianDenoise',
          params: { radius: 1 },
          width: 180,
          height: 180,
          rect: { x: 20, y: 10, w: 80, h: 25 },
        },
        {
          label: 'surfaceBlur above workingEdge (3-stage resampled banded)',
          method: 'surfaceBlur',
          params: { radius: 2, rangeSigma: 30 },
          width: 1700,
          height: 360,
          rect: { x: 250, y: 60, w: 900, h: 200 },
        },
      ] as const;

      for (let i = 0; i < cases.length; i += 1) {
        const c = cases[i]!;
        const src = makeSyntheticRaster(c.width, c.height, 4001 + i * 29, 'mixed');
        const wholeRef = await runReal(3, c.method, c.params, c.width, c.height, src);
        expect(wholeRef.kind, `${c.label} whole ref`).toBe('ok');
        if (wholeRef.kind !== 'ok') continue;

        for (const kind of ['solid', 'feathered'] as const) {
          const maskBytes = kind === 'feathered' ? makeFeatheredMask(c.rect.w, c.rect.h) : null;
          const coverage = { rect: c.rect, bytes: maskBytes };
          const expected = mergeInsideSelection(src.slice(), wholeRef.data, c.width, coverage);

          const singleOut = await runReal(3, c.method, c.params, c.width, c.height, src, coverage);
          const bandedOut = await runReal(8, c.method, c.params, c.width, c.height, src, coverage);

          expect(singleOut.kind, `${c.label} (${kind}) single`).toBe('ok');
          expect(bandedOut.kind, `${c.label} (${kind}) banded`).toBe('ok');
          if (singleOut.kind === 'ok') {
            expect(diffStats(singleOut.data, expected), `${c.label} (${kind}) single parity`)
              .toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
          }
          if (bandedOut.kind === 'ok') {
            expect(diffStats(bandedOut.data, expected), `${c.label} (${kind}) banded parity`)
              .toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
          }
          // Caller mask buffer must remain intact across both runs.
          if (maskBytes) expect(maskBytes.byteLength).toBe(c.rect.w * c.rect.h);
        }
      }
    } finally {
      workerEnv.cleanup();
    }
  }, 30_000);

  it('matches the direct main-thread kernel path pixel-identically over several filters and odd sizes (whole and feathered selection)', async () => {
    const workerEnv = await loadRealWorkerHandler();
    try {
      workerEnv.setWasmEnabled(true);
      const runHost = async (
        hardwareConcurrency: number,
        method: string,
        params: Record<string, boolean | number | string>,
        width: number,
        height: number,
        pixels: Uint8ClampedArray,
        coverage?: { readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number }; readonly bytes: Uint8Array | null },
      ) => {
        const host = new WholeLayerFilterWorkerHost(
          () => new InProcessRealWorker(workerEnv.dispatch) as unknown as Worker,
          { hardwareConcurrency, minBandPixels: 100 },
        );
        const outcome = await host.run({
          identity: host.nextIdentity('doc-main-parity', 'layer-1', 1),
          method,
          params,
          width,
          height,
          pixels: pixels.slice(),
          coverage,
        });
        host.dispose();
        return outcome;
      };

      const makeFeatheredMask = (w: number, h: number): Uint8Array => {
        const mask = new Uint8Array(w * h);
        for (let y = 0; y < h; y += 1) {
          for (let x = 0; x < w; x += 1) {
            mask[y * w + x] = ((x * 17 + y * 31) % 256);
          }
        }
        return mask;
      };

      const cases: readonly {
        readonly method: keyof typeof WHOLE_LAYER_FILTERS;
        readonly params: Record<string, boolean | number | string>;
        readonly width: number;
        readonly height: number;
        readonly rect: { readonly x: number; readonly y: number; readonly w: number; readonly h: number };
      }[] = [
        { method: 'denoiseImage', params: { patchRadius: 1, searchRadius: 2, h: 28 }, width: 157, height: 113, rect: { x: 13, y: 17, w: 97, h: 71 } },
        { method: 'surfaceBlur', params: { radius: 3, rangeSigma: 30 }, width: 173, height: 131, rect: { x: 19, y: 23, w: 103, h: 79 } },
        { method: 'medianDenoise', params: { radius: 1 }, width: 139, height: 127, rect: { x: 11, y: 9, w: 83, h: 67 } },
        { method: 'generateNormalMap', params: { strength: 2.5 }, width: 163, height: 149, rect: { x: 21, y: 29, w: 91, h: 83 } },
        { method: 'inkSketch', params: { sigma: 1.2, k: 1.6, sharpen: 18, epsilon: 0.5, phi: 12 }, width: 149, height: 113, rect: { x: 15, y: 11, w: 89, h: 61 } },
        { method: 'halftoneImage', params: { cellSize: 6 }, width: 127, height: 97, rect: { x: 9, y: 13, w: 73, h: 53 } },
        { method: 'lowPolyImage', params: { cellSize: 24, jitter: 0.5, edgePoints: 1, seed: 3 }, width: 131, height: 103, rect: { x: 17, y: 15, w: 79, h: 59 } },
      ];

      for (let idx = 0; idx < cases.length; idx += 1) {
        const c = cases[idx]!;
        const src = makeSyntheticRaster(c.width, c.height, 7001 + idx * 41, 'mixed');

        // Direct main-thread reference execution (no worker host, no worker protocol).
        const directWhole = c.method === 'denoiseImage'
          ? applyWholeLayerFilter(
              PHOTO_NOISE_FILTER,
              { width: c.width, height: c.height, data: src.slice() },
              {
                ...c.params,
                noise: encodeNoiseProfile(measurePhotoNoise({ width: c.width, height: c.height, data: src })),
              },
            ).data
          : applyWholeLayerFilter(
              WHOLE_LAYER_FILTERS[c.method],
              { width: c.width, height: c.height, data: src.slice() },
              c.params,
            ).data;

        const mask = makeFeatheredMask(c.rect.w, c.rect.h);
        const coverage = { rect: c.rect, bytes: mask };
        const directFeathered = mergeInsideSelection(src.slice(), directWhole, c.width, coverage);

        for (const hc of [3, 8] as const) {
          const wholeOut = await runHost(hc, c.method, c.params, c.width, c.height, src);
          expect(wholeOut.kind, `${c.method} hc=${hc} whole`).toBe('ok');
          if (wholeOut.kind === 'ok') {
            expect(diffStats(wholeOut.data, directWhole), `${c.method} hc=${hc} whole vs main`)
              .toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
          }

          const selOut = await runHost(hc, c.method, c.params, c.width, c.height, src, coverage);
          expect(selOut.kind, `${c.method} hc=${hc} feathered`).toBe('ok');
          if (selOut.kind === 'ok') {
            expect(diffStats(selOut.data, directFeathered), `${c.method} hc=${hc} feathered vs main`)
              .toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
          }
        }
      }
    } finally {
      workerEnv.cleanup();
    }
  }, 30_000);
});

describe('whole-layer worker WASM preload on run-band (including medianDenoise)', () => {
  it('awaits loadFiltersWasm once on first run-band for medianDenoise and reaches WASM', async () => {
    const scope = globalThis as unknown as Record<string, unknown>;
    const origAdd = scope.addEventListener;
    const origPost = scope.postMessage;
    const posted: { message: Record<string, unknown>; transfer: readonly Transferable[] }[] = [];
    let deliver: (data: unknown) => void = () => { throw new Error('no listener'); };
    scope.addEventListener = (type: string, listener: (event: unknown) => void) => {
      if (type === 'message') deliver = (data: unknown) => { listener({ data }); };
    };
    scope.postMessage = (message: unknown, transfer: readonly Transferable[] = []) => {
      posted.push({ message: message as Record<string, unknown>, transfer });
    };

    try {
      vi.resetModules();
      const wasm = await import('@/lib/pixelOps/filtersWasm');
      let loads = 0;
      wasm.resetFiltersWasmForTests(async () => {
        loads += 1;
        await new Promise((r) => setTimeout(r, 5));
        return WASM_BYTES;
      });
      await import('./wholeLayerFilter.worker');

      const pixels = makeSyntheticRaster(32, 24, 77, 'mixed');
      deliver({
        kind: 'run-band',
        identity: { requestId: 1, generation: 0, documentId: 'doc', layerId: 'layer', revision: 1 },
        stage: 0,
        bandIndex: 0,
        method: 'medianDenoise',
        params: { radius: 1 },
        width: 32,
        height: 24,
        trimTop: 1,
        keepHeight: 22,
        pixels: pixels.slice().buffer,
      });

      for (let i = 0; i < 20 && posted.length === 0; i += 1) {
        await new Promise((r) => setTimeout(r, 5));
      }

      expect(loads).toBe(1);
      expect(wasm.filtersWasmCallCount()).toBe(1);
      expect(posted).toHaveLength(1);
      expect(posted[0]!.message.kind).toBe('band-ok');
      expect(posted[0]!.message.height).toBe(22);
      expect((posted[0]!.message.pixels as ArrayBuffer).byteLength).toBe(32 * 22 * 4);
    } finally {
      if (origAdd === undefined) delete scope.addEventListener; else scope.addEventListener = origAdd;
      if (origPost === undefined) delete scope.postMessage; else scope.postMessage = origPost;
    }
  });
});
