/** Dedicated lazy worker for finding number plates and writing in Edit ▸ Hide Private Details. */

import { detectTextAndPlatesWithSeeds } from './findPrivateDetails';
import type { HidePrivateFindRequest, HidePrivateWorkerResponse } from './hidePrivateDetailsProtocol';

interface WorkerScope {
  postMessage: (message: HidePrivateWorkerResponse, transfer: Transferable[]) => void;
}

const scope = self as unknown as WorkerScope;

function reply(message: HidePrivateWorkerResponse, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer);
}

self.addEventListener('message', (event: MessageEvent<HidePrivateFindRequest>) => {
  const req = event.data;
  try {
    if (req.kind !== 'find-text-and-plates') return;
    const rgba = new Uint8Array(req.rgba);
    const { items: found, smallPrintSeeds } = detectTextAndPlatesWithSeeds(
      rgba,
      req.width,
      req.height,
      req.docWidth,
      req.docHeight,
      req.faceRects,
      {
        ...(req.skipAttack ? { skipAttack: true } : {}),
        ...(req.maxAttackPasses !== undefined ? { maxAttackPasses: req.maxAttackPasses } : {}),
        ...(req.wantSmallPrintSeeds ? { wantSmallPrintSeeds: true } : {}),
        onProgress: (fraction) => reply({ id: req.id, kind: 'progress', fraction }),
      },
    );
    const transfers: Transferable[] = [];
    const items = found.map(({ kind, rect, score, mask, contours }) => {
      if (!mask) return { kind, rect, score, ...(contours ? { contours } : {}) };
      const buf = mask.alpha.buffer as ArrayBuffer;
      transfers.push(buf);
      return { kind, rect, score, mask: { width: mask.width, height: mask.height, alpha: buf }, ...(contours ? { contours } : {}) };
    });
    reply({ id: req.id, kind: 'found-text-and-plates', items, ...(smallPrintSeeds.length > 0 ? { smallPrintSeeds } : {}) }, transfers);
  } catch (error) {
    const message = error instanceof Error && error.message.trim() ? error.message : 'Could not finish looking through the photo.';
    reply({ id: req.id, kind: 'error', message });
  }
});
