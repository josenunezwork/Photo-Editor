
import { describe, expect, it, vi } from 'vitest';

import { PIXEL_EDIT_FAILURE_COPY } from '@/ui/canvas/pixelEditFailureCopy';
import { PHOTO_MEND_METHOD } from '@/lib/photoBlurShape';
import { encodeNoiseProfile, isGrainyPhoto, measurePhotoNoise } from '@/lib/photoNoise';
import { encodeJpegRepairPlan, measurePhotoJpegRepair } from '@/lib/pixelOps/photoJpegRepair';
import { cropPixels, loupeKernelInput, loupeResult, planLoupe } from '@/ui/dialogs/filterDialogLoupePlan';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { PHOTO_NOISE_FILTER, WHOLE_LAYER_FILTERS, workerFilterSpec } from './wholeLayerFilterRegistry';
import { applyWholeLayerFilter } from './wholeLayerFilterRun';
import {
  WholeLayerFilterWorkerHost,
} from './wholeLayerFilterWorkerHost';
import { NEWER_KERNELS } from './wholeLayerFilterWorkerProtocol';
import type {
  WholeLayerFilterJobIdentity,
  WholeLayerFilterWorkerKind,
  WholeLayerFilterWorkerResponse,
} from './wholeLayerFilterWorkerProtocol';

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
  dispatch: (kind: WholeLayerFilterWorkerKind | undefined, data: unknown, reply: (msg: unknown) => void) => void;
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
  const wholeListener = listener;
  listener = null;
  await import('./photoLayerFilter.worker');
  const photoListener = listener;
  listener = null;
  await import('./photoNoiseFilter.worker');
  const noiseListener = listener;

  if (!wholeListener || !photoListener || !noiseListener) {
    if (origAdd === undefined) delete scope.addEventListener; else scope.addEventListener = origAdd;
    if (origPost === undefined) delete scope.postMessage; else scope.postMessage = origPost;
    throw new Error('filter worker did not register a message listener');
  }
  return {
    dispatch: (kind: WholeLayerFilterWorkerKind | undefined, data: unknown, reply: (msg: unknown) => void) => {
      replyQueue.push(reply);
      const target = kind === 'noise' ? noiseListener : kind === 'photo' ? photoListener : wholeListener;
      target({ data });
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

describe('WholeLayerFilterWorkerHost row-band pool routing & lifecycle', () => {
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
          (kind) => {
            const w = new InProcessRealWorker((data, reply) => workerEnv.dispatch(kind, data, reply));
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
          (kind) => new InProcessRealWorker((data, reply) => workerEnv.dispatch(kind, data, reply)) as unknown as Worker,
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
          (kind) => new InProcessRealWorker((data, reply) => workerEnv.dispatch(kind, data, reply)) as unknown as Worker,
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
              workerFilterSpec(NEWER_KERNELS[c.method] ?? c.method)!,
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

  it('matches 1-worker vs K-worker bit-for-bit on a JPEG-blocked raster (with blocked top + quiet bottom, ringing, and chroma bleed)', async () => {
    const workerEnv = await loadRealWorkerHandler();
    try {
      workerEnv.setWasmEnabled(true);
      const width = 160;
      const height = 320;
      const src = new Uint8ClampedArray(width * height * 4);
      for (let y = 0; y < height; y += 1) {
        const by = y >> 3;
        for (let x = 0; x < width; x += 1) {
          const bx = x >> 3;
          const i = (y * width + x) * 4;
          const quietBottom = y >= 220;
          const block = quietBottom ? 0 : ((bx * 7 + by * 11 + ((bx * by + bx) % 5) * 5) % 19);
          const strongEdge = !quietBottom && x >= 72 && x < 88 ? 70 : 0;
          const ring = !quietBottom && (x === 70 || x === 90) ? 9 : 0;
          const chromaBleed = !quietBottom && Math.abs(x - 72) <= 2 ? 32 : 0;
          src[i] = Math.min(255, 90 + block + strongEdge + ring);
          src[i + 1] = Math.min(255, 92 + block + strongEdge - Math.floor(chromaBleed / 2));
          src[i + 2] = Math.min(255, 95 + block + strongEdge + chromaBleed);
          src[i + 3] = 255;
        }
      }
      const runWithPool = async (hardwareConcurrency: number) => {
        const workers: InProcessRealWorker[] = [];
        const host = new WholeLayerFilterWorkerHost(
          (kind) => {
            const w = new InProcessRealWorker((data, reply) => workerEnv.dispatch(kind, data, reply));
            workers.push(w);
            return w as unknown as Worker;
          },
          { hardwareConcurrency, minBandPixels: 100 },
        );
        const outcome = await host.run({
          identity: host.nextIdentity('doc-jpeg-parity', 'layer-1', 1),
          method: 'denoiseImage',
          params: { patchRadius: 2, searchRadius: 5, h: 32 },
          width,
          height,
          pixels: src.slice(),
        });
        host.dispose();
        return { outcome, workers };
      };
      const single = await runWithPool(3);
      const banded = await runWithPool(8);
      expect(single.outcome.kind).toBe('ok');
      expect(banded.outcome.kind).toBe('ok');
      expect(banded.workers.length).toBeGreaterThan(1);
      if (single.outcome.kind === 'ok' && banded.outcome.kind === 'ok') {
        expect(diffStats(single.outcome.data, banded.outcome.data)).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
        // Confirm JPEG repair actually ran (seam at col 8 shrank).
        const seamBefore = Math.abs(src[(32 * width + 8) * 4]! - src[(32 * width + 7) * 4]!);
        const seamAfter = Math.abs(single.outcome.data[(32 * width + 8) * 4]! - single.outcome.data[(32 * width + 7) * 4]!);
        expect(seamAfter).toBeLessThan(seamBefore);

        // Loupe preview with whole-photo noise + jpegRepair plan matches whole-photo Apply bit-for-bit at unaligned coordinates.
        const noise = encodeNoiseProfile(measurePhotoNoise({ width, height, data: src }));
        const jpegRepair = encodeJpegRepairPlan(measurePhotoJpegRepair({ width, height, data: src }));
        expect(jpegRepair.length).toBeGreaterThan(0);
        const loupeParams = { patchRadius: 2, searchRadius: 5, h: 32, noise, jpegRepair };
        const region = { x: 43, y: 45, w: 72, h: 88 };
        const plan = planLoupe('denoiseImage', loupeParams, { width, height }, region)!;
        expect(plan.read.x % 8).toBe(0);
        expect(plan.read.y % 8).toBe(0);
        const read = cropPixels(src, { x: 0, y: 0, w: width, h: height }, plan.read);
        const kernelInput = loupeKernelInput(plan, read);
        const loupeFiltered = PHOTO_NOISE_FILTER.process(
          { width: kernelInput.width, height: kernelInput.height, data: kernelInput.pixels },
          { ...loupeParams, jpegOriginX: plan.read.x, jpegOriginY: plan.read.y },
          false,
        );
        const loupeOut = loupeResult(plan, read, loupeFiltered.data, 'whole');
        const wholeRegion = cropPixels(single.outcome.data, { x: 0, y: 0, w: width, h: height }, region);
        expect(diffStats(loupeOut, wholeRegion)).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
      }
    } finally {
      workerEnv.cleanup();
    }
  }, 30_000);

  it('matches 1-worker, K-worker, and odd-origin loupe bit-for-bit on heavy grain for Denoise window and mendPhoto (odd heights)', async () => {
    const workerEnv = await loadRealWorkerHandler();
    try {
      workerEnv.setWasmEnabled(true);
      const makeHeavyGrain = (width: number, height: number, seed: number): Uint8ClampedArray => {
        const out = new Uint8ClampedArray(width * height * 4);
        let s = seed >>> 0;
        const next = () => {
          s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
          return ((s >>> 8) & 0xff) / 255;
        };
        for (let y = 0; y < height; y += 1) {
          for (let x = 0; x < width; x += 1) {
            const i = (y * width + x) * 4;
            const base = 90 + Math.floor((x / width) * 60) + (((x >> 4) + (y >> 4)) % 2 === 0 ? 18 : -18);
            for (let c = 0; c < 3; c += 1) {
              const g = Math.sqrt(-2 * Math.log(next() + 1e-6)) * Math.cos(2 * Math.PI * next()) * 20;
              out[i + c] = Math.max(0, Math.min(255, Math.round(base + g)));
            }
            out[i + 3] = 255;
          }
        }
        return out;
      };
      const runWithPool = async (
        hardwareConcurrency: number,
        method: string,
        params: Record<string, boolean | number | string>,
        width: number,
        height: number,
        pixels: Uint8ClampedArray,
      ) => {
        const workers: InProcessRealWorker[] = [];
        const host = new WholeLayerFilterWorkerHost(
          (kind) => {
            const w = new InProcessRealWorker((data, reply) => workerEnv.dispatch(kind, data, reply));
            workers.push(w);
            return w as unknown as Worker;
          },
          { hardwareConcurrency, minBandPixels: 100 },
        );
        const outcome = await host.run({
          identity: host.nextIdentity('doc-bm3d-parity', 'layer-1', 1),
          method,
          params,
          width,
          height,
          pixels: pixels.slice(),
        });
        host.dispose();
        return { outcome, workers };
      };

      const width = 200;
      for (const height of [201, 203]) {
        const src = makeHeavyGrain(width, height, 9101 + height);
        const profile = measurePhotoNoise({ width, height, data: src });
        expect(isGrainyPhoto(profile)).toBe(true);
        const noise = encodeNoiseProfile(profile);

        // 1. mendPhoto clean-only and blur+clean on odd heights (band rowAlign: 2 keeps BM3D's 2-px grid locked).
        const mendCases: readonly Record<string, boolean | number | string>[] = [
          { clean: 1, amount: 0, noise },
          { clean: 1, radius: 1.5, amount: 1, noise },
        ];
        for (const params of mendCases) {
          const single = await runWithPool(3, PHOTO_MEND_METHOD, params, width, height, src);
          const banded = await runWithPool(6, PHOTO_MEND_METHOD, params, width, height, src);
          expect(single.outcome.kind).toBe('ok');
          expect(banded.outcome.kind).toBe('ok');
          expect(banded.workers.length).toBeGreaterThan(1);
          if (single.outcome.kind === 'ok' && banded.outcome.kind === 'ok') {
            expect(diffStats(single.outcome.data, banded.outcome.data)).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
          }
        }

        // 2. Denoise window defaults (2,5) and reduced sliders (1,4) take the exact same BM3D path as Ask (4,7),
        //    match 1-vs-K bands bit-for-bit, and match the 100% loupe preview at odd coordinates (61,61).
        const askRun = await runWithPool(3, 'denoiseImage', { patchRadius: 4, searchRadius: 7, grainWindow: 1, h: 32, noise, jpegRepair: '' }, width, height, src);
        expect(askRun.outcome.kind).toBe('ok');
        for (const sliderParams of [
          { patchRadius: 2, searchRadius: 5, h: 32, jpegRepair: '' },
          { patchRadius: 1, searchRadius: 4, h: 32, jpegRepair: '' },
        ]) {
          const single = await runWithPool(3, 'denoiseImage', sliderParams, width, height, src);
          const banded = await runWithPool(6, 'denoiseImage', sliderParams, width, height, src);
          expect(single.outcome.kind).toBe('ok');
          expect(banded.outcome.kind).toBe('ok');
          expect(banded.workers.length).toBeGreaterThan(1);
          if (single.outcome.kind === 'ok' && banded.outcome.kind === 'ok' && askRun.outcome.kind === 'ok') {
            expect(diffStats(single.outcome.data, banded.outcome.data)).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
            expect(diffStats(single.outcome.data, askRun.outcome.data)).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });

            const loupeParams = { ...sliderParams, noise, jpegRepair: '' };
            const region = { x: 61, y: 61, w: 64, h: 64 };
            const plan = planLoupe('denoiseImage', loupeParams, { width, height }, region)!;
            expect(plan.read.x % 2).toBe(0);
            expect(plan.read.y % 2).toBe(0);
            const read = cropPixels(src, { x: 0, y: 0, w: width, h: height }, plan.read);
            const kernelInput = loupeKernelInput(plan, read);
            const loupeFiltered = PHOTO_NOISE_FILTER.process(
              { width: kernelInput.width, height: kernelInput.height, data: kernelInput.pixels },
              loupeParams,
              false,
            );
            const loupeOut = loupeResult(plan, read, loupeFiltered.data, 'whole');
            const wholeRegion = cropPixels(single.outcome.data, { x: 0, y: 0, w: width, h: height }, region);
            expect(diffStats(loupeOut, wholeRegion)).toEqual({ diffs: 0, maxDiff: 0, firstIdx: -1 });
          }
        }
      }
    } finally {
      workerEnv.cleanup();
    }
  }, 30_000);
});
