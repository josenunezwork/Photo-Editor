import {
  createId,
  createRasterLayer,
  findLayerById,
  isDefaultBlendIf,
  isSmartObjectLayer,
  normalizeLayerBlendIf,
  normalizeLayerSourceSizes,
  type Layer,
  type LayerColorLabel,
} from './Layer';
import { normalizeLayerClipping, normalizeLayerParentage } from './LayerClipping';
import type { Guide } from './Guide';
import type { Annotation } from './Annotation';
import type { Selection } from './Selection';
import { normalizeLayoutFrames, type LayoutFrame } from './LayoutFrame';
import { createDocumentColorSettings, type DocumentColorSettings } from '@/lib/image/documentColorSettings';
import { normalizeLayerQuads } from '@/lib/layer/layerQuad';
import { activeLayerWorkflowFilterCount, layerMatchesWorkflowFilters, type LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import { cloneEmbeddedSources, type DocumentEmbeddedSources } from './EmbeddedSource';
import { assertLutAssetAdmission, cloneLutAssets, lutAssetForDigest, type DocumentLutAssets, type LutAsset } from './LutAsset';

export interface Document {
  id: string;
  name: string;
  width: number;
  height: number;
  dpi: number;
  colorSettings: DocumentColorSettings;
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
  revision: number;
}

export interface CreateDocumentOptions {
  id?: string;
  name: string;
  width: number;
  height: number;
  dpi?: number;
  colorSettings?: DocumentColorSettings;
  embeddedColorProfile?: Uint8Array | null;
  guides?: Guide[];
  annotations?: Annotation[];
  layoutFrames?: LayoutFrame[];
  layers?: Layer[];
  activeLayerId?: string | null;
  lutAssets?: DocumentLutAssets;
  originalEmbeddedSources?: DocumentEmbeddedSources;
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
  embeddedColorProfile = null,
  guides = [],
  annotations = [],
  layoutFrames = [],
  layers = [],
  activeLayerId = layers.length > 0 ? layers[layers.length - 1].id : null,
  lutAssets = {},
  originalEmbeddedSources = {},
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
 * What Ask writes at the front of the id of a look it kept: that Ask made it, and a fingerprint of what it made
 * (`keptLookMemory.ts`). Only this part outlives a renewal; the rest is new every time, so two copies of one photo
 * never share an id.
 */
const KEPT_LOOK_TAG = /^cp-(?:adjustment|ordered-adjustment|frame-effects|(?:global|effect|local|product)-[0-9a-f]{16})(?=-)/u;
const renewedId = (id: string, prefix: string) => createId(KEPT_LOOK_TAG.exec(id)?.[0] ?? prefix);

export function remapImportedDocumentIds(document: Document): {
  document: Document;
  sourceLayerIdByRuntimeId: Map<string, string>;
} {
  const layerIdMap = new Map(document.layers.map((layer) => [layer.id, renewedId(layer.id, 'layer')]));
  const sourceLayerIdByRuntimeId = new Map<string, string>();
  const layers = document.layers.map((layer) => {
    const id = layerIdMap.get(layer.id) ?? createId('layer');
    sourceLayerIdByRuntimeId.set(id, layer.id);
    return {
      ...layer,
      id,
      parentId: layer.parentId ? layerIdMap.get(layer.parentId) ?? null : null,
      effects: layer.effects.map((effect) => ({ ...effect, id: renewedId(effect.id, 'effect') })),
      styles: layer.styles.map((style) => ({ ...style, id: createId('style') })),
    };
  });

  return {
    sourceLayerIdByRuntimeId,
    document: {
      ...document,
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

const LAYER_COLOR_SEARCH_TEXT: Record<LayerColorLabel, string> = {
  none: 'none unlabeled no label',
  red: 'red label',
  orange: 'orange label',
  yellow: 'yellow label',
  green: 'green label',
  blue: 'blue label',
  purple: 'purple label',
  gray: 'gray grey label',
};
const GROUP_SEARCH_EPSILON = 1e-6;

function normalizeSearchText(value: string): string {
  return value.normalize('NFC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu, ' ').replace(/\s+/g, ' ').trim();
}

function layerTypeSearchText(layer: Layer): string {
  if (layer.text) {
    return 'text type typography font';
  }

  if (layer.vector) {
    return 'vector shape path bezier';
  }

  if (isSmartObjectLayer(layer)) {
    return 'smart object linked contents raster pixel image';
  }

  if (layer.type === 'group') {
    return 'group folder stack container';
  }

  if (layer.type === 'adjustment') {
    return 'adjustment adjustment layer live filter';
  }

  return 'raster pixel image paint layer';
}

function layerEffectSearchText(layer: Layer): string {
  const effectTerms = layer.effects.flatMap((effect) => [
    effect.type,
    effect.type.replace(/-/g, ' '),
    effect.enabled ? 'effect enabled' : 'effect disabled fx off',
  ]);
  const styleTerms = layer.styles.flatMap((style) => [
    style.type,
    style.type.replace(/-/g, ' '),
    style.enabled ? 'layer style enabled layer effect enabled' : 'layer style disabled layer effect disabled styles off fx off',
  ]);

  if (layer.effects.length > 0) {
    const enabledEffectCount = layer.effects.filter((effect) => effect.enabled).length;
    effectTerms.push('fx effects live filters adjustments');

    if (enabledEffectCount === 0) {
      effectTerms.push('effects off');
    } else {
      effectTerms.push(enabledEffectCount.toString() + ' fx');
      effectTerms.push(enabledEffectCount.toString() + ' effect');
      effectTerms.push(enabledEffectCount.toString() + ' effects');
    }
  }

  if (layer.styles.length > 0) {
    const enabledStyleCount = layer.styles.filter((style) => style.enabled).length;
    styleTerms.push('fx layer effects styles');

    if (enabledStyleCount === 0) {
      styleTerms.push('styles off');
    } else {
      styleTerms.push(enabledStyleCount.toString() + ' style');
      styleTerms.push(enabledStyleCount.toString() + ' styles');
      styleTerms.push(enabledStyleCount.toString() + ' layer style');
      styleTerms.push(enabledStyleCount.toString() + ' layer styles');
    }
  }

  return [...effectTerms, ...styleTerms].join(' ');
}

function groupCompositingSearchText(layer: Layer): string {
  if (layer.type !== 'group') {
    return '';
  }

  if (layer.blendMode !== 'pass-through') {
    return 'isolated isolated group isolated stack group compositing';
  }

  const isolated = (
    layer.opacity < 1 - GROUP_SEARCH_EPSILON ||
    (layer.hasMask && layer.maskEnabled) ||
    layer.effects.some((effect) => effect.enabled) ||
    layer.styles.some((style) => style.enabled) ||
    Math.abs(layer.rotation) > GROUP_SEARCH_EPSILON ||
    layer.offset.x !== 0 ||
    layer.offset.y !== 0
  );

  return isolated
    ? 'pass through passthrough isolated group compositing'
    : 'pass through passthrough backdrop group compositing default';
}

function layerTextContentSearchText(layer: Layer): string {
  if (!layer.text) {
    return '';
  }

  return [
    layer.text.content,
    layer.text.fontFamily,
    layer.text.align,
    layer.text.bold ? 'bold' : '',
    layer.text.italic ? 'italic' : '',
  ].join(' ');
}

function groupChildCountSearchText(document: Document, layer: Layer): string {
  if (layer.type !== 'group') {
    return '';
  }

  const count = getLayerChildren(document, layer.id).length;
  const childLabel = count === 1 ? 'child' : 'children';

  // The row itself reads "2 layers", so both spellings find it.
  return [String(count), childLabel, count + ' ' + childLabel, count + (count === 1 ? ' layer' : ' layers'), 'group children child count'].join(' ');
}

function layerSearchText(document: Document, layer: Layer): string {
  return normalizeSearchText([
    layer.name,
    layerTypeSearchText(layer),
    layer.visible ? 'visible shown' : 'hidden invisible',
    layer.locked ? 'locked protected' : 'unlocked editable',
    layer.blendMode,
    layer.blendMode.replace(/-/g, ' '),
    LAYER_COLOR_SEARCH_TEXT[layer.colorLabel],
    layer.hasMask
      ? 'mask layer mask ' + (layer.maskEnabled ? 'mask enabled' : 'mask disabled mask off') + ' ' + (layer.maskLinked ? 'mask linked' : 'mask unlinked')
      : 'unmasked bare',
    layer.collapsed ? 'collapsed closed' : 'expanded open',
    layer.clipToBelow ? 'clipped clipping mask clip to below clipping base' : 'unclipped independent',
    layer.blendIf && !isDefaultBlendIf(layer.blendIf)
      ? 'blend if blending options ' + layer.blendIf.channel
      : '',
    layer.type === 'adjustment'
      ? layer.adjustmentScope === 'group'
        ? 'adjustment scope parent group group only'
        : layer.adjustmentScope === 'clipping-base'
          ? 'adjustment scope clipping base clipped'
          : 'adjustment scope backdrop below all'
      : '',
    groupCompositingSearchText(layer),
    groupChildCountSearchText(document, layer),
    layerEffectSearchText(layer),
    layerTextContentSearchText(layer),
  ].join(' '));
}

function layerSearchTextMatches(searchText: string, query: string): boolean {
  if (!query) {
    return true;
  }

  const searchTokens = searchText.split(' ').filter(Boolean);
  const queryTokens = query.split(' ').filter(Boolean);

  return queryTokens.every((queryToken) => searchTokens.some((searchToken) => searchToken.startsWith(queryToken)));
}

function layerMatchesFilter(document: Document, layer: Layer, query: string, colorLabel: LayerColorFilter, facets: Partial<LayerWorkflowFilters>): boolean {
  const queryMatches = layerSearchTextMatches(layerSearchText(document, layer), query);
  const colorMatches = colorLabel === 'all' || layer.colorLabel === colorLabel;
  return queryMatches && colorMatches && layerMatchesWorkflowFilters(layer, facets);
}

export function filterLayerTreeTopDown(document: Document, filter: string | LayerTreeFilter): LayerSearchResult {
  const normalizedQuery = normalizeSearchText(typeof filter === 'string' ? filter : filter.query ?? '');
  const colorLabel = typeof filter === 'string' ? 'all' : filter.colorLabel ?? 'all';
  const facets = typeof filter === 'string' ? {} : filter;

  if (!normalizedQuery && colorLabel === 'all' && activeLayerWorkflowFilterCount(facets) === 0) {
    return {
      layers: flattenLayerTreeTopDown(document, typeof filter === 'string' ? undefined : filter.openIds),
      matchingLayerIds: new Set(),
      query: '',
      colorLabel: 'all',
    };
  }

  const childrenByParent = new Map<string | null, Layer[]>();

  for (const layer of document.layers) {
    const parentId = layer.parentId ?? null;
    const siblings = childrenByParent.get(parentId) ?? [];
    siblings.push(layer);
    childrenByParent.set(parentId, siblings);
  }

  const includedLayerIds = new Set<string>();
  const matchingLayerIds = new Set<string>();

  const collectIncluded = (parentId: string | null, ancestorMatched: boolean): boolean => {
    let hasIncludedDescendant = false;
    const children = childrenByParent.get(parentId) ?? [];

    for (const layer of children) {
      const selfMatches = layerMatchesFilter(document, layer, normalizedQuery, colorLabel, facets);

      if (selfMatches) {
        matchingLayerIds.add(layer.id);
      }

      const childIncluded = collectIncluded(layer.id, ancestorMatched || selfMatches);
      const includeLayer = ancestorMatched || selfMatches || childIncluded;

      if (includeLayer) {
        includedLayerIds.add(layer.id);
        hasIncludedDescendant = true;
      }
    }

    return hasIncludedDescendant;
  };

  collectIncluded(null, false);

  const layers: Layer[] = [];
  const emitIncluded = (parentId: string | null) => {
    const children = childrenByParent.get(parentId) ?? [];

    for (let index = children.length - 1; index >= 0; index -= 1) {
      const layer = children[index];

      if (!includedLayerIds.has(layer.id)) {
        continue;
      }

      layers.push(layer);
      emitIncluded(layer.id);
    }
  };

  emitIncluded(null);

  return {
    layers,
    matchingLayerIds,
    query: normalizedQuery,
    colorLabel,
  };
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
