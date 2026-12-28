import { findCables, snapManualCableChunks } from '@/lib/cables/findCables';
import { removeCables } from '@/lib/cables/removeCables';
import { findFold } from '@/tools/paint/healShade';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import type { CableWorkerRequest, CableWorkerResponse } from './cableWorkerHost';

const scope = self as unknown as { onmessage: ((e: MessageEvent<CableWorkerRequest>) => void) | null; postMessage: (m: CableWorkerResponse, t?: Transferable[]) => void };

scope.onmessage = async ({ data: req }) => {
  try {
    if (req.kind === 'find') { scope.postMessage({ kind: 'found', search: findCables({ width: req.width, height: req.height, data: new Uint8Array(req.pixels) }) }); return; }
    if (req.kind === 'snap') {
      scope.postMessage({ kind: 'snapped', find: snapManualCableChunks(req.chunks.map((c) => ({ rect: c.rect, data: new Uint8Array(c.pixels), points: c.points })), { width: req.layerWidth, height: req.layerHeight }, req.roughFallback, req.id, req.reachPx) });
      return;
    }
    if (req.kind === 'fold') {
      const fold = findFold({ width: req.width, height: req.height, data: new Uint8Array(req.pixels) }, req.way, req.radius);
      scope.postMessage({ kind: 'folded', fold }, [fold?.evened?.data.buffer, fold?.line?.cover.buffer].filter((buffer) => buffer !== undefined) as ArrayBuffer[]);
      return;
    }
    const native = await loadTextureFillWasm(), sr = req.selectionMask?.rect ?? null, sa = req.selectionMask ? new Uint8Array(req.selectionMask.alpha) : null;
    const patches = await removeCables({ width: req.width, height: req.height, data: new Uint8Array(req.pixels) }, req.cables, {
      signal: new AbortController().signal, native, inPlace: true, onProgress: (fraction) => scope.postMessage({ kind: 'progress', fraction }),
      ...(sr && sa ? { strengthAt: (x: number, y: number) => (x < sr.x || y < sr.y || x >= sr.x + sr.w || y >= sr.y + sr.h ? 0 : (sa[(y - sr.y) * sr.w + x - sr.x] ?? 0) / 255) } : {}),
    });
    if (!patches) { scope.postMessage({ kind: 'failed' }); return; }
    scope.postMessage({ kind: 'removed', patches }, patches.flatMap((p) => [p.mask.buffer as ArrayBuffer, p.before.buffer as ArrayBuffer, p.after.buffer as ArrayBuffer]));
  } catch { scope.postMessage({ kind: 'failed' }); }
};
