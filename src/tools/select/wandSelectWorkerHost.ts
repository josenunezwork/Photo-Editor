import { sourceSelectionToDocumentOwned, type RasterLayerGeometry } from '@/lib/layer/layerTransform';
import { applyFeatherRadius, createSelectionFromNormalizedMask, type Selection } from '@/model/Selection';
import {
  attachSelectionBlockSummary,
  createReducedPreviewSelection,
} from '@/model/selectionBlockSummary';

import { computeWandSelection, type PixelBuffer, type WandSelectOptions } from './fuzzy';
import type {
  WandSelectJobIdentity,
  WandSelectLayerToDocumentSpec,
  WandSelectWorkerOperation,
  WandSelectWorkerResponse,
  WandSelectWorkerTimings,
} from './wandSelectWorkerProtocol';

export interface WandSelectWorkerRunInput {
  readonly identity: WandSelectJobIdentity;
  readonly sourceKey: string;
  readonly sourcePixels: PixelBuffer;
  readonly expectedWidth: number;
  readonly expectedHeight: number;
  readonly operation: WandSelectWorkerOperation;
}

export type WandSelectWorkerOutcome =
  | {
      readonly kind: 'ok';
      readonly selection: Selection;
      readonly timings: WandSelectWorkerTimings;
      readonly uploadedSourceBytes: number;
    }
  | { readonly kind: 'cancelled'; readonly reason: string }
  | { readonly kind: 'failed'; readonly reason: string };

export type WandSelectWorkerFactory = () => Worker;

interface PendingWandJob {
  readonly identity: WandSelectJobIdentity;
  readonly expectedWidth: number;
  readonly expectedHeight: number;
  readonly uploadedSourceBytes: number;
  readonly settle: (outcome: WandSelectWorkerOutcome) => void;
  readonly detach: () => void;
  settled: boolean;
}

function identityMatches(
  expected: WandSelectJobIdentity,
  actual: WandSelectJobIdentity,
): boolean {
  return actual.requestId === expected.requestId
    && actual.generation === expected.generation
    && actual.documentId === expected.documentId
    && actual.revision === expected.revision;
}

function isWorkerResponse(value: unknown): value is WandSelectWorkerResponse {
  if (typeof value !== 'object' || value === null) return false;
  const candidate = value as Partial<WandSelectWorkerResponse>;
  const identity = candidate.identity as Partial<WandSelectJobIdentity> | undefined;
  if (typeof identity !== 'object' || identity === null) return false;
  if (typeof identity.requestId !== 'number' || typeof identity.generation !== 'number') return false;
  if (typeof identity.documentId !== 'string' || typeof identity.revision !== 'number') return false;
  if (candidate.kind === 'failed') return typeof candidate.reason === 'string';
  if (candidate.kind !== 'ok') return false;
  const ok = candidate as Partial<Extract<WandSelectWorkerResponse, { kind: 'ok' }>>;
  return Number.isInteger(ok.width)
    && Number.isInteger(ok.height)
    && typeof ok.feather === 'number'
    && ok.maskBuffer instanceof ArrayBuffer;
}

/**
 * Coordinates the off-main-thread selection worker for Magic Wand and Color Range.
 *
 * Retains one live `sourceKey` buffer inside the worker so consecutive clicks,
 * Shift-adds, and Color Range slider adjustments over the same witnessed source
 * send only parameters across `postMessage`. Cancelling an occupied worker
 * terminates the thread immediately so `Escape` never waits for an in-flight
 * 50 MP flood fill to finish.
 */
export class WandSelectWorkerHost {
  readonly #createWorker: WandSelectWorkerFactory;

  #worker: Worker | null = null;

  #uploadedSourceKey: string | null = null;

  #generation = 0;

  #requestId = 0;

  #pending: PendingWandJob | null = null;

  constructor(createWorker: WandSelectWorkerFactory) {
    this.#createWorker = createWorker;
  }

  get generation(): number {
    return this.#generation;
  }

  get busy(): boolean {
    return this.#pending !== null;
  }

  get uploadedSourceKey(): string | null {
    return this.#uploadedSourceKey;
  }

  nextIdentity(documentId: string, revision: number): WandSelectJobIdentity {
    this.#requestId += 1;
    return {
      requestId: this.#requestId,
      generation: this.#generation,
      documentId,
      revision,
    };
  }

