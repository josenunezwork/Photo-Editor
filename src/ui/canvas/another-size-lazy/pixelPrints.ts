import type { Compositor } from '@/engine/Compositor';
import { hasOwnPicture, printMask, printPicture, type PixelPrints, type SizeInHand } from '@/lib/document/sizeNews';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

/** A state of a layer's pixels: another texture has another token, a stroke on the same one another revision. Paging it out changes neither. */
interface State { readonly token: object; readonly revision: number }
function stateOf(renderer: Compositor, layerId: string): State | null {
  const token = renderer.resources.captureHistoryResourceIdentity(layerId);
  return token && { token, revision: renderer.getSourceRevision(layerId) };
}
const isStill = (renderer: Compositor, layerId: string, { revision, token }: State): boolean =>
  renderer.getSourceRevision(layerId) === revision && renderer.resources.historyResourceIdentityMatches(layerId, token, true);

/** Reading every pixel of a photo takes a moment, so it is done once for each state. */
const known = new Map<string, State & { readonly prints: PixelPrints }>();

const says = ({ mask, picture }: PixelPrints, layer: Layer) => (picture !== '' || !hasOwnPicture(layer)) && (mask !== '' || !layer.hasMask);

/** The prints of a layer as its pixels are now; null while nobody has read them. */
export function printsOf(renderer: Compositor, layer: Layer): PixelPrints | null {
  if (!hasOwnPicture(layer) && !layer.hasMask) return { picture: '', mask: '' };
  const entry = known.get(layer.id);
  return entry && says(entry.prints, layer) && isStill(renderer, layer.id, entry) ? entry.prints : null;
}

export function rememberPrints(renderer: Compositor, layerId: string, prints: PixelPrints): void {
  const state = stateOf(renderer, layerId);
  if (state) known.set(layerId, { ...state, prints });
}

export const sizeInHand = (renderer: Compositor, document: Document): SizeInHand => ({ document, link: document.sizeLink!, pixels: (layer) => printsOf(renderer, layer) });

/** Reads what is not known yet, without holding up the page. False when it was stopped or a layer is not loaded. */
export async function readPrints(renderer: Compositor, layers: readonly Layer[], signal?: AbortSignal): Promise<boolean> {
  let all = true;
  for (const layer of layers) {
    if (printsOf(renderer, layer)) continue;
    const state = stateOf(renderer, layer.id);
    if (!state) { all = false; continue; }
    const picture = hasOwnPicture(layer) ? await renderer.readLayerPixelsSrgbAsync(layer, signal) : null;
    const mask = layer.hasMask ? await renderer.readMaskPixelsSrgbAsync(layer, signal) : null;
    if (signal?.aborted) return false;
    const read = (picture || !hasOwnPicture(layer)) && (mask || !layer.hasMask);
    // A stroke that landed meanwhile gave the layer other pixels.
    if (!read || !isStill(renderer, layer.id, state)) { all = false; continue; }
    known.set(layer.id, { ...state, prints: { picture: picture ? printPicture(picture) : '', mask: mask ? printMask(mask) : '' } });
  }
  return all;
}
