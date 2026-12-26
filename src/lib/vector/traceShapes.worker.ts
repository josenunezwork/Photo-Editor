/// <reference lib="webworker" />
import type { VectorContent } from '@/model/VectorContent';

import {
  preparePictureForTrace,
  tracePreparedPicture,
  type PreparedTracePicture,
} from './tracePicture';
import {
  TRACE_MAX_WORKING_PIXELS,
  TraceCancelledError,
  type TraceCancelSignal,
  type TraceOptions,
  type TracePictureAnalysis,
  type TraceResult,
} from './traceTypes';

export type TraceWorkerRequest =
  | {
    readonly type: 'initCancelBuffer';
    readonly buffer: SharedArrayBuffer;
  }
  | {
    readonly type: 'prepare';
    readonly jobId: number;
    readonly width: number;
    readonly height: number;
    readonly rgbaBuffer: ArrayBuffer;
    readonly maxWorkingPixels?: number;
    readonly cachedAnalysis?: TracePictureAnalysis;
  }
  | {
    readonly type: 'trace';
    readonly jobId: number;
    readonly options: TraceOptions;
    readonly previewMaxPixels?: number;
  }
  | {
    readonly type: 'rasterize';
    readonly jobId: number;
    readonly content: VectorContent;
    readonly width: number;
    readonly height: number;
    readonly originX: number;
    readonly originY: number;
  };

export type TraceWorkerResponse =
  | { readonly type: 'progress'; readonly jobId: number; readonly progress: number }
  | { readonly type: 'prepared'; readonly jobId: number; readonly analysis: TracePictureAnalysis }
  | { readonly type: 'traced'; readonly jobId: number; readonly result: TraceResult }
  | {
    readonly type: 'rasterized';
    readonly jobId: number;
    readonly width: number;
    readonly height: number;
    readonly rgbaBuffer: ArrayBuffer;
  }
  | { readonly type: 'rasterizeUnavailable'; readonly jobId: number }
  | { readonly type: 'cancelled'; readonly jobId: number }
  | { readonly type: 'error'; readonly jobId: number; readonly message: string };

const workerScope = self as DedicatedWorkerGlobalScope;

let preparedFull: PreparedTracePicture | null = null;
let preparedPreview: PreparedTracePicture | null = null;
let preparedPreviewCap = 0;
let rawSource: { readonly rgba: Uint8ClampedArray; readonly width: number; readonly height: number } | null = null;
let cancelView: Int32Array | null = null;

function makeSignal(jobId: number): TraceCancelSignal {
  return {
    get aborted(): boolean {
      // Monotonic watermark: a later job's abort still cancels any earlier job still unwinding.
      return cancelView !== null && Atomics.load(cancelView, 0) >= jobId;
    },
  };
}

/**
 * Rasterizes solid-fill traced vector shapes inside the worker via `OffscreenCanvas` + `Path2D`,
 * applying the exact `origin` coordinate shift used by `drawnOnPhoto(renderVectorToPixels, layer)`.
 */
function rasterizeVectorOffscreen(
  content: VectorContent,
  width: number,
  height: number,
  originX: number,
  originY: number,
): Uint8ClampedArray | null {
  if (typeof OffscreenCanvas === 'undefined' || typeof Path2D === 'undefined') return null;
  const w = Math.max(1, Math.floor(width));
  const h = Math.max(1, Math.floor(height));
  const canvas = new OffscreenCanvas(w, h);
  // Software-backed OffscreenCanvas avoids GPU-to-CPU SwiftShader/WebGL contention on getImageData.
  const ctx = canvas.getContext('2d', { willReadFrequently: true });
  if (!ctx) return null;

  ctx.clearRect(0, 0, w, h);
  if (originX !== 0 || originY !== 0) ctx.translate(-originX, -originY);

  for (const shape of content.shapes) {
    if (!shape.fill.enabled || shape.fill.alpha <= 0) continue;
    const path2d = new Path2D();
    for (const subpath of shape.path.subpaths) {
      const anchors = subpath.anchors;
      const first = anchors[0];
      if (!first) continue;
      path2d.moveTo(first.x + originX, first.y + originY);
      const count = subpath.closed ? anchors.length : anchors.length - 1;
      for (let i = 0; i < count; i += 1) {
        const from = anchors[i]!;
        const to = anchors[(i + 1) % anchors.length]!;
        const c1 = from.hOut ?? null;
        const c2 = to.hIn ?? null;
        if (c1 || c2) {
          path2d.bezierCurveTo(
            (c1?.x ?? from.x) + originX,
            (c1?.y ?? from.y) + originY,
            (c2?.x ?? to.x) + originX,
            (c2?.y ?? to.y) + originY,
            to.x + originX,
            to.y + originY,
          );
        } else {
          path2d.lineTo(to.x + originX, to.y + originY);
        }
      }
      if (subpath.closed) path2d.closePath();
    }
    ctx.globalAlpha = Math.max(0, Math.min(1, shape.fill.alpha));
    ctx.fillStyle = shape.fill.color;
    ctx.fill(path2d, 'nonzero');
  }
  ctx.globalAlpha = 1;
  return ctx.getImageData(0, 0, w, h).data;
}

