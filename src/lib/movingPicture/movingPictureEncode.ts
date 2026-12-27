import type { AiMade } from '@/lib/aiMadeType';
import {
  embedJpegExportMetadata,
  embedPngExportMetadata,
  exportMetadataXmp,
} from '@/lib/export/metadata';

import type {
  BeforeAfterKind,
  BeforeAfterLabels,
  BeforeAfterMotionFormat,
  BeforeAfterStillFormat,
  BeforeAfterStillLayout,
} from './beforeAfterPlan';
import type { BeforeAfterFrameSources } from './beforeAfterRenderer';
import type { MovingPictureFrameSet, RgbaFrame } from './frameRenderer';
import MovingPictureEncodeWorker from './movingPictureEncode.worker?worker';
import type {
  BeforeAfterWorkerRequest,
  MovingPictureWorkerRequest,
  MovingPictureWorkerResponse,
  SharedMovingPictureWorkerRequest,
  TransferredRgbaFrame,
} from './movingPictureEncode.worker';
import type { FocalPoint, MovingPictureFormat, MovingPictureKind } from './movingPicturePlan';

export interface MovingPictureEncodeRequest {
  readonly format: MovingPictureFormat;
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly sources: MovingPictureFrameSet;
  /** Written into an MP4 as the usual note that AI took part. A GIF has no place for it. */
  readonly aiMade?: AiMade;
}

export interface BeforeAfterMotionEncodeRequest {
  readonly format: BeforeAfterMotionFormat;
  readonly kind: Exclude<BeforeAfterKind, 'still'>;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly labels: BeforeAfterLabels;
  readonly sources: BeforeAfterFrameSources;
  readonly aiMade?: AiMade;
}

export interface BeforeAfterStillEncodeRequest {
  readonly format: BeforeAfterStillFormat;
  readonly width: number;
  readonly height: number;
  readonly focus: FocalPoint;
  readonly stillLayout: BeforeAfterStillLayout;
  readonly stillSplit: number;
  readonly labels: BeforeAfterLabels;
  readonly sources: BeforeAfterFrameSources;
  readonly aiMade?: AiMade;
}

const cancelled = () => new DOMException('Cancelled', 'AbortError');

/** A copy to hand over: the window goes on playing its own frames. */
const handedOver = ({ data, height, width }: RgbaFrame): TransferredRgbaFrame => ({ width, height, buffer: data.slice().buffer });

function runWorkerEncode(
  request: SharedMovingPictureWorkerRequest,
  transfers: Transferable[],
  mimeType: string,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  onEstimate?: (bytes: number) => void,
): Promise<Blob> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return; }
    const worker = new MovingPictureEncodeWorker();
    const finish = (settle: () => void) => {
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      settle();
    };
    const onAbort = () => finish(() => reject(cancelled()));
    signal.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('error', (event) => finish(() => reject(new Error(event.message))));
    worker.addEventListener('message', ({ data: message }: MessageEvent<MovingPictureWorkerResponse>) => {
      if (message.type === 'progress') onProgress(message.fraction);
      else if (message.type === 'need-photo') return;
      else if (message.type === 'estimate') onEstimate?.(message.bytes);
      else if (message.type === 'error') finish(() => reject(new Error(message.message)));
      else finish(() => resolve(new Blob([message.buffer], { type: mimeType })));
    });
    worker.postMessage(request, transfers);
  });
}

/** Makes the file in a worker of its own. Cancel ends the worker, whatever it is doing. */
export function encodeMovingPicture(
  { aiMade, sources, ...settings }: MovingPictureEncodeRequest,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  onEstimate?: (bytes: number) => void,
): Promise<Blob> {
  // Only the frames this movement shows. The last stage of Built up is the photo itself.
  const after = handedOver(sources.after);
  const before = settings.kind === 'before-after' && sources.before ? handedOver(sources.before) : null;
  const stages = settings.kind === 'built-up' ? sources.stages.filter((stage) => stage !== sources.after).map(handedOver) : [];
  const request: MovingPictureWorkerRequest = {
    ...settings, after, before, stages, xmpPacket: aiMade ? exportMetadataXmp({ aiMade }) : null,
  };
  const transfers = [after, before, ...stages].flatMap((frame) => (frame ? [frame.buffer] : []));
  return runWorkerEncode(request, transfers, settings.format === 'mp4' ? 'video/mp4' : 'image/gif', onProgress, signal, onEstimate);
}

/** Encodes a Before-and-After film or sliding line in the shared moving-picture worker. */
export function encodeBeforeAfterMotion(
  { aiMade, sources, ...settings }: BeforeAfterMotionEncodeRequest,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
  onEstimate?: (bytes: number) => void,
): Promise<Blob> {
  const before = handedOver(sources.before);
  const after = handedOver(sources.after);
  const middleSteps = settings.kind === 'film'
    ? sources.steps.slice(1, -1).map(handedOver)
    : [];
  const request: BeforeAfterWorkerRequest = {
    mode: 'before-after',
    ...settings,
    stillLayout: 'split',
    stillSplit: 0.5,
    before,
    after,
    middleSteps,
    stepDeltas: settings.kind === 'film' ? sources.stepDeltas : [1],
    xmpPacket: aiMade ? exportMetadataXmp({ aiMade }) : null,
  };
  const transfers = [before, after, ...middleSteps].map((frame) => frame.buffer);
  return runWorkerEncode(request, transfers, settings.format === 'mp4' ? 'video/mp4' : 'image/gif', onProgress, signal, onEstimate);
}

/** Encodes a Before-and-After still (both halves or side by side) in the shared worker so the UI stays responsive. */
export async function encodeBeforeAfterStill(
  request: BeforeAfterStillEncodeRequest,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<Blob> {
  const before = handedOver(request.sources.before);
  const after = handedOver(request.sources.after);
  const mimeType = request.format === 'png' ? 'image/png' : 'image/jpeg';
  const workerRequest: BeforeAfterWorkerRequest = {
    mode: 'before-after',
    format: request.format,
    kind: 'still',
    width: request.width,
    height: request.height,
    durationSec: 5,
    focus: request.focus,
    stillLayout: request.stillLayout,
    stillSplit: request.stillSplit,
    labels: request.labels,
    before,
    after,
    middleSteps: [],
    stepDeltas: [1],
    xmpPacket: null,
  };
  const blob = await runWorkerEncode(workerRequest, [before.buffer, after.buffer], mimeType, onProgress, signal);
  if (signal.aborted) throw cancelled();
  if (!request.aiMade) return blob;
  const raw = new Uint8Array(await blob.arrayBuffer());
  const marked = request.format === 'png'
    ? embedPngExportMetadata(raw, { aiMade: request.aiMade })
    : embedJpegExportMetadata(raw, { aiMade: request.aiMade });
  return new Blob([marked.buffer.slice(marked.byteOffset, marked.byteOffset + marked.byteLength) as ArrayBuffer], { type: mimeType });
}
