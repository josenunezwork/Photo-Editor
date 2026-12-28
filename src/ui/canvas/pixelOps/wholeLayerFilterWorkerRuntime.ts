import { interpolateRgbaLinearPremultiplied } from '@/lib/bilinearResample';
import { linearToSrgbChannel } from '@/lib/color/color';
import { enforceLockedTransparency } from './lockedTransparency';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { applyWholeLayerFilter } from './wholeLayerFilterRun';
import type { WholeLayerFilterSpec } from './wholeLayerFilterSpec';
import { NOISE_GUIDED_METHODS, PHOTO_NOISE_METHOD } from './wholeLayerFilterWorkerProtocol';
import type {
  WholeLayerFilterBandRequest,
  WholeLayerFilterJobIdentity,
  WholeLayerFilterMeasureNoiseRequest,
  WholeLayerFilterResampleBandRequest,
  WholeLayerFilterRunRequest,
  WholeLayerFilterWorkerCoverage,
  WholeLayerFilterWorkerFailure,
  WholeLayerFilterWorkerResponse,
} from './wholeLayerFilterWorkerProtocol';

/**
 * Shared message loop for both whole-layer CPU filter workers (`wholeLayerFilter.worker.ts` and
 * `photoLayerFilter.worker.ts`).
 *
 * Pure computation, and nothing else: owns no document, no GPU resource, no store and no authority.
 * Cancellation happens via `worker.terminate()` on the host side because synchronous kernels block
 * the worker event loop.
 */

export interface WholeLayerFilterWorkerConfig {
  readonly filterSpec: (method: string) => WholeLayerFilterSpec | undefined;
  readonly preloadMethod?: (method: string) => Promise<void> | null;
  /** Takes a message that is no filter job and answers it itself; false leaves the message to the filters. */
  readonly answer?: (message: unknown) => boolean;
  readonly measureNoise?: (image: {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
  }) => string;
  readonly measureJpegRepair?: (image: {
    readonly width: number;
    readonly height: number;
    readonly data: Uint8ClampedArray;
  }) => string;
}

interface WholeLayerFilterWorkerScope {
  addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: WholeLayerFilterWorkerResponse, transfer: Transferable[]) => void;
}

function hasValidIdentity(identity: Partial<WholeLayerFilterJobIdentity> | undefined): identity is WholeLayerFilterJobIdentity {
  return typeof identity === 'object' && identity !== null
    && Number.isInteger(identity.requestId)
    && Number.isInteger(identity.generation)
    && typeof identity.documentId === 'string'
    && typeof identity.layerId === 'string'
    && Number.isInteger(identity.revision);
}

function isWorkerCoverage(
  value: unknown,
  width: number,
  height: number,
): value is WholeLayerFilterWorkerCoverage {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterWorkerCoverage>;
  const rect = candidate.rect as Partial<WholeLayerFilterWorkerCoverage['rect']> | undefined;
  if (typeof rect !== 'object' || rect === null) return false;
  const x = rect.x ?? -1;
  const y = rect.y ?? -1;
  const w = rect.w ?? 0;
  const h = rect.h ?? 0;
  if (!Number.isInteger(x) || !Number.isInteger(y) || !Number.isInteger(w) || !Number.isInteger(h)) return false;
  if (x < 0 || y < 0 || w <= 0 || h <= 0 || x + w > width || y + h > height) return false;
  if (candidate.bytes === null) return true;
  return candidate.bytes instanceof ArrayBuffer && candidate.bytes.byteLength === w * h;
}

function isRunRequest(value: unknown): value is WholeLayerFilterRunRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterRunRequest>;
  const width = candidate.width ?? 0;
  const height = candidate.height ?? 0;
  return candidate.kind === 'run'
    && typeof candidate.method === 'string'
    && typeof candidate.params === 'object' && candidate.params !== null
    && Number.isInteger(width) && width > 0
    && Number.isInteger(height) && height > 0
    && candidate.pixels instanceof ArrayBuffer
    && candidate.pixels.byteLength === width * height * 4
    && (candidate.coverage === undefined || isWorkerCoverage(candidate.coverage, width, height))
    && (candidate.preserveAlpha === undefined || typeof candidate.preserveAlpha === 'boolean')
    && hasValidIdentity(candidate.identity);
}

function isMeasureNoiseRequest(value: unknown): value is WholeLayerFilterMeasureNoiseRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterMeasureNoiseRequest>;
  const width = candidate.width ?? 0;
  const height = candidate.height ?? 0;
  return candidate.kind === 'measure-noise'
    && Number.isInteger(width) && width > 0
    && Number.isInteger(height) && height > 0
    && candidate.pixels instanceof ArrayBuffer
    && candidate.pixels.byteLength === width * height * 4
    && hasValidIdentity(candidate.identity);
}

