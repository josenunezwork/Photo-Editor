import { setBarsAside } from '@/lib/fill/bareBars';
import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware } from '@/lib/fill/contentAwareFill';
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
    const roles = kind === 'healing' ? setBarsAside(image, new Uint8Array(state)) : new Uint8Array(state);
    const native = await loadTextureFillWasm();
    const options = { seed: 1, native, onProgress: (fraction: number) => scope.postMessage({ kind: 'progress', fraction }) };
    // Thin letter strokes skip line-splitting so wood grain and fabric seams stay fast and local.
    let filled: Uint8ClampedArray | null = null;
    if (kind === 'strokes') {
      filled = fillTexture(image, roles, options);
      if (filled) carryLight({ width, height, data: filled }, roles, native);
    } else if (kind === 'texture' || kind === 'healing') {
      filled = fillContentAware(image, roles, options);
    }
    // A surround too thin to hold one clean patch still has colours to carry across.
    filled ??= fillSmooth(image, roles, options);
    if (!filled) { scope.postMessage({ kind: 'no-surround' }); return; }
    const buffer = filled.buffer as ArrayBuffer;
    scope.postMessage({ kind: 'done', pixels: buffer }, [buffer]);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
