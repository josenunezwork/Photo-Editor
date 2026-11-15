import type { Compositor } from '@/engine/Compositor';
import { estimateLayerEffectCacheBytes, estimateDocumentSessionBytes, type DocumentTabSession } from '@/lib/document/documentTabs';
import type { Document } from '@/model/Document';
import { layerSourceSize } from '@/model/Layer';
import { useEditorStore } from '@/state/editorStore';

const visits = new WeakMap<Compositor, Promise<void>>();

/** Preview, tab activation and recovery share one full-size resource visit at a time. */
export async function acquireDocumentResourceVisit(renderer: Compositor): Promise<() => void> {
  const previous = visits.get(renderer) ?? Promise.resolve();
  let release!: () => void;
  const held = new Promise<void>(resolve => { release = resolve; });
  visits.set(renderer, previous.then(() => held));
  await previous;
  return release;
}

export async function hydrateDocumentResources(renderer: Compositor, document: Document): Promise<void> {
  for (const layer of document.layers) await renderer.resources.hydrateLayerResource(layer.id);
}

/** History owns its existing backup IDs; paging changes neither its commands nor their disposal lifetime. */
export async function pageInactiveDocument(renderer: Compositor, document: Document): Promise<void> {
  if (useEditorStore.getState().document?.id === document.id) return;
  for (const layer of document.layers) {
    if (useEditorStore.getState().document?.id === document.id) return;
    if (await renderer.resources.pageLayerResource(layer.id, () => useEditorStore.getState().document?.id !== document.id)) renderer.invalidateLayerCache(layer.id);
  }
}

export function residentTabBytes(renderer: Compositor, tab: DocumentTabSession): number {
  if (!tab.session?.document) return 0;
  const document = tab.session.document;
  let released = 0;
  for (const layer of document.layers) {
    if (!renderer.resources.isLayerResourcePaged(layer.id)) continue;
    const { w, h } = layerSourceSize(layer);
    released += w * h * (layer.hasMask ? 12 : 8);
  }
  if (document.layers.every(layer => layer.type !== 'raster' || renderer.resources.isLayerResourcePaged(layer.id))) released += estimateLayerEffectCacheBytes(document);
  return Math.max(0, estimateDocumentSessionBytes(tab.session) - released);
}
