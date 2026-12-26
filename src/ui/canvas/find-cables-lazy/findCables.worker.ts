import { findCables } from '@/lib/cables/findCables';
import { removeCables } from '@/lib/cables/removeCables';
import { snapManualCableChunks } from '@/lib/cables/snapManualCable';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import type { CableWorkerRequest, CableWorkerResponse } from './cableWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<CableWorkerRequest>) => void) | null;
  postMessage: (message: CableWorkerResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = async (event) => {
  const request = event.data;
  try {
    if (request.kind === 'find') {
      const { width, height } = request;
      scope.postMessage({ kind: 'found', search: findCables({ width, height, data: new Uint8Array(request.pixels) }) });
      return;
    }
    if (request.kind === 'snap') {
      const find = snapManualCableChunks(
        request.chunks.map((chunk) => ({
          rect: chunk.rect,
          data: new Uint8Array(chunk.pixels),
          points: chunk.points,
          trimStartPx: chunk.trimStartPx,
          trimEndPx: chunk.trimEndPx,
        })),
        { width: request.layerWidth, height: request.layerHeight },
        request.roughFallback,
        request.id,
        request.reachPx,
      );
      scope.postMessage({ kind: 'snapped', find });
      return;
    }
    const { width, height, cables } = request;
    const native = await loadTextureFillWasm();
    const selRect = request.selectionMask?.rect ?? null;
    const selAlpha = request.selectionMask ? new Uint8Array(request.selectionMask.alpha) : null;
    const controller = new AbortController();
    const patches = await removeCables(
      { width, height, data: new Uint8Array(request.pixels) },
      cables,
      {
        signal: controller.signal,
        native,
        inPlace: true,
        onProgress: (fraction) => scope.postMessage({ kind: 'progress', fraction }),
        ...(selRect && selAlpha ? {
          strengthAt: (x: number, y: number) => {
            const lx = x - selRect.x, ly = y - selRect.y;
            if (lx < 0 || ly < 0 || lx >= selRect.w || ly >= selRect.h) return 0;
            return (selAlpha[ly * selRect.w + lx] ?? 0) / 255;
          },
        } : {}),
      },
    );
    if (!patches) {
      scope.postMessage({ kind: 'failed' });
      return;
    }
    const transfers: Transferable[] = [];
    for (const patch of patches) {
      transfers.push(
        patch.mask.buffer as ArrayBuffer,
        patch.before.buffer as ArrayBuffer,
        patch.after.buffer as ArrayBuffer,
      );
    }
    scope.postMessage({ kind: 'removed', patches }, transfers);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
