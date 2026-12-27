import { createMovingPictureRenderer, type MovingPictureFrameSet, type RgbaFrame } from './frameRenderer';
import { writeGifStream } from './gifWriter';
import {
  buildGifFrameSchedule,
  type FocalPoint,
  type MovingPictureFormat,
  type MovingPictureKind,
} from './movingPicturePlan';
import { encodeMp4Bytes } from './mp4EncodeCore';
import { encodeFilmBytes } from './photoFilmEncodeCore';
import type { FilmTimeline } from './photoFilmPlan';
import type { FilmRenderVisuals } from './photoFilmRenderer';

export interface TransferredRgbaFrame {
  readonly width: number;
  readonly height: number;
  readonly buffer: ArrayBuffer;
}

export interface MovingPictureWorkerRequest {
  readonly mode?: 'single';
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

export type MovingPictureWorkerInbound =
  | MovingPictureWorkerRequest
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

      const after = toFrame(request.after);
      const sources: MovingPictureFrameSet = {
        after, before: request.before && toFrame(request.before), stages: [...request.stages.map(toFrame), after],
      };
      const bytes = request.format === 'mp4'
        ? await encodeMp4Bytes({ ...request, sources, onProgress })
        : encodeGif(request, sources, onProgress, onEstimateBytes);
      const buffer = bytes.buffer as ArrayBuffer;
      page.postMessage({ type: 'done', buffer }, [buffer]);
    } catch (error) {
      page.postMessage({ type: 'error', message: error instanceof Error ? error.message : String(error) });
    }
  })();
});
