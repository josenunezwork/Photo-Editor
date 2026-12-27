import { assignDocumentTabLabels } from '@/lib/document/documentTabLabels';
import type { DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';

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

/** The photos under the layer in its own group, the nearest first. */
export function photosBelow({ references, source, target }: MatchColorReview): MatchColorReference[] {
  return references.filter(reference => reference.kind === 'layer' && reference.layer.visible && reference.layer.parentId === target.parentId
    && source.layers.indexOf(reference.layer) < source.layers.indexOf(target));
}