  run(
    input: WandSelectWorkerRunInput,
    signal?: AbortSignal,
  ): Promise<WandSelectWorkerOutcome> {
    if (this.#pending) {
      this.cancel('Superseded by a newer selection request.');
    }
    if (input.identity.generation !== this.#generation) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The selection was cancelled.' });
    }
    if (signal?.aborted) {
      return Promise.resolve({ kind: 'cancelled', reason: 'The selection was cancelled.' });
    }

    let worker: Worker;
    try {
      worker = this.#worker ?? this.#createWorker();
    } catch {
      return Promise.resolve({
        kind: 'failed',
        reason: 'Could not start the selection worker.',
      });
    }
    this.#worker = worker;

    const needsUpload = this.#uploadedSourceKey !== input.sourceKey;
    let uploadBuffer: ArrayBuffer | null = null;
    if (needsUpload) {
      const copy = new Uint8Array(input.sourcePixels.data.length);
      copy.set(input.sourcePixels.data);
      uploadBuffer = copy.buffer;
    }

    return new Promise<WandSelectWorkerOutcome>((resolve) => {
      const onMessage = (event: MessageEvent): void => { this.#onMessage(event); };
      const onError = (): void => { this.#failPending('Could not compute the selection.'); };
      const onAbort = (): void => { this.cancel('The selection was cancelled.'); };

      const pending: PendingWandJob = {
        identity: input.identity,
        expectedWidth: input.expectedWidth,
        expectedHeight: input.expectedHeight,
        uploadedSourceBytes: uploadBuffer ? uploadBuffer.byteLength : 0,
        settled: false,
        settle: resolve,
        detach: () => {
          worker.removeEventListener('message', onMessage);
          worker.removeEventListener('error', onError);
          worker.removeEventListener('messageerror', onError);
          signal?.removeEventListener('abort', onAbort);
        },
      };
      this.#pending = pending;

      worker.addEventListener('message', onMessage);
      worker.addEventListener('error', onError);
      worker.addEventListener('messageerror', onError);
      signal?.addEventListener('abort', onAbort, { once: true });

      try {
        if (uploadBuffer) {
          worker.postMessage({
            kind: 'run',
            identity: input.identity,
            sourceKey: input.sourceKey,
            uploadSource: {
              sourceKey: input.sourceKey,
              width: input.sourcePixels.width,
              height: input.sourcePixels.height,
              pixels: uploadBuffer,
            },
            operation: input.operation,
          }, [uploadBuffer]);
          this.#uploadedSourceKey = input.sourceKey;
        } else {
          worker.postMessage({
            kind: 'run',
            identity: input.identity,
            sourceKey: input.sourceKey,
            uploadSource: null,
            operation: input.operation,
          });
        }
      } catch {
        this.#failPending('Could not compute the selection.');
      }
    });
  }

  cancel(reason: string): void {
    this.#generation += 1;
    const pending = this.#pending;
    if (pending) {
      // Only destroy the worker thread when a synchronous kernel is actually
      // occupying it; an idle worker keeps its uploaded source buffer warm.
      this.#terminate();
    }
    if (pending && !pending.settled) {
      pending.settled = true;
      pending.detach();
      this.#pending = null;
      pending.settle({ kind: 'cancelled', reason });
    }
    this.#pending = null;
  }

  dispose(): void {
    this.#generation += 1;
    const pending = this.#pending;
    this.#terminate();
    if (pending && !pending.settled) {
      pending.settled = true;
      pending.detach();
      this.#pending = null;
      pending.settle({
        kind: 'cancelled',
        reason: 'The selection was cancelled because the editor view closed.',
      });
    }
    this.#pending = null;
  }

  #terminate(): void {
    const worker = this.#worker;
    this.#worker = null;
    this.#uploadedSourceKey = null;
    if (!worker) return;
    try { worker.terminate(); } catch { /* already terminated */ }
  }

  #failPending(reason: string): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;
    pending.settled = true;
    pending.detach();
    this.#pending = null;
    this.#generation += 1;
    this.#terminate();
    pending.settle({ kind: 'failed', reason });
  }

  #onMessage(event: MessageEvent): void {
    const pending = this.#pending;
    if (!pending || pending.settled) return;

