/// <reference lib="webworker" />
import type { AddedLightLamp } from '@/model/AddedLight';

import {
  analyzePhotoForLight,
  computeLampMasksAsync,
  LightFieldCancelledError,
  type LightPhotoAnalysis,
} from './lightField';

export type LightWorkerRequest =
  | {
      readonly type: 'analyze';
      readonly jobId: number;
      readonly width: number;
      readonly height: number;
      readonly rgbaBuffer: ArrayBuffer;
    }
  | {
      readonly type: 'render-masks';
      readonly jobId: number;
      readonly lamps: readonly AddedLightLamp[];
      readonly targetWidth: number;
      readonly targetHeight: number;
    }
  | {
      readonly type: 'cancel';
      readonly jobId: number;
    };

export type LightWorkerResponse =
  | { readonly type: 'progress'; readonly jobId: number; readonly progress: number }
  | { readonly type: 'analyzed'; readonly jobId: number; readonly analysis: LightPhotoAnalysis }
  | {
      readonly type: 'masks';
      readonly jobId: number;
      readonly masks: ReadonlyArray<{ readonly lampId: string; readonly alpha8Buffer: ArrayBuffer }>;
    }
  | { readonly type: 'cancelled'; readonly jobId: number }
  | { readonly type: 'error'; readonly jobId: number; readonly message: string };

let cachedSource: {
  readonly width: number;
  readonly height: number;
  readonly rgba: Uint8ClampedArray;
  readonly analysis: LightPhotoAnalysis;
} | null = null;

const cancelledJobs = new Set<number>();
let activeRenderJobId = 0;
let renderQueue: Promise<void> = Promise.resolve();

/** Yields to the worker message queue with 0 ms delay so `cancel` messages preempt long 24 MP renders. */
function yieldWorkerSlice(): Promise<void> {
  if (typeof MessageChannel !== 'undefined') {
    return new Promise<void>((resolve) => {
      const channel = new MessageChannel();
      channel.port1.onmessage = () => {
        channel.port1.close();
        channel.port2.close();
        resolve();
      };
      channel.port2.postMessage(null);
    });
  }
  return new Promise<void>((resolve) => {
    setTimeout(resolve, 0);
  });
}

self.onmessage = (event: MessageEvent<LightWorkerRequest>) => {
  const msg = event.data;
  if (!msg) return;

  if (msg.type === 'cancel') {
    cancelledJobs.add(msg.jobId);
    return;
  }

  if (msg.type === 'analyze') {
    cancelledJobs.clear();
    if (activeRenderJobId > 0) cancelledJobs.add(activeRenderJobId);
    try {
      const rgba = new Uint8ClampedArray(msg.rgbaBuffer);
      const analysis = analyzePhotoForLight(rgba, msg.width, msg.height, {
        onProgress: (progress) => {
          self.postMessage({ type: 'progress', jobId: msg.jobId, progress } satisfies LightWorkerResponse);
        },
      });
      cachedSource = { width: msg.width, height: msg.height, rgba, analysis };
      // Send copies of analysis buffers so the worker keeps its cached analysis for full-res Keep/settled masks.
      const outAnalysis: LightPhotoAnalysis = {
        ...analysis,
        reliefX: analysis.reliefX.slice(),
        reliefY: analysis.reliefY.slice(),
        lumaForm: analysis.lumaForm.slice(),
        previewMaxLin: analysis.previewMaxLin.slice(),
      };
      self.postMessage(
        { type: 'analyzed', jobId: msg.jobId, analysis: outAnalysis } satisfies LightWorkerResponse,
        [outAnalysis.reliefX.buffer, outAnalysis.reliefY.buffer, outAnalysis.lumaForm.buffer, outAnalysis.previewMaxLin.buffer],
      );
    } catch (error) {
      if (error instanceof LightFieldCancelledError) return;
      self.postMessage({
        type: 'error',
        jobId: msg.jobId,
        message: error instanceof Error ? error.message : 'Light analysis failed.',
      } satisfies LightWorkerResponse);
    }
    return;
  }

  if (msg.type === 'render-masks') {
    // Supersede any older in-flight mask job so only the latest request finishes.
    if (activeRenderJobId > 0) cancelledJobs.add(activeRenderJobId);
    activeRenderJobId = msg.jobId;

    renderQueue = renderQueue.then(async () => {
      if (cancelledJobs.has(msg.jobId)) {
        cancelledJobs.delete(msg.jobId);
        self.postMessage({ type: 'cancelled', jobId: msg.jobId } satisfies LightWorkerResponse);
        return;
      }
      const source = cachedSource;
      if (!source) {
        self.postMessage({
          type: 'error',
          jobId: msg.jobId,
          message: 'Light analysis is not ready.',
        } satisfies LightWorkerResponse);
        return;
      }
      try {
        const { alpha8ByLampId } = await computeLampMasksAsync({
          analysis: source.analysis,
          lamps: msg.lamps,
          targetWidth: msg.targetWidth,
          targetHeight: msg.targetHeight,
          sourceRgba: source.rgba,
          isCancelled: () => cancelledJobs.has(msg.jobId),
          yieldSlice: yieldWorkerSlice,
          onProgress: (progress) => {
            if (!cancelledJobs.has(msg.jobId)) {
              self.postMessage({ type: 'progress', jobId: msg.jobId, progress } satisfies LightWorkerResponse);
            }
          },
        });
        if (cancelledJobs.has(msg.jobId)) {
          cancelledJobs.delete(msg.jobId);
          self.postMessage({ type: 'cancelled', jobId: msg.jobId } satisfies LightWorkerResponse);
          return;
        }
        const masks: Array<{ readonly lampId: string; readonly alpha8Buffer: ArrayBuffer }> = [];
        const transfer: Transferable[] = [];
        for (const [lampId, alpha8] of alpha8ByLampId) {
          const buffer = alpha8.buffer as ArrayBuffer;
          masks.push({ lampId, alpha8Buffer: buffer });
          transfer.push(buffer);
        }
        self.postMessage({ type: 'masks', jobId: msg.jobId, masks } satisfies LightWorkerResponse, transfer);
      } catch (error) {
        cancelledJobs.delete(msg.jobId);
        if (error instanceof LightFieldCancelledError) {
          self.postMessage({ type: 'cancelled', jobId: msg.jobId } satisfies LightWorkerResponse);
          return;
        }
        self.postMessage({
          type: 'error',
          jobId: msg.jobId,
          message: error instanceof Error ? error.message : 'Light mask generation failed.',
        } satisfies LightWorkerResponse);
      } finally {
        if (activeRenderJobId === msg.jobId) activeRenderJobId = 0;
        cancelledJobs.delete(msg.jobId);
      }
    });
  }
};
