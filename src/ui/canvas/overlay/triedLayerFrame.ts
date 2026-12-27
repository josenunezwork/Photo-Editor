import { selectionOverlayActive } from '@/lib/shell/canvasDraftPresence';
import type { Document } from '@/model/Document';

/**
 * The document that frames around layers are measured from: the tried one while a style is only tried, so a frame
 * keeps to the size on screen. A draft with a canvas of its own size is framed elsewhere. None while a window works on
 * the photo or a cut-out is mended: a frame would lie over the very thing one looks at.
 */
export function documentToFrame(document: Document | null, tried: Document | undefined): Document | null {
  if (selectionOverlayActive()) return null;
  return document && tried && tried.width === document.width && tried.height === document.height ? tried : document;
}

/** A tried text layer stands in the chosen layer's place under an id of its own, so a missing id is looked up by its place. */
export function idsToFrame(document: Document | null, framed: Document | null, ids: readonly string[]): readonly string[] {
  if (!document || !framed || framed === document || framed.layers.length !== document.layers.length) return ids;
  return ids.map((id) => (framed.layers.some((layer) => layer.id === id)
    ? id : framed.layers[document.layers.findIndex((layer) => layer.id === id)]?.id ?? id));
}
