import type { Point } from '@/model/types';

export interface WandSamplePoint {
  source: 'document' | 'layer';
  x: number;
  y: number;
}

/**
 * Resolves the wand's sampling space without reading pixels or editor state.
 * Keeping this decision pure makes preview and click use the exact same
 * sample-merged coordinate contract.
 */
export function wandSamplePoint(
  sampleMerged: boolean,
  documentPoint: Point,
  layerPoint: Point,
): WandSamplePoint {
  const point = sampleMerged ? documentPoint : layerPoint;
  return {
    source: sampleMerged ? 'document' : 'layer',
    x: Math.floor(point.x),
    y: Math.floor(point.y),
  };
}

export interface WandPreviewRequest {
  /** Point in the pixel source that will actually be sampled. */
  dedupePoint: Point;
  key: string;
  /** Document-space point retained for the eventual preview computation. */
  point: Point;
}

export interface WandPreviewScheduler<TRequest extends WandPreviewRequest> {
  clear(): void;
  dispose(): void;
  request(request: TRequest): void;
}

interface WandPreviewSchedulerPorts<TRequest extends WandPreviewRequest, TResult> {
  cancelFrame(frame: number): void;
  compute(request: TRequest): TResult | Promise<TResult>;
  onError?(error: unknown): void;
  publish(result: TResult, request: TRequest): void;
  requestFrame(callback: () => void): number;
}

/**
 * Trailing-frame scheduler for the CPU-heavy wand preview.
 *
 * Pointer moves within one pixel of the resolved sampling source are ignored.
 * This matters for transformed active layers, where a subpixel document-space
 * move can cross several source pixels. A newer request replaces a queued
 * frame, and work that arrives during an in-flight computation waits for the
 * next frame. Results invalidated by clear/dispose or superseded while
 * computing are never published.
 */
export function createWandPreviewScheduler<
  TRequest extends WandPreviewRequest,
  TResult,
>(ports: WandPreviewSchedulerPorts<TRequest, TResult>): WandPreviewScheduler<TRequest> {
  let disposed = false;
  let epoch = 0;
  let frame: number | null = null;
  let inFlight = false;
  let latest: TRequest | null = null;
  let lastStarted: TRequest | null = null;

  const cancelQueuedFrame = () => {
    if (frame !== null) {
      ports.cancelFrame(frame);
      frame = null;
    }
  };

  const schedule = () => {
    if (disposed || inFlight || frame !== null || latest === null) {
      return;
    }

    frame = ports.requestFrame(() => {
      frame = null;
      const request = latest;

      if (disposed || inFlight || request === null) {
        return;
      }

      latest = null;
      lastStarted = request;
      inFlight = true;
      const startedEpoch = epoch;

      void Promise.resolve()
        .then(() => ports.compute(request))
        .then((result) => {
          if (result === null && lastStarted === request) {
            lastStarted = null;
          }
          if (!disposed && startedEpoch === epoch && latest === null) {
            ports.publish(result, request);
          }
        })
        .catch((error: unknown) => {
          if (lastStarted === request) {
            lastStarted = null;
          }
          if (!disposed && startedEpoch === epoch) {
            ports.onError?.(error);
          }
        })
        .finally(() => {
          inFlight = false;
          schedule();
        });
    });
  };

  return {
    clear: () => {
      epoch += 1;
      latest = null;
      lastStarted = null;
      cancelQueuedFrame();
    },
    dispose: () => {
      disposed = true;
      epoch += 1;
      latest = null;
      lastStarted = null;
      cancelQueuedFrame();
    },
    request: (request) => {
      if (disposed) {
        return;
      }

      const reference = latest ?? lastStarted;
      if (
        reference?.key === request.key &&
        Math.hypot(
          reference.dedupePoint.x - request.dedupePoint.x,
          reference.dedupePoint.y - request.dedupePoint.y,
        ) <= 1
      ) {
        return;
      }

      latest = request;
      if (!inFlight) {
        cancelQueuedFrame();
      }
      schedule();
    },
  };
}

