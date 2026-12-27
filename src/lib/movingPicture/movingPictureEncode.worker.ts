import {
  beforeAfterFrameCount,
  beforeAfterGifSchedule,
  type BeforeAfterFormat,
  type BeforeAfterKind,
  type BeforeAfterLabels,
  type BeforeAfterStillLayout,
} from './beforeAfterPlan';
import { createBeforeAfterRenderer } from './beforeAfterRenderer';
import { createMovingPictureRenderer, type MovingPictureFrameSet, type RgbaFrame } from './frameRenderer';
import { writeGifStream } from './gifWriter';
import {
  buildGifFrameSchedule,
  type FocalPoint,
  type MovingPictureFormat,
  type MovingPictureKind,
} from './movingPicturePlan';
import { encodeMp4Bytes, encodeMp4FromRenderer } from './mp4EncodeCore';
import { encodeFilmBytes } from './photoFilmEncodeCore';
import type { FilmTimeline } from './photoFilmPlan';
import type { FilmRenderVisuals } from './photoFilmRenderer';

export interface TransferredRgbaFrame {
  readonly width: number;
  readonly height: number;
  readonly buffer: ArrayBuffer;
}

export interface MovingPictureWorkerRequest {
  readonly mode?: 'moving-picture';
  readonly format: MovingPictureFormat;
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly after: TransferredRgbaFrame;
  readonly before: TransferredRgbaFrame | null;
  /** The stages of Built up below the last one, which is `after`. */
  readonly stages: readonly TransferredRgbaFrame[];
  readonly xmpPacket: string | null;
}

export interface BeforeAfterWorkerRequest {
  readonly mode: 'before-after';
  readonly format: BeforeAfterFormat;
  readonly kind: BeforeAfterKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly stillLayout: BeforeAfterStillLayout;
  readonly stillSplit: number;
  readonly labels: BeforeAfterLabels;
  readonly before: TransferredRgbaFrame;
  readonly after: TransferredRgbaFrame;
  /** Intermediate frames strictly between `before` and `after` (for `'film'`). */
  readonly middleSteps: readonly TransferredRgbaFrame[];
  readonly stepDeltas: readonly number[];
  readonly xmpPacket: string | null;
}

export interface PhotoFilmWorkerStartRequest {
  readonly mode: 'film';
  readonly format: MovingPictureFormat;
  readonly width: number;
  readonly height: number;
  readonly timeline: FilmTimeline;
  readonly visuals: FilmRenderVisuals;
  readonly audio: { readonly sampleRate: number; readonly channels: readonly ArrayBuffer[] } | null;
  readonly xmpPacket: string | null;
}

export interface PhotoFilmWorkerPhotoReply {
  readonly mode: 'film-photo';
  readonly index: number;
  readonly bitmap: ImageBitmap | null;
}

export type SharedMovingPictureWorkerRequest = MovingPictureWorkerRequest | BeforeAfterWorkerRequest;

export type MovingPictureWorkerInbound =
  | SharedMovingPictureWorkerRequest
  | PhotoFilmWorkerStartRequest
  | PhotoFilmWorkerPhotoReply;

export type MovingPictureWorkerResponse =
  | { readonly type: 'progress'; readonly fraction: number }
  | { readonly type: 'need-photo'; readonly index: number }
  | { readonly type: 'estimate'; readonly bytes: number }
  | { readonly type: 'done'; readonly buffer: ArrayBuffer; readonly audioDropped?: boolean }
  | { readonly type: 'error'; readonly message: string };

const page = self as unknown as { postMessage(message: MovingPictureWorkerResponse, transfer?: Transferable[]): void };

const toFrame = ({ buffer, height, width }: TransferredRgbaFrame): RgbaFrame => ({ width, height, data: new Uint8ClampedArray(buffer) });

const waitingPhotos = new Map<number, (bitmap: ImageBitmap | null) => void>();

function requestFilmPhoto(index: number): Promise<ImageBitmap | null> {
  return new Promise((resolve) => {
    waitingPhotos.set(index, resolve);
    page.postMessage({ type: 'need-photo', index });
  });
}

function encodeGif(
  { durationSec, focus, height, kind, width }: MovingPictureWorkerRequest,
  sources: MovingPictureFrameSet,
  onProgress: (fraction: number) => void,
  onEstimateBytes: (bytes: number) => void,
): Uint8Array {
  const renderer = createMovingPictureRenderer({ sources, kind, width, height, focus });
  try {
    const schedule = buildGifFrameSchedule(kind, durationSec, sources.stages.length);
    return writeGifStream({
      width,
      height,
      frameCount: schedule.length,
      delayCs: schedule[0]?.delayCs ?? 10,
      frameDelaysCs: schedule.map((slot) => slot.delayCs),
      onProgress,
      onEstimateBytes,
      renderFrame: (index) => renderer.renderRgba(schedule[index]!.phase),
    });
  } finally {
    renderer.dispose();
  }
}

