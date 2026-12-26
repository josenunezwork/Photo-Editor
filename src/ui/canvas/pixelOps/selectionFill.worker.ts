import { setBarsAside } from '@/lib/fill/bareBars';
import { carryLight } from '@/lib/fill/carriedLight';
import { fillContentAware, holesOf, viewForIdea } from '@/lib/fill/contentAwareFill';
import { smallCopy } from '@/lib/fill/edgeRays';
import { pictureOf, VIEW_SIZE, viewOf } from '@/lib/fill/holeView';
import { fillSmooth } from '@/lib/fill/smoothFill';
import { startFromIdea } from '@/lib/fill/startFromIdea';
import { fillTexture, holeDepth, largest, type TextureFillIdea, type TextureFillImage } from '@/lib/fill/textureFill';
import { loadTextureFillWasm } from '@/lib/fill/textureFillWasm';

import type { SelectionFillIdea, SelectionFillWorkerRequest, SelectionFillWorkerResponse } from './selectionFillWorkerProtocol';

const scope = self as unknown as {
  onmessage: ((event: MessageEvent<SelectionFillWorkerRequest | SelectionFillIdea>) => void) | null;
  postMessage: (message: SelectionFillWorkerResponse, transfer?: Transferable[]) => void;
};

/** Takes the page's answer to a view. */
let answered: (picture: SelectionFillIdea['picture']) => void = () => undefined;

/** Measured inscribed diameter (in photo pixels) from which the fill model beats carrying the surround inward for the hand. */
const HAND_WIDE = 64;
/** Pixels of margin cleared around the hole in the 512 px model view so a 2-4 px object fringe never gets continued back in. */
const VIEW_PAD = 3;

/** Clears a thin ring around the hole in `view` (512×512 RGBA, alpha 0 in the hole) in place. */
function padViewHole(view: Uint8Array, radius: number): void {
  const hole = new Uint8Array(VIEW_SIZE * VIEW_SIZE);
  for (let p = 0; p < hole.length; p += 1) if (view[p * 4 + 3] === 0) hole[p] = 1;
  for (let y = 0; y < VIEW_SIZE; y += 1) for (let x = 0; x < VIEW_SIZE; x += 1) {
    if (!hole[y * VIEW_SIZE + x]) continue;
    const x0 = Math.max(0, x - radius), x1 = Math.min(VIEW_SIZE - 1, x + radius);
    const y0 = Math.max(0, y - radius), y1 = Math.min(VIEW_SIZE - 1, y + radius);
    for (let v = y0; v <= y1; v += 1) for (let u = x0; u <= x1; u += 1) view[(v * VIEW_SIZE + u) * 4 + 3] = 0;
  }
}

/** An idea of what stood behind the hole, where the surround alone cannot say and the page has a model to ask. */
async function ideaFor(image: TextureFillImage, roles: Uint8Array, wide: boolean): Promise<TextureFillIdea | null> {
  let view = null;
  if (wide) {
    const box = holesOf(roles, null, image.width).get(0);
    if (box && Math.min(box.x1 - box.x0, box.y1 - box.y0) >= HAND_WIDE) {
      const small = smallCopy(image, roles, box);
      if (2 * small.f * largest(holeDepth(small.role, small.w, small.h)) >= HAND_WIDE) view = viewOf(image.width, image.height, box);
    }
  } else view = viewForIdea(image, roles);
  if (!view) return null;
  const raw = pictureOf(image, roles, view);
  const bytes = new Uint8Array(raw.buffer);
  if (wide) padViewHole(bytes, VIEW_PAD);
  const picture = await new Promise<SelectionFillIdea['picture']>((resolve) => {
    answered = resolve;
    scope.postMessage({ kind: 'view', view: bytes }, [bytes.buffer]);
  });
  return picture && startFromIdea(view, picture);
}

scope.onmessage = async (event) => {
  if (event.data.kind === 'idea') { answered(event.data.picture); return; }
  const { kind, width, height, pixels, state, takesIdea } = event.data;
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
    } else if (kind === 'texture' || kind === 'healing' || kind === 'wide') {
      const idea = takesIdea ? await ideaFor(image, roles, kind === 'wide') : null;
      if (idea) filled = fillTexture(image, roles, { ...options, idea });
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
