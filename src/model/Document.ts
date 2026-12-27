import {
  createId,
  createRasterLayer,
  findLayerById,
  type Layer,
  type LayerColorLabel,
  normalizeLayerBlendIf,
  normalizeLayerSourceSizes,
} from './Layer';
import { normalizeLayerClipping, normalizeLayerParentage } from './LayerClipping';
import type { Guide } from './Guide';
import type { Annotation } from './Annotation';
import type { Selection } from './Selection';
import { withRenewedLayerIds, type SizeLink } from './SizeLink';
import { normalizeLayoutFrames, type LayoutFrame } from './LayoutFrame';
import { createDocumentColorSettings, type DocumentColorSettings } from '@/lib/image/documentColorSettings';
import { normalizeLayerQuads } from '@/lib/layer/layerQuad';
import { type LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { cloneEmbeddedSources, type DocumentEmbeddedSources } from './EmbeddedSource';
import { assertLutAssetAdmission, cloneLutAssets, lutAssetForDigest, type DocumentLutAssets, type LutAsset } from './LutAsset';

export interface Document {
  id: string;
  name: string;
  width: number;
  height: number;
  dpi: number;
  colorSettings: DocumentColorSettings;
  /** Set when the photo came in with 16 bits per channel, so saved copies keep them. Absent means 8. */
  bitDepth?: 16;
  embeddedColorProfile: Uint8Array | null;
  guides: Guide[];
  annotations: Annotation[];
  layoutFrames: LayoutFrame[];
  layers: Layer[];
  activeLayerId: string | null;
  selection: Selection | null;
  /** Local-only immutable 3D LUT payloads referenced by non-destructive nodes. */
  lutAssets: DocumentLutAssets;
  originalEmbeddedSources: DocumentEmbeddedSources;
  /** Set when other sizes were made from this picture, or this one from another. */
  sizeLink?: SizeLink;
  revision: number;
}

export interface CreateDocumentOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  dpi?: number;
  colorSettings?: DocumentColorSettings;
  bitDepth?: 16;
  embeddedColorProfile?: Uint8Array | null;
  guides?: Guide[];
  annotations?: Annotation[];
  layoutFrames?: LayoutFrame[];
  layers?: Layer[];
  activeLayerId?: string | null;
  lutAssets?: DocumentLutAssets;
  originalEmbeddedSources?: DocumentEmbeddedSources;
  sizeLink?: SizeLink;
}

/**
 * The structural canonicalization every new layer array passes through, in
 * order: parentage before clipping, because a re-rooted layer joins a
 * different sibling run.
 */
function normalizeLayerStack(layers: readonly Layer[]): Layer[] {
  return normalizeLayerBlendIf(normalizeLayerQuads(normalizeLayerClipping(normalizeLayerParentage(normalizeLayerSourceSizes(layers)))));
}

export function createDocument({
  id = createId('doc'),
  name,
  width,
  height,
  dpi = 72,
  colorSettings = createDocumentColorSettings(),
  bitDepth,
  embeddedColorProfile = null,
  guides = [],
  annotations = [],
  layoutFrames = [],
  layers = [],
  activeLayerId = layers.length > 0 ? layers[layers.length - 1].id : null,
  lutAssets = {},
  originalEmbeddedSources = {},
  sizeLink,
}: CreateDocumentOptions): Document {
  const normalizedLayers = normalizeLayerStack(layers);

  return {
    id,
    name,
    width,
    height,
    dpi,
    colorSettings: {
      ...colorSettings,
      sourceProfile: { ...colorSettings.sourceProfile },
    },
    ...(bitDepth ? { bitDepth } : {}),
    embeddedColorProfile: embeddedColorProfile ? embeddedColorProfile.slice() : null,
    guides: [...guides],
    annotations: [...annotations],
    layoutFrames: normalizeLayoutFrames(layoutFrames, { w: width, h: height }),
    layers: normalizedLayers,
    activeLayerId: activeLayerId === null
      ? null
      : normalizedLayers.some((layer) => layer.id === activeLayerId)
        ? activeLayerId
        : normalizedLayers[normalizedLayers.length - 1]?.id ?? null,
    selection: null,
    lutAssets: cloneLutAssets(lutAssets),
    originalEmbeddedSources: cloneEmbeddedSources(originalEmbeddedSources),
    ...(sizeLink ? { sizeLink } : {}),
    revision: 1,
  };
}