function isBandRequest(value: unknown): value is WholeLayerFilterBandRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterBandRequest>;
  const width = candidate.width ?? 0;
  const height = candidate.height ?? 0;
  const trimTop = candidate.trimTop ?? -1;
  const keepHeight = candidate.keepHeight ?? 0;
  return candidate.kind === 'run-band'
    && Number.isInteger(candidate.stage) && (candidate.stage ?? -1) >= 0
    && Number.isInteger(candidate.bandIndex) && (candidate.bandIndex ?? -1) >= 0
    && typeof candidate.method === 'string'
    && typeof candidate.params === 'object' && candidate.params !== null
    && Number.isInteger(width) && width > 0
    && Number.isInteger(height) && height > 0
    && Number.isInteger(trimTop) && trimTop >= 0
    && Number.isInteger(keepHeight) && keepHeight > 0
    && trimTop + keepHeight <= height
    && candidate.pixels instanceof ArrayBuffer
    && candidate.pixels.byteLength === width * height * 4
    && (candidate.coverage === undefined || isWorkerCoverage(candidate.coverage, width, keepHeight))
    && (candidate.preserveAlpha === undefined || typeof candidate.preserveAlpha === 'boolean')
    && hasValidIdentity(candidate.identity);
}

function isResampleBandRequest(value: unknown): value is WholeLayerFilterResampleBandRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterResampleBandRequest>;
  const srcWidth = candidate.srcWidth ?? 0;
  const srcHeight = candidate.srcHeight ?? 0;
  const srcRowStart = candidate.srcRowStart ?? -1;
  const srcRowCount = candidate.srcRowCount ?? 0;
  const dstWidth = candidate.dstWidth ?? 0;
  const dstHeight = candidate.dstHeight ?? 0;
  const dstRowStart = candidate.dstRowStart ?? -1;
  const dstRowCount = candidate.dstRowCount ?? 0;
  const hasOriginal = candidate.originalPixels !== undefined;
  return candidate.kind === 'resample-band'
    && Number.isInteger(candidate.stage) && (candidate.stage ?? -1) >= 0
    && Number.isInteger(candidate.bandIndex) && (candidate.bandIndex ?? -1) >= 0
    && Number.isInteger(srcWidth) && srcWidth > 0
    && Number.isInteger(srcHeight) && srcHeight > 0
    && Number.isInteger(srcRowStart) && srcRowStart >= 0
    && Number.isInteger(srcRowCount) && srcRowCount > 0
    && srcRowStart + srcRowCount <= srcHeight
    && Number.isInteger(dstWidth) && dstWidth > 0
    && Number.isInteger(dstHeight) && dstHeight > 0
    && Number.isInteger(dstRowStart) && dstRowStart >= 0
    && Number.isInteger(dstRowCount) && dstRowCount > 0
    && dstRowStart + dstRowCount <= dstHeight
    && candidate.pixels instanceof ArrayBuffer
    && candidate.pixels.byteLength === srcWidth * srcRowCount * 4
    && (!hasOriginal
      || (candidate.originalPixels instanceof ArrayBuffer
        && candidate.originalPixels.byteLength === dstWidth * dstRowCount * 4))
    && (candidate.coverage === undefined
      || (hasOriginal && isWorkerCoverage(candidate.coverage, dstWidth, dstRowCount)))
    && (candidate.preserveAlpha === undefined || typeof candidate.preserveAlpha === 'boolean')
    && hasValidIdentity(candidate.identity);
}

function linearToSrgbByteUncached(value: number): number {
  return Math.round(linearToSrgbChannel(value) * 255);
}

function preloadKey(raw: unknown): string | null {
  return isRunRequest(raw) || isBandRequest(raw) ? raw.method : null;
}

