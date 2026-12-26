import type { AiMade } from '@/lib/aiMadeType';
import { uint8ArrayToArrayBuffer } from '@/lib/export/exportFormats';
import { exportMetadataXmp } from '@/lib/export/metadata';

import type { MovingPictureFrameSet, RgbaFrame } from './frameRenderer';
import MovingPictureEncodeWorker from './movingPictureEncode.worker?worker';
import type {
  MovingPictureWorkerRequest,
  MovingPictureWorkerResponse,
  TransferredRgbaFrame,
} from './movingPictureEncode.worker';
import type { FocalPoint, MovingPictureFormat, MovingPictureKind } from './movingPicturePlan';
import { encodeMp4Bytes, pickAvcConfig } from './mp4EncodeCore';

export interface MovingPictureEncodeRequest {
  readonly format: MovingPictureFormat;
  readonly kind: MovingPictureKind;
  readonly width: number;
  readonly height: number;
  readonly durationSec: number;
  readonly focus: FocalPoint;
  readonly sources: MovingPictureFrameSet;
  /** Optional IPTC DigitalSourceType AI mark (embedded as standard XMP in MP4). */
  readonly aiMade?: AiMade;
}

export interface MovingPictureEncodeResult {
  readonly blob: Blob;
  readonly bytes: number;
  readonly width: number;
  readonly height: number;
  readonly format: MovingPictureFormat;
  readonly durationSec: number;
}

const mp4SupportCache = new Map<string, Promise<boolean>>();

/** Probes whether this browser can encode H.264 MP4 at `(width, height)` via WebCodecs VideoEncoder. */
export function isMp4EncodingSupported(width = 1920, height = 1080): Promise<boolean> {
  const key = `${width.toString()}:${height.toString()}`;
  const existing = mp4SupportCache.get(key);
  if (existing) return existing;
  const probe = pickAvcConfig(width, height).then((choice) => choice !== null, () => false);
  mp4SupportCache.set(key, probe);
  return probe;
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Cancelled', 'AbortError');
  }
}

let nextWorkerJobId = 1;

function cloneFrameTransfer(frame: RgbaFrame): TransferredRgbaFrame {
  const copy = frame.data.slice();
  return { width: frame.width, height: frame.height, buffer: copy.buffer };
}

function encodeInWorker(
  request: MovingPictureEncodeRequest,
  xmpPacket: string | null,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<MovingPictureEncodeResult | 'fallback-main-thread'> {
  throwIfAborted(signal);
  return new Promise((resolve, reject) => {
    const worker = new MovingPictureEncodeWorker();
    const jobId = nextWorkerJobId;
    nextWorkerJobId += 1;
    let settled = false;

    const cleanup = () => {
      signal?.removeEventListener('abort', onAbort);
      worker.terminate();
    };

    const fail = (error: unknown) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error instanceof Error ? error : new Error(String(error)));
    };

    const onAbort = () => {
      fail(new DOMException('Cancelled', 'AbortError'));
    };

    signal?.addEventListener('abort', onAbort, { once: true });

    worker.addEventListener('message', (event: MessageEvent<MovingPictureWorkerResponse>) => {
      const msg = event.data;
      if (!msg || msg.id !== jobId) return;
      if (msg.type === 'progress') {
        onProgress?.(msg.fraction);
        return;
      }
      if (msg.type === 'fallback-main-thread') {
        if (settled) return;
        settled = true;
        cleanup();
        resolve('fallback-main-thread');
        return;
      }
      if (msg.type === 'error') {
        fail(new Error(msg.message));
        return;
      }
      if (settled) return;
      settled = true;
      cleanup();
      onProgress?.(1);
      const mime = request.format === 'mp4' ? 'video/mp4' : 'image/gif';
      const blob = new Blob([msg.buffer], { type: mime });
      resolve({
        blob,
        bytes: blob.size,
        width: request.width,
        height: request.height,
        format: request.format,
        durationSec: request.durationSec,
      });
    });

    worker.addEventListener('error', (event) => {
      fail(new Error(event.message || 'Moving picture encoding worker failed.'));
    });

    // Only clone and transfer the frame buffers that `request.kind` actually reads.
    const after = cloneFrameTransfer(request.sources.after);
    const transfer: Transferable[] = [after.buffer];
    let before: TransferredRgbaFrame | null = null;
    let stages: TransferredRgbaFrame[] = [];
    let lastStageIsAfter = false;

    if (request.kind === 'before-after' && request.sources.before && request.sources.before !== request.sources.after) {
      before = cloneFrameTransfer(request.sources.before);
      transfer.push(before.buffer);
    } else if (request.kind === 'built-up' && request.sources.stages.length > 0) {
      const rawStages = request.sources.stages;
      const endsWithAfter = rawStages[rawStages.length - 1] === request.sources.after;
      const toSend = endsWithAfter ? rawStages.slice(0, -1) : rawStages;
      lastStageIsAfter = endsWithAfter;
      stages = toSend.map(cloneFrameTransfer);
      for (const stage of stages) transfer.push(stage.buffer);
    }

    const payload: MovingPictureWorkerRequest = {
      id: jobId,
      format: request.format,
      kind: request.kind,
      width: request.width,
      height: request.height,
      durationSec: request.durationSec,
      focus: request.focus,
      after,
      before,
      stages,
      lastStageIsAfter,
      xmpPacket,
    };
    worker.postMessage(payload, transfer);
  });
}

/**
 * Encodes the open photo's moving picture off the main thread in a dedicated
 * worker (both MP4 via WebCodecs + own muxer, and GIF via own writer), falling
 * back to the main thread for MP4 only if a browser withholds WebCodecs from
 * workers.
 */
export async function encodeMovingPicture(
  request: MovingPictureEncodeRequest,
  onProgress?: (fraction: number) => void,
  signal?: AbortSignal,
): Promise<MovingPictureEncodeResult> {
  const xmpPacket = request.format === 'mp4' && request.aiMade ? exportMetadataXmp({ aiMade: request.aiMade }) : null;
  if (typeof Worker === 'function') {
    const workerResult = await encodeInWorker(request, xmpPacket, onProgress, signal);
    if (workerResult !== 'fallback-main-thread') return workerResult;
  }

  if (request.format !== 'mp4') {
    throw new Error('This browser cannot run the GIF encoder worker.');
  }

  const mp4Bytes = await encodeMp4Bytes({
    kind: request.kind,
    width: request.width,
    height: request.height,
    durationSec: request.durationSec,
    focus: request.focus,
    sources: request.sources,
    xmpPacket,
    onProgress,
    signal,
  });
  const blob = new Blob([uint8ArrayToArrayBuffer(mp4Bytes)], { type: 'video/mp4' });
  return {
    blob,
    bytes: blob.size,
    width: request.width,
    height: request.height,
    format: 'mp4',
    durationSec: request.durationSec,
  };
}
