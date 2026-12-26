import { alignPhotoStack, pickMiddleExposureIndex } from '@/lib/align/warpRgba';
import {
  MULTI_LAYER_MERGE_MAX_INPUTS,
  multiLayerMergeMinInputs,
  type MultiLayerMergeKind,
} from '@/lib/multiLayerMerge';
import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { focusStack } from '@/lib/pixelOps/focusStack';
import { removeMovingObjects } from '@/lib/pixelOps/removeMoving';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { stackDenoise } from '@/lib/pixelOps/stackDenoise';
import type {
  MultiLayerMergeJobIdentity,
  MultiLayerMergeWorkerFailure,
  MultiLayerMergeWorkerRequest,
  MultiLayerMergeWorkerResponse,
} from './multiLayerMergeWorkerProtocol';

/**
 * Dedicated lazy Web Worker for multi-layer photographic merges (Exposure Fusion and Focus Stack).
 *
 * **Pure computation, and nothing else.** It owns no document, no GPU resource, no store and no
 * authority; it cannot publish layers or History entries. It receives `N` transferred isolated-layer
 * RGBA buffers plus a scalar job identity, preloads `filters2.wasm` once before the first merge so
 * the latched pyramid WASM-SIMD path activates on the first browser run (falling back to the JS
 * reference when WASM is unavailable), runs `fuseExposures` or `focusStack`, and transfers the single
 * merged RGBA buffer back zero-copy.
 *
 * **There is no cancel message.** Both kernels are synchronous loops that can run for seconds; a
 * cancel message would queue behind the running merge. The host cancels or supersedes by calling
 * `worker.terminate()` and bumping the host generation.
 *
 * Keeping this worker separate from `wholeLayerFilter.worker.ts` isolates the float-pyramid merge
 * code from the single-layer filter worker chunk and leaves `wholeLayerFilter*` untouched.
 */

interface MultiLayerMergeWorkerScope {
  addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: MultiLayerMergeWorkerResponse, transfer: Transferable[]) => void;
}

interface RawMergeEnvelope {
  readonly kind: string;
  readonly identity: MultiLayerMergeJobIdentity;
  readonly width: number;
  readonly height: number;
  readonly align?: boolean;
  readonly inputs: readonly ArrayBuffer[];
}

const scope = globalThis as unknown as MultiLayerMergeWorkerScope;

function hasValidIdentity(
  identity: Partial<MultiLayerMergeJobIdentity> | undefined,
): identity is MultiLayerMergeJobIdentity {
  return typeof identity === 'object' && identity !== null
    && Number.isInteger(identity.requestId)
    && Number.isInteger(identity.generation)
    && typeof identity.documentId === 'string'
    && Number.isInteger(identity.revision);
}

function isKnownKind(kind: string): kind is MultiLayerMergeKind {
  return kind === 'exposure-fusion' || kind === 'focus-stack' || kind === 'take-people-away' || kind === 'less-noise';
}

function isMergeEnvelope(value: unknown): value is RawMergeEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<RawMergeEnvelope>;
  const width = candidate.width ?? 0;
  const height = candidate.height ?? 0;
  if (
    typeof candidate.kind !== 'string'
    || !Number.isInteger(width) || width <= 0
    || !Number.isInteger(height) || height <= 0
    || !Array.isArray(candidate.inputs)
    || !hasValidIdentity(candidate.identity)
  ) {
    return false;
  }
  const expectedBytes = width * height * 4;
  return candidate.inputs.every(
    (entry): entry is ArrayBuffer => entry instanceof ArrayBuffer && entry.byteLength === expectedBytes,
  );
}

function isValidMergeRequest(value: unknown): value is MultiLayerMergeWorkerRequest {
  return isMergeEnvelope(value)
    && isKnownKind(value.kind)
    && value.inputs.length >= multiLayerMergeMinInputs(value.kind)
    && value.inputs.length <= MULTI_LAYER_MERGE_MAX_INPUTS;
}

