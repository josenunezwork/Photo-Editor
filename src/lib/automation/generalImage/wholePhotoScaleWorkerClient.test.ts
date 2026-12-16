import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  compositeWorkerCap,
  downsampleWholePhotoStripsAsync,
  downsampleWorkerCap,
  wholePhotoScaleWorkerScope,
  type WorkerPortScope,
} from './wholePhotoScaleWorkerClient';
import {
  buildWholePhotoChangePlan,
  createWholePhotoStripCompositor,
  downsampleWholePhotoRgba,
} from './wholePhotoScale';

class InlineWorker {
  static instances: InlineWorker[] = [];
  static detachTransfers = false;
  onmessage: ((event: { data: unknown }) => void) | null = null;
  readonly terminate = vi.fn();
  private readonly scope: WorkerPortScope;
  constructor() {
    InlineWorker.instances.push(this);
    this.scope = {
      onmessage: null,
      postMessage: (data, transfer) => {
        const delivered = InlineWorker.detachTransfers && transfer?.length
          ? structuredClone(data, { transfer })
          : data;
        queueMicrotask(() => this.onmessage?.({ data: delivered }));
      },
    };
    wholePhotoScaleWorkerScope(this.scope);
  }
  postMessage(data: unknown, transfer?: Transferable[]) {
    const delivered = InlineWorker.detachTransfers && transfer?.length
      ? structuredClone(data, { transfer })
      : data;
    queueMicrotask(() => this.scope.onmessage?.({ data: delivered }));
  }
}

afterEach(() => {
  vi.unstubAllGlobals();
  InlineWorker.instances = [];
  InlineWorker.detachTransfers = false;
});

describe('parallel target capture downsampling', () => {
  it('reads each strip once, partitions dy bands across workers, and preserves exact area-box bytes for both targets', async () => {
    vi.stubGlobal('Worker', InlineWorker);
    vi.stubGlobal('navigator', { hardwareConcurrency: 30 });
    const width = 24, height = 17;
    const bytes = Uint8Array.from({ length: width * height * 4 }, (_, index) => index * 73 % 256);
    const targets = [{ width: 9, height: 7 }, { width: 4, height: 3 }];
    const read = vi.fn(async (y: number, rows: number) => bytes.slice(y * width * 4, (y + rows) * width * 4));
    const result = await downsampleWholePhotoStripsAsync({ srcWidth: width, srcHeight: height, targets, readStrip: read, stripRows: 4, signal: new AbortController().signal });
    expect(read.mock.calls).toEqual([[0, 4], [4, 4], [8, 4], [12, 4], [16, 1]]);
    expect(result).toEqual(targets.map(target => downsampleWholePhotoRgba(bytes, width, height, target.width, target.height)));
    // min(8, 30 - 1, maxTargetHeight = 7) = 7 non-overlapping dy-band workers.
    expect(InlineWorker.instances).toHaveLength(7);
    for (const worker of InlineWorker.instances) expect(worker.terminate).toHaveBeenCalledOnce();
  });

  it('parallelizes a single target across min(8, threads-1) workers with safe buffer transfer on boundary strips', async () => {
    vi.stubGlobal('Worker', InlineWorker);
    InlineWorker.detachTransfers = true;
    vi.stubGlobal('navigator', { hardwareConcurrency: 30 });
    const width = 131, height = 97;
    // Top third opaque (exercises opaque-row fast path), middle semi-transparent, bottom transparent + opaque mix.
    const bytes = new Uint8Array(width * height * 4);
    for (let y = 0; y < height; y += 1) {
      for (let x = 0; x < width; x += 1) {
        const i = (y * width + x) * 4;
        bytes[i] = (x * 17 + y * 31) & 255;
        bytes[i + 1] = (x * 29 + y * 13) & 255;
        bytes[i + 2] = (x * 7 + y * 43) & 255;
        bytes[i + 3] = y < 32 ? 255 : y < 64 ? ((x + y) & 1 ? 180 : 255) : (x % 3 === 0 ? 0 : 255);
      }
    }
    const targets = [{ width: 53, height: 41 }];
    const result = await downsampleWholePhotoStripsAsync({
      srcWidth: width,
      srcHeight: height,
      targets,
      stripRows: 16,
      transferStripBuffers: true,
      signal: new AbortController().signal,
      readStrip: (y, rows) => bytes.slice(y * width * 4, (y + rows) * width * 4),
    });
    expect(InlineWorker.instances).toHaveLength(8);
    expect(result).toEqual([downsampleWholePhotoRgba(bytes, width, height, 53, 41)]);

    // On a 4-core machine, scales to min(8, 4 - 1) = 3 workers and preserves 1:1 passthrough target parity.
    InlineWorker.instances = [];
    vi.stubGlobal('navigator', { hardwareConcurrency: 4 });
    const twoTargets = [{ width: 53, height: 41 }, { width, height }];
    const result4 = await downsampleWholePhotoStripsAsync({
      srcWidth: width,
      srcHeight: height,
      targets: twoTargets,
      stripRows: 20,
      transferStripBuffers: true,
      signal: new AbortController().signal,
      readStrip: (y, rows) => bytes.slice(y * width * 4, (y + rows) * width * 4),
    });
    expect(InlineWorker.instances).toHaveLength(3);
    expect(result4).toEqual(twoTargets.map(t => downsampleWholePhotoRgba(bytes, width, height, t.width, t.height)));
  });

  it('caps downsample workers at min(8, max(1, threads - 1))', () => {
    expect([1, 2, 4, 8, 9, 30].map(downsampleWorkerCap)).toEqual([1, 1, 3, 7, 8, 8]);
  });
});

