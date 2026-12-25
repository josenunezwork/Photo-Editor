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
  // Words and drawn shapes, a contact shadow among them, have no photo colors to match.
  const photos = others.filter(layer => !layer.text && !layer.vector);
  const references: MatchColorReference[] = photos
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

/** The reference to begin with: the only one, or the photo at the bottom, on which what lies above it was placed. */
export function firstMatchColorReference({ references, source, target }: MatchColorReview): MatchColorReference | undefined {
  if (references.length === 1) return references[0];
  return [...references].reverse().find(reference => reference.kind === 'layer'
    && source.layers.indexOf(reference.layer) < source.layers.indexOf(target));
}

/** The photos under the layer in its own group, the nearest first. */
export function photosBelow({ references, source, target }: MatchColorReview): MatchColorReference[] {
  return references.filter(reference => reference.kind === 'layer' && reference.layer.visible && reference.layer.parentId === target.parentId
    && source.layers.indexOf(reference.layer) < source.layers.indexOf(target));
}

/** Whether the layer is a thing placed in the photo it is matched to, and not a photo of its own beside it. */
export function standsInReference({ source, target }: MatchColorReview, reference: MatchColorReference): boolean {
  return reference.kind === 'layer' && source.layers.indexOf(reference.layer) < source.layers.indexOf(target)
    && target.size.w * target.size.h < source.width * source.height * 0.8;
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
