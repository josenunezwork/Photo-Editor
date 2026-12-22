import { getLayerAndDescendantIds, type Document } from '@/model/Document';
import { findLayerById, type Layer } from '@/model/Layer';
import { insertionIndexAboveClippingRun } from '@/model/LayerClipping';

export interface StampVisibleActionMeta {
  disabled: boolean;
  disabledReason?: string;
  label: string;
}

export interface StampVisibleSummary {
  effectCount: number;
  hiddenLayerCount: number;
  insertIndex: number;
  layerName: string;
  maskCount: number;
  styleCount: number;
  visibleLayerCount: number;
}

function uniqueLayerName(document: Document, base: string): string {
  const names = new Set(document.layers.map((layer) => layer.name));

  if (!names.has(base)) {
    return base;
  }

  let index = 2;
  let name = base + ' ' + index.toString();

  while (names.has(name)) {
    index += 1;
    name = base + ' ' + index.toString();
  }

  return name;
}

function topLevelAncestorId(document: Document, layerId: string): string {
  let currentId = layerId;
  let current = findLayerById(document.layers, currentId) ?? null;

  while (current?.parentId) {
    const parent = findLayerById(document.layers, current?.parentId) ?? null;

    if (!parent) {
      break;
    }

    currentId = parent.id;
    current = parent;
  }

  return currentId;
}

export function stampVisibleLayerName(document: Document): string {
  return uniqueLayerName(document, 'Stamped visible');
}

export function stampVisibleInsertIndex(document: Document): number {
  const activeLayerId = document.activeLayerId;

  if (!activeLayerId) {
    return document.layers.length;
  }

  const activeIndex = document.layers.findIndex((layer) => layer.id === activeLayerId);

  if (activeIndex < 0) {
    return document.layers.length;
  }

  const rootId = topLevelAncestorId(document, activeLayerId);
  const rootAndDescendantIds = getLayerAndDescendantIds(document, rootId);
  let lastIndex = activeIndex;

  for (let index = 0; index < document.layers.length; index += 1) {
    const layer = document.layers[index];

    if (layer && rootAndDescendantIds.has(layer.id)) {
      lastIndex = Math.max(lastIndex, index);
    }
  }

  return Math.max(lastIndex + 1, insertionIndexAboveClippingRun(document.layers, rootId, null));
}

function isLayerEffectivelyVisible(layersById: ReadonlyMap<string, Layer>, layer: Layer): boolean {
  if (!layer.visible) {
    return false;
  }

  const seen = new Set<string>([layer.id]);
  let parentId = layer.parentId;

  while (parentId) {
    if (seen.has(parentId)) {
      return false;
    }

    seen.add(parentId);
    const parent = layersById.get(parentId);

    if (!parent) {
      break;
    }

    if (!parent.visible) {
      return false;
    }

    parentId = parent.parentId;
  }

  return true;
}

/** Layers that draw: visible themselves, inside groups that are all visible. */
export function effectivelyVisibleLayers(document: Document): Layer[] {
  const layersById = new Map(document.layers.map((layer) => [layer.id, layer]));
  return document.layers.filter((layer) => isLayerEffectivelyVisible(layersById, layer));
}

export function stampVisibleActionMeta(document: Document | null): StampVisibleActionMeta {
  const label = 'Stamp Visible';

  if (!document) {
    return {
      disabled: true,
      disabledReason: 'Open or create a document first',
      label,
    };
  }

  if (effectivelyVisibleLayers(document).length === 0) {
    return {
      disabled: true,
      disabledReason: 'Show at least one layer first',
      label,
    };
  }

  return {
    disabled: false,
    label,
  };
}

export function stampVisibleSummary(document: Document | null): StampVisibleSummary | null {
  if (!document) {
    return null;
  }

  const visibleLayers = effectivelyVisibleLayers(document);

  if (visibleLayers.length === 0) {
    return null;
  }

  return {
    effectCount: visibleLayers.reduce((count, layer) => count + layer.effects.length, 0),
    hiddenLayerCount: document.layers.length - visibleLayers.length,
    insertIndex: stampVisibleInsertIndex(document),
    layerName: stampVisibleLayerName(document),
    maskCount: visibleLayers.filter((layer) => layer.hasMask).length,
    styleCount: visibleLayers.reduce((count, layer) => count + layer.styles.length, 0),
    visibleLayerCount: visibleLayers.length,
  };
}