/** True once the `filters2.wasm` load has been attempted and settled; later requests run synchronously. */
let filters2LoadSettled = false;
/**
 * Tail of messages waiting on the first `filters2.wasm` preload so replies preserve arrival order.
 * The host admits one job per worker, so in practice this holds only the request that started the load.
 */
let pendingTail = null as Promise<void> | null;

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
  if (
    !filters2LoadSettled
    && isValidMergeRequest(raw)
    && (raw.kind === 'exposure-fusion' || raw.kind === 'focus-stack')
  ) {
    // `loadFilters2Wasm()` resolves `false` on every failure; settle the flag either way before the
    // kernel runs so a missing/unsupported binary falls back cleanly to the JS reference path.
    const load = loadFilters2Wasm().then(
      () => { filters2LoadSettled = true; },
      () => { filters2LoadSettled = true; },
    );
    enqueueAfter(load, raw);
    return;
  }
  handleMessage(raw);
});

function handleMessage(raw: unknown): void {
  if (!isMergeEnvelope(raw)) return;

  const fail = (reason: MultiLayerMergeWorkerFailure['reason']): void => {
    scope.postMessage({ kind: 'failed', identity: raw.identity, reason }, []);
  };

  if (!isKnownKind(raw.kind)) {
    fail('unknown-operation');
    return;
  }

  const minInputs = multiLayerMergeMinInputs(raw.kind);
  if (
    raw.inputs.length < minInputs
    || raw.inputs.length > MULTI_LAYER_MERGE_MAX_INPUTS
  ) {
    fail('bad-request');
    return;
  }

  let images: readonly RgbaImage[] = raw.inputs.map((buffer) => ({
    width: raw.width,
    height: raw.height,
    // Transferred buffers belong exclusively to this worker thread; wrap directly with zero copy.
    data: new Uint8ClampedArray(buffer),
  }));

  const notices: string[] = [];
  if (raw.align) {
    const postProgress = (fraction: number, step: string): void => {
      scope.postMessage({ kind: 'progress', identity: raw.identity, fraction, step }, []);
    };
    try {
      const refIdx = raw.kind === 'exposure-fusion' ? pickMiddleExposureIndex(images) : 0;
      const aligned = alignPhotoStack(images, {
        referenceIndex: refIdx,
        quality: 'bilinear',
        onProgress: (f, step) => postProgress(f * 0.72, step),
      });
      images = aligned.images;
      if (aligned.unalignedIndices.length > 0) {
        const count = aligned.unalignedIndices.length;
        notices.push(
          count === 1
            ? 'One photo had too little in common to line up and was kept as placed.'
            : `${count} photos had too little in common to line up and were kept as placed.`,
        );
      }
      postProgress(0.75, 'Combining photos…');
    } catch {
      fail('kernel-threw');
      return;
    }
  }

  let result: RgbaImage;
  try {
    if (raw.kind === 'exposure-fusion') {
      result = fuseExposures(images);
    } else if (raw.kind === 'focus-stack') {
      result = focusStack(images);
    } else if (raw.kind === 'take-people-away') {
      const rm = removeMovingObjects(images);
      result = rm.image;
      if (rm.notice) notices.push(rm.notice);
    } else {
      result = stackDenoise(images);
    }
  } catch {
    // Never reflect exception messages or stacks across the boundary; host maps closed reasons to copy.
    fail('kernel-threw');
    return;
  }

  if (
    result.width !== raw.width
    || result.height !== raw.height
    || result.data.byteLength !== raw.width * raw.height * 4
  ) {
    fail('bad-output');
    return;
  }

  const pixels = result.data.buffer instanceof ArrayBuffer
    && result.data.byteOffset === 0
    && result.data.byteLength === result.data.buffer.byteLength
    ? result.data.buffer
    : result.data.slice().buffer;

  const notice = notices.length > 0 ? notices.join(' ') : undefined;
  scope.postMessage(
    { kind: 'ok', identity: raw.identity, width: result.width, height: result.height, pixels, ...(notice ? { notice } : {}) },
    [pixels],
  );
}
