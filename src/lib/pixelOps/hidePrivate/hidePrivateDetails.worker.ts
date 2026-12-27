/** The worker of Edit ▸ Hide Private Details: finds plates and writing, packs the mask of a clicked thing, draws the cover. */

import { compactPromptMask, detectTextAndPlates } from './findPrivateDetails';
import {
  deserializeRegionInWorker,
  type HidePrivateWorkerRequest,
  type HidePrivateWorkerResponse,
  type SerializedRedactionTile,
} from './hidePrivateDetailsProtocol';
import { renderHiddenDetailsTiles, renderRedactedComposite } from './redactPixels';

interface WorkerScope {
  postMessage: (message: HidePrivateWorkerResponse, transfer: Transferable[]) => void;
}

const scope = self as unknown as WorkerScope;

function reply(message: HidePrivateWorkerResponse, transfer: Transferable[] = []): void {
  scope.postMessage(message, transfer);
}

self.addEventListener('message', (event: MessageEvent<HidePrivateWorkerRequest>) => {
  const req = event.data;
  try {
    if (req.kind === 'find-text-and-plates') {
      const rgba = new Uint8Array(req.rgba);
      const found = detectTextAndPlates(rgba, req.width, req.height, req.docWidth, req.docHeight, req.faceRects);
      const transfers: Transferable[] = [];
      const items = found.map(({ kind, rect, score, mask, contours }) => {
        if (!mask) return { kind, rect, score, ...(contours ? { contours } : {}) };
        const buf = mask.alpha.buffer as ArrayBuffer;
        transfers.push(buf);
        return { kind, rect, score, mask: { width: mask.width, height: mask.height, alpha: buf }, ...(contours ? { contours } : {}) };
      });
      reply({ id: req.id, kind: 'found-text-and-plates', items }, transfers);
      return;
    }

    if (req.kind === 'compact-click-mask') {
      const fullMask = new Float32Array(req.mask);
      const compacted = compactPromptMask(fullMask, req.docWidth, req.docHeight, req.docX, req.docY);
      if (!compacted) {
        reply({ id: req.id, kind: 'compacted-click-mask', result: null });
        return;
      }
      const alphaBuf = compacted.mask.alpha.buffer as ArrayBuffer;
      reply(
        {
          id: req.id,
          kind: 'compacted-click-mask',
          result: {
            rect: compacted.rect,
            maskWidth: compacted.mask.width,
            maskHeight: compacted.mask.height,
            maskAlpha: alphaBuf,
            contours: compacted.contours,
          },
        },
        [alphaBuf],
      );
      return;
    }

    if (req.kind === 'render-preview') {
      const rgba = new Uint8Array(req.rgba);
      const regions = req.regions.map(deserializeRegionInWorker);
      const rendered = renderRedactedComposite(
        { width: req.width, height: req.height, data: rgba },
        regions,
        req.style,
        req.docWidth,
        req.docHeight,
      );
      const buf = rendered.buffer as ArrayBuffer;
      reply({ id: req.id, kind: 'rendered-preview', rgba: buf }, [buf]);
      return;
    }

    if (req.kind === 'render-full') {
      const rgba = new Uint8Array(req.rgba);
      const regions = req.regions.map(deserializeRegionInWorker);
      let lastReported = -1;
      const tileSet = renderHiddenDetailsTiles(
        { width: req.width, height: req.height, data: rgba },
        regions,
        req.style,
        req.width,
        req.height,
        {
          onProgress: (fraction) => {
            const pct = Math.floor(fraction * 20);
            if (pct !== lastReported) {
              lastReported = pct;
              reply({ id: req.id, kind: 'progress', fraction });
            }
          },
        },
      );
      if (!tileSet) {
        reply({ id: req.id, kind: 'rendered-full', tileSet: null });
        return;
      }
      const transfers: Transferable[] = [];
      const tiles: SerializedRedactionTile[] = tileSet.tiles.map((tile) => {
        const rgbaBuf = tile.rgba.buffer as ArrayBuffer;
        const maskBuf = tile.mask.buffer as ArrayBuffer;
        transfers.push(rgbaBuf, maskBuf);
        return {
          x: tile.x,
          y: tile.y,
          width: tile.width,
          height: tile.height,
          rgba: rgbaBuf,
          mask: maskBuf,
        };
      });
      reply(
        {
          id: req.id,
          kind: 'rendered-full',
          tileSet: { unionRect: tileSet.unionRect, tiles },
        },
        transfers,
      );
    }
  } catch (error) {
    const message = error instanceof Error && error.message.trim() ? error.message : 'Could not finish hiding private details.';
    reply({ id: req.id, kind: 'error', message });
  }
});
