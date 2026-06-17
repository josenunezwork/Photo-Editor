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

export function addLayer(document: Document, layer: Layer): Document {
  return bumpRevision({
    ...document,
    layers: [...document.layers, layer],
    activeLayerId: layer.id,
  });
}

export function removeLayer(document: Document, layerId: string): Document {
  const layers = document.layers.filter((layer) => layer.id !== layerId);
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
