import { createMovingPictureRenderer, type MovingPictureFrameSet, type RgbaFrame } from './frameRenderer';
import { writeGifStream } from './gifWriter';
import {
  frameCountFor,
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
  readonly id: number;
  readonly format: MovingPictureFormat;
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly after: TransferredRgbaFrame;
  readonly before: TransferredRgbaFrame | null;
  readonly stages: readonly TransferredRgbaFrame[];
  readonly lastStageIsAfter?: boolean;
  readonly xmpPacket: string | null;
}

export type MovingPictureWorkerResponse =
  | { readonly id: number; readonly type: 'progress'; readonly fraction: number }
  | { readonly id: number; readonly type: 'done'; readonly buffer: ArrayBuffer }
  | { readonly id: number; readonly type: 'fallback-main-thread' }
  | { readonly id: number; readonly type: 'error'; readonly message: string };

interface WorkerPostScope {
  postMessage(message: MovingPictureWorkerResponse, transfer?: Transferable[]): void;
}

const workerScope = self as unknown as WorkerPostScope;

const toFrame = (item: TransferredRgbaFrame): RgbaFrame => ({
  width: item.width,
  height: item.height,
  data: new Uint8ClampedArray(item.buffer),
});

function rebuildSources(req: MovingPictureWorkerRequest): MovingPictureFrameSet {
  const after = toFrame(req.after);
  const before = req.before ? toFrame(req.before) : null;
  const stages = req.stages.map(toFrame);
  if (req.lastStageIsAfter) stages.push(after);
  return { after, before, stages };
}

function encodeGif(req: MovingPictureWorkerRequest): Uint8Array {
  const renderer = createMovingPictureRenderer({
    sources: rebuildSources(req),
    kind: req.kind,
    width: req.width,
    height: req.height,
    focus: req.focus,
  });

  try {
    const totalFrames = frameCountFor(req.durationSec, 'gif');
    const delayCs = Math.max(2, Math.round(100 / GIF_FPS));

    return writeGifStream({
      width: req.width,
      height: req.height,
      frameCount: totalFrames,
      renderFrame: (index) => renderer.renderRgba(index / totalFrames),
      delayCsFor: () => delayCs,
      onProgress: (fraction) => {
        workerScope.postMessage({ id: req.id, type: 'progress', fraction });
      },
    });
  } finally {
    renderer.dispose();
  }
}

self.addEventListener('message', (event: MessageEvent<MovingPictureWorkerRequest>) => {
  const req = event.data;
  void (async () => {
    try {
      if (req.format === 'mp4') {
        if (typeof VideoEncoder !== 'function' || typeof VideoFrame !== 'function' || typeof OffscreenCanvas === 'undefined') {
          workerScope.postMessage({ id: req.id, type: 'fallback-main-thread' });
          return;
        }
        const bytes = await encodeMp4Bytes({
          kind: req.kind,
          width: req.width,
          height: req.height,
          durationSec: req.durationSec,
          focus: req.focus,
          sources: rebuildSources(req),
          xmpPacket: req.xmpPacket,
          onProgress: (fraction) => {
            workerScope.postMessage({ id: req.id, type: 'progress', fraction });
          },
        });
        const outBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
        workerScope.postMessage({ id: req.id, type: 'done', buffer: outBuffer }, [outBuffer]);
        return;
      }

      const bytes = encodeGif(req);
      const outBuffer = bytes.buffer.slice(bytes.byteOffset, bytes.byteOffset + bytes.byteLength) as ArrayBuffer;
      workerScope.postMessage({ id: req.id, type: 'done', buffer: outBuffer }, [outBuffer]);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'Moving picture encoding failed.';
      workerScope.postMessage({ id: req.id, type: 'error', message });
    }
  })();
});
