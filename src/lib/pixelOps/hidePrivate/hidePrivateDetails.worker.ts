/**
 * Dedicated Web Worker for Edit ▸ Hide Private Details….
 *
 * Keeps CPU-intensive text/plate detection, local click region grabs, 24 MP click-mask compaction,
 * and full-resolution tile redaction rendering completely off the main thread.
 */

import { compactPromptMask, detectTextAndPlates, localClickObjectMask } from './findPrivateDetails';
import {
  deserializeRegionInWorker,
  type HidePrivateWorkerRequest,
  type HidePrivateWorkerResponse,
  type SerializedRedactionTile,
} from './hidePrivateDetailsProtocol';
import {
  extractMaskContours,
  renderHiddenDetailsTiles,
  renderRedactedComposite,
} from './redactPixels';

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
      const items = detectTextAndPlates(rgba, req.width, req.height, req.docWidth, req.docHeight, req.faceRects);
      reply({ id: req.id, kind: 'found-text-and-plates', items });
      return;
    }

    if (req.kind === 'click-fallback') {
      const rgba = new Uint8Array(req.rgba);
      const found = localClickObjectMask(rgba, req.width, req.height, req.clickX, req.clickY, req.docWidth, req.docHeight);
      const contours = extractMaskContours(found.mask.alpha, found.mask.width, found.mask.height, found.rect);
      const alphaBuf = found.mask.alpha.slice().buffer;
      reply(
        {
          id: req.id,
          kind: 'clicked-fallback',
          rect: found.rect,
          maskWidth: found.mask.width,
          maskHeight: found.mask.height,
          maskAlpha: alphaBuf,
          contours,
        },
        [alphaBuf],
      );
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
