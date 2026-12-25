import { interpolateRgbaLinearPremultiplied } from '@/lib/bilinearResample';
import { linearToSrgbChannel } from '@/lib/color/color';
import { matchColor } from '@/lib/matchColor';
import { encodeNoiseProfile, measurePhotoNoise } from '@/lib/photoNoise';
import { loadFiltersWasm } from '@/lib/pixelOps/filtersWasm';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { mergeInsideSelection } from './wholeLayerFilterMerge';
import { workerFilterSpec } from './wholeLayerFilterRegistry';
import { applyWholeLayerFilter } from './wholeLayerFilterRun';
import { PHOTO_NOISE_METHOD, RETINEX_PREVIEW_METHOD } from './wholeLayerFilterWorkerProtocol';
import type {
  WholeLayerFilterBandRequest,
  WholeLayerFilterJobIdentity,
  WholeLayerFilterMeasureNoiseRequest,
  WholeLayerFilterResampleBandRequest,
  WholeLayerFilterRunRequest,
  WholeLayerFilterWorkerCoverage,
  WholeLayerFilterWorkerFailure,
  WholeLayerFilterWorkerResponse,
  WholeLayerMatchColorRequest,
} from './wholeLayerFilterWorkerProtocol';

/**
 * The whole-layer CPU filter Worker (GR1 Lane H).
 *
 * **Pure computation, and nothing else.** It owns no document, no GPU resource, no store and no
 * authority; it cannot publish pixels, and it is not asked to decide whether publishing is
 * allowed. It receives a closed operation key, validated scalar parameters, dimensions and one
 * transferred pixel buffer, and returns a buffer. Every question about *whether this result may
 * be applied* is answered on the main thread, after the reply arrives, against object identities
 * this side never sees.
 *
 * **There is no cancel message.** A kernel here is a synchronous loop that can run for seconds; a
 * `postMessage('cancel')` would sit in this worker's event queue behind it and be read only after
 * the work it was meant to stop had already finished. The host cancels by `terminate()`.
 * Consequently this file needs no abort handling at all — the thread simply ceases to exist.
 *
 * `worker.format` is Vite's default `iife`, so this emits one classic worker script and the
 * browser floor stays at "supports Worker" rather than "supports module workers".
 */

interface WholeLayerFilterWorkerScope {
  addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: WholeLayerFilterWorkerResponse, transfer: Transferable[]) => void;
}

const scope = globalThis as unknown as WholeLayerFilterWorkerScope;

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

function isMatchColorRequest(value: unknown): value is WholeLayerMatchColorRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerMatchColorRequest>;
  return candidate.kind === 'match-color'
    && Number.isInteger(candidate.width) && (candidate.width ?? 0) > 0
    && Number.isInteger(candidate.height) && (candidate.height ?? 0) > 0
    && candidate.pixels instanceof ArrayBuffer
    && candidate.pixels.byteLength === (candidate.width ?? 0) * (candidate.height ?? 0) * 4
    && Number.isInteger(candidate.referenceWidth) && (candidate.referenceWidth ?? 0) > 0
    && Number.isInteger(candidate.referenceHeight) && (candidate.referenceHeight ?? 0) > 0
    && candidate.referencePixels instanceof ArrayBuffer
    && candidate.referencePixels.byteLength === (candidate.referenceWidth ?? 0) * (candidate.referenceHeight ?? 0) * 4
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
    && hasValidIdentity(candidate.identity);
}

function linearToSrgbByteUncached(value: number): number {
  return Math.round(linearToSrgbChannel(value) * 255);
}

/**
 * Methods whose kernel asks `filtersWasm.ts` for a tolerance op. Such an op fixes its path (WASM or
 * JS) at its first call in this thread, and in a worker the module can only load asynchronously, so
 * without a wait the first call always finds it unloaded and the whole worker runs JS. For these
 * methods the first request awaits the load once (fetched on that first use, never at start), then
 * runs as before; a failed load resolves false and the kernel runs its JS path. Match Color is not a
 * registry method: its requests (kind `match-color`) are keyed by that kind. Superpixel Mosaic and
 * Median Denoise are bit-identical, not latched, but without the wait their first run would still be
 * the slow JS one.
 */
