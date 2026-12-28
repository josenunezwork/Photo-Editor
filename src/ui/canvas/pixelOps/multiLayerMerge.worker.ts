import type { PreparedAlignPhoto } from '@/lib/align/photoAlign';
import {
  MULTI_LAYER_MERGE_MAX_INPUTS,
  multiLayerMergeMaxInputs,
  multiLayerMergeMinInputs,
  type MultiLayerMergeKind,
} from '@/lib/multiLayerMerge';
import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { focusStack } from '@/lib/pixelOps/focusStack';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import type {
  AlignedLayerOutcome,
  MultiLayerMergeJobIdentity,
  MultiLayerMergeWorkerFailure,
  MultiLayerMergeWorkerRequest,
  MultiLayerMergeWorkerResponse,
} from './multiLayerMergeWorkerProtocol';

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
  readonly referenceIndex?: number;
  readonly skipIndices?: readonly number[];
  readonly inputs: readonly ArrayBuffer[];
}

const scope = globalThis as unknown as MultiLayerMergeWorkerScope;
const EMPTY_IMAGE: RgbaImage = { width: 0, height: 0, data: new Uint8ClampedArray(0) };
let filters2LoadSettled = false;
let pendingTail = null as Promise<void> | null;
let cachedPrepared: readonly PreparedAlignPhoto[] | null = null;

function hasValidIdentity(identity: Partial<MultiLayerMergeJobIdentity> | undefined): identity is MultiLayerMergeJobIdentity {
  return typeof identity === 'object' && identity !== null
    && Number.isInteger(identity.requestId) && Number.isInteger(identity.generation)
    && typeof identity.documentId === 'string' && Number.isInteger(identity.revision);
}

function isMergeKind(kind: string): kind is MultiLayerMergeKind {
  return kind === 'exposure-fusion' || kind === 'focus-stack' || kind === 'take-people-away' || kind === 'less-noise';
}

function isEnvelope(value: unknown): value is RawMergeEnvelope {
  if (typeof value !== 'object' || value === null) return false;
  const c = value as Partial<RawMergeEnvelope>;
  const width = c.width ?? 0, height = c.height ?? 0;
  if (typeof c.kind !== 'string' || !Number.isInteger(width) || width <= 0 || !Number.isInteger(height) || height <= 0
    || !Array.isArray(c.inputs) || !hasValidIdentity(c.identity)) return false;
  const expected = width * height * 4;
  return c.inputs.every((e): e is ArrayBuffer => e instanceof ArrayBuffer && e.byteLength === expected);
}

function enqueueAfter(start: Promise<unknown>, fn: () => void | Promise<void>): void {
  const next = start.then(fn, fn);
  pendingTail = next;
  void next.finally(() => { if (pendingTail === next) pendingTail = null; });
}

scope.addEventListener('message', (event: MessageEvent) => {
  const raw: unknown = event.data;
  if (pendingTail) {
    enqueueAfter(pendingTail, () => dispatchMessage(raw));
    return;
  }
  const maybePromise = dispatchMessage(raw);
  if (maybePromise) enqueueAfter(maybePromise, () => undefined);
});

function postFailure(identity: MultiLayerMergeJobIdentity, reason: MultiLayerMergeWorkerFailure['reason']): void {
  scope.postMessage({ kind: 'failed', identity, reason }, []);
}

function postProgress(identity: MultiLayerMergeJobIdentity, fraction: number, step: string): void {
  scope.postMessage({ kind: 'progress', identity, fraction, step }, []);
}

function postMergeResult(
  identity: MultiLayerMergeJobIdentity,
  width: number,
  height: number,
  result: RgbaImage,
  notices: readonly string[],
): void {
  if (result.width !== width || result.height !== height || result.data.byteLength !== width * height * 4) {
    postFailure(identity, 'bad-output');
    return;
  }
  const pixels = result.data.buffer instanceof ArrayBuffer && result.data.byteOffset === 0 && result.data.byteLength === result.data.buffer.byteLength
    ? result.data.buffer : result.data.slice().buffer;
  const notice = notices.length > 0 ? notices.join(' ') : undefined;
  scope.postMessage({ kind: 'ok', identity, width: result.width, height: result.height, pixels, ...(notice ? { notice } : {}) }, [pixels]);
}

function runSyncPyramidMerge(
  kind: 'exposure-fusion' | 'focus-stack',
  identity: MultiLayerMergeJobIdentity,
  width: number,
  height: number,
  inputBuffers: ArrayBuffer[],
): void {
  const images: RgbaImage[] = inputBuffers.map((buf) => ({ width, height, data: new Uint8ClampedArray(buf) }));
  inputBuffers.length = 0;
  let result: RgbaImage;
  try {
    result = kind === 'exposure-fusion' ? fuseExposures(images) : focusStack(images);
  } catch {
    postFailure(identity, 'kernel-threw');
    return;
  }
  postMergeResult(identity, width, height, result, []);
}

