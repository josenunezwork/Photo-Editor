import { analyzeWordStyle } from '@/lib/text/changeWords/analyzeStyle';
import { findTextLineAtPoint } from '@/lib/text/changeWords/findLine';
import { extractWordStrokes } from '@/lib/text/changeWords/strokeMask';

import type { ChangeWordsWorkerRequest, ChangeWordsWorkerResponse } from './changeWordsWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<ChangeWordsWorkerRequest>) => void) | null;
  postMessage: (message: ChangeWordsWorkerResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = (event) => {
  const request = event.data;
  try {
    const rgba = new Uint8Array(request.pixels);
    if (request.kind === 'find-line') {
      const result = findTextLineAtPoint(rgba, request.cropRect, request.click);
      scope.postMessage({ kind: 'line-found', requestId: request.requestId, result });
      return;
    }
    const stroke = extractWordStrokes(rgba, request.cropRect, request.quad);
    const style = analyzeWordStyle(rgba, request.cropRect, request.quad, stroke);
    const transfers: Transferable[] = [stroke.core.buffer as ArrayBuffer, stroke.fillMask.buffer as ArrayBuffer];
    scope.postMessage({ kind: 'analyzed', requestId: request.requestId, stroke, style }, transfers);
  } catch {
    scope.postMessage({ kind: 'failed', requestId: request.requestId });
  }
};
