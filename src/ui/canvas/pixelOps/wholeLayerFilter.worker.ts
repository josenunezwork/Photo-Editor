import { matchColor } from '@/lib/matchColor';
import { loadFiltersWasm } from '@/lib/pixelOps/filtersWasm';
import { WHOLE_LAYER_FILTERS, type WholeLayerFilterSpec } from './wholeLayerFilterRegistry';
import { applyWholeLayerFilter } from './wholeLayerFilterRun';
import type {
  WholeLayerFilterJobIdentity,
  WholeLayerFilterRunRequest,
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

function isRunRequest(value: unknown): value is WholeLayerFilterRunRequest {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WholeLayerFilterRunRequest>;
  return candidate.kind === 'run'
    && typeof candidate.method === 'string'
    && typeof candidate.params === 'object' && candidate.params !== null
    && Number.isInteger(candidate.width) && (candidate.width ?? 0) > 0
    && Number.isInteger(candidate.height) && (candidate.height ?? 0) > 0
    && candidate.pixels instanceof ArrayBuffer
    && candidate.pixels.byteLength === (candidate.width ?? 0) * (candidate.height ?? 0) * 4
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

/**
 * Methods whose kernel asks `filtersWasm.ts` for a tolerance op. Such an op fixes its path (WASM or
 * JS) at its first call in this thread, and in a worker the module can only load asynchronously, so
 * without a wait the first call always finds it unloaded and the whole worker runs JS. For these
 * methods the first request awaits the load once (fetched on that first use, never at start), then
 * runs as before; a failed load resolves false and the kernel runs its JS path. Match Color is not a
 * registry method: its requests (kind `match-color`) are keyed by that kind. Superpixel Mosaic is
 * bit-identical, not latched, but without the wait its first run would still be the slow JS one.
 */
const WASM_PRELOAD_METHODS: ReadonlySet<string> = new Set([
  'retinexImage', 'denoiseImage', 'oilPaintImage', 'tvDenoise', 'anisotropicSmooth', 'inkSketch', 'surfaceBlur',
  'superpixelMosaic', 'match-color',
]);

/** The preload key of a request: its method for a registry run, its kind for Match Color, else null. */
function preloadKey(raw: unknown): string | null {
  if (isRunRequest(raw)) return raw.method;
  if (isMatchColorRequest(raw)) return raw.kind;
  return null;
}

/** True once the filters module load has been attempted and settled; later requests run synchronously. */
let filtersLoadSettled = false;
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

scope.addEventListener('message', (event: MessageEvent) => {
  const raw: unknown = event.data;
  if (pendingTail) {
    enqueueAfter(pendingTail, raw);
    return;
  }
  const key = filtersLoadSettled ? null : preloadKey(raw);
  if (key !== null && WASM_PRELOAD_METHODS.has(key)) {
    // loadFiltersWasm resolves false on every failure; settle the flag either way before the kernel runs.
    const load = loadFiltersWasm().then(
      () => { filtersLoadSettled = true; },
      () => { filtersLoadSettled = true; },
    );
    enqueueAfter(load, raw);
    return;
  }
  handleMessage(raw);
});

function handleMessage(raw: unknown): void {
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

  const spec: WholeLayerFilterSpec | undefined = (
    WHOLE_LAYER_FILTERS as Record<string, WholeLayerFilterSpec | undefined>
  )[request.method];
  if (!spec) {
    fail('unknown-operation');
    return;
  }

  let result;
  try {
    result = applyWholeLayerFilter(
      spec,
      {
        width: request.width,
        height: request.height,
        // The transferred buffer is this thread's now; wrap it rather than copy it again.
        data: new Uint8ClampedArray(request.pixels),
      },
      request.params,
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

  // `applyWholeLayerFilter` may return the very buffer it was handed (a filter that mutates in
  // place), or a fresh one. Either way the worker keeps no reference after the transfer.
  const pixels = result.data.buffer instanceof ArrayBuffer && result.data.byteOffset === 0
    && result.data.byteLength === result.data.buffer.byteLength
    ? result.data.buffer
    : result.data.slice().buffer;

  scope.postMessage(
    { kind: 'ok', identity: request.identity, width: result.width, height: result.height, pixels },
    [pixels],
  );
}
