import MovingPictureEncodeWorker from './movingPictureEncode.worker?worker';
import type {
  MovingPictureWorkerResponse,
  PhotoFilmWorkerPhotoReply,
  PhotoFilmWorkerStartRequest,
} from './movingPictureEncode.worker';
import type { MovingPictureFormat } from './movingPicturePlan';
import type { FilmTimeline } from './photoFilmPlan';
import type { FilmRenderVisuals } from './photoFilmRenderer';

export interface FilmEncodeAudioPayload {
  readonly sampleRate: number;
  readonly channels: readonly Float32Array[];
}

export interface PhotoFilmEncodeRequest {
  readonly format: MovingPictureFormat;
  readonly width: number;
  readonly height: number;
  readonly timeline: FilmTimeline;
  readonly visuals: FilmRenderVisuals;
  readonly audio?: FilmEncodeAudioPayload | null;
  readonly xmpPacket?: string | null;
  /** Supplies one bounded `ImageBitmap` for photo `index` on demand; ownership transfers to the worker. */
  readonly loadPhotoBitmap: (index: number, signal: AbortSignal) => Promise<ImageBitmap | null>;
}

export interface PhotoFilmEncodeResult {
  readonly blob: Blob;
  readonly audioDropped: boolean;
}

const cancelled = () => new DOMException('Cancelled', 'AbortError');

/**
 * Encodes a photo film in the shared `movingPictureEncode.worker`, streaming one
 * photo ahead on demand so peak memory stays level across 5 to 60 photos.
 * Aborting `signal` immediately terminates the worker and leaves nothing behind.
 */
export function encodePhotoFilm(
  request: PhotoFilmEncodeRequest,
  onProgress: (fraction: number) => void,
  signal: AbortSignal,
): Promise<PhotoFilmEncodeResult> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) { reject(cancelled()); return; }

    const worker = new MovingPictureEncodeWorker();
    let settled = false;

    const finish = (settle: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      worker.terminate();
      settle();
    };

    const onAbort = () => finish(() => reject(cancelled()));
    signal.addEventListener('abort', onAbort, { once: true });
    worker.addEventListener('error', (event) => finish(() => reject(new Error(event.message || 'Film export failed.'))));

    worker.addEventListener('message', ({ data: message }: MessageEvent<MovingPictureWorkerResponse>) => {
      if (settled) return;
      if (message.type === 'progress') {
        onProgress(message.fraction);
        return;
      }
      if (message.type === 'estimate') return;
      if (message.type === 'need-photo') {
        void request.loadPhotoBitmap(message.index, signal).then((bitmap) => {
          if (settled || signal.aborted) {
            bitmap?.close();
            return;
          }
          const reply: PhotoFilmWorkerPhotoReply = { mode: 'film-photo', index: message.index, bitmap };
          worker.postMessage(reply, bitmap ? [bitmap] : []);
        }).catch(() => {
          if (settled || signal.aborted) return;
          const reply: PhotoFilmWorkerPhotoReply = { mode: 'film-photo', index: message.index, bitmap: null };
          worker.postMessage(reply);
        });
        return;
      }
      if (message.type === 'error') {
        finish(() => reject(new Error(message.message)));
        return;
      }
      finish(() => resolve({
        blob: new Blob([message.buffer], {
          type: request.format === 'mp4' ? 'video/mp4' : 'image/gif',
        }),
        audioDropped: Boolean(message.audioDropped),
      }));
    });

    const audioCopies = request.audio
      ? request.audio.channels.map((ch) => ch.slice().buffer)
      : null;

    const start: PhotoFilmWorkerStartRequest = {
      mode: 'film',
      format: request.format,
      width: request.width,
      height: request.height,
      timeline: request.timeline,
      visuals: request.visuals,
      audio: request.audio && audioCopies
        ? { sampleRate: request.audio.sampleRate, channels: audioCopies }
        : null,
      xmpPacket: request.xmpPacket ?? null,
    };
    worker.postMessage(start, audioCopies ?? []);
  });
}
