import { detailUpscaleRgba } from '@/lib/detailUpscale';

export interface DetailUpscaleWorkerRequest {
  readonly id: number;
  readonly width: number;
  readonly height: number;
  readonly targetWidth: number;
  readonly targetHeight: number;
  readonly crispness: number;
  readonly pixels: ArrayBuffer;
}

export type DetailUpscaleWorkerReply =
  | Readonly<{ kind: 'started'; id: number }>
  | Readonly<{ kind: 'progress'; id: number; fraction: number }>
  | Readonly<{ kind: 'ok'; id: number; width: number; height: number; pixels: ArrayBuffer }>
  | Readonly<{ kind: 'failed'; id: number }>;

interface DetailUpscaleWorkerScope {
  addEventListener: (type: 'message', listener: (event: MessageEvent) => void) => void;
  postMessage: (message: DetailUpscaleWorkerReply, transfer: Transferable[]) => void;
}

const scope = globalThis as unknown as DetailUpscaleWorkerScope;

function isValidRequest(value: unknown): value is DetailUpscaleWorkerRequest {
  if (typeof value !== 'object' || value === null) return false;
  const req = value as Partial<DetailUpscaleWorkerRequest>;
  return (
    Number.isSafeInteger(req.id)
    && Number.isSafeInteger(req.width) && (req.width ?? 0) >= 1
    && Number.isSafeInteger(req.height) && (req.height ?? 0) >= 1
    && Number.isSafeInteger(req.targetWidth) && (req.targetWidth ?? 0) >= 1
    && Number.isSafeInteger(req.targetHeight) && (req.targetHeight ?? 0) >= 1
    && typeof req.crispness === 'number' && Number.isFinite(req.crispness)
    && req.pixels instanceof ArrayBuffer
    && req.pixels.byteLength === (req.width ?? 0) * (req.height ?? 0) * 4
  );
}

/**
 * Pure compute worker for Image Size's Detail enlargement.
 * Owns no document, GPU texture, or store; the host cancels by terminating this worker.
 */
scope.addEventListener('message', (event: MessageEvent) => {
  const req: unknown = event.data;
  if (!isValidRequest(req)) return;
  try {
    // Announce startup before compute so the host can tell a startup refusal apart from a mid-run crash.
    scope.postMessage({ kind: 'started', id: req.id }, []);
    let lastPosted = -1;
    const result = detailUpscaleRgba(
      { width: req.width, height: req.height, data: new Uint8Array(req.pixels) },
      req.targetWidth,
      req.targetHeight,
      {
        crispness: req.crispness,
        onProgress: (fraction) => {
          // Throttle progress posts to ~2% steps so main thread stays calm.
          if (fraction >= 1 || fraction - lastPosted >= 0.02) {
            lastPosted = fraction;
            scope.postMessage({ kind: 'progress', id: req.id, fraction }, []);
          }
        },
      },
    );
    if (!result || result.byteLength !== req.targetWidth * req.targetHeight * 4) {
      scope.postMessage({ kind: 'failed', id: req.id }, []);
      return;
    }
    const buffer = result.buffer instanceof ArrayBuffer
      && result.byteOffset === 0
      && result.byteLength === result.buffer.byteLength
      ? result.buffer
      : result.slice().buffer;
    scope.postMessage(
      { kind: 'ok', id: req.id, width: req.targetWidth, height: req.targetHeight, pixels: buffer },
      [buffer],
    );
  } catch {
    scope.postMessage({ kind: 'failed', id: req.id }, []);
  }
});
