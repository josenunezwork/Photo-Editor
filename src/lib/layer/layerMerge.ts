import type { Document } from '@/model/Document';
import type { Layer } from '@/model/Layer';
import { countNoun } from '@/lib/shell/copyFormat';
import { joinCopyList } from './layerCopyList';

export interface LayerMergeDownSummary {
  activeLayerId: string;
  activeLayerName: string;
  body: string;
  confirmLabel: string;
  effectCount: number;
  hiddenSourceCount: number;
  lowerLayerId: string;
  lowerLayerName: string;
  maskCount: number;
  mergedLayerName: string;
  styleCount: number;
  title: string;
  visibleSourceCount: number;
}

export interface LayerMergeDownActionMeta {
  disabled: boolean;
  disabledReason?: string;
  label: string;
}

function quoted(value: string): string {
  return '“' + value + '”';
}

function lowerLayerForMerge(document: Document, activeLayer: Layer, activeIndex: number): Layer | null {
  return document.layers
    .slice(0, activeIndex)
    .reverse()
    .find((layer) => layer.parentId === activeLayer.parentId) ?? null;
}

export function layerMergeDownActionMeta(document: Document | null, layer: Layer | null): LayerMergeDownActionMeta {
  const label = 'Merge Down';

  if (!document) {
    return {
      disabled: true,
      disabledReason: 'Open or create a document first',
      label,
    };
  }

  if (!layer) {
    return {
      disabled: true,
      disabledReason: 'Select a layer first',
      label,
    };
  }

  const activeIndex = document.layers.findIndex((candidate) => candidate.id === layer.id);

  if (activeIndex < 0) {
    return {
      disabled: true,
      disabledReason: 'Layer is not in the current document',
      label,
    };
  }

  if (layer.type === 'group') {
    return {
      disabled: true,
      disabledReason: 'Group layers cannot merge down directly',
      label,
    };
  }

  const lowerLayer = lowerLayerForMerge(document, layer, activeIndex);

  if (!lowerLayer) {
    return {
      disabled: true,
      disabledReason: 'No same-level layer below',
      label,
    };
  }

  if (lowerLayer.type === 'group') {
    return {
      disabled: true,
      disabledReason: 'Layer below is a group',
      label,
    };
  }

  return {
    disabled: false,
    label,
  };
}

export function layerMergeDownSummary(document: Document | null, layerId: string | null): LayerMergeDownSummary | null {
  if (!document || !layerId) {
    return null;
  }

  const activeIndex = document.layers.findIndex((layer) => layer.id === layerId);
  const activeLayer = activeIndex >= 0 ? document.layers[activeIndex] ?? null : null;

  if (!activeLayer || activeLayer.type === 'group') {
    return null;
  }

  const lowerLayer = lowerLayerForMerge(document, activeLayer, activeIndex);

  if (!lowerLayer || lowerLayer.type === 'group') {
    return null;
  }

  const sourceLayers = [lowerLayer, activeLayer];
  const visibleSources = sourceLayers.filter((layer) => layer.visible);
  const visibleSourceCount = visibleSources.length;
  const hiddenSourceCount = sourceLayers.length - visibleSourceCount;
  const maskCount = visibleSources.filter((layer) => layer.hasMask && layer.maskEnabled).length;
  const effectCount = visibleSources.reduce((count, layer) => count + layer.effects.filter((e) => e.enabled).length, 0);
  const styleCount = visibleSources.reduce((count, layer) => count + layer.styles.filter((s) => s.enabled).length, 0);
  const disabledMaskCount = visibleSources.filter((layer) => layer.hasMask && !layer.maskEnabled).length;
  const disabledEffectCount = visibleSources.reduce((count, layer) => count + layer.effects.filter((e) => !e.enabled).length, 0);
  const disabledStyleCount = visibleSources.reduce((count, layer) => count + layer.styles.filter((s) => !s.enabled).length, 0);
  const discardedParts = [
    disabledMaskCount > 0 ? countNoun(disabledMaskCount, 'disabled mask') : null,
    disabledEffectCount > 0 ? countNoun(disabledEffectCount, 'disabled live effect') : null,
    disabledStyleCount > 0 ? countNoun(disabledStyleCount, 'disabled layer style') : null,
  ].filter((part): part is string => part !== null);
  const disabledSentence = discardedParts.length > 0
    ? ' ' + joinCopyList(discardedParts) + ' will be discarded.'
    : '';
  const bakedParts = [
    maskCount > 0 ? countNoun(maskCount, 'mask') : null,
    effectCount > 0 ? countNoun(effectCount, 'live effect') : null,
    styleCount > 0 ? countNoun(styleCount, 'layer style') : null,
  ].filter((part): part is string => part !== null);
  const mergedLayerName = lowerLayer.name + ' merged';
  const bakeSentence = bakedParts.length > 0
    ? ' This bakes ' + joinCopyList(bakedParts) + ' into pixels.'
    : '';
  const hiddenSentence = hiddenSourceCount > 0
    ? ' ' + countNoun(hiddenSourceCount, 'hidden source layer') + ' will be discarded without contributing visible pixels.'
    : '';

  return {
    activeLayerId: activeLayer.id,
    activeLayerName: activeLayer.name,
    body:
      'Merge ' +
      quoted(activeLayer.name) +
      ' down into ' +
      quoted(lowerLayer.name) +
      '? The current visible composite of the two layers will be rasterized into ' +
      quoted(mergedLayerName) +
      '.' +
      bakeSentence +
      disabledSentence +
      hiddenSentence +
      ' This can be undone from History.',
    confirmLabel: 'Merge Down',
    effectCount,
    hiddenSourceCount,
    lowerLayerId: lowerLayer.id,
    lowerLayerName: lowerLayer.name,
    maskCount,
    mergedLayerName,
    styleCount,
    title: 'Merge Down',
    visibleSourceCount,
  };
}
