import { analyzeWordStyle } from '@/lib/text/changeWords/analyzeStyle';
import { findTextLineAtPoint, findTextLineInBox } from '@/lib/text/changeWords/findLine';
import { rankNearestFonts } from '@/lib/text/changeWords/fontMatch';
import { cropAround, extractWordStrokes } from '@/lib/text/changeWords/strokeMask';
import type { PixelBox, Quad4, WordAnalysisResult } from '@/lib/text/changeWords/types';

import type { ChangeWordsWorkerRequest, ChangeWordsWorkerResponse } from './changeWordsWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ChangeWordsWorkerRequest>) => void) | null;
  postMessage: (message: ChangeWordsWorkerResponse, transfer?: Transferable[]) => void;
};

function readWords(rgba: Uint8Array, crop: PixelBox, quad: Quad4): WordAnalysisResult {
  const stroke = extractWordStrokes(rgba, crop, quad);
  return { stroke, style: analyzeWordStyle(rgba, crop, quad, stroke) };
}

/** A box drawn by hand is read around the words in it alone, as if they had been clicked. */
function readDrawnBox(rgba: Uint8Array, crop: PixelBox, drawn: Quad4): WordAnalysisResult {
  const { quad } = findTextLineInBox(rgba, crop, drawn);
  if (!quad) return readWords(rgba, crop, drawn);
  const near = cropAround(quad, crop);
  const pixels = new Uint8Array(near.w * near.h * 4);
  for (let y = 0; y < near.h; y += 1) {
    const from = ((near.y - crop.y + y) * crop.w + near.x - crop.x) * 4;
    pixels.set(rgba.subarray(from, from + near.w * 4), y * near.w * 4);
  }
  return readWords(pixels, near, quad);
}

scope.onmessage = (event) => {
  const request = event.data;
  const { requestId } = request;
  try {
    if (request.kind === 'fonts') {
      scope.postMessage({ kind: 'fonts-ranked', requestId, matches: rankNearestFonts(request.style, request.options) });
      return;
    }
    const rgba = new Uint8Array(request.pixels);
    if (request.kind === 'find-line') {
      scope.postMessage({ kind: 'line-found', requestId, result: findTextLineAtPoint(rgba, request.cropRect, request.click) });
      return;
    }
    const { stroke, style } = (request.drawn ? readDrawnBox : readWords)(rgba, request.cropRect, request.quad);
    scope.postMessage({ kind: 'analyzed', requestId, stroke, style }, [stroke.core.buffer, stroke.tone.buffer, stroke.fillMask.buffer]);
  } catch {
    scope.postMessage({ kind: 'failed', requestId });
  }
};