const WASM_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'retinexImage', 'denoiseImage', 'oilPaintImage', 'tvDenoise', 'anisotropicSmooth', 'inkSketch', 'surfaceBlur',
  'superpixelMosaic', 'medianDenoise', 'adaptiveEqualize', 'match-color', RETINEX_PREVIEW_METHOD,
]);

/** Methods whose kernel asks `filters2Wasm.ts` (`native/filters2-wasm/filters2.wasm`). */
const WASM2_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'dehazeImage', 'cannyEdges', PHOTO_NOISE_METHOD,
]);

/** The preload key of a request: its method for a registry run/band, its kind for Match Color, else null. */
function preloadKey(raw: unknown): string | null {
  if (isRunRequest(raw) || isBandRequest(raw)) return raw.method;
  if (isMatchColorRequest(raw)) return raw.kind;
  return null;
}

/** True once the filters module load has been attempted and settled; later requests run synchronously. */
let filtersLoadSettled = false;
/** True once the filters2 module load has been attempted and settled; later requests run synchronously. */
let filters2LoadSettled = false;
/**
 * The tail of the messages waiting on the first load, or null when none waits. Every message that
 * arrives meanwhile is chained behind it so replies keep their arrival order. The host admits one job
 * per worker, so in practice this holds only the request that started the load.
 */
let pendingTail: Promise<void> | null = null;

function enqueueAfter(start: Promise<unknown>, raw: unknown): void {
  const tail = start.then(() => { handleMessage(raw); }, () => { handleMessage(raw); });
  pendingTail = tail;
  void tail.finally(() => { if (pendingTail === tail) pendingTail = null; });
}

function maybeStartPreload(raw: unknown): Promise<void> | null {
  const key = preloadKey(raw);
  if (key === null) return null;
  if (!filtersLoadSettled && WASM_PRELOAD_METHODS.has(key)) {
    // loadFiltersWasm resolves false on every failure; settle the flag either way before the kernel runs.
    return loadFiltersWasm().then(
      () => { filtersLoadSettled = true; },
      () => { filtersLoadSettled = true; },
    );
  }
  if (!filters2LoadSettled && WASM2_PRELOAD_METHODS.has(key)) {
    return loadFilters2Wasm().then(
      () => { filters2LoadSettled = true; },
      () => { filters2LoadSettled = true; },
    );
  }
  return null;
}

