import { createMovingPictureRenderer, type MovingPictureFrameSet, type RgbaFrame } from './frameRenderer';
import { writeGifStream } from './gifWriter';
import {
  buildGifFrameSchedule,
  GIF_FPS,
  type FocalPoint,
  type MovingPictureFormat,
  type MovingPictureKind,
} from './movingPicturePlan';
import { encodeMp4Bytes } from './mp4EncodeCore';

export interface TransferredRgbaFrame {
  readonly width: number;
  readonly height: number;
  readonly buffer: ArrayBuffer;
}

export interface MovingPictureWorkerRequest {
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

export type MovingPictureWorkerResponse =
  | { readonly type: 'progress'; readonly fraction: number }
  | { readonly type: 'estimate'; readonly bytes: number }
  | { readonly type: 'done'; readonly buffer: ArrayBuffer }
  | { readonly type: 'error'; readonly message: string };

const page = self as unknown as { postMessage(message: MovingPictureWorkerResponse, transfer?: Transferable[]): void };

const toFrame = ({ buffer, height, width }: TransferredRgbaFrame): RgbaFrame => ({ width, height, data: new Uint8ClampedArray(buffer) });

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
      delayCs: schedule[0]?.delayCs ?? 100 / GIF_FPS,
      frameDelaysCs: schedule.map((slot) => slot.delayCs),
      onProgress,
      onEstimateBytes,
      renderFrame: (index) => renderer.renderRgba(schedule[index]!.phase),
    });
  } finally {
    renderer.dispose();
  }
}

self.addEventListener('message', ({ data: request }: MessageEvent<MovingPictureWorkerRequest>) => {
  void (async () => {
    const onProgress = (fraction: number) => page.postMessage({ type: 'progress', fraction });
    const onEstimateBytes = (bytes: number) => page.postMessage({ type: 'estimate', bytes });
    try {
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
