import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';
import { cleanSpeckPatch } from '@/lib/specks/cleanSpecks';
import { findSpecks } from '@/lib/specks/findSpecks';

import type { SpeckWorkerRequest, SpeckWorkerResponse } from './speckWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SpeckWorkerRequest>) => void) | null;
  postMessage: (message: SpeckWorkerResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = async (event) => {
  const request = event.data;
  try {
    if (request.kind === 'find') {
      const { width, height } = request;
      scope.postMessage({ kind: 'found', search: findSpecks({ width, height, data: new Uint8Array(request.pixels) }) });
      return;
    }
    const native = await loadTextureFillWasm();
    const patches = request.jobs.map(({ plan, surround }, index) => {
      if (index % 4 === 3) scope.postMessage({ kind: 'progress', fraction: index / request.jobs.length });
      return cleanSpeckPatch(plan, surround, request.finds, native);
    });
    scope.postMessage({ kind: 'cleaned', patches });
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
