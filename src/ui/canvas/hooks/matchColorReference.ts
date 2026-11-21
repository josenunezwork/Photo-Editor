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
  const references: MatchColorReference[] = source.layers
    .filter(layer => layer.type === 'raster' && layer.id !== source.activeLayerId)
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