/** Registers the message listener on the worker's global scope for the given kernel table. */
export function installWholeLayerFilterWorker(config: WholeLayerFilterWorkerConfig): void {
  const scope = globalThis as unknown as WholeLayerFilterWorkerScope;
  let pendingTail: Promise<void> | null = null;

  const enqueueAfter = (start: Promise<unknown>, raw: unknown): void => {
    const tail = start.then(() => { handleMessage(raw); }, () => { handleMessage(raw); });
    pendingTail = tail;
    void tail.finally(() => { if (pendingTail === tail) pendingTail = null; });
  };

  scope.addEventListener('message', (event: MessageEvent) => {
    const raw: unknown = event.data;
    if (config.answer?.(raw)) return;
    const key = preloadKey(raw);
    const load = key !== null && config.preloadMethod ? config.preloadMethod(key) : null;
    if (pendingTail) {
      enqueueAfter(load ? Promise.all([pendingTail, load]) : pendingTail, raw);
      return;
    }
    if (load) {
      enqueueAfter(load, raw);
      return;
    }
    handleMessage(raw);
  });

  function handleResampleBand(request: WholeLayerFilterResampleBandRequest): void {
    const fail = (reason: WholeLayerFilterWorkerFailure['reason']): void => {
      scope.postMessage({ kind: 'failed', identity: request.identity, reason }, []);
    };
    const src = new Uint8ClampedArray(request.pixels);
    const out = new Uint8ClampedArray(request.dstWidth * request.dstRowCount * 4);
    const scaleX = request.srcWidth / request.dstWidth;
    const scaleY = request.srcHeight / request.dstHeight;
    try {
      for (let dy = 0; dy < request.dstRowCount; dy += 1) {
        const y = request.dstRowStart + dy;
        const sy = Math.min(request.srcHeight - 1, Math.max(0, (y + 0.5) * scaleY - 0.5));
        const y0 = Math.floor(sy);
        const y1 = Math.min(request.srcHeight - 1, y0 + 1);
        const fy = sy - y0;
        const ly0 = y0 - request.srcRowStart;
        const ly1 = y1 - request.srcRowStart;
        if (ly0 < 0 || ly1 >= request.srcRowCount) {
          fail('bad-request');
          return;
        }
        const row0 = ly0 * request.srcWidth * 4;
        const row1 = ly1 * request.srcWidth * 4;
        for (let x = 0; x < request.dstWidth; x += 1) {
          const sx = Math.min(request.srcWidth - 1, Math.max(0, (x + 0.5) * scaleX - 0.5));
          const x0 = Math.floor(sx);
          const x1 = Math.min(request.srcWidth - 1, x0 + 1);
          const fx = sx - x0;
          const i00 = row0 + x0 * 4;
          const i01 = row0 + x1 * 4;
          const i10 = row1 + x0 * 4;
          const i11 = row1 + x1 * 4;
          const dst = (dy * request.dstWidth + x) * 4;
          interpolateRgbaLinearPremultiplied(
            src,
            out,
            dst,
            linearToSrgbByteUncached,
            i00,
            (1 - fx) * (1 - fy),
            i01,
            fx * (1 - fy),
            i10,
            (1 - fx) * fy,
            i11,
            fx * fy,
          );
        }
      }
    } catch {
      fail('kernel-threw');
      return;
    }
    let pixels: ArrayBuffer = out.buffer;
    if (request.originalPixels) {
      const originalBand = new Uint8ClampedArray(request.originalPixels);
      if (request.preserveAlpha) {
        enforceLockedTransparency(originalBand, out);
      } else {
        for (let a = 3; a < out.length; a += 4) {
          out[a] = originalBand[a]!;
        }
      }
      if (request.coverage) {
        const merged = mergeInsideSelection(originalBand, out, request.dstWidth, {
          rect: request.coverage.rect,
          bytes: request.coverage.bytes ? new Uint8Array(request.coverage.bytes) : null,
        });
        pixels = merged.buffer as ArrayBuffer;
      }
    }
    scope.postMessage(
      {
        kind: 'band-ok',
        identity: request.identity,
        stage: request.stage,
        bandIndex: request.bandIndex,
        width: request.dstWidth,
        height: request.dstRowCount,
        pixels,
      },
      [pixels],
    );
  }

  function handleMeasureNoise(request: WholeLayerFilterMeasureNoiseRequest): void {
    if (!config.measureNoise) {
      scope.postMessage({ kind: 'failed', identity: request.identity, reason: 'unknown-operation' }, []);
      return;
    }
    let noise: string;
    let jpegRepair = '';
    try {
      const image = {
        width: request.width,
        height: request.height,
        data: new Uint8ClampedArray(request.pixels),
      };
      noise = config.measureNoise(image);
      jpegRepair = config.measureJpegRepair ? config.measureJpegRepair(image) : '';
    } catch {
      scope.postMessage({ kind: 'failed', identity: request.identity, reason: 'kernel-threw' }, []);
      return;
    }
    // Transfer the full-layer buffer straight back so the host does not allocate a 96 MB duplicate.
    scope.postMessage(
      {
        kind: 'noise-ok',
        identity: request.identity,
        noise,
        ...(jpegRepair.length > 0 ? { jpegRepair } : {}),
        pixels: request.pixels,
      },
      [request.pixels],
    );
  }

  function handleBandRun(request: WholeLayerFilterBandRequest): void {
    const fail = (reason: WholeLayerFilterWorkerFailure['reason']): void => {
      scope.postMessage({ kind: 'failed', identity: request.identity, reason }, []);
    };
    const spec = config.filterSpec(request.method);
    if (!spec) {
      fail('unknown-operation');
      return;
    }
    const rowBytes = request.width * 4;
    const startByte = request.trimTop * rowBytes;
    const keepBytes = request.keepHeight * rowBytes;
    const inputData = new Uint8ClampedArray(request.pixels);
    const originalKeep = request.coverage || request.preserveAlpha ? inputData.slice(startByte, startByte + keepBytes) : null;
    let result;
    try {
      result = spec.process(
        {
          width: request.width,
          height: request.height,
          data: inputData,
        },
        request.params,
        request.preserveAlpha === true,
      );
    } catch {
      fail('kernel-threw');
      return;
    }
    if (result.width !== request.width
      || result.height !== request.height
      || result.data.byteLength !== request.width * request.height * 4) {
      fail('bad-output');
      return;
    }
    let pixels: ArrayBuffer;
    if (request.coverage && originalKeep) {
      const filteredKeep = result.data.subarray(startByte, startByte + keepBytes);
      if (request.preserveAlpha) enforceLockedTransparency(originalKeep, filteredKeep);
      const merged = mergeInsideSelection(originalKeep, filteredKeep, request.width, {
        rect: request.coverage.rect,
        bytes: request.coverage.bytes ? new Uint8Array(request.coverage.bytes) : null,
      });
      pixels = merged.buffer as ArrayBuffer;
    } else {
      const keepSlice = startByte === 0
        && keepBytes === result.data.byteLength
        && result.data.buffer instanceof ArrayBuffer
        && result.data.byteOffset === 0
        && result.data.byteLength === result.data.buffer.byteLength
        ? result.data
        : result.data.slice(startByte, startByte + keepBytes);
      if (request.preserveAlpha && originalKeep) enforceLockedTransparency(originalKeep, keepSlice);
      pixels = keepSlice.buffer as ArrayBuffer;
    }
    scope.postMessage(
      {
        kind: 'band-ok',
        identity: request.identity,
        stage: request.stage,
        bandIndex: request.bandIndex,
        width: request.width,
        height: request.keepHeight,
        pixels,
      },
      [pixels],
    );
  }

  function handleMessage(raw: unknown): void {
    if (isMeasureNoiseRequest(raw)) {
      handleMeasureNoise(raw);
      return;
    }
    if (isResampleBandRequest(raw)) {
      handleResampleBand(raw);
      return;
    }
    if (isBandRequest(raw)) {
      handleBandRun(raw);
      return;
    }
    if (!isRunRequest(raw)) return;
    const request = raw;

    const fail = (reason: WholeLayerFilterWorkerFailure['reason']): void => {
      scope.postMessage({ kind: 'failed', identity: request.identity, reason }, []);
    };

    const spec = config.filterSpec(request.method);
    if (!spec) {
      fail('unknown-operation');
      return;
    }

    const inputData = new Uint8ClampedArray(request.pixels);
    const original = request.coverage || request.preserveAlpha ? inputData.slice() : null;
    let result;
    try {
      let params = request.params;
      const needsNoise = NOISE_GUIDED_METHODS.has(request.method) && typeof params.noise !== 'string' && config.measureNoise !== undefined;
      const needsJpeg = request.method === PHOTO_NOISE_METHOD && params.jpegRepair === undefined && config.measureJpegRepair !== undefined;
      if (needsNoise || needsJpeg) {
        const image = { width: request.width, height: request.height, data: inputData };
        params = {
          ...params,
          ...(needsNoise ? { noise: config.measureNoise!(image) } : {}),
          ...(needsJpeg ? { jpegRepair: config.measureJpegRepair!(image) } : {}),
        };
      }
      result = applyWholeLayerFilter(
        spec,
        {
          width: request.width,
          height: request.height,
          data: inputData,
        },
        params,
        request.preserveAlpha === true,
      );
    } catch {
      fail('kernel-threw');
      return;
    }

    if (result.width !== request.width
      || result.height !== request.height
      || result.data.byteLength !== request.width * request.height * 4) {
      fail('bad-output');
      return;
    }

    if (request.preserveAlpha && original) enforceLockedTransparency(original, result.data);
    const finalData = request.coverage && original
      ? mergeInsideSelection(original, result.data, request.width, {
          rect: request.coverage.rect,
          bytes: request.coverage.bytes ? new Uint8Array(request.coverage.bytes) : null,
        })
      : result.data;

    const pixels = finalData.buffer instanceof ArrayBuffer && finalData.byteOffset === 0
      && finalData.byteLength === finalData.buffer.byteLength
      ? finalData.buffer
      : finalData.slice().buffer;

    const rawNoOp = (result as { readonly noOpReason?: unknown }).noOpReason;
    const noOpReason = rawNoOp === 'no-haze' || rawNoOp === 'zero-strength' ? rawNoOp : undefined;

    scope.postMessage(
      {
        kind: 'ok',
        identity: request.identity,
        width: result.width,
        height: result.height,
        pixels,
        ...(noOpReason ? { noOpReason } : {}),
      },
      [pixels],
    );
  }
}
