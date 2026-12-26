import type { PreparedAlignPhoto } from '@/lib/align/photoAlign';
import {
  MULTI_LAYER_MERGE_MAX_INPUTS,
  multiLayerMergeMinInputs,
  type MultiLayerMergeKind,
} from '@/lib/multiLayerMerge';
import { fuseExposures } from '@/lib/pixelOps/exposureFusion';
import { loadFilters2Wasm } from '@/lib/pixelOps/filters2Wasm';
import { focusStack } from '@/lib/pixelOps/focusStack';
import type { RgbaImage } from '@/lib/pixelOps/rgbaImage';
import { countNoun } from '@/lib/shell/copyFormat';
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

function postMergeResult(req: MultiLayerMergeWorkerRequest, result: RgbaImage, notices: readonly string[]): void {
  if (result.width !== req.width || result.height !== req.height || result.data.byteLength !== req.width * req.height * 4) {
    scope.postMessage({ kind: 'failed', identity: req.identity, reason: 'bad-output' }, []);
    return;
  }
  const pixels = result.data.buffer instanceof ArrayBuffer && result.data.byteOffset === 0 && result.data.byteLength === result.data.buffer.byteLength
    ? result.data.buffer : result.data.slice().buffer;
  const notice = notices.length > 0 ? notices.join(' ') : undefined;
  scope.postMessage({ kind: 'ok', identity: req.identity, width: result.width, height: result.height, pixels, ...(notice ? { notice } : {}) }, [pixels]);
}

function runSyncPyramidMerge(req: MultiLayerMergeWorkerRequest & { kind: 'exposure-fusion' | 'focus-stack' }): void {
  const images: RgbaImage[] = req.inputs.map((buf) => ({ width: req.width, height: req.height, data: new Uint8ClampedArray(buf) }));
  let result: RgbaImage;
  try {
    result = req.kind === 'exposure-fusion' ? fuseExposures(images) : focusStack(images);
  } catch {
    scope.postMessage({ kind: 'failed', identity: req.identity, reason: 'kernel-threw' }, []);
    return;
  }
  postMergeResult(req, result, []);
}

function dispatchMessage(raw: unknown): Promise<void> | void {
  if (!isEnvelope(raw)) return;
  const fail = (reason: MultiLayerMergeWorkerFailure['reason']) => {
    scope.postMessage({ kind: 'failed', identity: raw.identity, reason }, []);
  };
  const postProgress = (fraction: number, step: string) => {
    scope.postMessage({ kind: 'progress', identity: raw.identity, fraction, step }, []);
  };

  if (raw.kind === 'align' || raw.kind === 'realign') {
    return (async () => {
      try {
        const { alignPreparedPair, IDENTITY_HOMOGRAPHY, prepareAlignPhoto } = await import('@/lib/align/photoAlign');
        const refIdx = raw.referenceIndex ?? 0;
        const skipSet = new Set(raw.skipIndices ?? []);
        if (raw.kind === 'align') {
          if (raw.inputs.length < 2 || raw.inputs.length > MULTI_LAYER_MERGE_MAX_INPUTS || refIdx < 0 || refIdx >= raw.inputs.length) {
            fail('bad-request'); return;
          }
          postProgress(0.08, 'Finding shared points…');
          cachedPrepared = raw.inputs.map((buf, i) => {
            postProgress(0.08 + (0.38 * i) / raw.inputs.length, 'Finding shared points…');
            return prepareAlignPhoto({ width: raw.width, height: raw.height, data: new Uint8ClampedArray(buf) }, 900, 800);
          });
        }
        if (!cachedPrepared || refIdx < 0 || refIdx >= cachedPrepared.length) { fail('bad-request'); return; }
        const ref = cachedPrepared[refIdx]!;
        const alignments: AlignedLayerOutcome[] = cachedPrepared.map((item, i) => {
          if (i === refIdx || skipSet.has(i)) return { layerIndex: i, aligned: i === refIdx, forwardH: IDENTITY_HOMOGRAPHY, isIdentity: true };
          postProgress(0.46 + (0.48 * i) / cachedPrepared!.length, 'Refining alignment…');
          const res = alignPreparedPair(ref, item);
          return { layerIndex: i, aligned: res.aligned, forwardH: res.forwardH, isIdentity: res.isIdentity };
        });
        scope.postMessage({ kind: 'aligned', identity: raw.identity, alignments }, []);
      } catch { fail('kernel-threw'); }
    })();
  }

  if (!isMergeKind(raw.kind)) { fail('unknown-operation'); return; }
  const req = raw as MultiLayerMergeWorkerRequest & { kind: MultiLayerMergeKind };
  if (req.inputs.length < multiLayerMergeMinInputs(req.kind) || req.inputs.length > MULTI_LAYER_MERGE_MAX_INPUTS) {
    fail('bad-request'); return;
  }

  // Fast synchronous path once filters2.wasm is settled and no async alignment or dynamic module is required.
  if (!req.align && (req.kind === 'exposure-fusion' || req.kind === 'focus-stack')) {
    const syncReq = req as MultiLayerMergeWorkerRequest & { kind: 'exposure-fusion' | 'focus-stack' };
    if (filters2LoadSettled) {
      runSyncPyramidMerge(syncReq);
      return;
    }
    return loadFilters2Wasm().catch(() => false).then(() => {
      filters2LoadSettled = true;
      runSyncPyramidMerge(syncReq);
    });
  }

  return (async () => {
    if (!filters2LoadSettled && (req.kind === 'exposure-fusion' || req.kind === 'focus-stack')) {
      await loadFilters2Wasm().catch(() => false);
      filters2LoadSettled = true;
    }
    let images: readonly RgbaImage[] = req.inputs.map((buf) => ({ width: req.width, height: req.height, data: new Uint8ClampedArray(buf) }));
    const notices: string[] = [];
    if (req.align) {
      try {
        const { alignPhotoStack, pickMiddleExposureIndex } = await import('@/lib/align/photoAlign');
        const aligned = alignPhotoStack(images, {
          referenceIndex: req.kind === 'exposure-fusion' ? pickMiddleExposureIndex(images) : 0,
          onProgress: (f, step) => postProgress(f * 0.72, step),
        });
        images = aligned.images;
        if (aligned.unalignedIndices.length > 0) {
          const n = aligned.unalignedIndices.length;
          notices.push(`${n === 1 ? 'One photo' : countNoun(n, 'photo')} had too little in common to line up and ${n === 1 ? 'was' : 'were'} kept as placed.`);
        }
        postProgress(0.75, 'Combining photos…');
      } catch { fail('kernel-threw'); return; }
    }

    let result: RgbaImage;
    try {
      if (req.kind === 'exposure-fusion') result = fuseExposures(images);
      else if (req.kind === 'focus-stack') result = focusStack(images);
      else {
        const { removeMovingObjects, stackDenoise } = await import('@/lib/pixelOps/multiShotStacks');
        if (req.kind === 'take-people-away') {
          const rm = removeMovingObjects(images);
          result = rm.image;
          if (rm.notice) notices.push(rm.notice);
        } else result = stackDenoise(images);
      }
    } catch { fail('kernel-threw'); return; }

    postMergeResult(req, result, notices);
  })();
}
