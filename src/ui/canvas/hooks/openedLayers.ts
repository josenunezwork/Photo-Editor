/**
 * The pixel layers each open document held when it was opened, and where they can be read again: what the History Brush
 * brings back. Only a `File` and a few numbers are kept; nothing is decoded until the tool is picked. This is not the
 * source in `contextReopenSources.ts`, which leaves as soon as a GPU checkpoint covers the document.
 */
import { layerSourceSize, type Layer } from '@/model/Layer';
import type { Size } from '@/model/types';

import type { ContextReopenSource } from './contextReopenSources';

export type OpenedSource = ContextReopenSource
  /** A version its project holds. */
  | { readonly kind: 'version'; readonly tileDocumentId: string };

export interface OpenedLayer {
  readonly source: OpenedSource;
  /** Its place among the layers of the source. */
  readonly index: number;
  readonly size: Size;
  /** Which picture the layer held, as `pictureOf` names it. */
  readonly picture: string | null;
}

const opened = new Map<string, Map<string, OpenedLayer>>();

/** Replace Contents puts another picture into a layer, and only this tells the two apart. */
export const pictureOf = (layer: Layer): string | null => layer.sourceProvenance?.original.fingerprint?.value ?? null;

/** Adds to what the document was opened with, so Revert to Saved and its Undo both keep layers that can be brought back. */
export function recordOpenedLayers(documentId: string, layers: readonly Layer[], source: OpenedSource): void {
  const known = opened.get(documentId) ?? new Map<string, OpenedLayer>();
  layers.forEach((layer, index) => {
    if (layer.type === 'raster') known.set(layer.id, { source, index, size: layerSourceSize(layer), picture: pictureOf(layer) });
  });
  opened.set(documentId, known);
}

export const openedLayersOf = (documentId: string): ReadonlyMap<string, OpenedLayer> | null => opened.get(documentId) ?? null;

/** Keeps only open documents, so a closed tab never holds its file. */
export function pruneOpenedLayers(liveDocumentIds: ReadonlySet<string>): void {
  for (const id of [...opened.keys()]) if (!liveDocumentIds.has(id)) opened.delete(id);
}
