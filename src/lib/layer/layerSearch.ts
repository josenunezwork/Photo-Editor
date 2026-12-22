import { activeLayerWorkflowFilterCount, layerMatchesWorkflowFilters, type LayerWorkflowFilters } from '@/lib/layer/layerWorkflowFilters';
import {
  type Document,
  flattenLayerTreeTopDown,
  getLayerChildren,
  type LayerColorFilter,
  type LayerSearchResult,
  type LayerTreeFilter,
} from '@/model/Document';
import { isDefaultBlendIf, isSmartObjectLayer, type Layer, type LayerColorLabel } from '@/model/Layer';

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
