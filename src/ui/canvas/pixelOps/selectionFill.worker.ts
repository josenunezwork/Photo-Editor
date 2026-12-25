import { keepToPlainSurround } from '@/lib/fill/plainSurround';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { fillTexture } from '@/lib/fill/textureFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import type { SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SelectionFillWorkerRequest>) => void) | null;
  postMessage: (message: SelectionFillWorkerResponse, transfer?: Transferable[]) => void;
};

scope.onmessage = async (event) => {
  const { kind, width, height, pixels, state } = event.data;
  try {
    const image = { width, height, data: new Uint8ClampedArray(pixels) };
    const roles = new Uint8Array(state);
    const options = { seed: 1, onProgress: (fraction: number) => scope.postMessage({ kind: 'progress', fraction }) };
    // A surround too thin to hold one clean patch still has colours to carry across.
    let filled: Uint8ClampedArray | null = null;
    if (kind === 'texture') {
      const native = await loadTextureFillWasm();
      const plain = keepToPlainSurround(image, roles);
      filled = (plain && fillTexture(image, plain, { ...options, native })) ?? fillTexture(image, roles, { ...options, native });
    }
    filled ??= fillSmooth(image, roles, options);
    if (!filled) { scope.postMessage({ kind: 'no-surround' }); return; }
    const buffer = filled.buffer as ArrayBuffer;
    scope.postMessage({ kind: 'done', pixels: buffer }, [buffer]);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