workerScope.addEventListener('message', (event: MessageEvent<TraceWorkerRequest>) => {
  const req = event.data;
  if (!req) return;

  if (req.type === 'initCancelBuffer') {
    cancelView = new Int32Array(req.buffer);
    return;
  }

  if (req.type === 'prepare') {
    const signal = makeSignal(req.jobId);
    try {
      if (signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      const rgba = new Uint8ClampedArray(req.rgbaBuffer);
      rawSource = { rgba, width: req.width, height: req.height };
      preparedPreview = null;
      preparedPreviewCap = 0;
      preparedFull = preparePictureForTrace(
        rgba,
        req.width,
        req.height,
        req.maxWorkingPixels ?? TRACE_MAX_WORKING_PIXELS,
        req.cachedAnalysis,
      );
      if (signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      workerScope.postMessage({
        type: 'prepared',
        jobId: req.jobId,
        analysis: preparedFull.analysis,
      } satisfies TraceWorkerResponse);
    } catch (error) {
      if (error instanceof TraceCancelledError || signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
      } else {
        workerScope.postMessage({
          type: 'error',
          jobId: req.jobId,
          message: error instanceof Error ? error.message : 'Could not inspect the picture.',
        } satisfies TraceWorkerResponse);
      }
    }
    return;
  }

  if (req.type === 'trace') {
    if (!preparedFull) {
      workerScope.postMessage({
        type: 'error',
        jobId: req.jobId,
        message: 'Picture is not ready to trace yet.',
      } satisfies TraceWorkerResponse);
      return;
    }

    const signal = makeSignal(req.jobId);
    try {
      if (signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      let target = preparedFull;
      if (
        req.previewMaxPixels
        && rawSource
        && preparedFull.working.width * preparedFull.working.height > req.previewMaxPixels
      ) {
        if (!preparedPreview || preparedPreviewCap !== req.previewMaxPixels) {
          preparedPreview = preparePictureForTrace(
            rawSource.rgba,
            rawSource.width,
            rawSource.height,
            req.previewMaxPixels,
            preparedFull.analysis,
          );
          preparedPreviewCap = req.previewMaxPixels;
        }
        target = preparedPreview;
      }

      let lastReported = -1;
      const result = tracePreparedPicture(target, req.options, {
        signal,
        onProgress: (progress) => {
          if (progress - lastReported >= 0.05 || progress >= 1) {
            lastReported = progress;
            workerScope.postMessage({
              type: 'progress',
              jobId: req.jobId,
              progress,
            } satisfies TraceWorkerResponse);
          }
        },
      });
      if (signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      workerScope.postMessage({
        type: 'traced',
        jobId: req.jobId,
        result,
      } satisfies TraceWorkerResponse);
    } catch (error) {
      if (error instanceof TraceCancelledError || signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
      } else {
        workerScope.postMessage({
          type: 'error',
          jobId: req.jobId,
          message: error instanceof Error ? error.message : 'Could not trace the picture.',
        } satisfies TraceWorkerResponse);
      }
    }
    return;
  }

  if (req.type === 'rasterize') {
    const signal = makeSignal(req.jobId);
    try {
      if (signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      const pixels = rasterizeVectorOffscreen(req.content, req.width, req.height, req.originX, req.originY);
      if (signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      if (!pixels) {
        workerScope.postMessage({ type: 'rasterizeUnavailable', jobId: req.jobId } satisfies TraceWorkerResponse);
        return;
      }
      const rgbaBuffer: ArrayBuffer = pixels.buffer instanceof ArrayBuffer
        && pixels.byteOffset === 0
        && pixels.byteLength === pixels.buffer.byteLength
        ? pixels.buffer
        : new Uint8Array(pixels).buffer;
      workerScope.postMessage(
        {
          type: 'rasterized',
          jobId: req.jobId,
          width: req.width,
          height: req.height,
          rgbaBuffer,
        } satisfies TraceWorkerResponse,
        [rgbaBuffer],
      );
    } catch (error) {
      if (error instanceof TraceCancelledError || signal.aborted) {
        workerScope.postMessage({ type: 'cancelled', jobId: req.jobId } satisfies TraceWorkerResponse);
      } else {
        workerScope.postMessage({
          type: 'error',
          jobId: req.jobId,
          message: error instanceof Error ? error.message : 'Could not rasterize traced shapes.',
        } satisfies TraceWorkerResponse);
      }
    }
  }
});
