import { setBarsAside } from '@/lib/fill/bareBars';
import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware, viewForIdea } from '@/lib/fill/contentAwareFill';
import { pictureOf } from '@/lib/fill/holeView';
import { fillLarge } from '@/lib/fill/largeFill';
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
let answered: (answer: SelectionFillIdea) => void = () => undefined;
const ask = (view: Uint8ClampedArray<ArrayBuffer>, isLarge?: true): Promise<SelectionFillIdea> => new Promise((resolve) => {
  answered = resolve;
  scope.postMessage({ kind: 'view', view: new Uint8Array(view.buffer), ...(isLarge ? { isLarge } : {}) }, [view.buffer]);
});

/** An idea of what stood behind the hole, where the surround alone cannot say and the page has a model to ask. */
async function ideaFor(image: TextureFillImage, roles: Uint8Array): Promise<TextureFillIdea | 'large' | null> {
  const view = viewForIdea(image, roles);
  if (!view) return null;
  const { picture, goesLarge } = await ask(pictureOf(image, roles, view));
  return goesLarge ? 'large' : picture && startFromIdea(view, picture);
}

scope.onmessage = async (event) => {
  if (event.data.kind === 'idea') { answered(event.data); return; }
  const { kind, width, height, pixels, state, takesIdea, isLarge = false } = event.data;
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
      const large = () => fillLarge(image, roles, async (view) => (await ask(view, true)).picture, options.onProgress);
      if (isLarge) filled = await large();
      const idea = takesIdea && !filled ? await ideaFor(image, roles) : null;
      if (idea === 'large') filled = await large();
      else if (idea) filled = fillTexture(image, roles, { ...options, idea });
      filled ??= fillContentAware(image, roles, options);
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