export function createBlankDocument(width: number, height: number, name = 'Untitled', dpi = 72): Document {
  const layer = createRasterLayer({ name: 'Background', width, height });

  return createDocument({
    dpi,
    name,
    width,
    height,
    layers: [layer],
    activeLayerId: layer.id,
  });
}

/**
 * What Ask writes at the front of the id of a layer or look it kept (`keptLookMemory.ts`): that Ask made it, and for a
 * product layer a fingerprint of its mask. Looks of older projects have a fingerprint there too; later ones have it in
 * `asLeft`. Only this part outlives a renewal; the rest is new every time, so two copies of one photo never share an id.
 */
const KEPT_LAYER = /^(?:cp-(?:adjustment|ordered-adjustment|frame-effects|product-[0-9a-f]{16})|design-c-(?:ground|surface|ink|muted|accent|accentInk|rule|frame))(?=-)/u;
const KEPT_LOOK = /^cp-(?:global|effect|local)(?=-)/u, OLDER_KEPT_LOOK = /^cp-(?:global|effect|local)-[0-9a-f]{16}(?=-)/u;

export function remapImportedDocumentIds(document: Document): {
  document: Document;
  sourceLayerIdByRuntimeId: Map<string, string>;
} {
  const layerIdMap = new Map(document.layers.map((layer) => [layer.id, createId(KEPT_LAYER.exec(layer.id)?.[0] ?? 'layer')]));
  const sourceLayerIdByRuntimeId = new Map<string, string>();
  const layers = document.layers.map((layer) => {
    const id = layerIdMap.get(layer.id) ?? createId('layer');
    sourceLayerIdByRuntimeId.set(id, layer.id);
    return {
      ...layer,
      id,
      parentId: layer.parentId ? layerIdMap.get(layer.parentId) ?? null : null,
      effects: layer.effects.map((effect) => ({ ...effect, id: createId((OLDER_KEPT_LOOK.exec(effect.id) ?? (effect.asLeft ? KEPT_LOOK.exec(effect.id) : null))?.[0] ?? 'effect') })),
      styles: layer.styles.map((style) => ({ ...style, id: createId('style') })),
    };
  });

  return {
    sourceLayerIdByRuntimeId,
    document: {
      ...document,
      ...(document.sizeLink ? { sizeLink: withRenewedLayerIds(document.sizeLink, layerIdMap) } : {}),
      id: createId('doc'),
      layers,
      activeLayerId: document.activeLayerId ? layerIdMap.get(document.activeLayerId) ?? null : null,
      guides: document.guides.map((guide) => ({ ...guide, id: createId('guide') })),
      selection: document.selection ? { ...document.selection, id: createId('selection') } : null,
    },
  };
}

export function bumpRevision(document: Document): Document {
  return { ...document, revision: document.revision + 1 };
}

export function withLutAsset(document: Document, asset: LutAsset): Document {
  const existingDigest = lutAssetForDigest(document.lutAssets, asset.digest);
  if (existingDigest) return document;
  assertLutAssetAdmission(document.lutAssets, asset);
  const assets = Object.assign(Object.create(null), document.lutAssets, { [asset.id]: cloneLutAssets({ [asset.id]: asset })[asset.id]! });
  return bumpRevision({ ...document, lutAssets: Object.freeze(assets) });
}

/**
 * LUT bytes are document-owned only while an effect references their exact
 * local id. This is revision-neutral because callers have already made the
 * structural effect mutation that owns the one history revision.
 */
