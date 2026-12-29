import type { Compositor } from '@/engine/Compositor';
import type { PixelBuffer } from '@/lib/export/exportFormats';
import { loadProjectDocuments } from '@/lib/library/projectDocumentAccess';
import { remapImportedDocumentIds, type Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { assertSnapshotResourcePixels, snapshotRgbaToMask } from './snapshotEncode';
import { uploadSnapshotLayers } from './snapshotLayerHydration';

/** The 8-bit pixels a version stores of one layer; null when it has none. */
export interface StoredLayerPixels {
  readonly layer: (layer: Layer) => PixelBuffer | null | Promise<PixelBuffer | null>;
  readonly mask: (layer: Layer) => PixelBuffer | null | Promise<PixelBuffer | null>;
}

/**
 * The photo as it looks once it is opened again from its stored 8-bit layers. A layer painted on holds half-floats, so
 * the photo on the screen can be one level away from it. Drawn from copies: the open photo's own layers stay as they are.
 */
export async function drawStoredLayers(compositor: Compositor, document: Document, stored: StoredLayerPixels): Promise<PixelBuffer> {
  const copy = remapImportedDocumentIds(document);
  const layers = new Map(document.layers.map((layer) => [layer.id, layer]));
  const names = (kind: string) => new Map(document.layers.map((layer) => [layer.id, `${kind}:${layer.id}`]));
  try {
    const uploadPixelsToLayer = (...args: Parameters<Compositor['uploadPixelsToLayer']>) => {
      // Unchecked, a full graphics card would leave a layer black, and the picture would be stored that way.
      if (!compositor.uploadAndVerifyPixelsToLayerChecked(...args)) throw new Error('The graphics card has no room for a copy of the photo.');
    };
    await uploadSnapshotLayers({ resources: compositor.resources, uploadPixelsToLayer },
      { layerSourceResourceIds: names('layer'), layerDeepResourceIds: new Map(), layerMaskResourceIds: names('mask') }, copy,
      async (name) => {
        const at = name.indexOf(':');
        return stored[name.slice(0, at) as keyof StoredLayerPixels](layers.get(name.slice(at + 1))!);
      },
      { assertSize: assertSnapshotResourcePixels, toMask: snapshotRgbaToMask }, () => undefined);
    // A blocking read of 24 megapixels holds the page for half a second.
    const picture = await compositor.loadAsyncReadback() ? await compositor.readCompositePixelsSrgbAsync(copy.document)
      : compositor.readCompositePixelsSrgb(copy.document);
    if (!picture || compositor.isContextLost()) throw new Error('The graphics card stopped while the photo was drawn.');
    return picture;
  } finally {
    // All of them, also one whose upload stopped half way.
    const ids = copy.document.layers.map(({ id }) => id);
    compositor.releaseDocumentPagingResources(copy.document.id, ids);
    for (const id of ids) compositor.disposeLayerResource(id);
    compositor.invalidate();
  }
}

/**
 * The open photo as a save would store its picture now; with `tileDocumentId`, that stored version as its own layers
 * show it. Null when the version is one flat picture or keeps 16 bits.
 */
export async function readStoredPicture(compositor: Compositor, document: Document, tileDocumentId?: string): Promise<PixelBuffer | null> {
  if (tileDocumentId === undefined) {
    return drawStoredLayers(compositor, document, {
      layer: async (layer) => await compositor.readLayerPixelsSrgbAsync(layer) ?? compositor.readLayerPixelsSrgb(layer),
      mask: async (layer) => await compositor.readMaskPixelsSrgbAsync(layer) ?? compositor.readMaskPixelsSrgb(layer),
    });
  }
  const { loadProjectDocumentSnapshotHeader, loadProjectDocumentSnapshotResource } = await loadProjectDocuments();
  const header = await loadProjectDocumentSnapshotHeader(tileDocumentId);
  if (!header || header.fidelity !== 'editable' || header.layerDeepResourceIds?.size) return null;
  const read = (ids: ReadonlyMap<string, string>) => async (layer: Layer) => {
    const id = ids.get(layer.id);
    return id === undefined ? null : loadProjectDocumentSnapshotResource(tileDocumentId, id);
  };
  return drawStoredLayers(compositor, header.document, { layer: read(header.layerSourceResourceIds), mask: read(header.layerMaskResourceIds) });
}