scope.addEventListener('message', (event: MessageEvent) => {
  const raw: unknown = event.data;
  const load = maybeStartPreload(raw);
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
    for (let a = 3; a < out.length; a += 4) {
      out[a] = originalBand[a]!;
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
  let noise: string;
  try {
    noise = encodeNoiseProfile(measurePhotoNoise({
      width: request.width,
      height: request.height,
      data: new Uint8ClampedArray(request.pixels),
    }));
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
      pixels: request.pixels,
    },
    [request.pixels],
  );
}

function handleBandRun(request: WholeLayerFilterBandRequest): void {
  const fail = (reason: WholeLayerFilterWorkerFailure['reason']): void => {
    scope.postMessage({ kind: 'failed', identity: request.identity, reason }, []);
  };
  const spec = workerFilterSpec(request.method);
  if (!spec) {
    fail('unknown-operation');
    return;
  }
  const rowBytes = request.width * 4;
  const startByte = request.trimTop * rowBytes;
  const keepBytes = request.keepHeight * rowBytes;
  const inputData = new Uint8ClampedArray(request.pixels);
  const originalKeep = request.coverage ? inputData.slice(startByte, startByte + keepBytes) : null;
  let result;
  try {
    // Band requests always arrive already at working resolution (the host runs parallel resample
    // bands whenever a capped filter exceeds `workingEdge`), so invoke `spec.process` directly.
    result = spec.process(
      {
        width: request.width,
        height: request.height,
        data: inputData,
      },
      request.params,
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
    const merged = mergeInsideSelection(originalKeep, filteredKeep, request.width, {
      rect: request.coverage.rect,
      bytes: request.coverage.bytes ? new Uint8Array(request.coverage.bytes) : null,
    });
    pixels = merged.buffer as ArrayBuffer;
  } else {
    pixels = startByte === 0
      && keepBytes === result.data.byteLength
      && result.data.buffer instanceof ArrayBuffer
      && result.data.byteOffset === 0
      && result.data.byteLength === result.data.buffer.byteLength
      ? result.data.buffer
      : result.data.slice(startByte, startByte + keepBytes).buffer;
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
  if (isMatchColorRequest(raw)) {
    const fail = (reason: WholeLayerFilterWorkerFailure['reason']): void => {
      scope.postMessage({ kind: 'failed', identity: raw.identity, reason }, []);
    };
    let result;
    try {
      result = matchColor(
        { width: raw.width, height: raw.height, data: new Uint8ClampedArray(raw.pixels) },
        { width: raw.referenceWidth, height: raw.referenceHeight, data: new Uint8ClampedArray(raw.referencePixels) },
      );
    } catch {
      fail('kernel-threw');
      return;
    }
    if (result.width !== raw.width
      || result.height !== raw.height
      || result.data.byteLength !== raw.width * raw.height * 4) {
      fail('bad-output');
      return;
    }
    const pixels = result.data.buffer instanceof ArrayBuffer && result.data.byteOffset === 0
      && result.data.byteLength === result.data.buffer.byteLength
      ? result.data.buffer
      : result.data.slice().buffer;
    scope.postMessage(
      { kind: 'ok', identity: raw.identity, width: result.width, height: result.height, pixels },
      [pixels],
    );
    return;
  }

  if (!isRunRequest(raw)) return;
  const request = raw;

  const fail = (reason: WholeLayerFilterWorkerFailure['reason']): void => {
    scope.postMessage({ kind: 'failed', identity: request.identity, reason }, []);
  };

  const spec = workerFilterSpec(request.method);
  if (!spec) {
    fail('unknown-operation');
    return;
  }

  const inputData = new Uint8ClampedArray(request.pixels);
  const original = request.coverage ? inputData.slice() : null;
  let result;
  try {
    // Single-worker full-size Denoise measures and encodes the noise profile right here so its
    // 3-decimal quantization matches the banded `measure-noise` path bit-for-bit without blocking
    // the main thread.
    const params = request.method === PHOTO_NOISE_METHOD && typeof request.params.noise !== 'string'
      ? {
          ...request.params,
          noise: encodeNoiseProfile(measurePhotoNoise({
            width: request.width,
            height: request.height,
            data: inputData,
          })),
        }
      : request.params;
    result = applyWholeLayerFilter(
      spec,
      {
        width: request.width,
        height: request.height,
        // The transferred buffer is this thread's now; wrap it rather than copy it again.
        data: inputData,
      },
      params,
    );
  } catch {
    // A kernel fault must not take the worker's message loop with it, and its message must not
    // be reflected to the host: the host turns a closed reason into its own copy.
    fail('kernel-threw');
    return;
  }

  if (result.width !== request.width
    || result.height !== request.height
    || result.data.byteLength !== request.width * request.height * 4) {
    fail('bad-output');
    return;
  }

  const finalData = request.coverage && original
    ? mergeInsideSelection(original, result.data, request.width, {
        rect: request.coverage.rect,
        bytes: request.coverage.bytes ? new Uint8Array(request.coverage.bytes) : null,
      })
    : result.data;

  // `applyWholeLayerFilter` may return the very buffer it was handed (a filter that mutates in
  // place), or a fresh one. Either way the worker keeps no reference after the transfer.
  const pixels = finalData.buffer instanceof ArrayBuffer && finalData.byteOffset === 0
    && finalData.byteLength === finalData.buffer.byteLength
    ? finalData.buffer
    : finalData.slice().buffer;

  scope.postMessage(
    { kind: 'ok', identity: request.identity, width: result.width, height: result.height, pixels },
    [pixels],
  );
}
