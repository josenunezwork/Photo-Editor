import { createId, createRasterLayer, type Layer } from './Layer';
import type { Selection } from './Selection';

export interface Document {
  id: string;
  name: string;
  width: number;
  height: number;
  dpi: number;
  layers: Layer[];
  activeLayerId: string | null;
  selection: Selection | null;
  revision: number;
}

export interface CreateDocumentOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  dpi?: number;
  layers?: Layer[];
  activeLayerId?: string | null;
}

export function createDocument({
  id = createId('doc'),
  name,
  width,
  height,
  dpi = 72,
  layers = [],
  activeLayerId = layers.length > 0 ? layers[layers.length - 1].id : null,
}: CreateDocumentOptions): Document {
  return {
    id,
    name,
    width,
    height,
    dpi,
    layers,
    activeLayerId,
    selection: null,
    revision: 1,
  };
}

export function createBlankDocument(width: number, height: number, name = 'Untitled'): Document {
  const layer = createRasterLayer({ name: 'Background', width, height });

  return createDocument({
    name,
    width,
    height,
    layers: [layer],
    activeLayerId: layer.id,
  });
}

export function bumpRevision(document: Document): Document {
  return { ...document, revision: document.revision + 1 };
}

export function replaceLayers(
  document: Document,
  layers: Layer[],
  activeLayerId = document.activeLayerId,
): Document {
  return bumpRevision({
    ...document,
    layers,
    activeLayerId: activeLayerId && layers.some((layer) => layer.id === activeLayerId) ? activeLayerId : layers[layers.length - 1]?.id ?? null,
  });
}

export function addLayer(document: Document, layer: Layer): Document {
  return bumpRevision({
    ...document,
    layers: [...document.layers, layer],
    activeLayerId: layer.id,
  });
}

export function removeLayer(document: Document, layerId: string): Document {
  const ids = getLayerAndDescendantIds(document, layerId);
  const layers = document.layers.filter((layer) => !ids.has(layer.id));
  const activeLayerId = document.activeLayerId === layerId
    ? layers.length > 0
      ? layers[layers.length - 1].id
      : null
    : document.activeLayerId;

  return bumpRevision({
    ...document,
    layers,
    activeLayerId,
  });
}

export function updateLayer(document: Document, layerId: string, updater: (layer: Layer) => Layer): Document {
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (layer.id !== layerId) {
      return layer;
    }

    changed = true;
    return updater(layer);
  });

  return changed ? replaceLayers(document, layers, document.activeLayerId) : document;
}

export function getLayerAndDescendantIds(document: Document, layerId: string): Set<string> {
  const ids = new Set<string>([layerId]);
  let changed = true;

  while (changed) {
    changed = false;

    for (const layer of document.layers) {
      if (layer.parentId && ids.has(layer.parentId) && !ids.has(layer.id)) {
        ids.add(layer.id);
        changed = true;
      }
    }
  }

  return ids;
}

export function getLayerDepth(document: Document, layer: Layer): number {
  let depth = 0;
  let parentId = layer.parentId;

  while (parentId) {
    const parent = document.layers.find((candidate) => candidate.id === parentId);

    if (!parent) {
      break;
    }

    depth += 1;
    parentId = parent.parentId;
  }

  return depth;
}

export function getLayerChildren(document: Document, parentId: string | null): Layer[] {
  return document.layers.filter((layer) => layer.parentId === parentId);
}

export function flattenLayerTreeTopDown(document: Document): Layer[] {
  const result: Layer[] = [];

  const visit = (parentId: string | null) => {
    const children = getLayerChildren(document, parentId);

    for (let index = children.length - 1; index >= 0; index -= 1) {
      const layer = children[index];
      result.push(layer);

      if (layer.type === 'group' && !layer.collapsed) {
        visit(layer.id);
      }
    }
  };

  visit(null);
  return result;
}

export function reorderLayer(document: Document, layerId: string, toIndex: number): Document {
  const fromIndex = document.layers.findIndex((layer) => layer.id === layerId);

  if (fromIndex < 0) {
    return document;
  }

  const nextLayers = [...document.layers];
  const [layer] = nextLayers.splice(fromIndex, 1);
  const boundedIndex = Math.min(Math.max(toIndex, 0), nextLayers.length);
  nextLayers.splice(boundedIndex, 0, layer);

  return bumpRevision({
    ...document,
    layers: nextLayers,
  });
}

export function setDocumentActiveLayer(document: Document, layerId: string): Document {
  if (!document.layers.some((layer) => layer.id === layerId)) {
    return document;
  }

  return {
    ...document,
    activeLayerId: layerId,
  };
}

export function findActiveLayer(document: Document): Layer | null {
  return document.layers.find((layer) => layer.id === document.activeLayerId) ?? null;
}

export function setDocumentSelection(document: Document, selection: Selection | null): Document {
  return bumpRevision({
    ...document,
    selection,
  });
}
