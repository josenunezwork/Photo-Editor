import { assignDocumentTabLabels } from '@/lib/document/documentTabLabels';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { ColorImage } from '@/lib/matchColor';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import type { LayerResourceBridge } from '@/state/layerResourceBridge';

export type MatchColorReference =
  | { kind: 'layer'; key: string; name: string; layer: Layer }
  | { kind: 'tab'; key: string; name: string; document: Document };

export interface MatchColorReview {
  source: Document;
  target: Layer;
  references: MatchColorReference[];
}

export function matchColorReferences(source: Document, tabs: readonly DocumentTabSession[], activeTabId: string | null): MatchColorReference[] {
  const others = source.layers.filter(layer => layer.type === 'raster' && layer.id !== source.activeLayerId);
  // Words and drawn shapes, a contact shadow among them, have no photo colors to match: offered only when nothing else is.
  const photos = others.filter(layer => !layer.text && !layer.vector);
  const onlyDrawn = photos.length === 0 && !tabs.some(tab => tab.id !== activeTabId && tab.session?.document);
  const references: MatchColorReference[] = (onlyDrawn ? others : photos)
    .reverse()
    .map(layer => ({ kind: 'layer', key: `layer:${layer.id}`, name: layer.name, layer }));
  for (const tab of assignDocumentTabLabels(tabs)) {
    const document = tab.session?.document;
    if (tab.id !== activeTabId && document && document.id !== source.id) {
      references.push({ kind: 'tab', key: `tab:${tab.id}`, name: tab.displayTitle ?? tab.title, document });
    }
  }
  return references;
}

/** `image`, a sample of all of `layer`, with what its mask hides see-through. Null when the mask cannot be read. */
export async function sampleSeenThroughMask(
  image: ColorImage, layer: Layer, bridge: Pick<LayerResourceBridge, 'readEffectiveMaskPixelsAsync'> | null, signal: AbortSignal,
): Promise<ColorImage | null> {
  if (!layer.hasMask || !layer.maskEnabled) return image;
  const mask = await bridge?.readEffectiveMaskPixelsAsync?.(layer, signal);
  if (!mask) return null;
  const { width, height } = image;
  const data = new Uint8ClampedArray(image.data);
  for (let y = 0; y < height; y += 1) {
    const row = Math.min(mask.height - 1, Math.floor(((y + 0.5) * mask.height) / height)) * mask.width;
    for (let x = 0; x < width; x += 1) {
      const at = (row + Math.min(mask.width - 1, Math.floor(((x + 0.5) * mask.width) / width))) * 4;
      data[(y * width + x) * 4 + 3] *= mask.data[at]! / 255;
    }
  }
  return { width, height, data };
}