async function encodeBeforeAfterWorker(
  request: BeforeAfterWorkerRequest,
  onProgress: (fraction: number) => void,
  onEstimateBytes: (bytes: number) => void,
): Promise<Uint8Array> {
  const before = toFrame(request.before);
  const after = toFrame(request.after);
  const steps = request.kind === 'film'
    ? [before, ...request.middleSteps.map(toFrame), after]
    : [before, after];
  const renderer = createBeforeAfterRenderer({
    sources: { before, after, steps, stepDeltas: request.stepDeltas },
    kind: request.kind,
    width: request.width,
    height: request.height,
    durationSec: request.durationSec,
    focus: request.focus,
    stillLayout: request.stillLayout,
    stillSplit: request.stillSplit,
    labels: request.labels,
  });
  try {
    if (request.kind === 'still') {
      const canvas = new OffscreenCanvas(request.width, request.height);
      try {
        const ctx = canvas.getContext('2d');
        if (!ctx) throw new Error('There is no room to draw the picture.');
        renderer.renderToContext(0, ctx);
        const mimeType = request.format === 'png' ? 'image/png' : 'image/jpeg';
        const blob = await canvas.convertToBlob({
          type: mimeType,
          ...(request.format === 'jpeg' ? { quality: 0.92 } : {}),
        });
        onProgress(1);
        return new Uint8Array(await blob.arrayBuffer());
      } finally {
        canvas.width = 0;
        canvas.height = 0;
      }
    }
    if (request.format !== 'gif') {
      return await encodeMp4FromRenderer({
        width: request.width,
        height: request.height,
        totalFrames: beforeAfterFrameCount(request.durationSec),
        renderToContext: (phase, drawing) => renderer.renderToContext(phase, drawing),
        xmpPacket: request.xmpPacket,
        onProgress,
      });
    }
    const schedule = beforeAfterGifSchedule(request.kind, request.durationSec, request.stepDeltas);
    return writeGifStream({
      width: request.width,
      height: request.height,
      frameCount: schedule.length,
      delayCs: schedule[0]!.delayCs,
      frameDelaysCs: schedule.map((slot) => slot.delayCs),
      onProgress,
      onEstimateBytes,
      renderFrame: (index) => renderer.renderRgba(schedule[index]!.phase),
    });
  } finally {
    renderer.dispose();
  }
}

self.addEventListener('message', ({ data: request }: MessageEvent<MovingPictureWorkerInbound>) => {
  if (request.mode === 'film-photo') {
    const resolve = waitingPhotos.get(request.index);
    if (resolve) {
      waitingPhotos.delete(request.index);
      resolve(request.bitmap);
    } else {
      request.bitmap?.close();
    }
    return;
  }

  void (async () => {
    const onProgress = (fraction: number) => page.postMessage({ type: 'progress', fraction });
    const onEstimateBytes = (bytes: number) => page.postMessage({ type: 'estimate', bytes });
    try {
      if (request.mode === 'film') {
        const audio = request.audio
          ? { sampleRate: request.audio.sampleRate, channels: request.audio.channels.map((buf) => new Float32Array(buf)) }
          : null;
        const { audioDropped, bytes } = await encodeFilmBytes({
          format: request.format,
          width: request.width,
          height: request.height,
          timeline: request.timeline,
          visuals: request.visuals,
          audio,
          xmpPacket: request.xmpPacket,
          fetchPhoto: requestFilmPhoto,
          onProgress,
        });
        const buffer = bytes.buffer as ArrayBuffer;
        page.postMessage({ type: 'done', buffer, audioDropped }, [buffer]);
        return;
      }

      let bytes: Uint8Array;
      if (request.mode === 'before-after') {
        bytes = await encodeBeforeAfterWorker(request, onProgress, onEstimateBytes);
      } else {
        const after = toFrame(request.after);
        const sources: MovingPictureFrameSet = {
          after, before: request.before && toFrame(request.before), stages: [...request.stages.map(toFrame), after],
        };
        bytes = request.format === 'mp4'
          ? await encodeMp4Bytes({ ...request, sources, onProgress })
          : encodeGif(request, sources, onProgress, onEstimateBytes);
      }
      const buffer = bytes.buffer as ArrayBuffer;
      page.postMessage({ type: 'done', buffer }, [buffer]);
    } catch (error) {
      page.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
