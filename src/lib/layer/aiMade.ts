import { effectivelyVisibleLayers } from '@/lib/stampVisible';
import type { Document } from '@/model/Document';
import type { AiMade } from '@/model/Layer';

/**
 * How much of what `document` shows an image model painted. Only a layer it painted carries the mark. A look, a cut-out,
 * a repair or an enlarged photo is worked out from the photo's own pixels, so those layers never do.
 */
export function aiMadeIn(document: Document): AiMade | undefined {
  if (!document.layers.some((layer) => layer.aiMade)) return undefined;
  const pictures = effectivelyVisibleLayers(document).filter((layer) => layer.type === 'raster' && layer.opacity > 0);
  if (!pictures.some((layer) => layer.aiMade)) return undefined;
  return pictures.every((layer) => layer.aiMade === 'all') ? 'all' : 'part';
}
