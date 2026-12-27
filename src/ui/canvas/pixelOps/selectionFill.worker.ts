import { setBarsAside } from '@/lib/fill/bareBars';
import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware, viewForIdea } from '@/lib/fill/contentAwareFill';
import { pictureOf } from '@/lib/fill/holeView';
import { isDarkIdea, takeLeftovers } from '@/lib/fill/leftovers';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { startFromIdea } from '@/lib/fill/startFromIdea';
import { fillTexture, type TextureFillIdea, type TextureFillImage } from '@/lib/fill/textureFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import type { SelectionFillIdea, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SelectionFillWorkerRequest | SelectionFillIdea>) => void) | null;
  postMessage: (message: SelectionFillWorkerResponse, transfer?: Transferable[]) => void;
};

/** Takes the page's answer to a view. */
let answered: (picture: SelectionFillIdea['picture']) => void = () => undefined;

/** An idea of what stood behind the hole, where the surround alone cannot say and the page has a model to ask. */
async function ideaFor(image: TextureFillImage, roles: Uint8Array, isThing: boolean): Promise<TextureFillIdea | null> {
  const view = viewForIdea(image, roles);
  if (!view) return null;
  const { buffer } = pictureOf(image, roles, view), seen = isThing ? new Uint8Array(buffer.slice(0)) : null;
  const picture = await new Promise<SelectionFillIdea['picture']>((resolve) => {
    answered = resolve;
    scope.postMessage({ kind: 'view', view: new Uint8Array(buffer) }, [buffer]);
  });
  return picture && !(seen && isDarkIdea(seen, picture)) ? startFromIdea(view, picture) : null;
}

scope.onmessage = async (event) => {
  if (event.data.kind === 'idea') { answered(event.data.picture); return; }
  const { kind, width, height, pixels, state, takesIdea, fine = 1 } = event.data;
  try {
    const image = { width, height, data: new Uint8ClampedArray(pixels) };
    const roles = kind === 'healing' ? setBarsAside(image, new Uint8Array(state)) : new Uint8Array(state);
    const shown = kind === 'thing' ? takeLeftovers(image, roles, fine) : null;
    const native = await loadTextureFillWasm();
    const options = { seed: 1, native, onProgress: (fraction: number) => scope.postMessage({ kind: 'progress', fraction }) };
    // Thin letter strokes skip line-splitting so wood grain and fabric seams stay fast and local.
    let filled: Uint8ClampedArray | null = null;
    if (kind === 'strokes') {
      filled = fillTexture(image, roles, options);
      if (filled) carryLight({ width, height, data: filled }, roles, native);
    } else if (kind === 'texture' || kind === 'healing' || kind === 'thing') {
      const idea = takesIdea ? await ideaFor(image, roles, kind === 'thing') : null;
      if (idea) filled = fillTexture(image, roles, { ...options, idea });
      filled ??= fillContentAware(image, roles, options);
    }
    // A surround too thin to hold one clean patch still has colours to carry across.
    filled ??= fillSmooth(image, roles, options);
    if (!filled) { scope.postMessage({ kind: 'no-surround' }); return; }
    if (shown) for (let p = 0; p < shown.length; p += 1) if (shown[p]! < 1) for (let i = p * 4; i < p * 4 + 3; i += 1) filled[i] = image.data[i]! + (filled[i]! - image.data[i]!) * shown[p]!;
    const buffer = filled.buffer as ArrayBuffer;
    scope.postMessage({ kind: 'done', pixels: buffer }, [buffer]);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
