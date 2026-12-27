import type { AiMade } from '@/lib/aiMadeType';
import { exportMetadataXmp } from '@/lib/export/metadata';

import type { MovingPictureFrameSet, RgbaFrame } from './frameRenderer';
import MovingPictureEncodeWorker from './movingPictureEncode.worker?worker';
import type { MovingPictureWorkerRequest, MovingPictureWorkerResponse, TransferredRgbaFrame } from './movingPictureEncode.worker';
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

const cancelled = () => new DOMException('Cancelled', 'AbortError');

/** A copy to hand over: the window goes on playing its own frames. */
const handedOver = ({ data, height, width }: RgbaFrame): TransferredRgbaFrame => ({ width, height, buffer: data.slice().buffer });

/** Makes the file in a worker of its own. Cancel ends the worker, whatever it is doing. */
export function encodeMovingPicture(
  { aiMade, sources, ...settings }: MovingPictureEncodeRequest,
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
      else finish(() => resolve(new Blob([message.buffer], { type: settings.format === 'mp4' ? 'video/mp4' : 'image/gif' })));
    });

    // Only the frames this movement shows. The last stage of Built up is the photo itself.
    const after = handedOver(sources.after);
    const before = settings.kind === 'before-after' && sources.before ? handedOver(sources.before) : null;
    const stages = settings.kind === 'built-up' ? sources.stages.filter((stage) => stage !== sources.after).map(handedOver) : [];
    const request: MovingPictureWorkerRequest = {
      ...settings, after, before, stages, xmpPacket: aiMade ? exportMetadataXmp({ aiMade }) : null,
    };
    worker.postMessage(request, [after, before, ...stages].flatMap((frame) => (frame ? [frame.buffer] : [])));
  });
}