    const response: unknown = event.data;
    if (!isWorkerResponse(response)) return;
    if (response.identity.generation !== this.#generation) return;
    if (!identityMatches(pending.identity, response.identity)) return;

    pending.settled = true;
    pending.detach();
    this.#pending = null;

    if (response.kind === 'failed') {
      if (response.reason === 'missing-source') {
        this.#uploadedSourceKey = null;
      }
      pending.settle({
        kind: 'failed',
        reason: 'Could not compute the selection.',
      });
      return;
    }

    const expectedFloats = pending.expectedWidth * pending.expectedHeight;
    if (
      response.width !== pending.expectedWidth
      || response.height !== pending.expectedHeight
      || response.maskBuffer.byteLength !== expectedFloats * 4
    ) {
      pending.settle({
        kind: 'failed',
        reason: 'Could not verify the selection output.',
      });
      return;
    }

    const selection = createSelectionFromNormalizedMask(
      response.width,
      response.height,
      new Float32Array(response.maskBuffer),
      response.feather,
      response.bounds ? { ...response.bounds } : null,
    );

    if (response.blockSummary) {
      const expectedBlocks = response.blockSummary.cols * response.blockSummary.rows;
      if (response.blockSummary.statesBuffer.byteLength === expectedBlocks) {
        attachSelectionBlockSummary(selection, {
          width: response.width,
          height: response.height,
          cols: response.blockSummary.cols,
          rows: response.blockSummary.rows,
          states: new Uint8Array(response.blockSummary.statesBuffer),
        });
      }
    }

    pending.settle({
      kind: 'ok',
      selection,
      timings: response.timings,
      uploadedSourceBytes: pending.uploadedSourceBytes,
    });
  }
}

let reducedScratchBuffer = new Uint8Array(0);

function ensureScratchRgba(byteLength: number): Uint8Array {
  if (reducedScratchBuffer.length < byteLength) {
    reducedScratchBuffer = new Uint8Array(byteLength);
  }
  return reducedScratchBuffer.subarray(0, byteLength);
}

function scaleLayerGeometryForPreview(
  layer: RasterLayerGeometry,
  sourceScaleX: number,
  sourceScaleY: number,
  docScaleX: number,
  docScaleY: number,
  reducedSourceWidth: number,
  reducedSourceHeight: number,
): RasterLayerGeometry {
  return {
    offset: {
      x: layer.offset.x * docScaleX,
      y: layer.offset.y * docScaleY,
    },
    rotation: layer.rotation,
    size: {
      w: Math.max(1, layer.size.w * docScaleX),
      h: Math.max(1, layer.size.h * docScaleY),
    },
    sourceSize: {
      w: reducedSourceWidth,
      h: reducedSourceHeight,
    },
    quad: layer.quad
      ? {
          corners: [
            { x: layer.quad.corners[0].x * docScaleX, y: layer.quad.corners[0].y * docScaleY },
            { x: layer.quad.corners[1].x * docScaleX, y: layer.quad.corners[1].y * docScaleY },
            { x: layer.quad.corners[2].x * docScaleX, y: layer.quad.corners[2].y * docScaleY },
            { x: layer.quad.corners[3].x * docScaleX, y: layer.quad.corners[3].y * docScaleY },
          ],
        }
      : (sourceScaleX !== 1 || sourceScaleY !== 1 ? null : null),
  };
}

/**
 * Computes a fast (~1–3 ms) downsampled preview selection for interactive hover
 * and immediate click feedback on multi-megapixel images while the worker
 * computes the exact full-resolution mask.
 *
 * The returned `Selection` carries a `ReducedSelectionPreviewGrid` rather than
 * a full-document `Float32Array`, avoiding 100–200 MB allocations per frame; it
 * is strictly presentation-only and is never committed to `document.selection`.
 */