describe('self-contained worker scope and strip evaluator parity', () => {
  it('executes wholePhotoScaleWorkerScope.toString() standalone with zero external captures and bit-identical strip parity', () => {
    // Mirrors the blob: URL worker bootstrap so any accidental outer-scope capture fails immediately.
    const instantiate = new Function('scope', `(${wholePhotoScaleWorkerScope.toString()})(scope);`) as (scope: WorkerPortScope) => void;
    let handler: ((event: { readonly data: unknown }) => void) | null = null;
    let lastReply: unknown = null;
    instantiate({
      get onmessage() { return handler; },
      set onmessage(fn) { handler = fn; },
      postMessage(msg) { lastReply = msg; },
    });
    const send = <T = unknown>(msg: unknown): T => {
      lastReply = null;
      handler?.({ data: msg });
      return lastReply as T;
    };

    const docW = 192, docH = 144, reqW = 48, reqH = 36;
    const orig = new Uint8Array(docW * docH * 4);
    for (let y = 0; y < docH; y += 1) {
      for (let x = 0; x < docW; x += 1) {
        const i = (y * docW + x) * 4;
        const fine = ((x + y) & 1) === 0 ? 24 : -24;
        orig[i] = Math.min(255, Math.max(0, 100 + ((x * 3) & 63) + fine));
        orig[i + 1] = Math.min(255, Math.max(0, 110 + ((y * 5) & 63) - fine));
        orig[i + 2] = Math.min(255, Math.max(0, 120 + (((x + y) * 2) & 63) + fine));
        orig[i + 3] = 255;
      }
    }

    // Exercise standalone serialized downsampler with explicit dy band.
    const refDown = downsampleWholePhotoRgba(orig, docW, docH, reqW, reqH);
    expect(send({ kind: 'initDownsample', srcWidth: docW, srcHeight: docH, targets: [{ width: reqW, height: reqH, dyStart: 12, dyEnd: 24 }] })).toEqual({ kind: 'downsampleReady' });
    expect(send({ kind: 'pushDownsampleStrip', stripY: 0, stripHeight: docH, buffer: orig.slice().buffer })).toEqual({ kind: 'downsampleStripAck' });
    const bandDone = send<{ kind: string; buffers: ArrayBuffer[] }>({ kind: 'finishDownsample' });
    expect(bandDone.kind).toBe('downsampleDone');
    expect(new Uint8Array(bandDone.buffers[0]!)).toEqual(refDown.subarray(12 * reqW * 4, 24 * reqW * 4));

    // Exercise standalone strip evaluator with both zero-detail rows (rowHasDetail === false) and detail rows.
    const cand = refDown.slice();
    for (let y = 4; y < 14; y += 1) {
      for (let x = 6; x < 24; x += 1) {
        const i = (y * reqW + x) * 4;
        cand[i] = 230;
        cand[i + 1] = 80;
        cand[i + 2] = 40;
      }
    }
    const basePlan = buildWholePhotoChangePlan(refDown, cand, reqW, reqH, docW, docH);
    // Force top half detailWeights to 0 (tests rowHasDetail === false skip) and bottom half to 0.85.
    const detailWeights = new Float32Array(reqW * reqH);
    for (let y = 0; y < reqH; y += 1) {
      detailWeights.fill(y < reqH / 2 ? 0 : 0.85, y * reqW, (y + 1) * reqW);
    }
    const plan = { ...basePlan, detailWeights };
    const bounds = { x: 0, y: 0, width: docW, height: docH };
    const jsComp = createWholePhotoStripCompositor(plan, refDown, cand, bounds).compositeStrip(orig, 0, docH);

    expect(send({
      kind: 'initStripWorker',
      documentWidth: docW,
      documentHeight: docH,
      requestWidth: reqW,
      requestHeight: reqH,
      bounds,
      fullDocument: true,
      sourceBuffer: refDown.slice().buffer,
      candidateBuffer: cand.slice().buffer,
      changeWeightsBuffer: plan.changeWeights.slice().buffer,
      detailWeightsBuffer: detailWeights.slice().buffer,
    })).toEqual({ kind: 'stripWorkerReady' });

    const processed = send<{
      kind: string;
      overlayBuffer: ArrayBuffer;
      compositedBuffer: ArrayBuffer | null;
      opaqueOverlayEligible: boolean;
      outsideFeatherMaxDelta: number;
      changedPixels: number;
      sparseOverlayValid: boolean;
    }>({
      kind: 'processCompositeStrip',
      localStripY: 0,
      stripHeight: docH,
      buffer: orig.slice().buffer,
    });
    expect(processed.kind).toBe('stripProcessed');
    expect(processed.outsideFeatherMaxDelta).toBe(0);
    expect(processed.opaqueOverlayEligible).toBe(true);
    expect(processed.sparseOverlayValid).toBe(true);
    expect(processed.changedPixels).toBe(jsComp.changedPixels);
    expect(new Uint8Array(processed.overlayBuffer)).toEqual(jsComp.overlayStripRgba);
    expect(new Uint8Array(processed.compositedBuffer!)).toEqual(jsComp.compositedStripRgba);

    // Independently verify sparseOverlay invariant on every pixel.
    const overlay = new Uint8Array(processed.overlayBuffer);
    for (let o = 0; o < overlay.length; o += 4) {
      const a = overlay[o + 3]!;
      expect(a === 0 || a === 255).toBe(true);
      if (a === 0) {
        expect(overlay[o]! | overlay[o + 1]! | overlay[o + 2]!).toBe(0);
      }
    }

    // Semi-transparent original pixel sets opaqueOverlayEligible = false and sparseOverlayValid = false.
    const alphaOrig = orig.slice();
    alphaOrig[(8 * 4 * docW + 10 * 4) * 4 + 3] = 128;
    const alphaProcessed = send<{ opaqueOverlayEligible: boolean; sparseOverlayValid: boolean }>({
      kind: 'processCompositeStrip',
      localStripY: 0,
      stripHeight: docH,
      buffer: alphaOrig.buffer,
    });
    expect(alphaProcessed.opaqueOverlayEligible).toBe(false);
    expect(alphaProcessed.sparseOverlayValid).toBe(false);
  });
});

describe('composite worker cap', () => {
  it('scales with cores (cores - 2, ceiling 16) and never drops below the old rule', () => {
    expect([4, 8, 16, 30].map(compositeWorkerCap)).toEqual([3, 6, 14, 16]); // before: 3, 6, 6, 6
    expect(compositeWorkerCap(1)).toBe(2);
  });
});
