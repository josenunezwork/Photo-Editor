import type { CubeLut3D } from '@/lib/pixelOps/lutCube';

import MatchColorCubeWorker from './matchColorCube.worker?worker';
import type { MatchColorCubeRequest, MatchColorCubeResponse } from './matchColorCube.worker';

/** Dynamically loads the synchronous LUT builders only when Web Workers are unavailable, avoiding a cross-chunk cycle. */
async function computeSync(request: MatchColorCubeRequest, signal: AbortSignal): Promise<CubeLut3D | null> {
  if (signal.aborted) return null;
  if (request.kind === 'scene-light') {
    const { createSceneLightCube } = await import('@/lib/sceneLight');
    return signal.aborted ? null : createSceneLightCube(request.reference, request.title);
  }
  const { createMatchColorCube } = await import('@/lib/matchColor');
  return signal.aborted ? null : createMatchColorCube(request.target, request.reference, request.title);
}

/**
 * Computes the Match Color / Scene Light 3D LUT in a dedicated Web Worker so Oklab statistics and sorting
 * never stall the main thread on open. Terminates immediately on cancel; falls back to sync when Workers are absent.
 */
export function computeMatchColorCubeAsync(
  request: MatchColorCubeRequest,
  signal: AbortSignal,
): Promise<CubeLut3D | null> {
  if (signal.aborted) return Promise.resolve(null);
  if (typeof Worker === 'undefined') {
    return computeSync(request, signal);
  }
  return new Promise<CubeLut3D | null>((resolve, reject) => {
    let worker: Worker;
    try {
      worker = new MatchColorCubeWorker();
    } catch {
      void computeSync(request, signal).then(resolve, reject);
      return;
    }
    let settled = false;
    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      signal.removeEventListener('abort', onAbort);
      worker.onmessage = null;
      worker.onerror = null;
      worker.onmessageerror = null;
      worker.terminate();
      cb();
    };
    const onAbort = () => finish(() => resolve(null));
    signal.addEventListener('abort', onAbort, { once: true });
    worker.onerror = () => finish(() => reject(new Error('Match Color worker failed.')));
    worker.onmessageerror = () => finish(() => reject(new Error('Match Color worker reply failed.')));
    worker.onmessage = ({ data }: MessageEvent<MatchColorCubeResponse>) => {
      if (data.kind === 'ok') finish(() => resolve(data.cube));
      else finish(() => reject(new Error(data.message)));
    };
    try {
      // Copy sample buffers before transfer so the caller retains target/reference samples for swatch display.
      const refCopy = new Uint8ClampedArray(request.reference.data);
      if (request.kind === 'scene-light') {
        const msg: MatchColorCubeRequest = {
          kind: 'scene-light',
          reference: { width: request.reference.width, height: request.reference.height, data: refCopy },
          title: request.title,
        };
        worker.postMessage(msg, [refCopy.buffer]);
      } else {
        const targetCopy = new Uint8ClampedArray(request.target.data);
        const msg: MatchColorCubeRequest = {
          kind: 'match',
          target: { width: request.target.width, height: request.target.height, data: targetCopy },
          reference: { width: request.reference.width, height: request.reference.height, data: refCopy },
          title: request.title,
        };
        worker.postMessage(msg, [targetCopy.buffer, refCopy.buffer]);
      }
    } catch {
      finish(() => { void computeSync(request, signal).then(resolve, reject); });
    }
  });
}
