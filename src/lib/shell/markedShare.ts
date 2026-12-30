/** Which part of a photo is marked, for those who stand below Ask and may not import it: Ask's own mark goes first and is known only to Ask. */
import type { Document } from '@/model/Document';

type Marked = Pick<Document, 'id' | 'revision' | 'width' | 'height' | 'selection'>;
let ofAsk: ((document: Marked) => Float32Array | null) | null = null;
/** Called by Ask when it is loaded; before that there is no mark of its own. */
export const setMarkOfAsk = (read: (document: Marked) => Float32Array | null): void => { ofAsk = read; };

/** For each pixel how much of it is marked, 0 to 1; null when no part is marked, or all of it. */
export function markedShare(document: Marked): Float32Array | null {
  const share = ofAsk ? ofAsk(document) : document.selection?.data ?? null;
  return share?.length === document.width * document.height && share.some((one) => one < 0.999) ? share : null;
}