export function computeReducedWandPreview(
  sourcePixels: PixelBuffer,
  sampleX: number,
  sampleY: number,
  options: WandSelectOptions,
  layerToDocument: WandSelectLayerToDocumentSpec | null,
  featherRadius: number,
  maxEdge = 768,
): Selection | null {
  const srcWidth = sourcePixels.width;
  const srcHeight = sourcePixels.height;
  if (
    srcWidth <= 0
    || srcHeight <= 0
    || sampleX < 0
    || sampleY < 0
    || sampleX >= srcWidth
    || sampleY >= srcHeight
  ) {
    return null;
  }

  const scale = Math.min(1, maxEdge / Math.max(srcWidth, srcHeight));
  const gridWidth = Math.max(1, Math.round(srcWidth * scale));
  const gridHeight = Math.max(1, Math.round(srcHeight * scale));
  const srcData = sourcePixels.data;

  let gridBuffer: PixelBuffer;
  let rx: number;
  let ry: number;

  if (gridWidth === srcWidth && gridHeight === srcHeight) {
    gridBuffer = sourcePixels;
    rx = sampleX;
    ry = sampleY;
  } else {
    const subsampled = ensureScratchRgba(gridWidth * gridHeight * 4);
    const invScaleX = srcWidth / gridWidth;
    const invScaleY = srcHeight / gridHeight;

    for (let gy = 0; gy < gridHeight; gy += 1) {
      const sy = Math.min(srcHeight - 1, Math.floor((gy + 0.5) * invScaleY));
      const srcRow = sy * srcWidth;
      const dstRow = gy * gridWidth;

      for (let gx = 0; gx < gridWidth; gx += 1) {
        const sx = Math.min(srcWidth - 1, Math.floor((gx + 0.5) * invScaleX));
        const sOff = (srcRow + sx) * 4;
        const dOff = (dstRow + gx) * 4;
        subsampled[dOff] = srcData[sOff]!;
        subsampled[dOff + 1] = srcData[sOff + 1]!;
        subsampled[dOff + 2] = srcData[sOff + 2]!;
        subsampled[dOff + 3] = srcData[sOff + 3]!;
      }
    }

    rx = Math.min(gridWidth - 1, Math.max(0, Math.floor((sampleX + 0.5) * (gridWidth / srcWidth))));
    ry = Math.min(gridHeight - 1, Math.max(0, Math.floor((sampleY + 0.5) * (gridHeight / srcHeight))));
    // Preserve the exact clicked pixel as the reduced seed so subsampling never
    // shifts the reference colour onto an adjacent highlight or edge pixel.
    const exactSrcOff = (sampleY * srcWidth + sampleX) * 4;
    const seedDstOff = (ry * gridWidth + rx) * 4;
    subsampled[seedDstOff] = srcData[exactSrcOff]!;
    subsampled[seedDstOff + 1] = srcData[exactSrcOff + 1]!;
    subsampled[seedDstOff + 2] = srcData[exactSrcOff + 2]!;
    subsampled[seedDstOff + 3] = srcData[exactSrcOff + 3]!;

    gridBuffer = { width: gridWidth, height: gridHeight, data: subsampled };
  }

  let reducedSelection = computeWandSelection(gridBuffer, rx, ry, options);
  const documentWidth = layerToDocument ? layerToDocument.documentWidth : srcWidth;
  const documentHeight = layerToDocument ? layerToDocument.documentHeight : srcHeight;

  if (layerToDocument) {
    const { layer } = layerToDocument;
    const isFullDocumentIdentity = layer.rotation === 0
      && !layer.quad
      && layer.offset.x === 0
      && layer.offset.y === 0
      && layer.size.w === documentWidth
      && layer.size.h === documentHeight;

    if (!isFullDocumentIdentity) {
      const docScale = Math.min(1, maxEdge / Math.max(documentWidth, documentHeight));
      const docGridWidth = Math.max(1, Math.round(documentWidth * docScale));
      const docGridHeight = Math.max(1, Math.round(documentHeight * docScale));
      const scaledLayer = scaleLayerGeometryForPreview(
        layer,
        gridWidth / srcWidth,
        gridHeight / srcHeight,
        docGridWidth / documentWidth,
        docGridHeight / documentHeight,
        gridWidth,
        gridHeight,
      );
      reducedSelection = sourceSelectionToDocumentOwned(
        reducedSelection,
        scaledLayer,
        {
          width: docGridWidth,
          height: docGridHeight,
        },
      );
    }
  }

  if (featherRadius > 0 && reducedSelection.bounds) {
    const previewFeather = featherRadius * (reducedSelection.width / Math.max(1, documentWidth));
    if (previewFeather >= 0.5) {
      reducedSelection = applyFeatherRadius(reducedSelection, previewFeather, true);
    }
  }

  return createReducedPreviewSelection(
    documentWidth,
    documentHeight,
    {
      gridWidth: reducedSelection.width,
      gridHeight: reducedSelection.height,
      data: reducedSelection.data,
      bounds: reducedSelection.bounds,
    },
    featherRadius,
  );
}
