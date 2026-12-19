import type { Document } from '@/model/Document';
import { isDefaultBlendIf, type Layer } from '@/model/Layer';
import { layerCanBeClippingBase } from '@/model/LayerClipping';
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

/** Merge Down rewrites the lower layer and deletes the active one, so a lock on either refuses it. */
export function layerMergeDownLockReason(activeLayer: Layer, lowerLayer: Layer): string | null {
  const locked = [lowerLayer, activeLayer].filter((layer) => layer.locked).map((layer) => quoted(layer.name));
  return locked.length > 0 ? 'Unlock ' + joinCopyList(locked) + ' first' : null;
}

/**
 * Sentences for every way the merged layer will not match what is on screen.
 * The merge renders the pair alone over transparency (`useLayerMergeActions`
 * `mergeDown`), so anything that reads the layers under the pair, or a clip
 * that covers only one of the two, cannot survive it. Keep these conditions in
 * step with that function's `activeClipsToLower` and inherit rules.
 */
function mergeDownChangeNotes(document: Document, activeLayer: Layer, activeIndex: number, lowerLayer: Layer): string[] {
  const active = quoted(activeLayer.name);
  const lower = quoted(lowerLayer.name);
  const activeClipsToLower = activeLayer.clipToBelow && !lowerLayer.clipToBelow && layerCanBeClippingBase(lowerLayer);
  const lowerDraws = lowerLayer.visible && lowerLayer.opacity > 0;
  const activeDraws = activeLayer.visible && activeLayer.opacity > 0;
  const mixesWithBackdrop = (layer: Layer) => layer.blendMode !== 'normal' || !isDefaultBlendIf(layer.blendIf);
  const above = document.layers.slice(activeIndex + 1).find((layer) => layer.parentId === activeLayer.parentId);
  const notes: string[] = [];

  if (lowerLayer.type === 'adjustment' && lowerDraws) {
    notes.push(lower + ' is an adjustment layer, so its change to the layers under it will be lost.');
  }
  if (activeLayer.type === 'adjustment' && activeDraws && !activeClipsToLower) {
    notes.push(active + ' will change only ' + lower + ', not the layers under it.');
  } else if (activeDraws && lowerDraws && !activeClipsToLower && mixesWithBackdrop(activeLayer)) {
    notes.push(active + ' will blend with ' + lower + ' only, not the layers under it.');
  }
  if (lowerDraws && activeDraws && !activeClipsToLower && activeLayer.type !== 'adjustment' && mixesWithBackdrop(lowerLayer)) {
    notes.push('The blend mode or Blend If of ' + lower + ' cannot be kept.');
  }
  if (lowerLayer.clipToBelow && !activeLayer.clipToBelow && activeDraws) {
    notes.push(lower + ' is clipped and ' + active + ' is not, so parts of ' + active + ' outside the clipping base will be hidden.');
  }
  if (above?.clipToBelow && !activeLayer.clipToBelow && layerCanBeClippingBase(activeLayer) && lowerDraws) {
    notes.push('Layers clipped to ' + active + ' will clip to the whole merged layer instead.');
  }

  return notes;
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

  const lockReason = layerMergeDownLockReason(layer, lowerLayer);

  if (lockReason) {
    return { disabled: true, disabledReason: lockReason, label };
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

  // A locked pair gets no confirmation; callers fall through to `mergeDown`, which says why it refused.
  if (!lowerLayer || lowerLayer.type === 'group' || layerMergeDownLockReason(activeLayer, lowerLayer)) {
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
  const changeNotes = mergeDownChangeNotes(document, activeLayer, activeIndex, lowerLayer);
  const changeSentence = changeNotes.length > 0
    ? ' The merged layer will not look exactly the same: ' + changeNotes.join(' ')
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
      changeSentence +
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