export function pruneUnreferencedLutAssets(document: Document): Document {
  const referenced = new Set<string>();
  for (const layer of document.layers) {
    for (const effect of layer.effects) {
      if (effect.type === '3d-lut' && typeof effect.params.assetId === 'string') referenced.add(effect.params.assetId);
    }
  }
  const retained = Object.create(null) as Record<string, LutAsset>;
  for (const [id, asset] of Object.entries(document.lutAssets)) {
    if (referenced.has(id)) retained[id] = asset;
  }
  if (Object.keys(retained).length === Object.keys(document.lutAssets).length) return document;
  return { ...document, lutAssets: Object.freeze(retained) };
}

export function replaceLayers(
  document: Document,
  layers: Layer[],
  activeLayerId = document.activeLayerId,
): Document {
  const normalizedLayers = normalizeLayerStack(layers);

  return pruneUnreferencedLutAssets(bumpRevision({
    ...document,
    layers: normalizedLayers,
    activeLayerId: activeLayerId && normalizedLayers.some((layer) => layer.id === activeLayerId) ? activeLayerId : normalizedLayers[normalizedLayers.length - 1]?.id ?? null,
  }));
}

export function addLayer(document: Document, layer: Layer): Document {
  return replaceLayers(document, [...document.layers, layer], layer.id);
}

export function updateLayer(document: Document, layerId: string, updater: (layer: Layer) => Layer): Document {
  let changed = false;
  const layers = document.layers.map((layer) => {
    if (layer.id !== layerId) {
      return layer;
    }

    const updated = updater(layer);
    if (updated !== layer) {
      changed = true;
    }
    return updated;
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
  // Cycle guard: a self-referencing or mutually cyclic parentId from an
  // untrusted project file would otherwise spin this loop forever and freeze
  // the tab, since it runs synchronously per row during LayersPanel render.
  const seen = new Set<string>([layer.id]);

  while (parentId) {
    if (seen.has(parentId)) {
      break;
    }

    seen.add(parentId);
    const parent = findLayerById(document.layers, parentId);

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

/** `openIds` names closed groups to walk into anyway. */
export function flattenLayerTreeTopDown(document: Document, openIds?: ReadonlySet<string>): Layer[] {
  const result: Layer[] = [];
  // Defense-in-depth: a cyclic parentId from an untrusted project file could
  // otherwise drive unbounded recursion. `visited` bounds each layer to one emit.
  const visited = new Set<string>();

  const visit = (parentId: string | null) => {
    const children = getLayerChildren(document, parentId);

    for (let index = children.length - 1; index >= 0; index -= 1) {
      const layer = children[index];

      if (visited.has(layer.id)) {
        continue;
      }

      visited.add(layer.id);
      result.push(layer);

      if (layer.type === 'group' && (!layer.collapsed || openIds?.has(layer.id))) {
        visit(layer.id);
      }
    }
  };

  visit(null);
  return result;
}

/** Every layer in the order the Layers panel shows with every group open, top to bottom. */
export function flattenAllLayersTopDown(document: Document): Layer[] {
  return flattenLayerTreeTopDown(document, new Set(document.layers.map(({ id }) => id)));
}

export interface LayerSearchResult {
  layers: Layer[];
  matchingLayerIds: Set<string>;
  query: string;
  colorLabel: LayerColorFilter;
}

export type LayerColorFilter = LayerColorLabel | 'all';

export interface LayerTreeFilter extends Partial<LayerWorkflowFilters> {
  query?: string;
  colorLabel?: LayerColorFilter;
  /** Closed groups shown open. A filter opens every group already. */
  openIds?: ReadonlySet<string>;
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

  return replaceLayers(document, nextLayers, document.activeLayerId);
}

export function setDocumentActiveLayer(document: Document, layerId: string): Document {
  if (document.activeLayerId === layerId || !document.layers.some((layer) => layer.id === layerId)) {
    return document;
  }

  return {
    ...document,
    activeLayerId: layerId,
  };
}

export function setDocumentSelection(document: Document, selection: Selection | null): Document {
  return bumpRevision({
    ...document,
    selection,
  });
}
