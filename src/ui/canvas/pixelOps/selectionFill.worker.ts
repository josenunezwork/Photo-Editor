import { setBarsAside } from '@/lib/fill/bareBars';
import { isLargerBetter } from '@/lib/fill/betterFill';
import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware, holesOf, viewForIdea } from '@/lib/fill/contentAwareFill';
import { groundStep, type GroundAsk } from '@/lib/fill/groundStep';
import { pictureOf } from '@/lib/fill/holeView';
import { fillLarge } from '@/lib/fill/largeFill';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { startFromIdea } from '@/lib/fill/startFromIdea';
import { fillTexture, type TextureFillIdea, type TextureFillImage } from '@/lib/fill/textureFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import { ownFillMargin, type SelectionFillIdea, type SelectionFillOther, type SelectionFillWorkerRequest, type SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SelectionFillWorkerRequest | SelectionFillIdea | SelectionFillOther | GroundAsk>) => void) | null;
  postMessage: (message: SelectionFillWorkerResponse, transfer?: Transferable[]) => void;
};

/** Takes the page's answer to a view, or to `compare`. */
let answered: (answer: SelectionFillIdea | SelectionFillOther) => void = () => undefined;
const asks = <Answer extends SelectionFillIdea | SelectionFillOther>(message: SelectionFillWorkerResponse, transfer: Transferable[] = []): Promise<Answer> => new Promise((resolve) => {
  answered = resolve as (answer: SelectionFillIdea | SelectionFillOther) => void;
  scope.postMessage(message, transfer);
});
const ask = (view: Uint8ClampedArray<ArrayBuffer>, isLarge?: true): Promise<SelectionFillIdea> => asks({ kind: 'view', view: new Uint8Array(view.buffer), ...(isLarge ? { isLarge } : {}) }, [view.buffer]);

/** An idea of what stood behind the hole, where the surround alone cannot say and the page has a model to ask. */
async function ideaFor(image: TextureFillImage, roles: Uint8Array): Promise<TextureFillIdea | 'large' | null> {
  const view = viewForIdea(image, roles);
  if (!view) return null;
  const { picture, goesLarge } = await ask(pictureOf(image, roles, view));
  return goesLarge ? 'large' : picture && startFromIdea(view, picture);
}

/** The part of the photo that the fill without the large model has always looked at, and its answer laid back into the whole. */
function ownPart({ width, height, data }: TextureFillImage, roles: Uint8Array): { readonly image: TextureFillImage; readonly roles: Uint8Array; readonly whole: (filled: Uint8ClampedArray) => Uint8ClampedArray } {
  const box = holesOf(roles, null, width).get(0)!, margin = ownFillMargin('texture', box.x1 - box.x0, box.y1 - box.y0);
  const x = Math.max(0, box.x0 - margin), y = Math.max(0, box.y0 - margin), w = Math.min(width, box.x1 + margin) - x, h = Math.min(height, box.y1 + margin) - y;
  if (w === width && h === height) return { image: { width, height, data }, roles, whole: (filled) => filled };
  const part = new Uint8ClampedArray(w * h * 4), own = new Uint8Array(w * h);
  for (let row = 0; row < h; row += 1) {
    const from = (y + row) * width + x;
    part.set(data.subarray(from * 4, (from + w) * 4), row * w * 4); own.set(roles.subarray(from, from + w), row * w);
  }
  return { image: { width: w, height: h, data: part }, roles: own, whole: (filled) => { for (let row = 0; row < h; row += 1) data.set(filled.subarray(row * w * 4, (row + 1) * w * 4), ((y + row) * width + x) * 4); return data; } };
}

scope.onmessage = async (event) => {
  if (event.data.kind === 'idea' || event.data.kind === 'other') { answered(event.data); return; }
  const { kind, width, height, pixels, state, takesIdea, way } = event.data;
  try {
    let image = { width, height, data: new Uint8ClampedArray(pixels) } as TextureFillImage, roles: Uint8Array = kind === 'healing' ? setBarsAside(image, new Uint8Array(state)) : new Uint8Array(state);
    if (event.data.kind === 'grounds') {
      const found = groundStep(image, roles, event.data.into);
      scope.postMessage({ kind: 'grounds', found }, found ? Object.values<Uint8Array<ArrayBuffer> | Uint8ClampedArray<ArrayBuffer>>({ ...found }).map(({ buffer }) => buffer) : []);
      return;
    }
    let whole = (own: Uint8ClampedArray): Uint8ClampedArray => own;
    if (way === 'own') ({ image, roles, whole } = ownPart(image, roles));
    const native = await loadTextureFillWasm();
    const options = { seed: 1, native, onProgress: (fraction: number) => scope.postMessage({ kind: 'progress', fraction }) };
    const large = async (): Promise<Uint8ClampedArray | null> => {
      const drawn = await fillLarge(image, roles, async (view) => (await ask(view, true)).picture, options.onProgress);
      // A strip of shadow or the end of a cable beside a careless mark stains the whole of it.
      if (drawn) carryLight({ width: image.width, height: image.height, data: drawn }, roles, native);
      return drawn;
    };
    /** Sends the better of two fills, and the other one with it. */
    const send = (larger: Uint8ClampedArray, other: Uint8ClampedArray | null): void => {
      const best = !other || isLargerBetter(image, roles, holesOf(roles, null, image.width).get(0)!, other, larger) ? larger : other, left = best === larger ? other : larger;
      scope.postMessage({ kind: 'done', pixels: best.buffer as ArrayBuffer, ...(left ? { other: left.buffer as ArrayBuffer } : {}) }, [best.buffer, ...(left ? [left.buffer] : [])]);
    };
    if (way === 'large') {
      const filled = await large(), { pixels: own } = await asks<SelectionFillOther>({ kind: 'compare' });
      if (filled) send(filled, own && new Uint8ClampedArray(own));
      else if (own) scope.postMessage({ kind: 'done', pixels: own }, [own]);
      else scope.postMessage({ kind: 'no-surround' });
      return;
    }
    if (way === 'both') {
      const larger = await large(), part = ownPart(image, roles), own = fillContentAware(part.image, part.roles, { seed: 1, native });
      if (larger) { send(larger, own && part.whole(own)); return; }
      if (own) ({ image, roles, whole } = part);
    }
    // Thin letter strokes skip line-splitting so wood grain and fabric seams stay fast and local.
    let filled: Uint8ClampedArray | null = null;
    if (kind === 'strokes') {
      filled = fillTexture(image, roles, options);
      if (filled) carryLight({ width: image.width, height: image.height, data: filled }, roles, native);
    } else if (kind === 'texture' || kind === 'healing') {
      const idea = takesIdea ? await ideaFor(image, roles) : null;
      if (idea === 'large') {
        // The model has come in the middle of this fill: both are made here, one after the other.
        const larger = await large();
        if (larger) { send(larger, fillContentAware(image, roles, options)); return; }
      } else if (idea) filled = fillTexture(image, roles, { ...options, idea });
      filled ??= fillContentAware(image, roles, options);
    }
    // A surround too thin to hold one clean patch still has colours to carry across.
    filled ??= fillSmooth(image, roles, options);
    if (!filled) { scope.postMessage({ kind: 'no-surround' }); return; }
    const buffer = whole(filled).buffer as ArrayBuffer;
    scope.postMessage({ kind: 'done', pixels: buffer }, [buffer]);
  } catch {
    scope.postMessage({ kind: 'failed' });
  }
};
