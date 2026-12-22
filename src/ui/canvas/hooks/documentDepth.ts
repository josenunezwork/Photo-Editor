/**
 * How a 16-bit document's layers travel to and from files: the exact half-float values beside the 8-bit PNG every
 * reader needs. An 8-bit document takes none of these paths, so its files stay as they were.
 */
import type { Compositor } from '@/engine/Compositor';
import { halfColorHoldsOnlySrgbBytes } from '@/engine/gl/rawTextureSnapshot';
import type { createGimpshopArchive, ParsedGimpshopProject } from '@/lib/project/gimpshop';
import { readProjectDeepRasterAsset } from '@/lib/project/deepRasterArchive';
import type { DeepDecodedPixels } from '@/lib/image/decodeWorkerClient';
import type { Document } from '@/model/Document';

type ArchiveOptions = Parameters<typeof createGimpshopArchive>[0];

/** Save options that keep a 16-bit document's depth; empty for an 8-bit one. A layer holding only 8-bit values needs no second copy. */
export function deepSaveOptions(
  compositor: Pick<Compositor, 'readLayerHalfPixels'>,
  document: Pick<Document, 'bitDepth'>,
  onSkipped: (layerIds: readonly string[]) => void,
): Pick<ArchiveOptions, 'readLayerDeepPixels' | 'onDeepRasterSkipped'> {
  if (document.bitDepth !== 16) return {};
  return {
    readLayerDeepPixels: (layer) => {
      const half = compositor.readLayerHalfPixels(layer);
      return half && !halfColorHoldsOnlySrgbBytes(half.data) ? { format: 'rgba16f-half', ...half } : null;
    },
    onDeepRasterSkipped: onSkipped,
  };
}

/** A project layer's 16-bit pixels as the renderer takes them, or null when the file holds only 8 bits for it. */
export function readProjectLayerDepth(
  project: Pick<ParsedGimpshopProject, 'files'>,
  layer: { readonly deepRasterAsset?: string } | undefined,
): DeepDecodedPixels | null {
  if (!layer?.deepRasterAsset) return null;
  const { format, width, height, data } = readProjectDeepRasterAsset(project, layer.deepRasterAsset);
  return { format: format === 'rgba16f-half' ? 'rgba16f-linear' : format, width, height, data };
}