/**
 * Runs an async merge job without retaining the incoming message envelope, so unaligned input
 * buffers are released one by one as alignment warps each frame (keeping at most N + 1 frames live).
 */
async function runAsyncMergeJob(
  kind: MultiLayerMergeKind,
  identity: MultiLayerMergeJobIdentity,
  width: number,
  height: number,
  align: boolean,
  inputBuffers: ArrayBuffer[],
): Promise<void> {
  if (!filters2LoadSettled && (kind === 'exposure-fusion' || kind === 'focus-stack')) {
    await loadFilters2Wasm().catch(() => false);
    filters2LoadSettled = true;
  }
  const workImages: RgbaImage[] = inputBuffers.map((buf) => ({ width, height, data: new Uint8ClampedArray(buf) }));
  inputBuffers.length = 0;

  let result: RgbaImage;
  let notice: string | undefined;
  try {
    const { runPhotographicMerge } = await import('@/lib/pixelOps/multiShotStacks');
    const merged = runPhotographicMerge(kind, workImages, {
      align,
      onProgress: (f, step) => postProgress(identity, f, step),
      releaseInput: (index) => { workImages[index] = EMPTY_IMAGE; },
    });
    workImages.length = 0;
    result = merged.image;
    notice = merged.notice;
  } catch { postFailure(identity, 'kernel-threw'); return; }

  postMergeResult(identity, width, height, result, notice ? [notice] : []);
}

function dispatchMessage(raw: unknown): Promise<void> | void {
  if (!isEnvelope(raw)) return;
  const { identity, width, height } = raw;

  if (raw.kind === 'align' || raw.kind === 'realign') {
    const kind = raw.kind;
    const refIdx = raw.referenceIndex ?? 0;
    const skipSet = new Set(raw.skipIndices ?? []);
    const alignInputs = [...raw.inputs];
    return (async () => {
      try {
        const { alignPreparedPair, IDENTITY_HOMOGRAPHY, prepareAlignPhoto } = await import('@/lib/align/photoAlign');
        if (kind === 'align') {
          if (alignInputs.length < 2 || alignInputs.length > MULTI_LAYER_MERGE_MAX_INPUTS || refIdx < 0 || refIdx >= alignInputs.length) {
            postFailure(identity, 'bad-request'); return;
          }
          postProgress(identity, 0.08, 'Finding shared points…');
          cachedPrepared = alignInputs.map((buf, i) => {
            postProgress(identity, 0.08 + (0.38 * i) / alignInputs.length, 'Finding shared points…');
            return prepareAlignPhoto({ width, height, data: new Uint8ClampedArray(buf) }, 900, 800);
          });
          alignInputs.length = 0;
        }
        if (!cachedPrepared || refIdx < 0 || refIdx >= cachedPrepared.length) { postFailure(identity, 'bad-request'); return; }
        const ref = cachedPrepared[refIdx]!;
        const alignments: AlignedLayerOutcome[] = cachedPrepared.map((item, i) => {
          if (i === refIdx || skipSet.has(i)) return { layerIndex: i, aligned: i === refIdx, forwardH: IDENTITY_HOMOGRAPHY, isIdentity: true };
          postProgress(identity, 0.46 + (0.48 * i) / cachedPrepared!.length, 'Refining alignment…');
          const res = alignPreparedPair(ref, item);
          return { layerIndex: i, aligned: res.aligned, forwardH: res.forwardH, isIdentity: res.isIdentity };
        });
        scope.postMessage({ kind: 'aligned', identity, alignments }, []);
      } catch { postFailure(identity, 'kernel-threw'); }
    })();
  }

  if (!isMergeKind(raw.kind)) { postFailure(identity, 'unknown-operation'); return; }
  const req = raw as MultiLayerMergeWorkerRequest & { kind: MultiLayerMergeKind };
  if (req.inputs.length < multiLayerMergeMinInputs(req.kind) || req.inputs.length > multiLayerMergeMaxInputs(req.kind)) {
    postFailure(identity, 'bad-request'); return;
  }

  const kind = req.kind;
  const align = Boolean(req.align);
  const inputBuffers = [...req.inputs];

  // Fast synchronous path once filters2.wasm is settled and no async alignment or dynamic module is required.
  if (!align && (kind === 'exposure-fusion' || kind === 'focus-stack')) {
    if (filters2LoadSettled) {
      runSyncPyramidMerge(kind, identity, width, height, inputBuffers);
      return;
    }
    return loadFilters2Wasm().catch(() => false).then(() => {
      filters2LoadSettled = true;
      runSyncPyramidMerge(kind, identity, width, height, inputBuffers);
    });
  }

  return runAsyncMergeJob(kind, identity, width, height, align, inputBuffers);
}
